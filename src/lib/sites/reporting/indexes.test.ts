import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every query page reports and take downs make, and the index it needs in firestore.indexes.json.
 * Only Firestore itself refuses a query with no index (the emulator and the fake serve anything),
 * so a new query shape added without its index passes every other test and fails once deployed.
 * Add a line here with every new query. These sit in the control plane, so no tenant filter is added.
 */

type IndexField = { fieldPath: string; order?: string };
const FILE = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as {
  indexes: Array<{ collectionGroup: string; queryScope: string; fields: IndexField[] }>;
  fieldOverrides: Array<{ collectionGroup: string; fieldPath: string }>;
};

/** Composite indexes, field by field in order. */
const SHAPES = [
  // The Page reports lists: the newest 300 in a state, newest first (listPageReports, src/lib/tenant/pageReports.ts).
  { collection: "page_reports", fields: ["state:ASCENDING", "createdAt:DESCENDING"], by: "listPageReports" },
];

/**
 * Served with no composite index: equality filters only, which Firestore serves by merging its
 * single-field indexes. Listed so a later change that adds an order or a range comes here first.
 */
export const EQUALITY_ONLY = [
  "page_reports: tenantId, campaignId (an idea's reports, their erase)",
  "page_reports: tenantId, campaignId, state (take down and restore deciding every report on the page, the 20 open a page keeps)",
  "page_takedowns: read by id only",
];

const has = (f: IndexField) => `${f.fieldPath}:${f.order ?? "?"}`;

describe("the indexes page reports need", () => {
  it.each(SHAPES.map((s) => [`${s.collection}: ${s.fields.join(", ")}`, s] as const))("%s", (_name, shape) => {
    const found = FILE.indexes.some((i) => i.collectionGroup === shape.collection && i.queryScope === "COLLECTION" && i.fields.map(has).join("|") === shape.fields.join("|"));
    expect(found, `${shape.by} needs ${shape.collection} (${shape.fields.join(", ")}) in firestore.indexes.json`).toBe(true);
  });

  it("add exactly one composite on page_reports, none on page_takedowns, and no field exemption that would stop the equality reads", () => {
    expect(FILE.indexes.filter((i) => i.collectionGroup === "page_reports")).toHaveLength(1);
    expect(FILE.indexes.filter((i) => i.collectionGroup === "page_takedowns")).toEqual([]);
    expect(FILE.fieldOverrides.filter((o) => o.collectionGroup === "page_reports" || o.collectionGroup === "page_takedowns")).toEqual([]);
    expect(EQUALITY_ONLY.length).toBeGreaterThan(0);
  });
});
