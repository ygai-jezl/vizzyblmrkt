import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { MEANINGS } from "@/lib/metrics/meanings";
import { readByUse } from "../byUse";
import type { ConnectorActor } from "../grants";
import { checkLiveRequest, readLive } from "../live";
import { collectedStream, mcpMethod, parseManifest, MCP_HOOKS } from "../manifest";
import { keyCheckRefusedMessage } from "../messages";
import { mcpVerify, noCurrencyNote, noRowsNote } from "../mcp/hooks";
import { cappedNote, nothingYetNote } from "../period";
import { getConnector, listConnectors, readyMethods } from "../registry";
import { check, connect, setGrants } from "../service";
import { fakeMcpServer, toolCalls, type FakeToolAnswer } from "../testing/mcpServer";
import { PLANNING } from "../testing/signals";
import { stripeManifest } from "./stripe";

/**
 * Stripe, a data only connector (ADR-0019), against a made-up MCP server that answers the way
 * Stripe's does: a metric is { tooltip, result: { data } }, one row a day, its value a whole number
 * of the currency's minor unit sent as text. Nothing reaches Stripe; every account and number is
 * invented.
 */

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const admin: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const KEY = "rk_test_madeup000000000";
const ID = "dcn_ssssssssssssssssssss";
const ACCOUNT = "acct_madeup0000000001";
/** Today is 3 Dec in UTC, so the last complete day is 2 Dec and the last 7 days start on 26 Nov. */
const NOW = new Date("2026-12-03T10:00:00.000Z");
const WEEK = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"];
const manifest = parseManifest(stripeManifest);
type Args = Record<string, unknown>;

/** The tools Stripe's server lists, beside the two this connector reads with. */
const OTHER_TOOLS = ["stripe_implementation_planner", "send_stripe_feedback", "search_stripe_documentation", "get_stripe_account_info", "stripe_api_search", "stripe_api_details", "stripe_api_write"];
/** Tools that write or move money, which some accounts' servers list too. */
const MONEY_TOOLS = ["send_money", "transfer_money", "setup_recipient"];
const refused = (): FakeToolAnswer => ({ isError: true, text: "Made-up: this tool is never called by YouGrow." });
const PERMISSION_DENIED: FakeToolAnswer = { isError: true, text: "The API returned an error: Permission denied. The key acct_madeup lacks a made-up permission." };

/** GetAccount's answer: the Account object, made up. */
const account = (over: Args = {}) => ({
  id: ACCOUNT,
  object: "account",
  default_currency: "gbp",
  settings: { dashboard: { display_name: "Acme Example" } },
  business_profile: { name: "Acme Example Ltd" },
  ...over,
});

/** Every day from an instant's day to another's, both included, as Stripe gap fills them. */
function daysOf(startsAt: string, endsAt: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${startsAt.slice(0, 10)}T00:00:00Z`); d.toISOString().slice(0, 10) <= endsAt.slice(0, 10); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

/** A metric query result as stripe_analytics sends it: one row a day, the value as text. */
const metricResult = (name: string, rows: Array<[day: string, value: string]>, currency: string | null) => ({
  tooltip: "Time buckets with no data will be gap-filled zero-valued rows: made-up words around the data.",
  result: {
    id: "mqr_madeup0000000001",
    object: "v2.data.analytics.metric_query_result",
    created: "2026-12-03T10:00:00.000Z",
    data: rows.map(([day, value], i) => ({ id: `mqdr_madeup${i}`, dimensions: {}, results: [{ currency, metric: "metric_test_madeup0001", name, value }], timestamp: `${day}T00:00:00.000Z` })),
    livemode: false,
    next_page_url: null,
    previous_page_url: null,
    refreshed_at: "2026-12-03T09:00:00.000Z",
  },
});

/** Each metric's values for the week, in minor units for money. */
const VALUES: Record<string, string[]> = {
  "revenue.mrr": ["1250000", "1250000", "1262500", "1262500", "1275000", "1275000", "1287550"],
  "active_subscribers.count": ["40", "40", "41", "43", "43", "44", "46"],
  "payments.payment_volume": ["4500", "0", "12999", "0", "250000", "7500", "100"],
};
/** The currency each metric's rows name: MRR the account's, the others none. */
const CURRENCIES: Record<string, string | null> = { "revenue.mrr": "gbp", "active_subscribers.count": null, "payments.payment_volume": null };

/** stripe_analytics: execute_metric only, a value a day for the days asked, oldest first unless told otherwise. */
const analytics =
  (opts: { currencies?: Record<string, string | null>; newestFirst?: boolean } = {}) =>
  (args: Args): FakeToolAnswer => {
    if (args.intent !== "execute_metric") return refused();
    const params = args.params as Args;
    const name = String(params.name);
    const days = daysOf(String(params.starts_at), String(params.ends_at));
    const rows = days.map((day, i): [string, string] => [day, VALUES[name]?.[i] ?? "0"]);
    return metricResult(name, opts.newestFirst ? rows.reverse() : rows, (opts.currencies ?? CURRENCIES)[name] ?? null);
  };

/** Stripe's tools as its server lists them: GetAccount and metrics answered, everything else refused. */
const tools = (over: Record<string, (args: Args) => FakeToolAnswer> = {}): Record<string, (args: Args) => FakeToolAnswer> => ({
  ...Object.fromEntries([...OTHER_TOOLS, ...MONEY_TOOLS].map((t) => [t, refused])),
  stripe_api_read: (args) => (args.stripe_api_operation_id === "GetAccount" ? account() : refused()),
  stripe_analytics: analytics(),
  ...over,
});

const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const input = { manifest, connection: { id: ID, tenantId: "ten_a", pausedAt: null, health }, account: ACCOUNT, token: KEY };

describe("the Stripe manifest", () => {
  it("parses and is data only: the MCP method, the engine's live hook, its server's host in api", () => {
    expect(() => parseManifest(stripeManifest)).not.toThrow();
    const method = mcpMethod(manifest)!;
    expect(method.url).toBe("https://mcp.stripe.com");
    expect(manifest.api.hosts).toContain(new URL(method.url).hostname);
    expect(manifest.verify).toEqual({ method: "POST", url: method.url, hook: MCP_HOOKS.verify });
    expect(manifest.uses).toEqual(["vizzy.read", "signals.revenue"]);
  });

  it("is read live only: no collect hook and no collected stream", () => {
    expect(manifest.hooks).toEqual({ live: MCP_HOOKS.live });
    expect(collectedStream(manifest)).toBeNull();
    for (const p of manifest.produces) expect(p.collect, p.stream).toBeUndefined();
  });

  it("gives every number a meaning, money with its currency in minor units and a count with none", () => {
    for (const p of manifest.produces) for (const k of p.measures) expect(Object.keys(MEANINGS), `${p.stream}: ${k}`).toContain(k);
    expect(manifest.produces.map((p) => [p.stream, p.mcp!.tool, p.mcp!.args!["params.name"], p.measures])).toEqual([
      ["mrr_daily", "stripe_analytics", "revenue.mrr", ["mrr"]],
      ["subscribers_daily", "stripe_analytics", "active_subscribers.count", ["payingCustomers"]],
      ["payments_daily", "stripe_analytics", "payments.payment_volume", ["monthlyRevenue"]],
    ]);
    for (const p of manifest.produces) {
      const money = p.measures.some((k) => MEANINGS[k as keyof typeof MEANINGS].unit === "money");
      expect([p.stream, p.mcp!.currency, p.mcp!.minorUnits]).toEqual(money ? [p.stream, "currency", true] : [p.stream, undefined, undefined]);
      expect(p.mcp!.numbersAsText, p.stream).toBe(true);
    }
  });

  it("only reads: GetAccount and execute_metric, and never a tool that writes or moves money", () => {
    const method = mcpMethod(manifest)!;
    const calls = [{ tool: method.verify.tool, args: method.verify.args }, ...manifest.produces.map((p) => ({ tool: p.mcp!.tool, args: p.mcp!.args }))];
    expect([...new Set(calls.map((c) => c.tool))].sort()).toEqual(["stripe_analytics", "stripe_api_read"]);
    expect(method.verify.args).toEqual({ stripe_api_operation_id: "GetAccount" });
    for (const c of calls.filter((x) => x.tool === "stripe_analytics")) expect(c.args?.intent).toBe("execute_metric");
    const asWritten = JSON.stringify({ connect: manifest.connect, produces: manifest.produces });
    for (const never of [...OTHER_TOOLS, ...MONEY_TOOLS, "create_report_run"]) expect(asWritten, never).not.toContain(never);
  });

  it("names every permission it asks for in a line of what it reads, and says what it never does", () => {
    const method = mcpMethod(manifest)!;
    expect(method.permissions).toEqual(["Data, Metrics Read", "Accounts Read"]);
    for (const perm of method.permissions) expect(manifest.shares.some((s) => s.direction === "read" && s.needs.includes(perm)), perm).toBe(true);
    const never = manifest.shares.filter((s) => s.direction === "never");
    expect(never.length).toBeGreaterThanOrEqual(1);
    expect(never.map((s) => s.where).join(" ")).toContain("never writes to Stripe and never moves money");
  });

  it("takes only a restricted key, never a secret or publishable one", () => {
    const pattern = new RegExp(mcpMethod(manifest)!.auth.field.pattern);
    for (const ok of [KEY, "rk_live_madeup000000000"]) expect(pattern.test(ok), ok).toBe(true);
    for (const bad of ["sk_test_madeup000000000", "sk_live_madeup000000000", "pk_test_madeup000000000", "rk_test_made-up-0000000"]) expect(pattern.test(bad), bad).toBe(false);
  });
});

describe("the switches", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("lists Stripe only with the core, the MCP method and its own switch, each exactly true", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_STRIPE_ENABLED", "true");
    expect(getConnector("stripe")).toBeNull();
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "yes");
    expect(getConnector("stripe")).toBeNull();
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
    expect(getConnector("stripe")?.name).toBe("Stripe");
    expect(readyMethods(manifest)).toEqual(["mcp"]);
    vi.stubEnv("CONNECTOR_STRIPE_ENABLED", "false");
    expect(listConnectors().map((m) => m.id)).not.toContain("stripe");
  });
});

describe("the engine against answers shaped like Stripe's", () => {
  const deps = (server: ReturnType<typeof fakeMcpServer>) => ({ transport: server.transport, limit: async () => false, log: () => {}, now: NOW });
  const live = (server: ReturnType<typeof fakeMcpServer>, stream: string) => readLive({ ...input, query: { stream, period: "last_7_days", by: "day", limit: 100 } }, deps(server));
  const metricCall = (name: string) => ({
    name: "stripe_analytics",
    args: { intent: "execute_metric", params: { name, granularity: "day", timezone: "UTC", starts_at: "2026-11-26T00:00:00Z", ends_at: "2026-12-02T23:59:59Z" } },
  });
  const GET_ACCOUNT = { name: "stripe_api_read", args: { stripe_api_operation_id: "GetAccount" } };

  it("verifies with GetAccount, naming the account by its id and its dashboard name", async () => {
    const server = fakeMcpServer({ tools: tools(), sse: true });
    expect(await mcpVerify({ ...input, account: "" }, deps(server))).toEqual({ ok: true, account: ACCOUNT, label: "Acme Example" });
    expect(server.requests.map((r) => r.method)).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call"]);
    expect(toolCalls(server.requests)).toEqual([GET_ACCOUNT]);
  });

  it("keeps the account in lower case, as the engine stores every account", async () => {
    const server = fakeMcpServer({ tools: tools({ stripe_api_read: () => account({ id: "acct_MadeUp0000000001" }) }) });
    expect(await mcpVerify({ ...input, account: "" }, deps(server))).toMatchObject({ ok: true, account: ACCOUNT });
  });

  it("fails a key without Accounts Read (a tool error), and a key Stripe turns down (401), keeping none of Stripe's words", async () => {
    const denied = fakeMcpServer({ tools: tools({ stripe_api_read: () => PERMISSION_DENIED }) });
    const r = await mcpVerify({ ...input, account: "" }, deps(denied));
    expect(r).toEqual({ ok: false, code: "query_refused", retryAfterSec: null });
    expect(JSON.stringify(r)).not.toContain("Permission denied");
    const wrongKey = fakeMcpServer({ tools: tools(), status: 401 });
    expect(await mcpVerify({ ...input, account: "" }, deps(wrongKey))).toMatchObject({ ok: false, code: "token_refused" });
  });

  it("fails when Stripe's server stops listing a tool it reads, and Check now refuses a key for another account", async () => {
    const withoutMetrics = tools();
    delete withoutMetrics.stripe_analytics;
    expect(await mcpVerify({ ...input, account: "" }, deps(fakeMcpServer({ tools: withoutMetrics })))).toMatchObject({ ok: false, code: "tool_missing" });
    const other = fakeMcpServer({ tools: tools({ stripe_api_read: () => account({ id: "acct_madeup0000000002" }) }) });
    expect(await mcpVerify(input, deps(other))).toMatchObject({ ok: false, code: "account_refused" });
  });

  it("reads recurring revenue a day, oldest first, from pence to pounds in the row's own currency", async () => {
    const server = fakeMcpServer({ tools: tools({ stripe_analytics: analytics({ newestFirst: true }) }) });
    const r = await live(server, "mrr_daily");
    expect(toolCalls(server.requests)).toEqual([metricCall("revenue.mrr")]);
    const mrr = [12500, 12500, 12625, 12625, 12750, 12750, 12875.5];
    expect(r).toMatchObject({ ok: true, answer: { rows: WEEK.map((day, i) => ({ day, currency: "GBP", mrr: mrr[i] })), period: { from: "2026-11-26", to: "2026-12-02", timeZone: "UTC" } } });
  });

  // Fails today: the engine's takesDays counts only the from and to fills, not fromTime and toTime,
  // so a Stripe read is treated as one that takes no days. Change to `it` once the engine counts them.
  it("treats a read by instants as a read of the days asked: no 'as they stand' note, a capped note, nothing read for today", async () => {
    const week = await live(fakeMcpServer({ tools: tools() }), "mrr_daily");
    expect(week.ok && week.answer.notes).toEqual([]);
    const capped = await readLive({ ...input, query: { stream: "mrr_daily", from: "2026-11-30", to: "2026-12-03", by: "day", limit: 100 } }, deps(fakeMcpServer({ tools: tools() })));
    expect(capped.ok && capped.answer.notes).toEqual([cappedNote("Stripe", "2026-12-02")]);
    const today = fakeMcpServer({ tools: tools() });
    const r = await readLive({ ...input, query: { stream: "mrr_daily", from: "2026-12-03", to: "2026-12-03", by: "day", limit: 100 } }, deps(today));
    expect(toolCalls(today.requests)).toEqual([]);
    expect(r).toMatchObject({ ok: true, answer: { rows: [], notes: [nothingYetNote("Stripe", "2026-12-03", "2026-12-03", "2026-12-02")] } });
  });

  it("reads paying subscribers a day as counts, with no currency and no call for the account", async () => {
    const server = fakeMcpServer({ tools: tools() });
    const r = await live(server, "subscribers_daily");
    expect(toolCalls(server.requests)).toEqual([metricCall("active_subscribers.count")]);
    const counts = [40, 40, 41, 43, 43, 44, 46];
    expect(r.ok && r.answer.rows).toEqual(WEEK.map((day, i) => ({ day, payingCustomers: counts[i] })));
  });

  it("reads payments a day in the account's currency, asked with GetAccount in the same session, a zero kept as zero", async () => {
    const server = fakeMcpServer({ tools: tools(), sessionId: "made-up-session" });
    const r = await live(server, "payments_daily");
    expect(toolCalls(server.requests)).toEqual([metricCall("payments.payment_volume"), GET_ACCOUNT]);
    expect(server.requests.filter((q) => q.method === "initialize")).toHaveLength(1);
    expect(server.requests.filter((q) => q.method === "tools/call").every((q) => q.headers["mcp-session-id"] === "made-up-session")).toBe(true);
    const paid = [45, 0, 129.99, 0, 2500, 75, 1];
    expect(r.ok && r.answer.rows).toEqual(WEEK.map((day, i) => ({ day, currency: "GBP", monthlyRevenue: paid[i] })));
  });

  it("leaves a zero decimal currency unscaled: a yen account's payments and revenue are whole yen", async () => {
    const server = fakeMcpServer({ tools: tools({ stripe_api_read: () => account({ default_currency: "jpy" }), stripe_analytics: analytics({ currencies: { ...CURRENCIES, "revenue.mrr": "jpy" } }) }) });
    const payments = await live(server, "payments_daily");
    expect(payments.ok && payments.answer.rows.slice(0, 3)).toEqual([
      { day: "2026-11-26", currency: "JPY", monthlyRevenue: 4500 },
      { day: "2026-11-27", currency: "JPY", monthlyRevenue: 0 },
      { day: "2026-11-28", currency: "JPY", monthlyRevenue: 12999 },
    ]);
    const mrr = await live(server, "mrr_daily");
    expect(mrr.ok && mrr.answer.rows[0]).toEqual({ day: "2026-11-26", currency: "JPY", mrr: 1250000 });
  });

  it("divides by Stripe's own decimal places where they differ from ISO 4217: krona are sent with 2", async () => {
    const server = fakeMcpServer({ tools: tools({ stripe_api_read: () => account({ default_currency: "isk" }), stripe_analytics: analytics({ currencies: { ...CURRENCIES, "revenue.mrr": "isk" } }) }) });
    const mrr = await live(server, "mrr_daily");
    // "1250000" from Stripe is 12,500 krona, as Stripe writes 5 ISK as 500.
    expect(mrr.ok && mrr.answer.rows[0]).toEqual({ day: "2026-11-26", currency: "ISK", mrr: 12500 });
  });

  it("never asks Stripe for more than 92 days a read, its own cap for a daily grain", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    for (const s of manifest.produces) {
      expect(checkLiveRequest(manifest, { stream: s.stream, from: "2026-09-02", to: "2026-12-02", by: "day" }, now), s.stream).toMatchObject({ ok: true });
      expect(checkLiveRequest(manifest, { stream: s.stream, from: "2026-09-01", to: "2026-12-02", by: "day" }, now), s.stream).toEqual({ ok: false, error: "too_many_days" });
    }
  });

  it("never prices money it can't name a currency for: payments when GetAccount is refused have no number", async () => {
    const server = fakeMcpServer({ tools: tools({ stripe_api_read: () => PERMISSION_DENIED }) });
    const r = await live(server, "payments_daily");
    expect(r.ok && r.answer.rows[0]).toEqual({ day: "2026-11-26", currency: null, monthlyRevenue: null });
    expect(r.ok && r.answer.rows.every((row) => row.monthlyRevenue === null)).toBe(true);
    // And says why, so nobody reads the blank as nothing taken.
    expect(r.ok && r.answer.notes).toContain(noCurrencyNote("Stripe"));
  });

  it("gives no rows and a note, never zeros, when Stripe's answer has no data", async () => {
    const noData = () => ({ tooltip: "Made-up words.", result: { id: "mqr_madeup0000000002", object: "v2.data.analytics.metric_query_result", livemode: false } });
    for (const stream of ["mrr_daily", "subscribers_daily", "payments_daily"]) {
      const server = fakeMcpServer({ tools: tools({ stripe_analytics: noData }) });
      const r = await live(server, stream);
      expect(r, stream).toMatchObject({ ok: true, answer: { rows: [], notes: expect.arrayContaining([noRowsNote("Stripe")]) } });
      // Nothing to price, so the account's currency isn't asked for.
      expect(toolCalls(server.requests).map((c) => c.name), stream).toEqual(["stripe_analytics"]);
    }
  });

  it("refuses a read when the key lacks Data, Metrics Read (a tool error) or Stripe turns it down (401)", async () => {
    const denied = fakeMcpServer({ tools: tools({ stripe_analytics: () => PERMISSION_DENIED }) });
    expect(await live(denied, "mrr_daily")).toEqual({ ok: false, code: "query_refused", retryAfterSec: null });
    expect(await live(fakeMcpServer({ tools: tools(), status: 401 }), "mrr_daily")).toMatchObject({ ok: false, code: "token_refused" });
  });

  it("calls no other tool and no other intent across a check and a read of every stream", async () => {
    const server = fakeMcpServer({ tools: tools(), sse: true });
    expect((await mcpVerify({ ...input, account: "" }, deps(server))).ok).toBe(true);
    for (const p of manifest.produces) expect((await live(server, p.stream)).ok, p.stream).toBe(true);
    const calls = toolCalls(server.requests);
    // A check, three metrics and the account's currency for payments.
    expect(calls.map((c) => c.name)).toEqual(["stripe_api_read", "stripe_analytics", "stripe_analytics", "stripe_analytics", "stripe_api_read"]);
    for (const c of calls) {
      if (c.name === "stripe_analytics") expect(c.args.intent).toBe("execute_metric");
      else expect(c).toEqual(GET_ACCOUNT);
    }
    for (const never of [...OTHER_TOOLS, ...MONEY_TOOLS]) expect(calls.map((c) => c.name)).not.toContain(never);
  });
});

describe("connecting Stripe, and what reads it", () => {
  let db: FakeFirestore;
  let server: ReturnType<typeof fakeMcpServer>;
  const deps = () => ({ db, transport: server.transport, limit: async () => false, log: () => {}, newId: () => ID, now: NOW });

  beforeEach(() => {
    db = new FakeFirestore();
    server = fakeMcpServer({ tools: tools(), sessionId: "made-up-session" });
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
    vi.stubEnv("CONNECTOR_STRIPE_ENABLED", "true");
    vi.stubEnv("CONNECTORS_VAULT_KEY", "stripe-test-vault-root-0123456789abcdef");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("checks the key with GetAccount first, then saves it sealed, as a connection named for the account", async () => {
    const r = await connect(A, admin, "stripe", { fields: { apiKey: KEY } }, deps());
    expect(r).toMatchObject({ ok: true, status: 201, value: { id: ID, label: "Acme Example", details: { method: "token_fields", account: ACCOUNT } } });
    expect(toolCalls(server.requests)).toEqual([{ name: "stripe_api_read", args: { stripe_api_operation_id: "GetAccount" } }]);
    const raw = db.raw("data_connections", ID)!;
    expect(raw.secrets).toMatchObject({ apiKey: { encKeyId: expect.stringMatching(/^[0-9a-f]{16}$/) } });
    expect(JSON.stringify(raw)).not.toContain(KEY);
    expect(JSON.stringify(r)).not.toContain(KEY);
    // One brand's Stripe account is connected once.
    server = fakeMcpServer({ tools: tools() });
    expect(await connect(A, admin, "stripe", { fields: { apiKey: KEY } }, { ...deps(), newId: () => "dcn_tttttttttttttttttttt" })).toMatchObject({ ok: false, status: 409, error: "already_connected" });
  });

  it("saves nothing for a key Stripe turns down, one without Accounts Read, or a secret key", async () => {
    server = fakeMcpServer({ tools: tools(), status: 401 });
    expect(await connect(A, admin, "stripe", { fields: { apiKey: KEY } }, deps())).toMatchObject({ ok: false, error: "token_refused", message: expect.stringContaining("Stripe turned the token down, so nothing was saved.") });
    server = fakeMcpServer({ tools: tools({ stripe_api_read: () => PERMISSION_DENIED }) });
    // The check takes nothing typed, so a refusal means a missing permission, and the message says so.
    expect(await connect(A, admin, "stripe", { fields: { apiKey: KEY } }, deps())).toMatchObject({ ok: false, status: 502, error: "query_refused", message: keyCheckRefusedMessage("Stripe") });
    expect(await connect(A, admin, "stripe", { fields: { apiKey: "sk_test_madeup000000000" } }, deps())).toMatchObject({ ok: false, status: 400, error: "invalid_fields", message: "Check Agent API key." });
    expect(db.dump("data_connections")).toEqual([]);
  });

  it("Check now finds a key that now reads another Stripe account", async () => {
    await connect(A, admin, "stripe", { fields: { apiKey: KEY } }, deps());
    server = fakeMcpServer({ tools: tools({ stripe_api_read: () => account({ id: "acct_madeup0000000002" }) }) });
    expect(await check(A, admin, ID, deps())).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_refused" }, connection: { health: { state: "broken" } } } });
  });

  it("feeds readByUse for revenue only once members and Vizzy may both read it, each row by day and currency", async () => {
    await connect(A, admin, "stripe", { fields: { apiKey: KEY } }, deps());
    const ask = { measures: ["mrr"] as const, by: "day" as const, period: "last_7_days" as const };
    expect((await readByUse(A, "signals.revenue", ask, { ...deps(), job: "raise_deck" })).reads).toEqual([]);
    await setGrants(A, admin, ID, { grants: PLANNING }, deps());
    const r = await readByUse(A, "signals.revenue", ask, { ...deps(), job: "raise_deck" });
    expect(r.failed).toEqual([]);
    expect(r.reads).toMatchObject([{ connectorId: "stripe", connector: "Stripe", stream: "mrr_daily", from: "live", period: { from: "2026-11-26", to: "2026-12-02", timeZone: "UTC" } }]);
    const rows = r.reads[0]!.rows;
    expect(rows).toHaveLength(7);
    expect(Object.keys(rows[0]!.keys).sort()).toEqual(["currency", "day"]);
    expect(rows[0]).toEqual({ keys: { day: "2026-11-26", currency: "GBP" }, m: { mrr: 12500 } });
    expect(rows.at(-1)).toEqual({ keys: { day: "2026-12-02", currency: "GBP" }, m: { mrr: 12875.5 } });
    expect(r.reads[0]!.meanings.mrr?.unit).toBe("money");
    expect(server.requests.filter((q) => q.method === "tools/call").every((q) => q.headers.authorization === `Bearer ${KEY}`)).toBe(true);
  });

  it("feeds payments in the account's currency and subscribers as counts through the same use", async () => {
    await connect(A, admin, "stripe", { fields: { apiKey: KEY } }, deps());
    await setGrants(A, admin, ID, { grants: PLANNING }, deps());
    const payments = await readByUse(A, "signals.revenue", { measures: ["monthlyRevenue"], by: "day", period: "last_7_days" }, { ...deps(), job: "raise_deck" });
    expect(payments.reads[0]).toMatchObject({ stream: "payments_daily", rows: expect.arrayContaining([{ keys: { day: "2026-11-28", currency: "GBP" }, m: { monthlyRevenue: 129.99 } }]) });
    const subscribers = await readByUse(A, "signals.revenue", { measures: ["payingCustomers"], by: "day", period: "last_7_days" }, { ...deps(), job: "raise_deck" });
    expect(subscribers.reads[0]).toMatchObject({ stream: "subscribers_daily", rows: expect.arrayContaining([{ keys: { day: "2026-12-02" }, m: { payingCustomers: 46 } }]) });
  });
});
