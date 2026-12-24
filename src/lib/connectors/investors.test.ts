import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FindQuery } from "./handlers/types";
import type { ConnectorActor } from "./grants";
import { checkInvestorFilters, findInvestors } from "./investors";
import { firmsStreamOf, parseManifest } from "./manifest";
import { countryName, mcpFind, webAddress } from "./mcp/find";
import { FIRMS_ERRORS, FIRMS_GRANTS_MESSAGE } from "./messages";
import { check, connect, disconnect, readLiveFor, setGrants, setPaused, viewOf, type ServiceDeps } from "./service";
import { fakeMcpServer, rpcError, testFirmsManifest, toolCalls, withMeta } from "./testing/mcpServer";

/**
 * Finding investors through a connected tool (ADR-0051), against a made-up MCP server: nothing
 * reaches the network, and every firm, brand and number is invented.
 */

const funds = vi.hoisted(() => ({ on: true }));
vi.mock("./registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("./registry")>();
  const { parseManifest: parse } = await import("./manifest");
  const { testFirmsManifest: made } = await import("./testing/mcpServer");
  const m = parse(made);
  return {
    ...real,
    getConnector: (id: string) => (id === m.id ? (funds.on ? m : null) : real.getConnector(id)),
    knownConnector: (id: string) => (id === m.id ? m : real.knownConnector(id)),
  };
});

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { ...A, tenantId: "ten_b" };
const admin: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const member: ConnectorActor = { kind: "human", uid: "usr_member", role: "member" };
const vizzy = (forRole: "admin" | "member"): ConnectorActor => ({ kind: "agent", agent: "vizzy", forRole });
const NOW = new Date("2026-12-24T10:00:00.000Z");
const KEY = "made_up_key_0000000000";
const ID = "dcn_aaaaaaaaaaaaaaaaaaaa";
const manifest = parseManifest(testFirmsManifest);
const find = firmsStreamOf(manifest)!.find;

const reads = (used: number, cap: number | null = 300) => ({ used, cap, left: cap === null ? null : cap - used, resets: "2027-01-01T00:00:00.000Z" });
const plan = (used = 2, kind = "basic") => ({ plan: { kind }, reads: reads(used) });
const row = (over: Record<string, unknown> = {}) => ({
  title: "Harbour Table Ventures",
  site: "https://www.harbourtable.example/about",
  base: "Denmark",
  rounds: ["pre_seed", "seed"],
  themes: ["food_tech", "rural_life"],
  size: { text: "€40M", kind: "raised" },
  close: { day: "2026-10-02", kind: "first" },
  page: "https://mcp.example.test/funds/harbour-table",
  ...over,
});
type Tools = Parameters<typeof fakeMcpServer>[0]["tools"];
const serverOf = (tools: Partial<Tools> = {}) =>
  fakeMcpServer({ tools: { my_plan: () => plan(), find_funds: () => withMeta({ funds: [row()], total: 1, cut: false }, { reads: reads(3) }), ...tools } as Tools });

let db: FakeFirestore;
let server: ReturnType<typeof fakeMcpServer>;
const deps = (over: Partial<ServiceDeps> = {}): ServiceDeps => ({ db, transport: server.transport, limit: async () => false, log: () => {}, now: NOW, newId: () => ID, ...over });
const load = async (ctx = A) => forTenant(ctx, db).dataConnections.getById(ID);
const connected = async () => {
  const r = await connect(A, admin, "acme-funds", { fields: { apiKey: KEY } }, deps());
  expect(r).toMatchObject({ ok: true, status: 201 });
  server.requests.length = 0;
};
const search = (filters: unknown = {}, actor: ConnectorActor = admin, ctx = A) => findInvestors(ctx, actor, ID, filters, deps());

beforeEach(() => {
  funds.on = true;
  db = new FakeFirestore();
  server = serverOf();
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
  vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

const connection = { id: ID, tenantId: "ten_a", pausedAt: null, health: { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null } };
const ask = (query: Partial<FindQuery> = {}, m = manifest) => mcpFind({ manifest: m, connection, account: m.id, token: KEY, query: { limit: 10, ...query } }, { transport: server.transport, limit: async () => false, log: () => {}, now: NOW });

describe("mcp.find", () => {
  it("reads the plan first, then searches with the filters in the tool's own words, and nothing else", async () => {
    await ask({ stage: "seed", sector: "food_tech", country: "DK", closedSince: "2026-06-01" });
    expect(toolCalls(server.requests)).toEqual([
      { name: "my_plan", args: {} },
      { name: "find_funds", args: { query: { kind: "venture", take: 10, round: "seed", theme: "food_tech", country: "Denmark", closedAfter: "2026-06-01" } } },
    ]);
  });

  it("gives each firm in the manifest's words, with the reads used after the search", async () => {
    expect(await ask()).toEqual({
      ok: true,
      firms: [
        {
          name: "Harbour Table Ventures",
          website: "https://www.harbourtable.example/about",
          country: "Denmark",
          stages: ["Pre-seed", "Seed"],
          // One the manifest doesn't list keeps the tool's own word, spaced out.
          sectors: ["Food technology", "rural life"],
          size: "€40M",
          sizeKind: "Raised",
          lastClose: "2026-10-02",
          closeKind: "First close",
          profile: "https://mcp.example.test/funds/harbour-table",
        },
      ],
      unnamed: 0,
      matched: 1,
      more: false,
      usage: { used: 3, limit: 300, left: 297, resetsOn: "2027-01-01" },
    });
  });

  it("counts one more read itself when the search doesn't say", async () => {
    server = serverOf({ find_funds: () => ({ funds: [row()], total: 1, cut: false }) });
    expect(await ask()).toMatchObject({ ok: true, usage: { used: 3, limit: 300, left: 297, resetsOn: "2027-01-01" } });
  });

  it("keeps what is there of a row with things missing, and leaves out one with no name", async () => {
    server = serverOf({ find_funds: () => ({ funds: [{ title: "  Quiet   Oak Capital " }, row({ title: "" }), row({ title: null, site: "https://nameless.example" })], total: 3 }) });
    expect(await ask()).toMatchObject({
      ok: true,
      firms: [{ name: "Quiet Oak Capital", website: null, country: null, stages: [], sectors: [], size: null, sizeKind: null, lastClose: null, closeKind: null, profile: null }],
      unnamed: 2,
      matched: 3,
    });
  });

  it("never passes on an address that isn't a site, a profile off the tool's own hosts, or a day that isn't one", async () => {
    server = serverOf({
      find_funds: () => ({
        funds: [
          row({ site: "javascript:alert(1)", page: "https://elsewhere.example/funds/x", close: { day: "2026-02-31", kind: "first" }, size: { text: "About €40M", kind: "guess" } }),
          row({ site: "harbourtable.example", page: "http://mcp.example.test/funds/x", close: { day: "2026-10-02T09:00:00Z", kind: "rumour" } }),
        ],
        total: 2,
      }),
    });
    const r = await ask();
    expect(r).toMatchObject({
      ok: true,
      firms: [
        { website: null, profile: null, lastClose: null, closeKind: null, size: "About €40M", sizeKind: null },
        { website: "https://harbourtable.example/", profile: null, lastClose: "2026-10-02", closeKind: null },
      ],
    });
    for (const bad of ["http://user:pass@site.example", "https://site.example:8443", "localhost", "10.0.0.1", "ftp://site.example", "two words.example", "", null, 7, ["https://a.example"]]) expect(webAddress(bad), String(bad)).toBeNull();
  });

  it("takes out characters nobody sees, and leaves an address too long to keep whole empty", async () => {
    const long = `https://harbourtable.example/${"a".repeat(600)}`;
    server = serverOf({ find_funds: () => ({ funds: [row({ title: "Harbour\u200B Table\u202E Ventures", base: "Den\u200Bmark", site: long })], total: 1 }) });
    expect(await ask()).toMatchObject({ ok: true, firms: [{ name: "Harbour Table Ventures", country: "Denmark", website: null }] });
  });

  it("says more match than one search gives, and never gives more than the most asked for", async () => {
    server = serverOf({ find_funds: () => ({ funds: Array.from({ length: 14 }, (_, i) => row({ title: `Made Up Fund ${i}` })), total: 35, cut: true }) });
    const r = await ask({ limit: 50 });
    expect(r).toMatchObject({ ok: true, matched: 35, more: true });
    expect(r.ok && r.firms).toHaveLength(10);
    expect(toolCalls(server.requests)[1]!.args).toMatchObject({ query: { take: 10 } });
  });

  it("tells no firms match from an answer it can't read", async () => {
    server = serverOf({ find_funds: () => ({ funds: [], total: 0, cut: false }) });
    expect(await ask()).toMatchObject({ ok: true, firms: [], matched: 0, more: false });
    for (const answer of [{ results: [row()] }, { funds: "none" }, { funds: [{ label: "Renamed Field Capital" }] }]) {
      server = serverOf({ find_funds: () => answer });
      expect(await ask()).toMatchObject({ ok: false, code: "bad_response" });
    }
  });

  it("never sends a search once the plan's reads are used up, and says when they start again", async () => {
    server = serverOf({ my_plan: () => plan(300) });
    expect(await ask()).toEqual({ ok: false, code: "quota_used", retryAfterSec: null, resetsOn: "2027-01-01" });
    expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["my_plan"]);
    // A plan with no limit is never used up.
    server = serverOf({ my_plan: () => ({ plan: { kind: "plus" }, reads: reads(9000, null) }) });
    expect(await ask()).toMatchObject({ ok: true });
    // And one the tool itself turns down on the way says the same.
    server = serverOf({ find_funds: () => rpcError(-32001, { why: "reads_used_up" }) });
    expect(await ask()).toMatchObject({ ok: false, code: "quota_used", resetsOn: "2027-01-01" });
  });

  it("never searches when the plan's answer holds none of its counts, since what is left can't be told", async () => {
    for (const answer of [{ plan: { kind: "basic" } }, { plan: { kind: "basic" }, reads: { used: "some" } }]) {
      server = serverOf({ my_plan: () => answer });
      expect(await ask()).toMatchObject({ ok: false, code: "bad_response" });
      expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["my_plan"]);
    }
  });

  it("never sends a search with a key that charges for each firm, or one it doesn't know", async () => {
    for (const [kind, code] of [["metered", "key_kind_refused"], ["trial", "key_kind_unknown"]] as const) {
      server = serverOf({ my_plan: () => plan(2, kind) });
      expect(await ask()).toMatchObject({ ok: false, code });
      expect(toolCalls(server.requests).map((c) => c.name)).toEqual(["my_plan"]);
    }
  });

  it("never sends a filter the tool doesn't take, or a value it doesn't list", async () => {
    const narrow = structuredClone(testFirmsManifest) as unknown as { produces: Array<{ find: { filters: Record<string, unknown> } }> };
    delete narrow.produces[0]!.find.filters.country;
    expect(await ask({ country: "DK" }, parseManifest(narrow))).toMatchObject({ ok: false, code: "query_refused" });
    expect(await ask({ stage: "series_z" })).toMatchObject({ ok: false, code: "query_refused" });
    expect(await ask({ country: "Denmark; and more" })).toMatchObject({ ok: false, code: "query_refused" });
    expect(server.requests).toHaveLength(0);
  });
});

describe("checkInvestorFilters", () => {
  const checked = (raw: unknown) => checkInvestorFilters("Acme Funds", find, raw, NOW);

  it("takes what the tool lists, asking for as many firms as one search gives", () => {
    expect(checked({})).toEqual({ ok: true, query: { limit: 10 } });
    expect(checked({ stage: "seed", region: "Nordics", closedSince: "2026-12-24" })).toEqual({ ok: true, query: { stage: "seed", region: "Nordics", closedSince: "2026-12-24", limit: 10 } });
  });

  it("says in plain words what to pick instead", () => {
    const { country: _gone, ...rest } = find.filters;
    const cases: Array<[unknown, string]> = [
      [{ stage: "series_z" }, "Pick a stage from the list."],
      [{ sector: "Food technology" }, "Pick a sector from the list."],
      [{ country: "Denmark" }, "Pick a country from the list."],
      [{ country: "ZZ" }, "Pick a country from the list."],
      [{ country: "DK", region: "Nordics" }, "Pick a country or a region, not both."],
      [{ closedSince: "2026-02-31" }, "Pick a day in the past for the latest close."],
      [{ closedSince: "2026-12-25" }, "Pick a day in the past for the latest close."],
    ];
    for (const [raw, message] of cases) expect(checked(raw), JSON.stringify(raw)).toEqual({ ok: false, error: "invalid_filters", message });
    expect(checkInvestorFilters("Acme Funds", { ...find, filters: rest }, { country: "DK" }, NOW)).toEqual({ ok: false, error: "invalid_filters", message: "Acme Funds can't search by country." });
    for (const raw of [null, [], "seed", { stage: 7 }, { cheque: "50k" }, { stage: "" }]) expect(checked(raw)).toEqual({ ok: false, error: "invalid_input" });
    for (const text of [...cases.map(([, m]) => m), FIRMS_GRANTS_MESSAGE]) expect([...dashesIn(text), ...aiTellsIn(text)], text).toEqual([]);
  });

  it("names a country in full from its code", () => {
    expect([countryName("GB"), countryName("US"), countryName("DE")]).toEqual(["United Kingdom", "United States", "Germany"]);
    // The plain name a directory would use, not the long form or the short signs.
    expect(["HK", "MO", "TR", "MM", "CD", "BA", "LC", "CI"].map(countryName)).toEqual(["Hong Kong", "Macao", "Turkey", "Myanmar", "Democratic Republic of the Congo", "Bosnia and Herzegovina", "Saint Lucia", "Côte d'Ivoire"]);
    // No country: a group of them, a test code, one no longer used, or not a code at all.
    for (const code of ["gb", "XX", "GBR", "", "EU", "EZ", "UN", "XA", "XB", "QO", "ZZ", "AN", "BU", "TP", "ZR", "UK"]) expect(countryName(code), code).toBeNull();
    const all = Array.from({ length: 26 * 26 }, (_, i) => countryName(String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)))).filter((n): n is string => n !== null);
    expect(all.length).toBeGreaterThan(240);
    expect(new Set(all).size).toBe(all.length);
    for (const name of all) expect(name).not.toMatch(/&|\bSt\.|SAR|Burma| - /);
  });
});

describe("findInvestors", () => {
  it("connects with a normal key without searching, and refuses one that costs money before anything is saved", async () => {
    server = serverOf({ my_plan: () => plan(0, "metered") });
    const no = await connect(A, admin, "acme-funds", { fields: { apiKey: KEY } }, deps());
    expect(no).toEqual({ ok: false, status: 409, error: "key_kind_refused", message: "This is a metered key, which charges for every fund. Create a basic key and paste that instead." });
    expect(await load()).toBeNull();
    server = serverOf();
    await connected();
    expect(await load()).toMatchObject({ connectorId: "acme-funds", status: "connected", grants: [] });
  });

  it("answers an admin with the firms, each with the domain Companies keeps, and names the tool", async () => {
    await connected();
    const r = await search({ stage: "seed" });
    expect(r).toMatchObject({
      ok: true,
      value: { tool: { connectionId: ID, connectorId: "acme-funds", name: "Acme Funds" }, firms: [{ name: "Harbour Table Ventures", domain: "harbourtable.example" }], matched: 1, more: false, unnamed: 0, usage: { used: 3, limit: 300 } },
    });
    // Nothing found is kept: the connection and its activity are all there is, with no firm or filter in either.
    const kept = JSON.stringify([db.dump("data_connections"), db.dump("data_connection_activity")]);
    expect(kept).not.toMatch(/Harbour|harbourtable|seed/);
    expect(db.dump("companies")).toEqual([]);
  });

  it("gives no domain for a firm whose only address is a profile page or a shared host, as many firms share it", async () => {
    await connected();
    const sites = ["https://www.linkedin.com/company/harbour-table", "https://harbourtable.notion.site/about", "https://x.com/harbourtable"];
    server = serverOf({ find_funds: () => ({ funds: sites.map((site, i) => row({ title: `Harbour Table ${i}`, site })), total: 3 }) });
    const r = await search();
    expect(r.ok && r.value.firms.map((f) => [f.website, f.domain])).toEqual(sites.map((s) => [s, null]));
  });

  it("says a search the tool wouldn't answer in words about searching, not about days", async () => {
    await connected();
    server = serverOf({ find_funds: () => rpcError(-32001, { why: "something_new" }) });
    expect(await search()).toMatchObject({ ok: false, error: "query_refused", message: FIRMS_ERRORS.query_refused });
    await disconnect(A, admin, ID, deps());
    expect(await search()).toMatchObject({ ok: false, error: "disconnected", message: FIRMS_ERRORS.disconnected });
    for (const text of Object.values(FIRMS_ERRORS)) expect([...dashesIn(text), ...aiTellsIn(text), ...(/\b(days?|numbers?)\b/.exec(text) ?? [])], text).toEqual([]);
  });

  it("is for admins, and for Vizzy working for one once an admin allows it", async () => {
    await connected();
    expect(await search({}, member)).toMatchObject({ ok: false, status: 403, error: "forbidden" });
    expect(await search({}, { kind: "job", job: "next_up" })).toMatchObject({ ok: false, status: 403 });
    expect(await search({}, vizzy("admin"))).toMatchObject({ ok: false, status: 404 });
    expect(await setGrants(A, admin, ID, { grants: [{ to: "members", can: "read" }, { to: "agent:vizzy", can: "read" }] }, deps())).toEqual({ ok: false, status: 400, error: "method_not_supported", message: FIRMS_GRANTS_MESSAGE });
    expect((await load())!.grants).toEqual([]);
    expect(server.requests).toHaveLength(0);
    expect(await setGrants(A, admin, ID, { grants: [{ to: "agent:vizzy", can: "read" }] }, deps())).toMatchObject({ ok: true });
    expect(await search({}, vizzy("admin"))).toMatchObject({ ok: true });
    expect(await search({}, vizzy("member"))).toMatchObject({ ok: false, status: 403 });
    // Vizzy's search is logged as a read, off the list people see.
    expect(db.dump("data_connection_activity").filter((a) => a.kind === "read")).toMatchObject([{ by: "agent:vizzy" }]);
  });

  it("never reaches another brand's connection", async () => {
    await connected();
    expect(await search({}, admin, B)).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(server.requests).toHaveLength(0);
  });

  it("asks nothing while the connection is paused, gone or turned off, or for filters that won't do", async () => {
    await connected();
    expect(await search({ stage: "series_z" })).toEqual({ ok: false, status: 400, error: "invalid_filters", message: "Pick a stage from the list." });
    await setPaused(A, admin, ID, true, deps());
    expect(await search()).toMatchObject({ ok: false, status: 409, error: "paused" });
    await setPaused(A, admin, ID, false, deps());
    funds.on = false;
    expect(await search()).toMatchObject({ ok: false, status: 404, error: "connector_off" });
    funds.on = true;
    await disconnect(A, admin, ID, deps());
    server.requests.length = 0;
    expect(await search()).toMatchObject({ ok: false, status: 409, error: "disconnected" });
    expect(server.requests).toHaveLength(0);
  });

  it("says a used up plan starts again by its day, and leaves the connection well", async () => {
    await connected();
    server = serverOf({ my_plan: () => plan(300) });
    expect(await search()).toEqual({ ok: false, status: 409, error: "quota_used", message: "You've used this month's reads at Acme Funds, so nothing was read. They start again on 1 Jan." });
    expect((await load())!.health).toMatchObject({ state: "ok", failures: 0 });
    // Check now still says it works: the key does.
    expect(await check(A, admin, ID, deps())).toMatchObject({ ok: true, value: { check: { ok: true } } });
  });

  it("keeps the connection's health: a refused key breaks it, a slow server is a failure, and a search that works clears it", async () => {
    await connected();
    server = serverOf({ my_plan: () => ({ isError: true, text: "Not JSON", meta: { why: "bad_key" } }) });
    expect(await search()).toMatchObject({ ok: false, status: 502, error: "token_refused" });
    expect((await load())!.health).toMatchObject({ state: "broken", lastErrorCode: "token_refused" });
    server = serverOf();
    expect(await search()).toMatchObject({ ok: true });
    expect((await load())!.health).toMatchObject({ state: "ok", failures: 0, lastErrorCode: null });
    const slow = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    expect(await findInvestors(A, admin, ID, {}, deps({ transport: async () => Promise.reject(slow) }))).toMatchObject({ ok: false, status: 502, error: "timeout" });
    expect((await load())!.health).toMatchObject({ state: "check", lastErrorCode: "timeout", failures: 1 });
    // YouGrow's own limit is no strike.
    expect(await findInvestors(A, admin, ID, {}, deps({ limit: async () => true }))).toMatchObject({ ok: false, status: 429, error: "busy" });
    expect((await load())!.health.failures).toBe(1);
  });

  it("is never read as numbers, and a connection of numbers never finds investors", async () => {
    await connected();
    expect(await readLiveFor(A, admin, ID, { stream: "funds", period: "last_7_days", by: "day", limit: 10 }, deps())).toMatchObject({ ok: false, status: 400 });
    expect(server.requests).toHaveLength(0);
    expect(viewOf((await load())!, admin, NOW)).toMatchObject({ gives: "firms", canReadLive: true, needsAccount: false });
    expect(viewOf((await load())!, member, NOW)).toMatchObject({ gives: "firms", canReadLive: false });
  });
});
