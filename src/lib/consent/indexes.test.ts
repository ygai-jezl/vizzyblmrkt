import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The consent record's queries (piece F), by shape, and what firestore.indexes.json holds for it.
 * Only Firestore itself refuses a query with no index (the emulator and the fake serve anything),
 * so a new shape added without its index passes every other test and fails once deployed.
 *
 * No composite index is new: the Proof's history reads a person's events through the timeline's own
 * index (tenantId, personId, at desc), and the backfill's cut off reads consent rows by their kind
 * alone, equality only, which Firestore serves by merging single-field indexes. `contacts.consents`
 * is exempt from automatic indexing, as `products`, `optOuts` and `fields` are: nothing queries
 * inside it, and its keys are many.
 */

type IndexField = { fieldPath: string; order?: string; arrayConfig?: string };
const FILE = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as {
  indexes: Array<{ collectionGroup: string; queryScope: string; fields: IndexField[] }>;
  fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; indexes: unknown[] }>;
};

export const EQUALITY_ONLY = ["ontology_events: kind (the backfill's cut off, paged by id)"];

describe("the consent record's indexes", () => {
  it("reads a person's history through the timeline's index", () => {
    const shape = ["tenantId:ASCENDING", "personId:ASCENDING", "at:DESCENDING"];
    const found = FILE.indexes.some((i) => i.collectionGroup === "ontology_events" && i.fields.map((f) => `${f.fieldPath}:${f.order ?? f.arrayConfig}`).join("|") === shape.join("|"));
    expect(found).toBe(true);
    expect(EQUALITY_ONLY.length).toBeGreaterThan(0);
  });

  it("exempts contacts.consents from automatic indexing, in the shape the other contacts exemptions have", () => {
    const contacts = FILE.fieldOverrides.filter((o) => o.collectionGroup === "contacts");
    expect(contacts).toContainEqual({ collectionGroup: "contacts", fieldPath: "consents", indexes: [] });
    for (const o of contacts) expect(Object.keys(o).sort()).toEqual(["collectionGroup", "fieldPath", "indexes"]);
  });
});
