import { describe, expect, it } from "vitest";
import { ConnectorManifestSchema, parseManifest, type ConnectorManifestInput } from "../manifest";
import { dayEndInstant, dayStartInstant } from "../period";
import { fakeMcpServer, toolCalls } from "../testing/mcpServer";
import { mcpLive } from "./hooks";
import { callArgs, currencyCode, minorUnit, numberAt, valueAt } from "./result";

/**
 * The MCP engine reading a metrics style tool (ADR-0019): arguments that sit inside an object,
 * days given as instants, numbers sent as text inside a list, and money in minor units with its
 * currency, the row's own or the account's. A made-up vendor, server and numbers.
 */

const URL_ = "https://mcp.example.test/v1/mcp";
const metricBlock = (name: string, measure: string) => ({
  tool: "metrics",
  args: { intent: "run_metric", "params.name": name, "params.granularity": "day", "params.timezone": "UTC" },
  fill: { "params.starts_at": "fromTime", "params.ends_at": "toTime" } as const,
  rows: "result.data",
  keys: { day: "timestamp", currency: "results.0.currency" },
  measures: { [measure]: "results.0.value" },
  numbersAsText: true,
});
const stream = (name: string, measure: string, money: boolean) => ({
  stream: name,
  description: "Made-up numbers by day.",
  shape: "numbers" as const,
  keys: ["day", "currency"],
  measures: [measure],
  joins: { day: "day" as const },
  lagDays: 1,
  timeZone: "UTC",
  personal: false,
  liveBy: ["day" as const],
  mcp: { ...metricBlock(name, measure), ...(money ? { currency: "currency" as const, minorUnits: true } : {}) },
});

const acmePay = {
  schema: 1,
  id: "acme-pay",
  name: "Acme Pay",
  summary: "Made-up payments numbers from a made-up MCP server.",
  category: "shop",
  publisher: "yougrow",
  switch: "CONNECTOR_ACME_PAY_ENABLED",
  connect: [
    {
      method: "mcp",
      url: URL_,
      auth: { kind: "bearer", field: { key: "apiKey", label: "API key", secret: true, pattern: "^[A-Za-z0-9_]+$", minLength: 10, maxLength: 200 } },
      verify: { tool: "account", args: { op: "who" }, account: "id", label: "name", currency: "default_currency" },
      permissions: ["Metrics Read"],
      steps: ["Make a key that can only read, then paste it here."],
    },
  ],
  api: { hosts: ["mcp.example.test"], limits: { connection: { perMinute: 30, perHour: 300 }, brand: { perMinute: 30, perHour: 300 } }, timeoutMs: 10_000, maxBytes: 512 * 1024 },
  verify: { method: "POST", url: URL_, hook: "mcp.verify" },
  shares: [
    { what: "Daily totals", direction: "read", where: "Read live when you ask.", needs: ["Metrics Read"] },
    { what: "Anything else", direction: "never", where: "Nothing is ever written." },
  ],
  produces: [stream("mrr_daily", "mrr", true), stream("payments_daily", "monthlyRevenue", true), stream("subscribers_daily", "payingCustomers", false)],
  uses: ["vizzy.read", "signals.revenue"],
  hooks: { live: "mcp.live" },
  disconnect: "Disconnecting deletes the key YouGrow keeps.",
} satisfies ConnectorManifestInput;

const manifest = parseManifest(acmePay);
const KEY = "made_up_key_0000000000";
const NOW = new Date("2026-11-21T10:00:00.000Z");
const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const connection = { id: "dcn_aaaaaaaaaaaaaaaaaaaa", tenantId: "ten_a", pausedAt: null, health };
const depsOf = (transport: ReturnType<typeof fakeMcpServer>["transport"]) => ({ transport, limit: async () => false, log: () => {}, now: NOW });
const read = (server: ReturnType<typeof fakeMcpServer>, name: string, m = manifest) =>
  mcpLive({ manifest: m, connection, account: "acct_made_up", token: KEY, query: { stream: name, period: "last_7_days", by: "day", limit: 100 }, today: "2026-11-21" }, depsOf(server.transport));

/** A metrics answer as such a tool sends it: one row a day, the value as text inside a list. */
const series = (values: Array<[string, string | null, string | null]>) => ({
  tooltip: "Made-up words around the data.",
  result: { data: values.map(([day, value, currency]) => ({ timestamp: `${day}T00:00:00.000Z`, dimensions: {}, results: [{ name: "made.up", value, currency }] })), next_page_url: null },
});

describe("a metrics style MCP tool", () => {
  it("sends arguments inside their object, with the read's first and last moments as instants", async () => {
    const server = fakeMcpServer({ tools: { metrics: () => series([["2026-11-20", "100", "gbp"]]), account: () => ({ id: "acct_made_up", name: "Acme", default_currency: "gbp" }) } });
    expect((await read(server, "mrr_daily")).ok).toBe(true);
    expect(toolCalls(server.requests)).toEqual([
      { name: "metrics", args: { intent: "run_metric", params: { name: "mrr_daily", granularity: "day", timezone: "UTC", starts_at: "2026-11-14T00:00:00Z", ends_at: "2026-11-20T23:59:59Z" } } },
    ]);
  });

  it("reads numbers sent as text in a list, and money in minor units with the row's own currency", async () => {
    const server = fakeMcpServer({
      tools: {
        metrics: () =>
          series([
            ["2026-11-19", "1250000", "gbp"],
            ["2026-11-20", "1250050", "jpy"],
          ]),
      },
    });
    const r = await read(server, "mrr_daily");
    expect(r).toMatchObject({ ok: true, rows: [{ day: "2026-11-19", currency: "GBP", mrr: 12500 }, { day: "2026-11-20", currency: "JPY", mrr: 1250050 }] });
    // Every row named its currency, so the account was never asked.
    expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["metrics"]);
  });

  it("gives a row that names no currency the account's own, read once in the same session", async () => {
    const server = fakeMcpServer({
      tools: {
        metrics: () =>
          series([
            ["2026-11-19", "4500", null],
            ["2026-11-20", "0", null],
          ]),
        account: () => ({ id: "acct_made_up", name: "Acme", default_currency: "usd" }),
      },
    });
    const r = await read(server, "payments_daily");
    expect(r).toMatchObject({ ok: true, rows: [{ day: "2026-11-19", currency: "USD", monthlyRevenue: 45 }, { day: "2026-11-20", currency: "USD", monthlyRevenue: 0 }] });
    expect(toolCalls(server.requests)).toEqual([
      { name: "metrics", args: expect.objectContaining({ intent: "run_metric" }) },
      { name: "account", args: { op: "who" } },
    ]);
  });

  it("gives a code nobody knows no number, never the account's currency in its place", async () => {
    const server = fakeMcpServer({ tools: { metrics: () => series([["2026-11-20", "4500", "zzz"]]), account: () => ({ id: "acct_made_up", name: "Acme", default_currency: "usd" }) } });
    expect(await read(server, "payments_daily")).toMatchObject({ ok: true, rows: [{ day: "2026-11-20", currency: null, monthlyRevenue: null }] });
    // The row named a currency, so the account was never asked.
    expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["metrics"]);
  });

  it("never guesses: money with no currency anywhere is no number, and a count needs none", async () => {
    const noCurrency = fakeMcpServer({ tools: { metrics: () => series([["2026-11-20", "4500", null]]), account: () => ({ id: "acct_made_up", name: "Acme" }) } });
    expect(await read(noCurrency, "payments_daily")).toMatchObject({ ok: true, rows: [{ day: "2026-11-20", currency: null, monthlyRevenue: null }] });
    const counts = fakeMcpServer({ tools: { metrics: () => series([["2026-11-20", "7", null]]) } });
    expect(await read(counts, "subscribers_daily")).toMatchObject({ ok: true, rows: [{ day: "2026-11-20", currency: null, payingCustomers: 7 }] });
    expect(toolCalls(counts.requests).map((c) => c.name)).toEqual(["metrics"]);
  });

  it("tells an account that names no currency from one that couldn't be asked", async () => {
    const account = (answer: unknown) => fakeMcpServer({ tools: { metrics: () => series([["2026-11-20", "4500", null]]), account: () => answer } });
    const none = await read(account({ id: "acct_made_up", name: "Acme" }), "payments_daily");
    expect(none).toMatchObject({ ok: true, unpriced: true });
    expect(none).not.toHaveProperty("currencyFailed");
    // The amounts have no figure either way, with the same note: only a reader that would ask again later needs to know.
    const refused = await read(account({ isError: true, text: "made-up refusal" }), "payments_daily");
    expect(refused).toMatchObject({ ok: true, unpriced: true, currencyFailed: "query_refused", rows: [{ day: "2026-11-20", currency: null, monthlyRevenue: null }] });
    expect(refused.ok && none.ok && refused.notes).toEqual(none.ok && none.notes);
    // Nothing was left out when every row named its own.
    const own = fakeMcpServer({ tools: { metrics: () => series([["2026-11-20", "4500", "gbp"]]), account: () => ({ isError: true, text: "made-up refusal" }) } });
    expect(await read(own, "payments_daily")).not.toHaveProperty("currencyFailed");
    // Nor when the only row that didn't had no amount: the account was asked for nothing.
    const empty = fakeMcpServer({ tools: { metrics: () => series([["2026-11-19", "4500", "gbp"], ["2026-11-20", null, null]]), account: () => ({ isError: true, text: "made-up refusal" }) } });
    const said = await read(empty, "payments_daily");
    expect(said).toMatchObject({ ok: true, rows: [{ day: "2026-11-19", currency: "GBP", monthlyRevenue: 45 }, { day: "2026-11-20", monthlyRevenue: null }] });
    expect(toolCalls(empty.requests).map((c) => c.name)).toEqual(["metrics", "account"]);
    for (const key of ["unpriced", "currencyFailed"]) expect(said).not.toHaveProperty(key);
  });

  it("reads only plain decimals as numbers, and only when the stream says its tool sends text", () => {
    for (const ok of ["0", "1250000", "-12", "3.5", " 42 "]) expect(numberAt(ok, true), ok).not.toBeNull();
    for (const bad of ["1,250", "12%", "1e5", "£4", "", "0x10", "1.2.3"]) expect(numberAt(bad, true), bad).toBeNull();
    expect(numberAt("1250000")).toBeNull();
  });
});

describe("the pieces", () => {
  it("follows a place in a list, and nothing past its end", () => {
    const row = { results: [{ value: "5", currency: "gbp" }] };
    expect(valueAt(row, "results.0.value")).toBe("5");
    expect(valueAt(row, "results.1.value")).toBeUndefined();
    expect(valueAt(row, "results.value")).toBeUndefined();
  });

  it("places a dotted argument inside its object, filled ones after the fixed", () => {
    expect(callArgs({ args: { intent: "x", "params.name": "made.up", "params.tags": ["a"] }, fill: { "params.starts_at": "fromTime" } }, { fromTime: "2026-11-14T00:00:00Z" })).toEqual({
      intent: "x",
      params: { name: "made.up", tags: ["a"], starts_at: "2026-11-14T00:00:00Z" },
    });
  });

  it("knows a currency by its ISO code, and its minor unit from ISO 4217", () => {
    expect(currencyCode("gbp")).toBe("GBP");
    for (const bad of ["ZZZ", "pounds", "", null, 826]) expect(currencyCode(bad), String(bad)).toBeNull();
    expect([minorUnit("GBP"), minorUnit("JPY"), minorUnit("KWD"), minorUnit("HUF")]).toEqual([100, 1, 1000, 100]);
    // A tool's own decimal places win where they differ from ISO 4217.
    expect([minorUnit("ISK"), minorUnit("ISK", { ISK: 2 }), minorUnit("GBP", { ISK: 2 })]).toEqual([1, 100, 100]);
  });

  it("gives a day's first and last moments in its own zone, across a clock change", () => {
    expect([dayStartInstant("2026-11-14", "UTC"), dayEndInstant("2026-11-20", "UTC")]).toEqual(["2026-11-14T00:00:00Z", "2026-11-20T23:59:59Z"]);
    expect([dayStartInstant("2026-11-20", "America/Los_Angeles"), dayEndInstant("2026-11-20", "America/Los_Angeles")]).toEqual(["2026-11-20T08:00:00Z", "2026-11-21T07:59:59Z"]);
    // Clocks go forward in London at 01:00 on 29 March 2026: the day is 23 hours long.
    expect([dayStartInstant("2026-03-29", "Europe/London"), dayEndInstant("2026-03-29", "Europe/London")]).toEqual(["2026-03-29T00:00:00Z", "2026-03-29T22:59:59Z"]);
    // In Santiago clocks go from midnight to 01:00 on 6 September 2026, so the day starts at 01:00, and the day before ends just before it.
    expect([dayEndInstant("2026-09-05", "America/Santiago"), dayStartInstant("2026-09-06", "America/Santiago")]).toEqual(["2026-09-06T03:59:59Z", "2026-09-06T04:00:00Z"]);
    // A zone a quarter hour off the hour.
    expect(dayStartInstant("2026-11-20", "Asia/Kathmandu")).toBe("2026-11-19T18:15:00Z");
  });
});

describe("the manifest schema", () => {
  const withStream = (over: Record<string, unknown>, mcp: Record<string, unknown> = {}) => ({
    ...acmePay,
    produces: [{ ...stream("payments_daily", "monthlyRevenue", true), ...over, mcp: { ...stream("payments_daily", "monthlyRevenue", true).mcp, ...mcp } }],
  });
  const issues = (m: unknown) => {
    const r = ConnectorManifestSchema.safeParse(m);
    return r.success ? [] : r.error.issues.map((i) => i.message);
  };

  it("takes the metrics connector as written", () => {
    expect(issues(acmePay)).toEqual([]);
  });

  it("refuses money with no currency key, minor units with nothing to count them in, and money kept to add up", () => {
    const noCurrency = withStream({}, { currency: undefined, minorUnits: undefined });
    expect(issues(noCurrency)).toContain("a stream with money names the key its currency is in (mcp.currency, or a key named currency)");
    expect(issues(withStream({}, { currency: undefined }))).toContain("minorUnits needs the currency key, to know each amount's minor unit");
    // Features read a row's currency by the name currency, so a stream's currency key is always called that.
    expect(issues(withStream({}, { currency: "day2" })).length).toBeGreaterThan(0);
    expect(issues(withStream({ keys: ["day"] }, { keys: { day: "timestamp" } }))).toContain("mcp.currency must be one of the stream's keys");
    expect(issues(withStream({}, { minorUnits: undefined, currencyDigits: { ISK: 2 } }))).toContain("currencyDigits is for amounts in minor units");
    const kept = withStream({ collect: { by: ["day"], rowsPerDay: 1, keepDays: 30, where: "Kept 30 days.", lag: "A day later." } });
    expect(issues(kept)).toContain("a stream with money is read live only");
  });

  it("refuses an argument name that would reach a shared prototype, and never places one", () => {
    for (const name of ["__proto__.polluted", "params.constructor", "prototype"]) expect(issues(withStream({}, { args: { intent: "x", [name]: "y" } })).length, name).toBeGreaterThan(0);
    callArgs({ args: { "__proto__.polluted": "yes" } }, {});
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses an argument that is both a value and holds another, and a path that starts with a place", () => {
    expect(issues(withStream({}, { args: { intent: "x", params: "y", "params.name": "z" } }))).toContain("an argument is both a value and holds another (params and params.name)");
    expect(issues(withStream({}, { args: { intent: "x", params: "y" } }))).toContain("an argument is both a value and holds another (params and params.name)");
    expect(issues(withStream({}, { rows: "0.data" })).length).toBeGreaterThan(0);
  });
});
