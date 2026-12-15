import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { MEANINGS } from "@/lib/metrics/meanings";
import { agentConnections, agentLiveRead } from "../agentApi";
import { readByUse } from "../byUse";
import type { ConnectorActor } from "../grants";
import type { PeopleIn } from "../handlers/types";
import { checkLiveRequest } from "../live";
import { mcpMethod, parseManifest, type ConnectorManifest, type ConnectorManifestInput } from "../manifest";
import { PEOPLE_UNAVAILABLE, planRefusedMessage } from "../messages";
import { detailNote, listedNowNote, asTheyStandNote, mcpLive, mcpVerify, stoppedEarlyNote } from "../mcp/hooks";
import { unmatchedNote, unnamedNote } from "../people";
import { getConnector, readyMethods } from "../registry";
import { connectorHelp } from "../helpText";
import { check, connect, listingOf, readLiveFor, setGrants } from "../service";
import { fakeMcpServer, toolCalls, type FakeToolAnswer } from "../testing/mcpServer";
import { PLANNING } from "../testing/signals";
import { papermarkManifest } from "./papermark";

/**
 * Papermark, a data only connector (ADR-0019), against a made-up MCP server that answers the way
 * Papermark's documents it: lists as { data, next_cursor }, a link's analytics as one object, and a
 * refusal as Papermark's error envelope, { error: { code, message } }. Nothing reaches Papermark;
 * every team, link, person and number is invented, and the people are at example.test.
 */

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { tenantId: "ten_b", region: "us", source: "idtoken", userId: "usr_b", role: "admin" };
const admin: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const vizzy: ConnectorActor = { kind: "agent", agent: "vizzy", forRole: "admin" };
const KEY = "pm_live_madeup0000000000000000";
const ID = "dcn_pppppppppppppppppppp";
const NOW = new Date("2026-12-15T10:00:00.000Z");
const manifest = parseManifest(papermarkManifest);
type Args = Record<string, unknown>;

/** The write tools Papermark's server lists beside the reads, which YouGrow never calls. */
const WRITE_TOOLS = ["create_link", "update_link", "delete_link", "upload_document", "reply_to_dataroom_conversation", "attach_dataroom_document"];
const OTHER_READS = ["list_documents", "list_datarooms", "list_visitors", "get_link", "get_document_analytics"];

/** Papermark's error envelope, as its tools send it back. */
const envelope = (code: string, message = "Made-up words from the server, never kept."): FakeToolAnswer => ({ isError: true, text: JSON.stringify({ error: { code, message, doc_url: `https://www.papermark.com/docs/api/errors#${code}` } }) });

/** A share link, as list_links gives it: six document links and one data room link. */
const link = (i: number) => ({
  id: `lnk_${i}`,
  object: "link",
  name: `Made-up deck ${i}`,
  target_type: i === 6 ? "dataroom" : "document",
  audience_type: "general",
  document_id: i === 6 ? null : `doc_${i}`,
  dataroom_id: i === 6 ? "dr_1" : null,
  url: `https://papermark.com/view/lnk_${i}`,
  domain: null,
  slug: null,
  email_protected: true,
  allow_list: ["@example.test"],
  created: "2026-11-01T09:00:00.000Z",
});
const LINKS = Array.from({ length: 7 }, (_, i) => link(i));

/** A view, as list_link_views gives it, newest first. */
const view = (id: string, email: string | null, at: string) => ({
  id,
  object: "view",
  link_id: "lnk_1",
  document_id: "doc_1",
  dataroom_id: null,
  viewer_email: email,
  view_type: "document",
  viewed_at: at,
  downloaded_at: null,
  download_type: null,
  custom_field_responses: [{ identifier: "fund", label: "Fund", response: "Made-up Fund LP" }],
});
const VIEWS = [
  view("view_5", "ada@example.test", "2026-12-14T09:00:00.000Z"),
  view("view_4", "ben@example.test", "2026-12-13T16:30:00.000Z"),
  view("view_3", "Ada@Example.test", "2026-12-10T08:15:00.000Z"),
  view("view_2", null, "2026-12-09T12:00:00.000Z"),
  view("view_1", "cy@example.test", "2026-12-02T18:45:00.000Z"),
];
const SECONDS: Record<string, number> = { view_5: 240, view_4: 61.5, view_3: 30, view_2: 12, view_1: 95 };

/** One page of a list, `size` rows at most, its cursor an opaque string. */
function page<T>(items: readonly T[], args: Args, size: number) {
  const start = typeof args.cursor === "string" ? Number(args.cursor.replace("c_", "")) : 0;
  const take = Math.min(Number(args.limit ?? 25), size);
  const data = items.slice(start, start + take);
  return { data, next_cursor: start + take < items.length ? `c_${start + take}` : null };
}

/** Papermark's tools, as its server lists them: the four reads answered, everything else refused. */
const tools = (over: Record<string, (args: Args) => FakeToolAnswer> = {}): Record<string, (args: Args) => FakeToolAnswer> => ({
  ...Object.fromEntries([...WRITE_TOOLS, ...OTHER_READS].map((t) => [t, () => envelope("forbidden")])),
  list_links: (args) => page(LINKS, args, 3),
  get_link_analytics: (args) =>
    args.link_id === "lnk_6"
      ? envelope("not_found", "Dataroom links have no link analytics.")
      : { link_id: args.link_id, total_views: 7, total_duration_seconds: 438.5, unique_viewers: 3, since: "1970-01-01T00:00:00.001Z", until: NOW.toISOString() },
  list_link_views: (args) => (args.link_id === "lnk_1" ? page(VIEWS, args, 2) : { data: [], next_cursor: null }),
  get_view_analytics: (args) => {
    const v = VIEWS.find((x) => x.id === args.view_id)!;
    return {
      view_id: v.id,
      document_id: v.document_id,
      viewer_email: v.viewer_email,
      viewed_at: v.viewed_at,
      page_durations: [{ page: 1, duration_seconds: 10 }],
      total_duration_seconds: SECONDS[v.id],
      location: { country: "GB", city: "Madeupton" },
      client: { browser: "Made-up Browser", os: "Made-up OS", device: "desktop" },
    };
  },
  ...over,
});

const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const hookInput = { manifest, connection: { id: ID, tenantId: "ten_a", pausedAt: null, health }, account: "papermark", token: KEY };
const engineDeps = (server: ReturnType<typeof fakeMcpServer>) => ({ transport: server.transport, limit: async () => false, log: () => {}, now: NOW });
/** Everyone a read names is one of the brand's people, unless a test says who is. */
const everyone: PeopleIn = async (values) => new Set(values);
const live = (server: ReturnType<typeof fakeMcpServer>, query: Args, people: PeopleIn | null = everyone) =>
  mcpLive({ ...hookInput, ...(people ? { people } : {}), query: { period: "last_28_days", limit: 100, ...query } as never, today: "2026-12-15" }, engineDeps(server));

/** Every tool a manifest names: its check, each stream's and each stream's detail call. */
function toolsOf(m: ConnectorManifest): string[] {
  const method = mcpMethod(m);
  return [...(method ? [method.verify.tool] : []), ...m.produces.flatMap((p) => (p.mcp ? [p.mcp.tool, ...(p.mcp.detail ? [p.mcp.detail.tool] : [])] : []))];
}
/** The tools among them that write, send or delete. */
const writes = (names: readonly string[]) => names.filter((t) => /^(?:create|update|delete|upload|reply)_/.test(t));

describe("the Papermark manifest", () => {
  it("is in beta until a real Papermark account has been tried, and its listing and help say so", () => {
    expect(manifest.beta).toBe("It was built from Papermark's own documentation and not yet tried with a real Papermark account.");
    expect(listingOf(manifest).beta).toBe(manifest.beta);
    expect(connectorHelp(manifest).beta).toBe(manifest.beta);
  });

  it("parses, and its server's host is one of its api hosts", () => {
    expect(manifest.id).toBe("papermark");
    const method = mcpMethod(manifest)!;
    expect(manifest.api.hosts).toContain(new URL(method.url).hostname);
    expect(method.url).toBe("https://mcp.papermark.com/mcp");
    expect(manifest.verify.url).toBe(method.url);
  });

  it("gives every number a meaning, claimed as Papermark's", () => {
    const measures = manifest.produces.flatMap((p) => p.measures);
    expect([...new Set(measures)].sort()).toEqual(["pmLinkViewers", "pmLinkViews", "pmViewSeconds"]);
    for (const k of measures) expect(MEANINGS[k as keyof typeof MEANINGS], k).toBeDefined();
  });

  it("calls only Papermark's read tools, and fails on any tool that creates, updates, deletes, uploads or replies", () => {
    expect(toolsOf(manifest)).toEqual(["list_links", "list_links", "get_link_analytics", "list_link_views", "get_view_analytics"]);
    expect(writes(toolsOf(manifest))).toEqual([]);
    for (const t of toolsOf(manifest)) expect(t).toMatch(/^(?:list|get)_/);
    // The guard catches a write wherever a manifest might name one.
    for (const bad of ["create_link", "update_link", "delete_document", "upload_document", "reply_to_dataroom_conversation"]) {
      const m = structuredClone(papermarkManifest) as ConnectorManifestInput & { produces: Array<{ mcp?: { tool: string } }> };
      m.produces[0]!.mcp!.tool = bad;
      expect(writes(toolsOf(parseManifest(m))), bad).toEqual([bad]);
    }
  });

  it("asks for a pm_live_ token made with the Read Only preset, and checks it with a read", () => {
    const method = mcpMethod(manifest)!;
    const pattern = new RegExp(method.auth.field.pattern);
    expect(pattern.test(KEY)).toBe(true);
    expect(pattern.test("pm_test_madeup0000000000")).toBe(false);
    expect(pattern.test("pm_live_ has space")).toBe(false);
    expect(method.steps).toEqual(["In Papermark, open Settings, then API Tokens. Make a token with the Read Only preset, then paste it here."]);
    expect(method.verify).toEqual({ tool: "list_links", args: { limit: 1 } });
    expect(manifest.disconnect).toBe("Delete the token in Papermark, under Settings, then API Tokens.");
  });

  it("stays under Papermark's 60 calls a minute, and holds its people line for personal data", () => {
    expect(manifest.api.limits.connection.perMinute).toBeLessThan(60);
    expect(manifest.api.limits.brand.perMinute).toBeLessThan(60);
    expect(manifest.shares.map((s) => [s.what, s.personal ?? false])).toEqual([
      ["Your Papermark links: their addresses, and which document or data room each one shares", false],
      ["How often each link was opened, by how many people and for how long", false],
      ["Who opened each link, when and for how long, matched to people already in this brand", true],
      ["Never creates, changes, shares or deletes anything in Papermark, and never emails your visitors", false],
    ]);
    expect(manifest.produces.filter((p) => p.personal).map((p) => p.stream)).toEqual(["link_views"]);
  });
});

describe("Papermark through the MCP engine", () => {
  it("checks every tool it reads is offered, then names the connection for the connector: Papermark names no team", async () => {
    const server = fakeMcpServer({ tools: tools() });
    expect(await mcpVerify({ ...hookInput, account: "" }, engineDeps(server))).toEqual({ ok: true, account: "papermark" });
    expect(toolCalls(server.requests)).toEqual([{ name: "list_links", args: { limit: 1 } }]);
  });

  it("refuses a server that no longer offers one of its tools", async () => {
    const t = tools();
    delete t.get_view_analytics;
    expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: t })))).toMatchObject({ ok: false, code: "tool_missing" });
  });

  it("lists every link through next_cursor, with nothing read about who made them", async () => {
    const server = fakeMcpServer({ tools: tools() });
    const r = await live(server, { stream: "links", by: "link" });
    expect(r).toMatchObject({ ok: true, more: false });
    if (!r.ok) return;
    expect(r.rows).toHaveLength(7);
    expect(r.rows[0]).toEqual({ link: "lnk_0", url: "https://papermark.com/view/lnk_0", target: "document", document: "doc_0", dataroom: null });
    expect(r.rows[6]).toMatchObject({ link: "lnk_6", target: "dataroom", document: null, dataroom: "dr_1" });
    expect(r.notes).toEqual([listedNowNote("Papermark")]);
    // Three pages of three, each after the first sent with the cursor the last one named.
    expect(toolCalls(server.requests)).toEqual([
      { name: "list_links", args: { limit: 100 } },
      { name: "list_links", args: { limit: 100, cursor: "c_3" } },
      { name: "list_links", args: { limit: 100, cursor: "c_6" } },
    ]);
    expect(JSON.stringify(r)).not.toContain("Made-up deck");
  });

  it("stops after 5 pages, saying so, and stops once it has the rows asked for", async () => {
    const many = Array.from({ length: 20 }, (_, i) => link(i % 6));
    const server = fakeMcpServer({ tools: tools({ list_links: (args) => page(many, args, 2) }) });
    const r = await live(server, { stream: "links", by: "link" });
    expect(r).toMatchObject({ ok: true, more: true });
    if (r.ok) expect(r.notes).toContain(stoppedEarlyNote("Papermark", 5));
    expect(toolCalls(server.requests)).toHaveLength(5);
    const enough = fakeMcpServer({ tools: tools({ list_links: (args) => page(many, args, 2) }) });
    const few = await live(enough, { stream: "links", by: "link", limit: 3 });
    expect(few).toMatchObject({ ok: true, more: true });
    if (few.ok) expect(few.notes).not.toContain(stoppedEarlyNote("Papermark", 5));
    expect(toolCalls(enough.requests)).toHaveLength(2);
  });

  it("lists past 100 links, 100 a page, up to 500 when asked for that many", async () => {
    const lots = Array.from({ length: 250 }, (_, i) => link(i));
    const server = fakeMcpServer({ tools: tools({ list_links: (args) => page(lots, args, 100) }) });
    const r = await live(server, { stream: "links", by: "link", limit: 500 });
    expect(r).toMatchObject({ ok: true, more: false });
    if (r.ok) expect(r.rows).toHaveLength(250);
    expect(toolCalls(server.requests).map((c) => c.args)).toEqual([{ limit: 100 }, { limit: 100, cursor: "c_100" }, { limit: 100, cursor: "c_200" }]);
    // A list in pages may ask for up to 500 rows; any other stream is cut to 100, and 501 is refused.
    expect(checkLiveRequest(manifest, { stream: "links", by: "link", period: "last_28_days", limit: 500 }, NOW)).toMatchObject({ ok: true, query: { limit: 500 } });
    expect(checkLiveRequest(manifest, { stream: "link_totals", by: "link", period: "last_28_days", id: "lnk_1", limit: 500 }, NOW)).toMatchObject({ ok: true, query: { limit: 100 } });
    expect(checkLiveRequest(manifest, { stream: "links", by: "link", period: "last_28_days", limit: 501 }, NOW)).toEqual({ ok: false, error: "invalid_input" });
  });

  it("stops, saying the list may go on, when a cursor comes back again or is too long to send whole", async () => {
    // A server that answers the first page whatever the cursor: its repeat is left out.
    const stuck = fakeMcpServer({ tools: tools({ list_links: () => ({ data: [link(0), link(1), link(2)], next_cursor: "c_3" }) }) });
    const again = await live(stuck, { stream: "links", by: "link" });
    expect(again).toMatchObject({ ok: true, more: true });
    if (again.ok) expect(again.rows.map((r) => r.link)).toEqual(["lnk_0", "lnk_1", "lnk_2"]);
    expect(toolCalls(stuck.requests)).toHaveLength(2);
    // A cursor past 1,000 characters is never cut and sent.
    const long = fakeMcpServer({ tools: tools({ list_links: () => ({ data: [link(0)], next_cursor: "c".repeat(1001) }) }) });
    expect(await live(long, { stream: "links", by: "link" })).toMatchObject({ ok: true, more: true });
    expect(toolCalls(long.requests)).toHaveLength(1);
  });

  it("reads one link's totals over its whole life, as they stand", async () => {
    const server = fakeMcpServer({ tools: tools() });
    const r = await live(server, { stream: "link_totals", by: "link", id: "lnk_1" });
    expect(r).toEqual({
      ok: true,
      rows: [{ link: "lnk_1", pmLinkViews: 7, pmLinkViewers: 3, pmViewSeconds: 438.5 }],
      notes: [asTheyStandNote("Papermark")],
      period: expect.any(Object),
      more: false,
    });
    expect(toolCalls(server.requests)).toEqual([{ name: "get_link_analytics", args: { since: 1, link_id: "lnk_1" } }]);
  });

  it("needs the link's id for a link's totals or views, and takes none for the list", () => {
    expect(checkLiveRequest(manifest, { stream: "link_totals", by: "link", period: "last_28_days" }, NOW)).toEqual({ ok: false, error: "id_needed" });
    expect(checkLiveRequest(manifest, { stream: "links", by: "link", period: "last_28_days", id: "lnk_1" }, NOW)).toEqual({ ok: false, error: "id_not_allowed" });
    expect(checkLiveRequest(manifest, { stream: "link_totals", by: "link", period: "last_28_days", id: "lnk 1" }, NOW)).toEqual({ ok: false, error: "invalid_input" });
    expect(checkLiveRequest(manifest, { stream: "link_totals", by: "day", period: "last_28_days", id: "lnk_1" }, NOW)).toEqual({ ok: false, error: "by_not_allowed" });
    expect(checkLiveRequest(manifest, { stream: "link_totals", by: "link", period: "last_28_days", id: "lnk_1" }, NOW)).toMatchObject({ ok: true, query: { id: "lnk_1" } });
  });

  it("lists one link's views page by page, newest first, timing each person's latest view only", async () => {
    const server = fakeMcpServer({ tools: tools() });
    const r = await live(server, { stream: "link_views", by: "person", id: "lnk_1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // The engine still has emails here: readLiveFor matches and drops them before anything leaves.
    expect(r.rows).toEqual([
      { view: "view_5", person: "ada@example.test", viewedAt: "2026-12-14T09:00:00.000Z", pmViewSeconds: 240 },
      { view: "view_4", person: "ben@example.test", viewedAt: "2026-12-13T16:30:00.000Z", pmViewSeconds: 61.5 },
      { view: "view_3", person: "ada@example.test", viewedAt: "2026-12-10T08:15:00.000Z", pmViewSeconds: null },
      { view: "view_2", person: null, viewedAt: "2026-12-09T12:00:00.000Z", pmViewSeconds: null },
      { view: "view_1", person: "cy@example.test", viewedAt: "2026-12-02T18:45:00.000Z", pmViewSeconds: 95 },
    ]);
    const calls = toolCalls(server.requests);
    expect(calls.filter((c) => c.name === "list_link_views")).toEqual([
      { name: "list_link_views", args: { link_id: "lnk_1", limit: 100 } },
      { name: "list_link_views", args: { link_id: "lnk_1", limit: 100, cursor: "c_2" } },
      { name: "list_link_views", args: { link_id: "lnk_1", limit: 100, cursor: "c_4" } },
    ]);
    // Ada's two views (her address written two ways) are one person's: only her latest is timed, and
    // a view that names nobody isn't timed at all.
    expect(calls.filter((c) => c.name === "get_view_analytics").map((c) => c.args.view_id)).toEqual(["view_5", "view_4", "view_1"]);
    expect(r.notes).toEqual([listedNowNote("Papermark"), detailNote("Papermark", 10, "person")]);
    expect(JSON.stringify(r)).not.toMatch(/Madeupton|Made-up Fund|Made-up Browser/);
  });

  it("times at most 10 people a read, saying the others have none", async () => {
    const crowd = Array.from({ length: 12 }, (_, i) => view(`view_c${i}`, `person${i}@example.test`, `2026-12-${String(14 - i).padStart(2, "0")}T09:00:00.000Z`));
    const server = fakeMcpServer({ tools: tools({ list_link_views: (args) => page(crowd, args, 100), get_view_analytics: (args) => ({ view_id: args.view_id, total_duration_seconds: 5 }) }) });
    const r = await live(server, { stream: "link_views", by: "person", id: "lnk_1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(toolCalls(server.requests).filter((c) => c.name === "get_view_analytics")).toHaveLength(10);
    expect(r.rows.filter((row) => row.pmViewSeconds === 5)).toHaveLength(10);
    expect(r.rows.slice(10).every((row) => row.pmViewSeconds === null)).toBe(true);
    expect(r.notes).toContain(detailNote("Papermark", 10, "person"));
  });

  it("times only the brand's own people, so no call is spent on anyone else, and none without knowing who they are", async () => {
    const crowd = Array.from({ length: 12 }, (_, i) => view(`view_c${i}`, `person${i}@example.test`, `2026-12-${String(14 - i).padStart(2, "0")}T09:00:00.000Z`));
    const answer = { tools: tools({ list_link_views: (args: Args) => page(crowd, args, 100), get_view_analytics: (args: Args) => ({ view_id: args.view_id, total_duration_seconds: 5 }) }) };
    // Ten newer outsiders, then the brand's one person: only that person is timed.
    const server = fakeMcpServer(answer);
    const asked: string[][] = [];
    const r = await live(server, { stream: "link_views", by: "person", id: "lnk_1" }, async (values) => {
      asked.push([...values]);
      return new Set(values.filter((v) => v === "person11@example.test"));
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(toolCalls(server.requests).filter((c) => c.name === "get_view_analytics").map((c) => c.args.view_id)).toEqual(["view_c11"]);
    expect(r.rows.find((row) => row.view === "view_c11")?.pmViewSeconds).toBe(5);
    expect(asked).toHaveLength(1);
    // Every named person was timed (each has one view): no note says otherwise.
    expect(r.notes).not.toContain(detailNote("Papermark", 10, "person"));
    // Not told who is in the brand: nobody is timed.
    const blind = fakeMcpServer(answer);
    await live(blind, { stream: "link_views", by: "person", id: "lnk_1" }, null);
    expect(toolCalls(blind.requests).some((c) => c.name === "get_view_analytics")).toBe(false);
    // The lookup failing times nobody, with a note saying some rows have no numbers.
    const failing = fakeMcpServer(answer);
    const r2 = await live(failing, { stream: "link_views", by: "person", id: "lnk_1" }, () => Promise.reject(new Error("UNAVAILABLE")));
    expect(toolCalls(failing.requests).some((c) => c.name === "get_view_analytics")).toBe(false);
    expect(r2.ok && r2.notes.some((n) => n.includes("didn't give the details for every row"))).toBe(true);
  });

  it("turns Papermark's error envelope into codes: a refused or narrow token, a plan without the API, and slow down", async () => {
    const refuse = (code: string) => tools({ list_links: () => envelope(code), get_link_analytics: () => envelope(code) });
    for (const [code, ours] of [
      ["unauthorized", "token_refused"],
      ["forbidden", "token_refused"],
      ["plan_restriction", "plan_refused"],
      ["rate_limit_exceeded", "rate_limited"],
      ["not_found", "item_not_found"],
      ["internal_server_error", "provider_error"],
      ["something_else", "query_refused"],
    ] as const) {
      expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: refuse(code) }))), code).toMatchObject({ ok: false, code: ours });
      expect(await live(fakeMcpServer({ tools: refuse(code) }), { stream: "link_totals", by: "link", id: "lnk_1" }), code).toMatchObject({ ok: false, code: ours });
    }
    // Papermark's slow down names no wait in a field: calls wait a minute, not the 15 for a server with no Retry-After.
    expect(await live(fakeMcpServer({ tools: refuse("rate_limit_exceeded") }), { stream: "link_totals", by: "link", id: "lnk_1" })).toEqual({ ok: false, code: "rate_limited", retryAfterSec: 60 });
    // A refusal sent as an ordinary result is one all the same: a check never saves on it.
    const silent = (code: string) => tools({ list_links: () => ({ error: { code, message: "Made-up words." } }) });
    expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: silent("unauthorized") })))).toMatchObject({ ok: false, code: "token_refused" });
    expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: silent("plan_restriction") })))).toMatchObject({ ok: false, code: "plan_refused" });
    // A check answered with nothing at all isn't a working token.
    expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: tools({ list_links: () => "" }) })))).toMatchObject({ ok: false, code: "bad_response" });
    // The same codes when the server answers the whole request with a status.
    expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: tools(), status: 401 })))).toMatchObject({ ok: false, code: "token_refused" });
    expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: tools(), status: 403 })))).toMatchObject({ ok: false, code: "token_refused" });
    expect(await mcpVerify(hookInput, engineDeps(fakeMcpServer({ tools: tools(), status: 429 })))).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("goes on timing the others when one view is gone since it was listed", async () => {
    const server = fakeMcpServer({ tools: tools({ get_view_analytics: (args) => (args.view_id === "view_5" ? envelope("not_found") : { view_id: args.view_id, total_duration_seconds: SECONDS[String(args.view_id)] }) }) });
    const r = await live(server, { stream: "link_views", by: "person", id: "lnk_1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((row) => row.pmViewSeconds)).toEqual([null, 61.5, null, null, 95]);
    expect(r.notes.some((n) => n.includes("didn't give the details for every row"))).toBe(true);
  });

  it("keeps the views it listed when a time call fails, with a note, and stops timing", async () => {
    let calls = 0;
    const server = fakeMcpServer({ tools: tools({ get_view_analytics: (args) => (++calls === 1 ? { view_id: args.view_id, total_duration_seconds: 240 } : envelope("rate_limit_exceeded")) }) });
    const r = await live(server, { stream: "link_views", by: "person", id: "lnk_1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((row) => row.pmViewSeconds)).toEqual([240, null, null, null, null]);
    expect(r.notes.some((n) => n.includes("didn't give the details for every row"))).toBe(true);
    expect(calls).toBe(2);
  });

  it("gives no rows, with a note, when the analytics aren't one object", async () => {
    const server = fakeMcpServer({ tools: tools({ get_link_analytics: () => [{ total_views: 7 }] }) });
    const r = await live(server, { stream: "link_totals", by: "link", id: "lnk_1" });
    expect(r).toMatchObject({ ok: true, rows: [] });
    // Wrapped in another object, none of its numbers are where the manifest says: no row of nulls.
    const wrapped = await live(fakeMcpServer({ tools: tools({ get_link_analytics: () => ({ data: { total_views: 7 } }) }) }), { stream: "link_totals", by: "link", id: "lnk_1" });
    expect(wrapped).toMatchObject({ ok: true, rows: [] });
    if (r.ok) expect(r.notes.at(-1)).toContain("answered in a shape this connector doesn't read");
  });
});

describe("connecting Papermark, and who reads what", () => {
  let db: FakeFirestore;
  let server: ReturnType<typeof fakeMcpServer>;
  const deps = () => ({ db, transport: server.transport, limit: async () => false, log: () => {}, newId: () => ID, now: NOW });
  const contact = (tenantId: string, email: string, status = "active") =>
    db.seed("contacts", deterministicContactId(tenantId, email), { tenantId, contactKey: email, email, status, firstName: "Made", lastName: "Up" });
  const ada = deterministicContactId("ten_a", "ada@example.test");

  beforeEach(() => {
    db = new FakeFirestore();
    server = fakeMcpServer({ tools: tools(), sessionId: "made-up-session" });
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
    vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "true");
    vi.stubEnv("CONNECTORS_VAULT_KEY", "papermark-test-vault-root-0123456789abcdef");
    contact("ten_a", "ada@example.test");
    contact("ten_b", "cy@example.test");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("is offered only with the core, the MCP switch and its own, each exactly true", () => {
    expect(readyMethods(getConnector("papermark")!)).toEqual(["mcp"]);
    vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "TRUE");
    expect(getConnector("papermark")).toBeNull();
    vi.stubEnv("CONNECTOR_PAPERMARK_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MCP_ENABLED", "false");
    expect(getConnector("papermark")).toBeNull();
  });

  it("checks the token with a read first, then saves it sealed, named for Papermark, once a brand", async () => {
    const r = await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    expect(r).toMatchObject({ ok: true, status: 201, value: { id: ID, label: "Papermark", connectorBeta: true, details: { account: "papermark" } } });
    expect(toolCalls(server.requests)).toEqual([{ name: "list_links", args: { limit: 1 } }]);
    const raw = db.raw("data_connections", ID)!;
    expect(raw.secrets).toMatchObject({ apiToken: { encKeyId: expect.stringMatching(/^[0-9a-f]{16}$/) } });
    expect(JSON.stringify(raw)).not.toContain(KEY);
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, { ...deps(), newId: () => "dcn_qqqqqqqqqqqqqqqqqqqq" })).toMatchObject({ ok: false, status: 409, error: "already_connected" });
    expect(await check(A, admin, ID, deps())).toMatchObject({ ok: true, value: { check: { ok: true } } });
  });

  it("saves nothing for a refused token, a plan without the API, or a token that isn't Papermark's", async () => {
    server = fakeMcpServer({ tools: tools(), status: 401 });
    expect(await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps())).toMatchObject({ ok: false, error: "token_refused", message: expect.stringContaining("Papermark turned the token down, so nothing was saved.") });
    server = fakeMcpServer({ tools: tools({ list_links: () => envelope("plan_restriction") }) });
    const plan = await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    expect(plan).toMatchObject({ ok: false, status: 409, error: "plan_refused", message: "This Papermark plan has no API. Papermark's Business or Data Rooms plan includes it." });
    expect(planRefusedMessage("Papermark", manifest.planNeeded)).toBe("This Papermark plan has no API. Papermark's Business or Data Rooms plan includes it.");
    expect(await connect(A, admin, "papermark", { fields: { apiToken: "pm_test_madeup0000000000" } }, deps())).toMatchObject({ ok: false, status: 400, error: "invalid_fields" });
    expect(db.dump("data_connections")).toEqual([]);
  });

  it("marks a connection whose plan lost the API as needing a person, in Papermark's words", async () => {
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    server = fakeMcpServer({ tools: tools({ list_links: () => envelope("plan_restriction") }) });
    expect(await check(A, admin, ID, deps())).toMatchObject({
      ok: true,
      value: { check: { ok: false, code: "plan_refused", message: planRefusedMessage("Papermark", manifest.planNeeded) }, connection: { health: { state: "broken" } } },
    });
  });

  it("with personal data off, connects and reads links and totals, never who opened them", async () => {
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    const offered = getConnector("papermark")!;
    expect(offered.produces.map((p) => p.stream)).toEqual(["links", "link_totals"]);
    expect(offered.shares.some((s) => s.personal)).toBe(false);
    expect(await readLiveFor(A, admin, ID, { stream: "link_views", by: "person", period: "last_28_days", id: "lnk_1" }, deps())).toMatchObject({ ok: false, status: 400, error: "unknown_stream" });
    const totals = await readLiveFor(A, admin, ID, { stream: "link_totals", by: "link", period: "last_28_days", id: "lnk_1" }, deps());
    expect(totals).toMatchObject({ ok: true, value: { rows: [{ link: "lnk_1", pmLinkViews: 7, pmLinkViewers: 3, pmViewSeconds: 438.5 }] } });
    expect(toolCalls(server.requests).some((c) => c.name === "list_link_views")).toBe(false);
  });

  it("reads a link that isn't there, or a data room link's totals, as not found, and leaves the connection well", async () => {
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    for (let i = 0; i < 6; i++) {
      expect(await readLiveFor(A, admin, ID, { stream: "link_totals", by: "link", period: "last_28_days", id: "lnk_6" }, deps())).toMatchObject({ ok: false, status: 404, error: "item_not_found" });
    }
    expect(db.raw("data_connections", ID)!.health).toMatchObject({ state: "ok", failures: 0, pausedUntil: null });
    expect(await readLiveFor(A, admin, ID, { stream: "links", by: "link", period: "last_28_days" }, deps())).toMatchObject({ ok: true });
  });

  it("with personal data on, names only this brand's people, by contact id, and counts the rest", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    expect(getConnector("papermark")!.shares.filter((s) => s.personal).map((s) => s.what)).toEqual(["Who opened each link, when and for how long, matched to people already in this brand"]);
    const r = await readLiveFor(A, admin, ID, { stream: "link_views", by: "person", period: "last_28_days", id: "lnk_1" }, deps());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.rows).toEqual([
      { view: "view_5", person: ada, viewedAt: "2026-12-14T09:00:00.000Z", pmViewSeconds: 240 },
      { view: "view_3", person: ada, viewedAt: "2026-12-10T08:15:00.000Z", pmViewSeconds: null },
    ]);
    // Ben is nobody here, and Cy is brand B's: counted once each, never shown, and never timed.
    expect(r.value.unmatchedPeople).toBe(2);
    expect(toolCalls(server.requests).filter((c) => c.name === "get_view_analytics").map((c) => c.args.view_id)).toEqual(["view_5"]);
    expect(r.value.notes).toEqual(expect.arrayContaining([unmatchedNote(2), unnamedNote, listedNowNote("Papermark")]));
    expect(JSON.stringify(r)).not.toMatch(/example\.test|Madeupton|Made-up Fund/);
    expect(r.value.meanings.pmViewSeconds?.name).toBe("Time viewing");
  });

  it("fails a read about people when the brand's people can't be looked up, showing no one", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    db.getFails = (collection) => collection === "contacts";
    const r = await readLiveFor(A, admin, ID, { stream: "link_views", by: "person", period: "last_28_days", id: "lnk_1" }, deps());
    expect(r).toEqual({ ok: false, status: 503, error: "people_unavailable", message: PEOPLE_UNAVAILABLE });
    // Nobody could be confirmed, so nobody was timed.
    expect(toolCalls(server.requests).some((c) => c.name === "get_view_analytics")).toBe(false);
    // Reads that name no one are untouched.
    expect(await readLiveFor(A, admin, ID, { stream: "links", by: "link", period: "last_28_days" }, deps())).toMatchObject({ ok: true });
  });

  it("leaves another brand alone: its people are never matched, and it can't read this brand's connection", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    expect(await readLiveFor(B, { kind: "human", uid: "usr_b", role: "admin" }, ID, { stream: "links", by: "link", period: "last_28_days" }, deps())).toMatchObject({ ok: false, status: 404 });
    const r = await readLiveFor(A, admin, ID, { stream: "link_views", by: "person", period: "last_28_days", id: "lnk_1" }, deps());
    expect(r.ok && r.value.rows.length).toBe(2);
    expect(r.ok && r.value.rows.every((row) => row.person === ada)).toBe(true);
    expect(JSON.stringify(r)).not.toContain(deterministicContactId("ten_b", "cy@example.test"));
  });

  it("feeds room.views by shape and id once members and Vizzy may read it, people only when asked for and on", async () => {
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    const links = { measures: [], by: "link" as const, period: "last_28_days" as const, shape: "records" as const };
    expect((await readByUse(A, "room.views", links, { ...deps(), job: "raise_deck" })).reads).toEqual([]);
    await setGrants(A, admin, ID, { grants: PLANNING }, deps());
    const listed = await readByUse(A, "room.views", links, { ...deps(), job: "raise_deck" });
    expect(listed.reads[0]).toMatchObject({ connectorId: "papermark", stream: "links", from: "live" });
    expect(listed.reads[0]!.rows[1]).toEqual({ keys: { link: "lnk_1", url: "https://papermark.com/view/lnk_1", target: "document", document: "doc_1", dataroom: null }, m: {} });
    const totals = await readByUse(A, "room.views", { measures: ["pmLinkViews", "pmLinkViewers"], by: "link", period: "last_28_days", id: "lnk_1" }, { ...deps(), job: "raise_deck" });
    expect(totals.reads[0]!.rows).toEqual([{ keys: { link: "lnk_1" }, m: { pmLinkViews: 7, pmLinkViewers: 3, pmViewSeconds: 438.5 } }]);
    const people = { measures: [], by: "person" as const, period: "last_28_days" as const, shape: "events" as const, id: "lnk_1" };
    // Off: nothing about people, asked for or not.
    expect((await readByUse(A, "room.views", { ...people, personal: true }, { ...deps(), job: "raise_deck" })).reads).toEqual([]);
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    expect((await readByUse(A, "room.views", people, { ...deps(), job: "raise_deck" })).reads).toEqual([]);
    const seen = await readByUse(A, "room.views", { ...people, personal: true }, { ...deps(), job: "raise_deck" });
    expect(seen.reads[0]).toMatchObject({ stream: "link_views", unmatchedPeople: 2 });
    expect(seen.reads[0]!.rows.map((row) => row.keys.person)).toEqual([ada, ada]);
    expect(JSON.stringify(seen)).not.toContain("example.test");
  });

  it("gives Vizzy's generic reads nothing of Papermark's, and refuses a read of who opened a link", async () => {
    vi.stubEnv("CONNECTOR_PERSONAL_DATA_ENABLED", "true");
    vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
    await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, deps());
    await setGrants(A, admin, ID, { grants: PLANNING }, deps());
    const list = await agentConnections(A, vizzy, deps());
    const conn = (list.body as { connections: Array<{ id: string; streams: unknown[] }> }).connections.find((c) => c.id === ID)!;
    expect(conn.streams).toEqual([]);
    for (const query of [
      { stream: "link_views", by: "day", period: "last_28_days" },
      { stream: "links", by: "day", period: "last_28_days" },
      { stream: "link_totals", by: "day", period: "last_28_days" },
    ]) {
      expect(await agentLiveRead(A, vizzy, { connectionId: ID, ...query }, deps()), query.stream).toMatchObject({ status: 400, body: { error: "unknown_stream" } });
    }
    expect(await agentLiveRead(A, vizzy, { connectionId: ID, stream: "link_views", by: "person", period: "last_28_days" }, deps())).toMatchObject({ status: 400, body: { error: "invalid_input" } });
    expect(toolCalls(server.requests).filter((c) => c.name !== "list_links")).toEqual([]);
  });
});
