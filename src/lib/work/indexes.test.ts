import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { shapeRecordingFirestore } from "@/lib/tenant/testing/queryShape";
import { refusingAggregates } from "@/lib/tenant/testing/refusingAggregates";
import { countWorkLog, listDueWorkDeliveries, listWorkPlans, pageWorkLogSteps } from "@/lib/tenant/work";
import { listWorkShipPaths } from "@/lib/tenant/workShipPaths";
import { countWorkSessionsOfKey, countWorkSessionsStarted, listUnlinkedWorkSessions, listWorkSessionNotes, listWorkSessionsOfKey, listWorkSessionsOfTask, sumWorkTranscriptBytes } from "@/lib/tenant/workSessions";
import { listOpenAgentActionsFrom } from "@/lib/ontology/agentActions";
import { hasLiveWorkKeyIn } from "@/lib/tenant/workKeys";
import { countProductEventsExact, productEventCount } from "./counted";
import { LUMEN_US, ORG } from "./testing/fixtures";
import { waitingAgentDrafts, waitingAgentSuggestions } from "./waiting";

/**
 * The composite indexes Work's queries need (ADR-0020), by shape, in firestore.indexes.json (one
 * file for all three databases, firebase.json). Only Firestore refuses a query with no index (the
 * emulator and the fake serve anything), so a shape added without its index passes every other
 * test and fails once deployed. src/lib/tenant/work.test.ts records each query's shape.
 *
 * Work's shapes start with organisationId, not tenantId: an organisation's records carry no
 * tenant, like Connectors 3's. The Used count reads product_events through the tenant layer, so
 * its shapes start with tenantId. Every other Work read is by id or by equality alone, in
 * document id order, which needs no composite index.
 */

interface Shape {
  collection: string;
  fields: string[];
  by: string;
}

/** The exact Used count's index, approved for all three databases. */
const EXACT = ["tenantId:ASCENDING", "connectionId:ASCENDING", "event:ASCENDING", "receivedAt:ASCENDING"];
/** The month of coding session transcripts' sum (K's Work slice, the organisation's 20 GB a month). */
const MONTH_SUM = ["organisationId:ASCENDING", "transcript.month:ASCENDING", "transcript.monthBytes:ASCENDING"];
/** The Connected product's events list index, which the Used count falls back to. */
const NEWEST = ["tenantId:ASCENDING", "connectionId:ASCENDING", "receivedAt:DESCENDING"];

const SHAPES: Shape[] = [
  // The list across the organisation's brands: open or closed, newest closed first.
  { collection: "work_tasks", fields: ["organisationId:ASCENDING", "open:ASCENDING", "closedAt:DESCENDING"], by: "listWorkTasks (src/lib/tenant/work.ts), with no brand" },
  // The Log: a day's rows, newest first.
  { collection: "work_log", fields: ["organisationId:ASCENDING", "at:DESCENDING"], by: "listWorkLog (src/lib/tenant/work.ts)" },
  // A Used measure's product event count: an exact count() of the brand's events with that name
  // from Done to the check.
  { collection: "product_events", fields: EXACT, by: "the exact Used count, countProductEventsExact (src/lib/work/counted.ts)" },
  // While that index is missing or still building, the newest 2,000 events instead, through the
  // index the Connected product's events list already has.
  { collection: "product_events", fields: NEWEST, by: "the Used count's fallback to the newest 2,000 events (src/lib/work/counted.ts)" },
  // An organisation's month of coding session transcripts: Firestore's sum() over monthBytes, which
  // reads index entries and so needs the summed field in the index.
  { collection: "work_sessions", fields: MONTH_SUM, by: "the month of transcripts' sum(), sumWorkTranscriptBytes (src/lib/tenant/workSessions.ts)" },
];

type IndexField = { fieldPath: string; order?: string; arrayConfig?: string };
const FILE = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as {
  indexes: Array<{ collectionGroup: string; queryScope: string; fields: IndexField[] }>;
  fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; indexes: unknown[]; ttl?: boolean }>;
};
const has = (f: IndexField) => `${f.fieldPath}:${f.order ?? f.arrayConfig ?? "?"}`;
const indexed = (collection: string, fields: string[]) =>
  FILE.indexes.some((i) => i.collectionGroup === collection && i.queryScope === "COLLECTION" && i.fields.map(has).join("|") === fields.join("|"));

describe("the indexes Work's queries need", () => {
  it.each(SHAPES.map((s) => [`${s.collection}: ${s.fields.join(", ")}`, s] as const))("%s", (_name, s) => {
    expect(indexed(s.collection, s.fields), `${s.by} needs ${s.collection} (${s.fields.join(", ")}) in firestore.indexes.json`).toBe(true);
  });

  it("adds only these two composite indexes for Work's own collections, one for coding sessions' month sum, and none for plan versions or notes", () => {
    const mine = FILE.indexes.filter((i) => i.collectionGroup === "work_tasks" || i.collectionGroup === "work_log");
    expect(mine).toHaveLength(2);
    expect(FILE.indexes.filter((i) => i.collectionGroup === "work_sessions").map((i) => i.fields.map(has).join("|"))).toEqual([MONTH_SUM.join("|")]);
    for (const c of ["work_plans", "work_session_notes"]) expect(FILE.indexes.filter((i) => i.collectionGroup === c), c).toEqual([]);
  });
});

/**
 * Whether an index serves a query of these recorded shapes (src/lib/tenant/testing/queryShape.ts):
 * its equality fields first, in any order, then the one range field in the query's order
 * (ascending when the query sets none, as Firestore orders a range), and nothing else. The
 * recorder doesn't note an order's direction, so `dir` gives it.
 */
function serves(ops: string[], index: string[], dir: "ASCENDING" | "DESCENDING" = "ASCENDING"): boolean {
  const field = (o: string) => o.split(" ")[1]!;
  const eq = ops.filter((o) => / ==$/.test(o)).map(field);
  const ranges = [...new Set(ops.filter((o) => /^where \S+ (<|<=|>|>=)$/.test(o)).map(field))];
  const orders = [...new Set(ops.filter((o) => o.startsWith("orderBy ")).map(field))];
  if (ranges.length > 1 || orders.length > 1 || (ranges[0] && orders[0] && ranges[0] !== orders[0])) return false;
  const last = orders[0] ?? ranges[0];
  const lead = index.slice(0, eq.length).map((f) => f.split(":")[0]!);
  const rest = index.slice(eq.length);
  return new Set(lead).size === eq.length && eq.every((f) => lead.includes(f)) && rest.join("|") === (last ? `${last}:${dir}` : "");
}

describe("the exact Used count's index", () => {
  const ctx = { tenantId: LUMEN_US, region: "us" as const, source: "system" as const };
  const ask = { connectionId: "pc_lumen", event: "note_from_template", from: "2026-11-20T00:00:00.000Z", to: "2026-12-04T08:00:00.000Z" };
  afterEach(() => vi.restoreAllMocks());

  it("is listed once, in exactly this shape: the only product_events index with the event name in it", () => {
    const withEvent = FILE.indexes.filter((i) => i.collectionGroup === "product_events" && i.fields.some((f) => f.fieldPath === "event"));
    expect(withEvent.map((i) => `${i.queryScope} ${i.fields.map(has).join(", ")}`)).toEqual([`COLLECTION ${EXACT.join(", ")}`]);
  });

  it("serves the exact count's query as the tenant layer asks it: equality on the brand, connection and name, a range on receivedAt", async () => {
    const ops: string[] = [];
    await countProductEventsExact(ctx, ask, shapeRecordingFirestore(new FakeFirestore(), ops));
    expect(ops).toEqual(["where tenantId ==", "where connectionId ==", "where event ==", "where receivedAt >=", "where receivedAt <="]);
    expect(serves(ops, EXACT)).toBe(true);
    expect(serves(ops, NEWEST, "DESCENDING")).toBe(false);
  });

  it("is the index the Used count asks first, and the fallback uses only the events list's", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const exact: string[] = [];
    await productEventCount(ctx, ask, shapeRecordingFirestore(new FakeFirestore(), exact));
    expect(serves(exact, EXACT)).toBe(true);
    const both: string[] = [];
    await productEventCount(ctx, ask, shapeRecordingFirestore(failingFirestore(new FakeFirestore(), { countsNeedIndex: ["product_events"] }), both));
    const second = both.lastIndexOf("where tenantId ==");
    expect(serves(both.slice(0, second), EXACT)).toBe(true);
    expect(serves(both.slice(second), NEWEST, "DESCENDING")).toBe(true);
  });
});

/**
 * Maps, lists and long text nobody queries: exempt from automatic indexing, or every key, entry or
 * word is its own index entry. An exemption on a map covers its subfields, so measure.then,
 * measure.proposed, check.counted and decision.plan need no lines of their own.
 */
const EXEMPT: Record<string, string[]> = {
  // The delivery line (ADR-0038) is a map nobody queries; its due time, deliveryNextAt, keeps its
  // automatic index, which serves the lane's due list (a range and an order on that one field).
  work_tasks: ["description", "notes", "recent", "links", "typedLinks", "origin", "measure", "check", "delivery"],
  // A weekly retro entry's body (learning loops step 6) is a map of lines and counts nobody queries.
  work_log: ["note", "links", "before", "after", "decision", "check", "detail", "retro"],
  // A plan version kept in Work runs to 100,000 characters, and nothing queries its words (K's Work slice).
  work_plans: ["text"],
  // A coding session's newest 50 commits, and a summary of up to 40,000 characters: nothing queries them.
  work_sessions: ["commits"],
  work_session_notes: ["text"],
};

/**
 * The delivery lane's due list (ADR-0038) is a range and an order on deliveryNextAt alone, then
 * document id order, which the field's automatic single field index serves: no composite index,
 * and deliveryNextAt must never be exempt from automatic indexing.
 */
describe("the delivery lane's due list", () => {
  it("reads by deliveryNextAt alone, a field that keeps its automatic index", async () => {
    const ops: string[] = [];
    await listDueWorkDeliveries("us", new Date("2026-11-20T09:00:00.000Z"), {}, { regionDb: () => shapeRecordingFirestore(new FakeFirestore(), ops) });
    expect(ops).toEqual(["where deliveryNextAt <=", "orderBy deliveryNextAt", "orderBy __name__"]);
    expect(FILE.fieldOverrides.some((o) => o.collectionGroup === "work_tasks" && o.fieldPath === "deliveryNextAt")).toBe(false);
    expect(FILE.indexes.some((i) => i.collectionGroup === "work_tasks" && i.fields.some((f) => f.fieldPath === "deliveryNextAt"))).toBe(false);
  });
});

describe("the values Work stores", () => {
  it.each(Object.entries(EXEMPT).flatMap(([c, fields]) => fields.map((f) => [`${c}.${f}`, c, f] as const)))("%s is exempt from automatic indexing", (_name, collection, field) => {
    expect(FILE.fieldOverrides.some((o) => o.collectionGroup === collection && o.fieldPath === field && o.indexes.length === 0)).toBe(true);
  });

  it("adds no other exemption, and no time to live, on its collections", () => {
    const mine = FILE.fieldOverrides.filter((o) => o.collectionGroup in EXEMPT);
    expect(mine.map((o) => `${o.collectionGroup}.${o.fieldPath}`).sort()).toEqual(Object.entries(EXEMPT).flatMap(([c, fs]) => fs.map((f) => `${c}.${f}`)).sort());
    expect(mine.some((o) => o.ttl)).toBe(false);
  });

  it("is in no time to live setup: work_log rows go only when the organisation's Work is erased", () => {
    const ttl = readFileSync(join(process.cwd(), "infra", "lifecycle", "setup.sh"), "utf8");
    expect(ttl).toContain("product_events");
    expect(ttl).not.toMatch(/work_(?:tasks|log|plans|sessions|session_notes)/);
  });
});

/**
 * K's Work slice reads by equality alone, which single field indexes serve with no composite
 * index: a day's entries by kind of writer (people's 500 and coding agents' 200), and a task's
 * plan versions by step, sorted in memory. Document id order is the paging, as every other Work read.
 */
describe("K's counts and plan reads", () => {
  const equalityOnly = (ops: readonly string[]) => ops.every((o) => / ==$/.test(o) || o === "orderBy __name__" || o === "startAfter");

  it("count a day's entries by writer with equality alone", async () => {
    const ops: string[] = [];
    const db = shapeRecordingFirestore(new FakeFirestore(), ops);
    await countWorkLog(ORG, { day: "2026-11-26", kind: "entry", who: "coding_agent" }, { regionDb: () => db });
    expect(ops.slice(0, 4)).toEqual(["where organisationId ==", "where day ==", "where kind ==", "where source.who.kind =="]);
    expect(equalityOnly(ops)).toBe(true);
  });

  it("read a day's steps for How you ship with equality alone, on two fields that keep their automatic indexes (Work task 63)", async () => {
    for (const kind of ["entry", "delivery"] as const) {
      const ops: string[] = [];
      await pageWorkLogSteps("us", { day: "2026-11-26", kind, after: "wl_a" }, { regionDb: () => shapeRecordingFirestore(new FakeFirestore(), ops) });
      expect(ops.filter((o) => o.startsWith("where"))).toEqual(["where day ==", "where kind =="]);
      expect(equalityOnly(ops.filter((o) => !o.startsWith("select ")))).toBe(true);
    }
    expect(FILE.fieldOverrides.some((o) => o.collectionGroup === "work_log" && (o.fieldPath === "day" || o.fieldPath === "kind"))).toBe(false);
  });

  it("read an organisation's learned paths by the organisation alone (Work task 63)", async () => {
    const ops: string[] = [];
    await listWorkShipPaths(ORG, {}, { regionDb: () => shapeRecordingFirestore(new FakeFirestore(), ops) });
    expect(new Set(ops.filter((o) => o.startsWith("where")))).toEqual(new Set(["where organisationId =="]));
    expect(equalityOnly(ops.filter((o) => !o.startsWith("select ")))).toBe(true);
    expect(FILE.fieldOverrides.some((o) => o.collectionGroup === "work_ship_paths" && o.fieldPath === "organisationId")).toBe(false);
  });

  it("read what coding agents have waiting, for the limit, with equality alone (Work task 41)", async () => {
    const ops: string[] = [];
    const db = shapeRecordingFirestore(new FakeFirestore(), ops);
    const ctx = { tenantId: LUMEN_US, region: "us" as const, source: "system" as const };
    await waitingAgentSuggestions(ctx, { now: "2026-11-26T09:00:00.000Z", db });
    await waitingAgentDrafts(ctx, { now: "2026-11-26T09:00:00.000Z", db });
    expect([...new Set(ops.filter((o) => o.startsWith("where")))].sort()).toEqual(["where action ==", "where agent ==", "where state ==", "where tenantId =="]);
    expect(equalityOnly(ops)).toBe(true);
  });

  it("read a brand's open suggestions and drafts from coding agents for Review with equality alone, sorted in memory", async () => {
    const ops: string[] = [];
    await listOpenAgentActionsFrom({ tenantId: LUMEN_US, region: "us", source: "system" }, { action: "work_decision.draft", agent: "coding_agent", limit: 20, db: shapeRecordingFirestore(new FakeFirestore(), ops) });
    expect(ops.filter((o) => o.startsWith("where")).sort()).toEqual(["where action ==", "where agent ==", "where state ==", "where tenantId =="]);
    expect(ops.some((o) => o.startsWith("orderBy"))).toBe(false);
    expect(equalityOnly(ops)).toBe(true);
  });

  it("read a task's plan versions with equality alone", async () => {
    const ops: string[] = [];
    await listWorkPlans(ORG, "us", "wt_aaaaaaaaaaaaaaaaaaab", { step: "plan" }, { regionDb: () => shapeRecordingFirestore(new FakeFirestore(), ops) });
    expect(ops.filter((o) => o.startsWith("where"))).toEqual(["where organisationId ==", "where taskId ==", "where step =="]);
    expect(equalityOnly(ops)).toBe(true);
  });
});

/**
 * Coding sessions (K's Work slice, plan section 4) read by id, by equality alone, or by equality
 * with one array-contains (a task's sessions), which Firestore serves by merging its single field
 * indexes (question 14 keeps a composite index for later, if a task page is slow). Each sorted in
 * memory, in document id order as every other Work read.
 */
describe("coding sessions' reads", () => {
  const KEY = `wk_${"ninalaptop".padEnd(20, "a")}`;
  const wheres = (ops: readonly string[]) => [...new Set(ops.filter((o) => o.startsWith("where")))];
  const plain = (ops: readonly string[]) => ops.every((o) => / ==$/.test(o) || / array-contains$/.test(o) || o === "orderBy __name__" || o === "startAfter");
  const recorded = () => {
    const ops: string[] = [];
    return { ops, stores: { regionDb: () => shapeRecordingFirestore(new FakeFirestore(), ops) } };
  };

  it("read a task's sessions with equality and one array-contains", async () => {
    const r = recorded();
    await listWorkSessionsOfTask(ORG, "wt_aaaaaaaaaaaaaaaaaaab", r.stores);
    expect(wheres(r.ops)).toEqual(["where organisationId ==", "where taskIds array-contains"]);
    expect(plain(r.ops)).toBe(true);
  });

  it("read Today's sessions with no task, a key's sessions, and a session's notes with equality alone", async () => {
    const a = recorded();
    await listUnlinkedWorkSessions(ORG, { now: new Date("2026-11-26T09:00:00.000Z") }, a.stores);
    expect(wheres(a.ops)).toEqual(["where organisationId ==", "where linkedAny ==", "where lastDay =="]);
    const b = recorded();
    await listWorkSessionsOfKey(KEY, "us", { state: "active" }, b.stores);
    expect(wheres(b.ops)).toEqual(["where keyId ==", "where state =="]);
    const d = recorded();
    await listWorkSessionsOfKey(KEY, "us", { state: "active", days: ["2026-11-26", "2026-11-25"] }, d.stores);
    expect(wheres(d.ops)).toEqual(["where keyId ==", "where state ==", "where lastDay =="]);
    const c = recorded();
    await listWorkSessionNotes(ORG, `ws_${"a".repeat(20)}`, "us", c.stores);
    expect(wheres(c.ops)).toEqual(["where organisationId ==", "where sessionId =="]);
    for (const x of [a, b, c, d]) expect(plain(x.ops)).toBe(true);
  });

  it("count a key's sessions and a day's new ones with equality alone", async () => {
    const a = recorded();
    await countWorkSessionsOfKey(KEY, "us", a.stores);
    expect(a.ops).toEqual(["where keyId =="]);
    const b = recorded();
    await countWorkSessionsStarted(ORG, "2026-11-26", b.stores);
    expect(wheres(b.ops)).toEqual(["where organisationId ==", "where startDay =="]);
  });

  it("sum an organisation's month of transcripts with Firestore's sum(), served by MONTH_SUM", async () => {
    const r = recorded();
    await sumWorkTranscriptBytes(ORG, "2026-11", r.stores);
    // The same shape in each region, and no page of documents read.
    expect([...new Set(r.ops)]).toEqual(["where organisationId ==", "where transcript.month ==", "aggregate sum transcript.monthBytes"]);
    expect(indexed("work_sessions", MONTH_SUM)).toBe(true);
  });

  it("while that index is missing or building, sum from an equality read of each session's monthBytes", async () => {
    const ops: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await sumWorkTranscriptBytes(ORG, "2026-11", { regionDb: () => shapeRecordingFirestore(refusingAggregates(new FakeFirestore()), ops) });
    } finally {
      warn.mockRestore();
    }
    const read = ops.filter((o) => !o.startsWith("aggregate "));
    expect(wheres(read)).toEqual(["where organisationId ==", "where transcript.month =="]);
    // Only the bytes kept that month are read back.
    expect(read).toContain("select transcript.monthBytes");
    expect(plain(read.filter((o) => !o.startsWith("select ")))).toBe(true);
  });
});

/**
 * Whether the organisation builds software (K's Work slice, decision 23): with no connected repo,
 * one read of work_keys of at most 20, `brandId` `in` the brands and `revokedAt` null. Equality
 * filters only, which Firestore serves by merging its single field indexes, so no composite index;
 * the expiry is checked on the key it finds. Neither field may lose its single field index.
 */
describe("the organisation builds software check", () => {
  it("reads one key with equality filters alone, no order and no range", async () => {
    const ops: string[] = [];
    await hasLiveWorkKeyIn(["ten_lumen", "ten_lumen-eu"], new Date("2026-11-26T09:00:00.000Z"), shapeRecordingFirestore(new FakeFirestore(), ops));
    expect(ops).toEqual(["where brandId in", "where revokedAt =="]);
    expect(ops.some((o) => o.startsWith("orderBy") || /(<|>)=?$/.test(o))).toBe(false);
  });

  it("needs no composite index, and keeps both fields' single field indexes", () => {
    expect(FILE.indexes.filter((i) => i.collectionGroup === "work_keys")).toEqual([]);
    expect(FILE.fieldOverrides.filter((o) => o.collectionGroup === "work_keys" && (o.fieldPath === "brandId" || o.fieldPath === "revokedAt"))).toEqual([]);
  });

  it("reads nothing with no brand", async () => {
    const ops: string[] = [];
    expect(await hasLiveWorkKeyIn([], new Date("2026-11-26T09:00:00.000Z"), shapeRecordingFirestore(new FakeFirestore(), ops))).toBe(false);
    expect(ops).toEqual([]);
  });
});
