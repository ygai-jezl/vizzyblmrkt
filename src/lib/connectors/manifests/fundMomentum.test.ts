import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { agentConnections, agentLiveRead, FIRMS_NOT_NUMBERS } from "../agentApi";
import type { ConnectorActor } from "../grants";
import { connectorHelp } from "../helpText";
import { findInvestors } from "../investors";
import { FIND_FILTERS, firmsStreamOf, givesFirms, mcpKeyOf, mcpMethod, parseManifest } from "../manifest";
import { CONNECTOR_ERRORS, quotaUsedMessage, tokenRefusedMessage } from "../messages";
import { getConnector, listConnectors, readyMethods } from "../registry";
import { check, connect, listingOf, setGrants, setPaused, type ServiceDeps } from "../service";
import { fakeMcpServer, rpcError, toolCalls, withMeta, type FakeToolAnswer } from "../testing/mcpServer";
import { fundMomentumManifest } from "./fundMomentum";
import { dataSourceItem } from "@/lib/review/summary";

/**
 * Fund Momentum, a data only connector that finds investors (ADR-0051), against a made-up MCP server
 * that answers in the shapes Fund Momentum's gave on 24 Dec 2026. Nothing reaches Fund Momentum;
 * every fund, key and number is invented.
 */

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { ...A, tenantId: "ten_b" };
const admin: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const vizzy: ConnectorActor = { kind: "agent", agent: "vizzy", forRole: "admin" };
const KEY = "fm_made_up_key_000000";
const ID = "dcn_ffffffffffffffffffff";
const NOW = new Date("2026-12-24T10:00:00.000Z");
const manifest = parseManifest(fundMomentumManifest);
const find = firmsStreamOf(manifest)!.find;
const SWITCHES = ["CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_INVESTORS_ENABLED", "CONNECTOR_FUND_MOMENTUM_ENABLED"] as const;

/** Every other tool Fund Momentum lists, none of which YouGrow ever calls. */
const NEVER = ["get_fund", "get_changes", "get_fund_signals", "get_gp_profile", "match_startup", "check_lp_coverage", "search_lps", "send_feedback", "request_warm_intro"];

const usage = (used = 2, tier = "free", cap = 300): FakeToolAnswer => ({
  tier,
  window: "monthly",
  calls_used: used,
  calls_limit: cap,
  calls_remaining: cap - used,
  credits_remaining: null,
  resets_at: "2027-01-01T00:00:00.000Z",
  pulls_used: 0,
  pulls_limit: 10,
  pulls_remaining: 10,
  counts_against_quota: false,
});
const fund = (over: Record<string, unknown> = {}) => ({
  name: "Bramble Point Capital",
  slug: "bramble-point-capital",
  country: "Germany",
  fundingStage: "seed",
  fundingStages: ["seed", "series_a"],
  fundSize: "€60M",
  website: "https://www.bramblepoint.example",
  lastCloseDate: "2026-11-11",
  lastCloseType: "first",
  industries: ["fintech", "saas"],
  fundSizeM: 60,
  fundSizeCurrency: "EUR",
  fundSizeKind: "raised",
  url: "https://fundmomentum.vc/funds/bramble-point-capital",
  ...over,
});
const found = (results: unknown[], over: Record<string, unknown> = {}): FakeToolAnswer =>
  withMeta(
    { results, returned: results.length, matched: results.length, limit: 10, max_limit: 10, truncated: false, truncated_reason: null, billing: { credits_charged: 0 }, ...over },
    { auth: "api_key", calls_used: 3, calls_limit: 300, calls_remaining: 297, resets_at: "2027-01-01T00:00:00.000Z" },
  );
/** A refusal as Fund Momentum gives one: an answer marked as an error, its reason in the result's own _meta. */
const refused = (reason: string): FakeToolAnswer => ({ isError: true, text: "Made-up words from the server, never kept.", meta: { error_reason: reason } });

type Tools = Parameters<typeof fakeMcpServer>[0]["tools"];
const serverOf = (tools: Partial<Tools> = {}) =>
  fakeMcpServer({ tools: { ...Object.fromEntries(NEVER.map((t) => [t, () => ({ called: true })])), get_usage: () => usage(), search_funds: () => found([fund()]), ...tools } as Tools });

let db: FakeFirestore;
let server: ReturnType<typeof fakeMcpServer>;
const deps = (): ServiceDeps => ({ db, transport: server.transport, limit: async () => false, log: () => {}, now: NOW, newId: () => ID });
const join = () => connect(A, admin, "fund-momentum", { fields: { apiKey: KEY } }, deps());
const search = (filters: unknown = {}, actor: ConnectorActor = admin, ctx = A) => findInvestors(ctx, actor, ID, filters, deps());

beforeEach(() => {
  db = new FakeFirestore();
  server = serverOf();
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

describe("the Fund Momentum manifest", () => {
  it("finds investors and nothing else: no numbers, nothing collected, nothing about people", () => {
    expect(givesFirms(manifest)).toBe(true);
    expect(manifest.uses).toEqual(["investors.find"]);
    expect(manifest.hooks).toEqual({ find: "mcp.find" });
    expect(manifest.produces).toHaveLength(1);
    expect(manifest.produces[0]).toMatchObject({ shape: "firms", measures: [], liveBy: [], personal: false });
    expect(manifest.produces[0]!.collect).toBeUndefined();
    expect(manifest.api.hosts).toEqual([new URL(mcpMethod(manifest)!.url).hostname]);
  });

  it("names two tools, and none that sends, unlocks, exports or spends", () => {
    const method = mcpMethod(manifest)!;
    const named = new Set([method.verify.tool, find.tool, find.usage!.tool]);
    expect([...named].sort()).toEqual(["get_usage", "search_funds"]);
    const text = JSON.stringify(manifest);
    for (const tool of NEVER) expect(text, tool).not.toContain(tool);
    // The most a search may cost is only for the keys YouGrow refuses, so it is never sent.
    expect(find.args).toBeUndefined();
  });

  it("says what it sends, and what it never sends or does", () => {
    const never = manifest.shares.filter((s) => s.direction === "never").map((s) => s.where);
    expect(never).toEqual([
      "YouGrow sends only your key and the filters you pick, never your people, companies, deck or raise.",
      "YouGrow never asks for an intro, reads the list of fund backers, or buys anything.",
    ]);
    expect(mcpKeyOf(manifest)!.steps).toEqual(["Make a free account at fundmomentum.vc.", "Create an API key there, not an agent key.", "Paste it here."]);
    expect(manifest.summary).toBe("Venture funds by stage, sector, place and latest close.");
  });

  it("asks for as many funds as a free account may have, by filters each listed once with its own words", () => {
    expect(find.limit).toEqual({ arg: "limit", max: 10 });
    expect(FIND_FILTERS.filter((f) => find.filters[f])).toEqual([...FIND_FILTERS]);
    for (const f of [find.filters.stage!, find.filters.sector!, find.filters.region!]) expect(new Set(f.choices.map((c) => c.label)).size).toBe(f.choices.length);
    expect(find.filters.stage!.choices.map((c) => c.label)).toEqual(["Pre-seed", "Seed", "Series A", "Series B", "Series C", "Late stage", "Growth"]);
    expect(find.filters.sector!.choices).toHaveLength(54);
    // In the order of their words, so a person finds one in the list.
    const labels = find.filters.sector!.choices.map((c) => c.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("is offered only with all four switches exactly true", () => {
    const listed = () => listConnectors().some((m) => m.id === "fund-momentum");
    expect(listed()).toBe(true);
    expect(readyMethods(getConnector("fund-momentum")!)).toEqual(["mcp"]);
    for (const off of SWITCHES) {
      vi.stubEnv(off, "TRUE");
      expect(listed(), off).toBe(false);
      vi.stubEnv(off, "true");
    }
  });

  it("lists firms with no lag, days or numbers, on its Listing and its help", () => {
    expect(listingOf(manifest).produces).toEqual([expect.objectContaining({ stream: "funds", shape: "firms", rows: 10, dated: false, lag: "", measures: [], collect: null })]);
    const help = connectorHelp(manifest);
    expect(help).toMatchObject({ gives: "firms", lag: "", numbers: [], days: [], vizzy: false, collect: null, beta: null, planNeeded: null, readsRunOut: true });
    expect(help.token).toMatchObject({ kind: "key", keyKind: mcpMethod(manifest)!.verify.keyKind!.words });
  });
});

describe("connecting Fund Momentum", () => {
  it("checks the key with the free usage tool alone, and keeps it sealed under the connector's own id", async () => {
    expect(await join()).toMatchObject({ ok: true, status: 201, value: { label: "Fund Momentum", gives: "firms", needsAccount: false } });
    expect(toolCalls(server.requests)).toEqual([{ name: "get_usage", args: {} }]);
    const kept = (await forTenant(A, db).dataConnections.getById(ID))!;
    expect(kept.account).toBe("fund-momentum");
    expect(JSON.stringify(kept)).not.toContain(KEY);
  });

  it("refuses an agent key, which charges for every fund, and saves nothing", async () => {
    server = serverOf({ get_usage: () => usage(0, "agent") });
    expect(await join()).toMatchObject({
      ok: false,
      status: 409,
      error: "key_kind_refused",
      message: "This is an agent key, which charges for every fund in a search. Create a normal API key in your Fund Momentum account and paste that instead.",
    });
    expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["get_usage"]);
    expect(await forTenant(A, db).dataConnections.getById(ID)).toBeNull();
  });

  it("refuses the trial with no key, and a kind nobody has looked at", async () => {
    for (const tier of ["keyless", "platinum"]) {
      server = serverOf({ get_usage: () => usage(0, tier) });
      expect(await join(), tier).toMatchObject({ ok: false, status: 409, error: "key_kind_unknown" });
    }
  });

  it("refuses a key pasted with a hidden character before anything is sent", async () => {
    for (const apiKey of [`${KEY}\u200B`, `fm key with spaces`, "fm_kéy_000000000"]) {
      expect(await connect(A, admin, "fund-momentum", { fields: { apiKey } }, deps()), apiKey).toMatchObject({ ok: false, status: 400 });
    }
    expect(server.requests).toHaveLength(0);
  });

  it("says a bad key was turned down, though Fund Momentum answers 200", async () => {
    server = serverOf({ get_usage: () => refused("invalid_key") });
    expect(await join()).toMatchObject({ ok: false, error: "token_refused", message: tokenRefusedMessage("Fund Momentum", "connecting", false) });
  });
});

describe("searching Fund Momentum", () => {
  beforeEach(async () => {
    expect((await join()).ok).toBe(true);
    server.requests.length = 0;
  });

  it("sends the filters picked, with the country in full, and gives each fund in plain words", async () => {
    const r = await search({ stage: "seed", sector: "fintech", country: "DE", closedSince: "2026-06-01" });
    expect(toolCalls(server.requests)).toEqual([
      { name: "get_usage", args: {} },
      { name: "search_funds", args: { limit: 10, stage: "seed", industry: "fintech", country: "Germany", closed_since: "2026-06-01" } },
    ]);
    expect(r).toEqual({
      ok: true,
      status: 200,
      value: {
        tool: { connectionId: ID, connectorId: "fund-momentum", name: "Fund Momentum" },
        firms: [
          {
            name: "Bramble Point Capital",
            website: "https://www.bramblepoint.example/",
            domain: "bramblepoint.example",
            country: "Germany",
            stages: ["Seed", "Series A"],
            sectors: ["Fintech", "SaaS"],
            size: "€60M",
            sizeKind: "Raised",
            lastClose: "2026-11-11",
            closeKind: "First close",
            profile: "https://fundmomentum.vc/funds/bramble-point-capital",
          },
        ],
        unnamed: 0,
        matched: 1,
        more: false,
        usage: { used: 3, limit: 300, left: 297, resetsOn: "2027-01-01" },
      },
    });
  });

  it("sends a region as Fund Momentum names it, and says when more match than one search gives", async () => {
    server = serverOf({ search_funds: () => found([fund(), fund({ name: "Tarn Street Ventures", fundSizeKind: "unknown", lastCloseDate: null, lastCloseType: null })], { matched: 35, truncated: true }) });
    const r = await search({ region: "DACH" });
    expect(toolCalls(server.requests).at(-1)).toEqual({ name: "search_funds", args: { limit: 10, region: "DACH" } });
    expect(r).toMatchObject({ ok: true, value: { matched: 35, more: true, firms: [{}, { name: "Tarn Street Ventures", size: "€60M", sizeKind: null, lastClose: null, closeKind: null }] } });
  });

  it("never searches once this month's are used up, and says the day they start again", async () => {
    server = serverOf({ get_usage: () => usage(300) });
    expect(await search({ stage: "seed" })).toMatchObject({ ok: false, error: "quota_used", message: quotaUsedMessage("Fund Momentum", "2027-01-01") });
    expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["get_usage"]);
  });

  it.each([
    ["in the answer", () => refused("pull_quota_exceeded")],
    ["in a JSON-RPC error", () => rpcError(-32_000, { error_reason: "anon_quota_exceeded" })],
  ])("reads used up reads said %s of a search, and the key stays well", async (_where, answer) => {
    server = serverOf({ search_funds: answer as () => FakeToolAnswer });
    expect(await search({ stage: "seed" })).toMatchObject({ ok: false, error: "quota_used" });
    expect((await forTenant(A, db).dataConnections.getById(ID))!.health.state).toBe("ok");
  });

  it("never searches with a key that has become an agent key, and the connection says why", async () => {
    server = serverOf({ get_usage: () => usage(0, "agent") });
    expect(await search({ stage: "seed" })).toMatchObject({ ok: false, error: "key_kind_refused" });
    expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["get_usage"]);
    expect(await check(A, admin, ID, deps())).toMatchObject({
      ok: true,
      value: { check: { ok: false, code: "key_kind_refused", message: mcpMethod(manifest)!.verify.keyKind!.words }, connection: { health: { state: "broken" } } },
    });
  });

  it("keeps to the brand that connected it", async () => {
    expect(await search({ stage: "seed" }, admin, B)).toMatchObject({ ok: false, status: 404 });
    expect(server.requests).toHaveLength(0);
  });

  it("tells Vizzy it finds investors and has no numbers, and its generic reads never call it", async () => {
    expect((await setGrants(A, admin, ID, { grants: [{ to: "agent:vizzy", can: "read" }] }, deps())).ok).toBe(true);
    const listed = await agentConnections(A, vizzy, { db, now: NOW });
    expect(listed.body.connections).toEqual([expect.objectContaining({ connector: "Fund Momentum", gives: "firms", canRead: false, cannotReadBecause: null, note: FIRMS_NOT_NUMBERS, streams: [] })]);
    // The same for a member: no admin can give them numbers it doesn't have.
    for (const forRole of ["admin", "member"] as const) {
      expect(await agentLiveRead(A, { ...vizzy, forRole }, { connectionId: ID, stream: "funds", period: "last_7_days" }, deps())).toEqual({ status: 400, body: { error: "no_numbers", message: FIRMS_NOT_NUMBERS } });
    }
    expect(server.requests).toHaveLength(0);
    // For an admin, Vizzy may search it.
    expect(await search({ stage: "seed" }, vizzy)).toMatchObject({ ok: true });
  });

  it("tells Vizzy when it is paused, or turned off here, though none of its streams is offered then", async () => {
    await setGrants(A, admin, ID, { grants: [{ to: "agent:vizzy", can: "read" }] }, deps());
    const one = async () => (await agentConnections(A, vizzy, { db, now: NOW })).body.connections;
    await setPaused(A, admin, ID, true, deps());
    expect(await one()).toEqual([expect.objectContaining({ gives: "firms", canRead: false, cannotReadBecause: CONNECTOR_ERRORS.paused })]);
    await setPaused(A, admin, ID, false, deps());
    for (const off of ["CONNECTOR_INVESTORS_ENABLED", "CONNECTOR_FUND_MOMENTUM_ENABLED"]) {
      vi.stubEnv(off, "false");
      expect(await one(), off).toEqual([expect.objectContaining({ connector: "Fund Momentum", gives: "firms", canRead: false, cannotReadBecause: "This connector is turned off in this copy of YouGrow.", streams: [] })]);
      vi.stubEnv(off, "true");
    }
  });

  it("shows in Review with its own words when its key stops working or it stays paused, never about numbers", async () => {
    const conn = (await forTenant(A, db).dataConnections.getById(ID))!;
    expect(dataSourceItem(conn, NOW)).toBeNull();
    const broken = { ...conn, health: { ...conn.health, state: "broken" as const, lastErrorCode: "token_refused" as const, since: "2026-12-20T09:00:00.000Z" } };
    expect(dataSourceItem(broken, NOW)).toMatchObject({ title: "Fund Momentum needs you", detail: "Its key stopped working on 20 Dec, so no one can find investors with it. Reconnect it with a new key.", action: "Fix" });
    expect(dataSourceItem({ ...conn, pausedAt: "2026-12-20T09:00:00.000Z" }, NOW)).toBeNull();
    expect(dataSourceItem({ ...conn, pausedAt: "2026-12-10T09:00:00.000Z" }, NOW)).toMatchObject({ title: "Fund Momentum is paused", detail: "Paused since 10 Dec, so no one can find investors with it. Resume it, or disconnect it if you no longer need it.", action: "Open" });
  });

  it("has words of its own for a kind of key and used up reads, and the closed list has them too", () => {
    expect(CONNECTOR_ERRORS.quota_used).toContain("start again by themselves");
    expect(CONNECTOR_ERRORS.key_kind_refused).toContain("normal API key");
  });
});
