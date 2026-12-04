import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every query lists make (piece E), by shape, and the index it needs in firestore.indexes.json.
 * Only Firestore itself refuses a query with no index (the emulator and the fake serve anything),
 * so a new query shape added without its index passes every other test and fails once deployed.
 * Add a line here with every new query.
 *
 * Every shape filters on `tenantId ==` first: the tenant layer adds it.
 */
interface Shape {
  collection: string;
  /** Equality filters besides the tenant, in index order. */
  eq?: string[];
  /** An array-contains filter, after the equality filters. */
  contains?: string;
  order: string;
  desc?: boolean;
  /** Where the query is made. */
  by: string;
}

const SHAPES: Shape[] = [
  // A board column and its next page, newest in stage first, ties by id (the index keeps __name__ in its order).
  { collection: "list_entries", eq: ["listId", "stage"], order: "stageAt", desc: true, by: "stagePage and readTable with a stage (src/lib/lists/read.ts), resolveSource from another list's stage (src/lib/lists/sources.ts)" },
  // A stage's stale count: a range on stageAt after the equalities, ordered the index's way.
  { collection: "list_entries", eq: ["listId", "stage"], order: "stageAt", desc: true, by: "countStaleEntries (src/lib/tenant/listEntries.ts)" },
  // The table's pages, newest added first, and the 2,000 newest a sort reads.
  { collection: "list_entries", eq: ["listId"], order: "addedAt", desc: true, by: "readTable and readBoard's No longer in use column (src/lib/lists/read.ts)" },
  // Find in a list and Add to a list's Find: People's and Companies' search words (indexes from before).
  { collection: "contacts", contains: "searchTokens", order: "sortKey", desc: true, by: "readTable with q and findCandidatesRequest (src/lib/lists)" },
  { collection: "companies", contains: "searchTokens", order: "updatedAt", desc: true, by: "readTable with q and findCandidatesRequest (src/lib/lists)" },
  // Add all from an idea's sign-ups or a group: People's tags (an index from before).
  { collection: "contacts", contains: "memberOf", order: "sortKey", desc: true, by: "resolveSource (src/lib/lists/sources.ts)" },
  // One entry's history: its record's rows, newest first (an index from before).
  { collection: "ontology_events", eq: ["subjectKey"], order: "at", desc: true, by: "entryEvents (src/lib/lists/adminApi.ts)" },
];

/**
 * Served with no composite index: equality filters only, which Firestore serves by merging its
 * single-field indexes. Listed so a later change that adds an order or a range comes here first.
 */
export const EQUALITY_ONLY = [
  "list_entries: listId (a list's count)",
  "list_entries: listId, stage (a stage's count)",
  "list_entries: personId (a person's lists, their erase, export and repoint)",
  "list_entries: companyId (a company's lists, its erase and removal)",
];

type IndexField = { fieldPath: string; order?: string; arrayConfig?: string };
const FILE = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as {
  indexes: Array<{ collectionGroup: string; queryScope: string; fields: IndexField[] }>;
  fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; indexes: unknown[] }>;
};

const want = (s: Shape): string[] => [
  "tenantId:ASCENDING",
  ...(s.eq ?? []).map((f) => `${f}:ASCENDING`),
  ...(s.contains ? [`${s.contains}:CONTAINS`] : []),
  `${s.order}:${s.desc ? "DESCENDING" : "ASCENDING"}`,
];
const has = (f: IndexField) => `${f.fieldPath}:${f.order ?? f.arrayConfig ?? "?"}`;

describe("the indexes lists' queries need", () => {
  it.each(SHAPES.map((s) => [`${s.collection}: ${want(s).join(", ")}`, s] as const))("%s", (_name, shape) => {
    const found = FILE.indexes.some((i) => i.collectionGroup === shape.collection && i.queryScope === "COLLECTION" && i.fields.map(has).join("|") === want(shape).join("|"));
    expect(found, `${shape.by} needs ${shape.collection} (${want(shape).join(", ")}) in firestore.indexes.json`).toBe(true);
  });

  it("add exactly two composites on list_entries and one field exemption", () => {
    expect(FILE.indexes.filter((i) => i.collectionGroup === "list_entries")).toHaveLength(2);
    const overrides = FILE.fieldOverrides.filter((o) => o.collectionGroup === "list_entries");
    expect(overrides).toEqual([{ collectionGroup: "list_entries", fieldPath: "values", indexes: [] }]);
    expect(EQUALITY_ONLY.length).toBeGreaterThan(0);
  });
});
