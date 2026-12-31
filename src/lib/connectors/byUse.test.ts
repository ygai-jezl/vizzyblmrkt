import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { changeDataConnection, createDataConnection, type TenantContext } from "@/lib/tenant";
import { freshCollect, type ConnectionGrant } from "@/lib/types/dataConnection";
import { connectionIdsForUse, whoReadsUse, oldestOfOnePerBrand, readByUse, streamForUse, type UseDeps } from "./byUse";
import { healthyAt } from "./health";
import { rolledId } from "./keys";
import type { LiveAnswer } from "./live";
import { parseManifest, type ConnectorManifest, type ConnectorManifestInput } from "./manifest";
import { putSnapshot, ttlFor } from "./snapshots";
import { PLANNING } from "./testing/signals";
import { testMcpManifest } from "./testing/mcpServer";

// The reader features use for a kind of data (ADR-0019). The connector is made up, and so is
// every number; the live read is a stub, so nothing calls a provider.
const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { tenantId: "ten_b", region: "us", source: "idtoken", userId: "usr_b", role: "admin" };
const NOW = new Date("2026-11-21T10:00:00.000Z");

/** The made-up MCP connector, declaring AI answers. */
const answers: ConnectorManifest = { ...parseManifest(testMcpManifest), uses: ["vizzy.read", "signals.ai_answers"] };
/** Another made-up connector that doesn't. */
const other: ConnectorManifest = { ...parseManifest({ ...(testMcpManifest as unknown as ConnectorManifestInput), id: "acme-other", name: "Acme Other" }), uses: ["vizzy.read"] };
const manifestOf = (id: string) => (id === answers.id ? answers : id === other.id ? other : null);

let db: FakeFirestore;
async function seed(ctx: TenantContext, id: string, over: { connectorId?: string; grants?: ConnectionGrant[]; account?: string; status?: "connected" | "disconnected" } = {}) {
  const at = "2026-11-01T10:00:00.000Z";
  await createDataConnection(
    ctx,
    {
      id,
      connectorId: over.connectorId ?? answers.id,
      method: "token_fields",
      label: "Acme",
      account: over.account ?? "acme.example",
      ownerUid: "usr_admin",
      grants: over.grants ?? PLANNING,
      secrets: {},
      health: healthyAt(new Date(at)),
      pausedAt: null,
      pausedBy: null,
      status: over.status ?? "connected",
      createdAt: at,
      updatedAt: at,
      disconnectedAt: over.status === "disconnected" ? at : null,
      collect: freshCollect(at),
    },
    [{ kind: "connected", by: "usr_admin", at }],
    db,
  );
}

const liveAnswer = (stream: string, rows: LiveAnswer["rows"]): LiveAnswer => ({
  connectorId: answers.id,
  connector: answers.name,
  stream,
  by: "topic",
  period: { from: "2026-10-24", to: "2026-11-20", timeZone: "UTC", finalThrough: "2026-11-20", words: "24 Oct to 20 Nov 2026, UTC" },
  rows,
  totals: null,
  more: false,
  meanings: {},
  notes: ["made-up note"],
  asOf: NOW.toISOString(),
});

function deps(over: Partial<UseDeps> = {}) {
  const live = vi.fn(async (_ctx: TenantContext, _actor: unknown, id: string, query: unknown) => ({ ok: true as const, status: 200 as const, value: liveAnswer((query as { stream: string }).stream, [{ prompt: `best tools for ${id}`, cfVisits: 3 }]) }));
  return { live, deps: { db, job: "next_up" as const, manifestOf, live, now: NOW, ...over } };
}

beforeEach(() => {
  db = new FakeFirestore();
});
afterEach(() => vi.unstubAllEnvs());

describe("readByUse", () => {
  it("reads only connections whose manifest declares the use and that feed planning, as the next_up job", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { grants: [{ to: "members", can: "read" }] });
    await seed(A, "dcn_cccccccccccccccccccc", { connectorId: other.id });
    await seed(A, "dcn_dddddddddddddddddddd", { status: "disconnected" });
    await seed(A, "dcn_eeeeeeeeeeeeeeeeeeee", { account: "" });
    const { live, deps: d } = deps();
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, d);
    expect(r.failed).toEqual([]);
    expect(r.reads).toHaveLength(1);
    expect(r.reads[0]).toMatchObject({
      connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa",
      connectorId: "acme-answers",
      stream: "now",
      from: "live",
      // Keys by the shared key they join on, numbers by meaning: a feature never sees a provider's field names.
      rows: [{ keys: { topic: "best tools for dcn_aaaaaaaaaaaaaaaaaaaa" }, m: { cfVisits: 3 } }],
      notes: ["made-up note"],
    });
    expect(Object.keys(r.reads[0]!.meanings)).toEqual(["cfVisits"]);
    expect(live).toHaveBeenCalledTimes(1);
    expect(live.mock.calls[0]![1]).toEqual({ kind: "job", job: "next_up" });
    expect(live.mock.calls[0]![3]).toEqual({ stream: "now", period: "last_28_days", by: "topic", limit: 100 });
  });

  it("never reads another brand's connection", async () => {
    await seed(B, "dcn_bbbbbbbbbbbbbbbbbbbb");
    const { live, deps: d } = deps();
    expect(await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, d)).toEqual({ reads: [], failed: [] });
    expect(live).not.toHaveBeenCalled();
    expect((await readByUse(B, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, d)).reads.map((x) => x.connectionId)).toEqual(["dcn_bbbbbbbbbbbbbbbbbbbb"]);
  });

  it("reads a connector a brand connects once from its oldest connection alone, however many an old race left", async () => {
    const once: ConnectorManifest = { ...answers, onePerBrand: true };
    const onceOf = (id: string) => (id === once.id ? once : manifestOf(id));
    const row = (id: string, createdAt: string, connectorId = once.id) => ({ id, connectorId, createdAt });
    expect(oldestOfOnePerBrand([row("b", "2026-11-02"), row("c", "2026-11-01"), row("a", "2026-11-01"), row("z", "2026-11-03", other.id)], onceOf).map((c) => c.id)).toEqual(["a", "z"]);
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb");
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const { deps: d } = deps({ manifestOf: onceOf });
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, d);
    expect(r.reads.map((x) => x.connectionId)).toEqual(["dcn_aaaaaaaaaaaaaaaaaaaa"]);
    expect(await connectionIdsForUse(A, "signals.ai_answers", { db, manifestOf: onceOf })).toEqual(["dcn_aaaaaaaaaaaaaaaaaaaa"]);
    // Asked for the other by id, it is still skipped.
    expect((await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days", connectionIds: ["dcn_bbbbbbbbbbbbbbbbbbbb"] }, d)).reads).toEqual([]);
  });

  it("names the tools that give a use, and says members may read it only when every connected connection that gives it lets them", async () => {
    expect(await whoReadsUse(A, "signals.ai_answers", { db, manifestOf })).toEqual({ connectors: [], members: false });
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { grants: [{ to: "members", can: "read" }] });
    await seed(A, "dcn_cccccccccccccccccccc", { connectorId: other.id });
    await seed(A, "dcn_dddddddddddddddddddd", { status: "disconnected" });
    await seed(B, "dcn_ffffffffffffffffffff", { grants: [] });
    expect(await whoReadsUse(A, "signals.ai_answers", { db, manifestOf })).toEqual({ connectors: [answers.name], members: true });
    expect(await whoReadsUse(B, "signals.ai_answers", { db, manifestOf })).toEqual({ connectors: [answers.name], members: false });
    // One more that only Vizzy may read, and members may no longer read the use.
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa", { grants: [{ to: "agent:vizzy", can: "read" }] });
    expect(await whoReadsUse(A, "signals.ai_answers", { db, manifestOf })).toEqual({ connectors: [answers.name], members: false });
  });

  it("names the same connections by id alone, sorted, from one read of a few fields, and only the brand's own", async () => {
    await seed(A, "dcn_zzzzzzzzzzzzzzzzzzzz");
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { grants: [{ to: "members", can: "read" }] });
    await seed(A, "dcn_cccccccccccccccccccc", { connectorId: other.id });
    await seed(A, "dcn_dddddddddddddddddddd", { status: "disconnected" });
    await seed(A, "dcn_eeeeeeeeeeeeeeeeeeee", { account: "" });
    await seed(B, "dcn_ffffffffffffffffffff");
    const before = db.collectionCalls("data_connections");
    expect(await connectionIdsForUse(A, "signals.ai_answers", { db, manifestOf })).toEqual(["dcn_aaaaaaaaaaaaaaaaaaaa", "dcn_zzzzzzzzzzzzzzzzzzzz"]);
    expect(db.collectionCalls("data_connections") - before).toBe(1);
    // The same ones readByUse reads.
    const { deps: d } = deps();
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, d);
    expect(r.reads.map((x) => x.connectionId).sort()).toEqual(["dcn_aaaaaaaaaaaaaaaaaaaa", "dcn_zzzzzzzzzzzzzzzzzzzz"]);
    expect(await connectionIdsForUse(A, "signals.bots", { db, manifestOf })).toEqual([]);
    expect(await connectionIdsForUse(B, "signals.ai_answers", { db, manifestOf })).toEqual(["dcn_ffffffffffffffffffff"]);
  });

  it("reads nothing for a use no manifest declares, or numbers no stream gives", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const { live, deps: d } = deps();
    expect((await readByUse(A, "signals.bots", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, d)).reads).toEqual([]);
    expect((await readByUse(A, "signals.ai_answers", { measures: ["cfVisits", "searchClicks"], by: "topic", period: "last_28_days" }, d)).reads).toEqual([]);
    // A stream read for one page only is never picked for a whole account.
    expect(streamForUse(answers, { measures: ["cfPageViews"], by: "page" })).toBeNull();
    expect(live).not.toHaveBeenCalled();
  });

  it("picks a stream by shape, by the id it is read for, and about people only when the ask shows the brand's own", () => {
    const base = answers.produces[2]!;
    const m = {
      produces: [
        { ...base, stream: "links", shape: "records" as const, measures: [], liveBy: ["link" as const] },
        { ...base, stream: "link_totals", liveBy: ["link" as const], liveFilters: ["id" as const], mcp: { ...base.mcp!, fill: { link_id: "id" as const } } },
        { ...base, stream: "views", shape: "events" as const, personal: true, liveBy: ["person" as const], liveFilters: ["id" as const], mcp: { ...base.mcp!, fill: { link_id: "id" as const } } },
      ],
    };
    expect(streamForUse(m, { measures: [], by: "link", shape: "records" })?.stream).toBe("links");
    // A stream read for one id needs the id, and an ask with an id never reads a whole account's.
    expect(streamForUse(m, { measures: ["cfVisits"], by: "link" })).toBeNull();
    expect(streamForUse(m, { measures: ["cfVisits"], by: "link", id: "lnk_1" })?.stream).toBe("link_totals");
    expect(streamForUse(m, { measures: [], by: "link", shape: "records", id: "lnk_1" })).toBeNull();
    // People only for an ask that shows the brand's own.
    expect(streamForUse(m, { measures: [], by: "person", shape: "events", id: "lnk_1" })).toBeNull();
    expect(streamForUse(m, { measures: [], by: "person", shape: "events", id: "lnk_1", personal: true })?.stream).toBe("views");
    // Numbers stay the default shape.
    expect(streamForUse(answers, { measures: ["cfVisits"], by: "topic" })?.stream).toBe("now");
  });

  it("reads a stream about one action on a site only for an ask that names it, or that asks for them all", () => {
    const base = answers.produces[2]!;
    const m = {
      produces: [
        { ...base, stream: "visits", liveBy: ["day" as const] },
        { ...base, stream: "done", keys: ["day", "action", "tag"], liveBy: ["action" as const, "day" as const, "tag" as const], liveFilters: ["action" as const], mcp: undefined },
      ],
    };
    const ask = { measures: ["cfVisits" as const] };
    expect(streamForUse(m, { ...ask, by: "day" })?.stream).toBe("visits");
    expect(streamForUse(m, { ...ask, by: "day", action: "class_booked" })?.stream).toBe("done");
    expect(streamForUse(m, { ...ask, by: "tag", action: "class_booked" })?.stream).toBe("done");
    expect(streamForUse(m, { ...ask, by: "tag" })).toBeNull();
    expect(streamForUse(m, { ...ask, by: "action" })?.stream).toBe("done");
    expect(streamForUse(m, { ...ask, by: "action", action: "class_booked" })).toBeNull();
  });

  it("names the action in what it asks, and passes on that the tool's numbers aren't exact", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const done = { ...answers.produces[2]!, stream: "done", keys: ["day"], joins: { day: "day" as const }, liveBy: ["day" as const], liveFilters: ["action" as const], mcp: undefined };
    const site = { ...answers, produces: [done] };
    const live = vi.fn(async (_ctx: TenantContext, _actor: unknown, _id: string, _query: unknown) => ({ ok: true as const, status: 200 as const, value: { ...liveAnswer("done", [{ day: "2026-11-20", cfVisits: 3 }]), by: "day" as const, inexact: true as const } }));
    const { deps: d } = deps({ manifestOf: (id) => (id === site.id ? site : null), live });
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "day", period: { from: "2026-11-20", to: "2026-11-20" }, action: "class_booked" }, d);
    expect(live.mock.calls[0]![3]).toEqual({ stream: "done", from: "2026-11-20", to: "2026-11-20", by: "day", limit: 100, action: "class_booked" });
    expect(r.reads[0]).toMatchObject({ rows: [{ keys: { day: "2026-11-20" }, m: { cfVisits: 3 } }], inexact: true });
    // Without the action nothing is asked for: there is no stream of them all by day.
    expect((await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "day", period: "last_28_days" }, d)).reads).toEqual([]);
    expect(live).toHaveBeenCalledTimes(1);
  });

  it("leaves a failed read out with its code, and goes on with the others", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { account: "other.example" });
    const live = vi.fn(async (_c: TenantContext, _a: unknown, id: string) =>
      id === "dcn_aaaaaaaaaaaaaaaaaaaa" ? { ok: false as const, status: 409 as const, error: "token_refused" } : { ok: true as const, status: 200 as const, value: liveAnswer("now", []) },
    );
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, { ...deps().deps, live });
    expect(r.failed).toEqual([{ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: expect.any(String), code: "token_refused" }]);
    expect(r.reads.map((x) => x.connectionId)).toEqual(["dcn_bbbbbbbbbbbbbbbbbbbb"]);
  });

  it("reads collected numbers where the stream keeps them for the period, while collecting is on", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await putSnapshot(
      A,
      rolledId("dcn_aaaaaaaaaaaaaaaaaaaa", 0, "daily", "day", "r28"),
      {
        connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa",
        gen: 0,
        account: "acme.example",
        connectorId: answers.id,
        stream: "daily",
        by: "day",
        day: null,
        window: { from: "2026-10-24", to: "2026-11-20" },
        days: 28,
        timeZone: "UTC",
        final: true,
        totals: { cfRequests: 21 },
        rows: [
          { key: "2026-11-19", m: { cfRequests: 9 } },
          { key: "2026-11-20", m: { cfRequests: 12 } },
        ],
        rowsSeen: 2,
        rowsDropped: 0,
        more: false,
        floor: null,
        basis: null,
        notes: [],
        collectedAt: NOW.toISOString(),
        ttlAt: ttlFor("2026-11-20", 90),
      },
      { db },
    );
    const ask = { measures: ["cfRequests"] as const, by: "day" as const, period: "last_28_days" as const };
    const { live, deps: d } = deps();
    // Collecting off: read live.
    expect((await readByUse(A, "signals.ai_answers", ask, d)).reads[0]!.from).toBe("live");
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTORS_COLLECT_ENABLED", "true");
    const r = await readByUse(A, "signals.ai_answers", ask, d);
    expect(r.reads[0]).toMatchObject({ from: "collected", stream: "daily", period: { from: "2026-10-24", to: "2026-11-20", timeZone: "UTC" }, rows: [{ keys: { day: "2026-11-19" }, m: { cfRequests: 9 } }, { keys: { day: "2026-11-20" }, m: { cfRequests: 12 } }] });
    expect(live).toHaveBeenCalledTimes(1);
    // A period no rolled doc keeps is read live.
    expect((await readByUse(A, "signals.ai_answers", { ...ask, period: "last_7_days" }, d)).reads[0]!.from).toBe("live");
  });
});

describe("numbers across several streams of one connection", () => {
  // The made-up connector with its topic stream also read by day, so two streams answer one ask.
  const both: ConnectorManifest = { ...answers, produces: answers.produces.map((p) => (p.stream === "now" ? { ...p, liveBy: ["topic", "day"] } : p)) };
  const ask = { measures: ["cfRequests", "cfVisits"] as const, by: "day" as const, period: "last_7_days" as const, across: true };
  const ok = (stream: string) => ({ ok: true as const, status: 200 as const, value: liveAnswer(stream, [{ day: "2026-11-20", cfRequests: 4, cfVisits: 2 }]) });

  it("reads each number's first stream, all of a connection's in one read, each its own answer", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const liveMany = vi.fn(async (_ctx: TenantContext, _actor: unknown, _id: string, queries: readonly unknown[]) => ({
      ok: true as const,
      status: 200 as const,
      value: queries.map((q) => ((q as { stream: string }).stream === "now" ? { ok: false as const, status: 409 as const, error: "role_refused" } : ok((q as { stream: string }).stream))),
    }));
    const { live, deps: d } = deps({ manifestOf: (id) => (id === both.id ? both : null), liveMany });
    const r = await readByUse(A, "signals.ai_answers", ask, d);
    expect(live).not.toHaveBeenCalled();
    expect(liveMany).toHaveBeenCalledTimes(1);
    expect(liveMany.mock.calls[0]![3]).toEqual([
      { stream: "daily", period: "last_7_days", by: "day", limit: 100 },
      { stream: "now", period: "last_7_days", by: "day", limit: 100 },
    ]);
    // Only the numbers each stream gives are read from it.
    expect(r.reads).toEqual([expect.objectContaining({ stream: "daily", rows: [{ keys: { day: "2026-11-20" }, m: { cfRequests: 4 } }] })]);
    expect(r.failed).toEqual([{ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: expect.any(String), code: "role_refused", stream: "now" }]);
  });

  it("names the connection alone when the whole read is refused, and never reads a stream twice for two of its numbers", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const liveMany = vi.fn(async () => ({ ok: false as const, status: 409 as const, error: "signin_again" }));
    const { deps: d } = deps({ manifestOf: (id) => (id === both.id ? both : null), liveMany });
    expect(await readByUse(A, "signals.ai_answers", ask, d)).toEqual({ reads: [], failed: [{ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: expect.any(String), code: "signin_again" }] });
    await readByUse(A, "signals.ai_answers", { ...ask, measures: ["cfVisits", "cfVisits"] }, d);
    expect((liveMany.mock.calls.at(-1) as unknown[])[3]).toEqual([{ stream: "now", period: "last_7_days", by: "day", limit: 100 }]);
  });
});

describe("a feature that chose its connection, and kept docs only", () => {
  /** One kept 28 day doc of the made-up daily stream. */
  async function keep(connectionId: string) {
    await putSnapshot(
      A,
      rolledId(connectionId, 0, "daily", "day", "r28"),
      {
        connectionId,
        gen: 0,
        account: "acme.example",
        connectorId: answers.id,
        stream: "daily",
        by: "day",
        day: null,
        window: { from: "2026-10-24", to: "2026-11-20" },
        days: 28,
        timeZone: "UTC",
        final: true,
        totals: { cfRequests: 7 },
        rows: [{ key: "2026-11-20", m: { cfRequests: 7 } }],
        rowsSeen: 1,
        rowsDropped: 0,
        more: false,
        floor: null,
        basis: null,
        notes: [],
        collectedAt: NOW.toISOString(),
        ttlAt: ttlFor("2026-11-20", 90),
      },
      { db },
    );
  }
  const ask = { measures: ["cfRequests"] as const, by: "day" as const, period: "last_28_days" as const };

  it("reads only the connections named, as the raise_deck job, and still only those that feed planning", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { account: "other.example" });
    await seed(A, "dcn_cccccccccccccccccccc", { grants: [{ to: "members", can: "read" }] });
    const { live, deps: d } = deps({ job: "raise_deck" });
    const r = await readByUse(A, "signals.ai_answers", { ...ask, connectionIds: ["dcn_bbbbbbbbbbbbbbbbbbbb", "dcn_cccccccccccccccccccc"] }, d);
    expect(r).toMatchObject({ reads: [{ connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb", from: "live" }], failed: [] });
    expect(live).toHaveBeenCalledTimes(1);
    expect(live.mock.calls[0]![1]).toEqual({ kind: "job", job: "raise_deck" });
    // Another brand's connection is never read, even by its id.
    await seed(B, "dcn_dddddddddddddddddddd");
    expect(await readByUse(A, "signals.ai_answers", { ...ask, connectionIds: ["dcn_dddddddddddddddddddd"] }, d)).toEqual({ reads: [], failed: [] });
    expect(live).toHaveBeenCalledTimes(1);
  });

  it("kept only, reads a kept doc and never calls the provider, with no read and no failure where nothing is kept", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTORS_COLLECT_ENABLED", "true");
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { account: "other.example" });
    await keep("dcn_aaaaaaaaaaaaaaaaaaaa");
    const { live, deps: d } = deps({ job: "raise_deck", keptOnly: true });
    const r = await readByUse(A, "signals.ai_answers", ask, d);
    expect(r.failed).toEqual([]);
    expect(r.reads).toHaveLength(1);
    expect(r.reads[0]).toMatchObject({ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", from: "collected", rows: [{ keys: { day: "2026-11-20" }, m: { cfRequests: 7 } }] });
    // A period no rolled doc keeps is never read live either.
    expect(await readByUse(A, "signals.ai_answers", { ...ask, period: "last_7_days" }, d)).toEqual({ reads: [], failed: [] });
    // Collecting off: nothing is kept, so nothing is read.
    vi.stubEnv("CONNECTORS_COLLECT_ENABLED", "false");
    expect(await readByUse(A, "signals.ai_answers", ask, d)).toEqual({ reads: [], failed: [] });
    expect(live).not.toHaveBeenCalled();
  });

  it("reads explicit days live, past any kept doc, and never kept only", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTORS_COLLECT_ENABLED", "true");
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await keep("dcn_aaaaaaaaaaaaaaaaaaaa");
    const days = { ...ask, period: { from: "2026-08-01", to: "2026-10-31" } };
    const { live, deps: d } = deps({ job: "raise_deck" });
    const r = await readByUse(A, "signals.ai_answers", days, d);
    expect(r.reads).toMatchObject([{ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", from: "live" }]);
    expect(live.mock.calls[0]![3]).toMatchObject({ from: "2026-08-01", to: "2026-10-31", by: "day" });
    expect(live.mock.calls[0]![3]).not.toHaveProperty("period");
    const kept = deps({ job: "raise_deck", keptOnly: true });
    expect(await readByUse(A, "signals.ai_answers", days, kept.deps)).toEqual({ reads: [], failed: [] });
    expect(kept.live).not.toHaveBeenCalled();
  });
});

describe("readByUse reads connections at once", () => {
  it("starts every connection's read before any finishes, keeping their order", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { account: "other.example" });
    const started: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const live = vi.fn(async (_c: TenantContext, _a: unknown, id: string) => {
      started.push(id);
      if (started.length === 2) release();
      await gate;
      return { ok: true as const, status: 200 as const, value: liveAnswer("now", [{ prompt: id, cfVisits: 1 }]) };
    });
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, { ...deps().deps, live });
    expect(started).toHaveLength(2);
    expect(r.reads.map((x) => x.rows[0]!.keys.topic).sort()).toEqual(["dcn_aaaaaaaaaaaaaaaaaaaa", "dcn_bbbbbbbbbbbbbbbbbbbb"]);
  });

  it("counts a read that throws as failed, marked ours and never the tool's, and keeps the others", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    await seed(A, "dcn_bbbbbbbbbbbbbbbbbbbb", { account: "other.example" });
    const live = vi.fn(async (_c: TenantContext, _a: unknown, id: string) => {
      if (id === "dcn_aaaaaaaaaaaaaaaaaaaa") throw new Error("socket closed");
      return { ok: true as const, status: 200 as const, value: liveAnswer("now", []) };
    });
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, { ...deps().deps, live });
    // Still `network` to every reader, as before; marked ours for a reader that must tell it apart.
    expect(r.failed).toEqual([{ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: expect.any(String), code: "network", ours: true }]);
    expect(r.reads.map((x) => x.connectionId)).toEqual(["dcn_bbbbbbbbbbbbbbbbbbbb"]);
    // The same for a read of several streams that throws inside (a Firestore error of ours).
    const liveMany = vi.fn(async () => {
      throw new Error("10 ABORTED: Too much contention on these documents");
    });
    const across = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days", across: true }, { ...deps().deps, liveMany });
    expect(across.failed.map((f) => [f.code, f.ours])).toEqual([["network", true], ["network", true]]);
    // A network failure the tool's own call returned is not ours.
    const lost = vi.fn(async () => ({ ok: false as const, status: 502 as const, error: "network" }));
    expect((await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, { ...deps().deps, live: lost })).failed.map((f) => f.ours)).toEqual([undefined, undefined]);
  });

  it("says whether a paused connection was paused by a person or by its tool's own failures", async () => {
    await seed(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const paused = vi.fn(async () => ({ ok: false as const, status: 409 as const, error: "paused" }));
    // A pause the list didn't show yet came after it: taken as a person's, so a reader that waits on one waits.
    const unseen = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, { ...deps().deps, live: paused });
    expect(unseen.failed).toEqual([{ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: expect.any(String), code: "paused", pausedBy: "person" }]);
    const at = "2026-11-20T10:00:00.000Z";
    await changeDataConnection(A, "dcn_aaaaaaaaaaaaaaaaaaaa", (cur) => ({ patch: { health: { ...cur.health, state: "paused", lastErrorCode: "provider_error", pausedUntil: "2099-01-01T00:00:00.000Z" } }, activity: [{ kind: "paused", by: "system", at, code: "provider_error" }] }), db);
    const r = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, { ...deps().deps, live: paused });
    expect(r.failed).toEqual([{ connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: expect.any(String), code: "paused", pausedBy: "failures", pausedFor: "provider_error" }]);
    await changeDataConnection(A, "dcn_aaaaaaaaaaaaaaaaaaaa", () => ({ patch: { pausedAt: at, pausedBy: "usr_admin" }, activity: [{ kind: "paused", by: "usr_admin", at }] }), db);
    const byPerson = await readByUse(A, "signals.ai_answers", { measures: ["cfVisits"], by: "topic", period: "last_28_days" }, { ...deps().deps, live: paused });
    expect(byPerson.failed[0]).toMatchObject({ code: "paused", pausedBy: "person" });
  });
});
