import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ONTOLOGY } from "@/lib/ontology/registry";
import type { OntologyType } from "@/lib/ontology/types";
import { wholeBrandRows } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { DELETE_PLAN, foldersOf, kindsIn, placeOf, placesThat, rowsPlace, type DeleteLine } from "./deletePlan";

/**
 * Delete a brand deletes what this list says and nothing else, so the list is held to the data map:
 * a place with no line would be a brand's data left behind for good.
 */

type Kinds = readonly Pick<OntologyType, "name" | "home" | "stores">[];

/** Where the list and the data map disagree, each saying what to do about it. */
function problems(types: Kinds, plan: Readonly<Record<string, DeleteLine>> = DELETE_PLAN): string[] {
  const known = new Map(types.flatMap((type) => type.stores.map((store) => [placeOf(store), type.name] as const)));
  return [
    ...[...known].filter(([place]) => !(place in plan)).map(
      ([place, name]) =>
        `${place} (${name}) has no line in DELETE_PLAN, so deleting a brand would leave it behind. Add one in src/lib/brands/deletePlan.ts: ROWS when every row carries the brand's id in tenantId, FILES when it is in the brand's folder of the files bucket, a step deleteSteps.ts does, { stays: "why" } when it is kept, or { noBrands: "why" } when nothing in it is any brand's.`,
    ),
    ...Object.keys(plan).filter((place) => !known.has(place)).map((place) => `${place} is in DELETE_PLAN and nowhere in the data map. Take its line out, or name the place as src/lib/ontology/registry.ts does.`),
  ];
}

const lineOf = (place: string) => DELETE_PLAN[place]!;
const homesOf = (place: string) => ONTOLOGY.filter((type) => type.stores.some((store) => placeOf(store) === place)).map((type) => type.home);

describe("the list of what goes with a brand", () => {
  it("has a line for every place in the data map, and for nothing else", () => {
    expect(problems(ONTOLOGY)).toEqual([]);
  });

  it("fails on a place nobody decided about, and on one that is gone", () => {
    const made: Kinds = [...ONTOLOGY, { name: "Gift card", home: "brand", stores: [{ collection: "gift_cards", db: "regional", definedIn: "src/lib/tenant/repository.ts" }] }];
    expect(problems(made)).toEqual([expect.stringContaining("regional:gift_cards (Gift card) has no line in DELETE_PLAN")]);
    expect(problems(ONTOLOGY, { ...DELETE_PLAN, "regional:old_things": { goes: "rows" } })).toEqual([expect.stringContaining("regional:old_things is in DELETE_PLAN and nowhere in the data map")]);
  });

  it("keeps nothing that is in the brand's own region, its files, its search index or Vizzy's memory", () => {
    const kept = Object.entries(DELETE_PLAN).flatMap(([place, line]) => ("goes" in line ? [] : [place]));
    expect(kept.filter((place) => /^(regional|search|gcs|memory_bank|agent_sessions):/.test(place))).toEqual([]);
  });

  it("says why each thing that stays does, in words the person deleting reads", () => {
    const words = Object.values(DELETE_PLAN).flatMap((line) => ("goes" in line ? [] : "stays" in line ? [line.stays] : [line.noBrands]));
    expect(words.length).toBeGreaterThan(10);
    for (const said of words) {
      expect(said).toMatch(/^[A-Z].+\.$/);
      expect([...dashesIn(said), ...aiTellsIn(said)], said).toEqual([]);
    }
  });

  it("leaves an organisation's things to the step that knows whether it has other brands", () => {
    for (const place of Object.keys(DELETE_PLAN)) {
      const line = lineOf(place);
      if (homesOf(place).includes("organisation") && "goes" in line) expect(line.goes, place).toBe("organisation");
    }
    expect(placesThat("organisation").filter((place) => !homesOf(place).includes("organisation"))).toEqual(["control:organisations", "control:loop_lane"]);
  });

  it("deletes rows only where each one carries its brand's id", () => {
    for (const place of [...placesThat("rows"), ...placesThat("under")]) {
      const files = new Set(ONTOLOGY.flatMap((type) => type.stores.filter((store) => placeOf(store) === place).map((store) => store.definedIn)));
      for (const file of files) expect(readFileSync(file, "utf8"), `${place}, in ${file}`).toMatch(/\btenantId\b|\bTENANT_FIELD\b/);
    }
  });

  it("knows its folders in the files bucket, and only its own", () => {
    expect(foldersOf("ten_acme").sort()).toEqual(["brand/ten_acme/", "ten_acme/", "waiting-screens/ten_acme/", "workspace/ten_acme/"]);
  });

  it("names what a place holds as the data map does", () => {
    expect(kindsIn("regional:signups")).toEqual(["Sign-up"]);
    expect(kindsIn("regional:raise_docs")).toEqual(["Raise document", "Investor update"]);
    // The brand's record holds its kit too, but it is the brand's.
    expect(kindsIn("control:tenants")).toEqual(["Brand"]);
    expect(kindsIn("gcs:brand/{tenantId}/")).toEqual(["Brand kit", "Brand skill"]);
  });

  it("reads a place's name as the collection it is", () => {
    expect(rowsPlace("control:launch_keys")).toEqual({ db: "control", collection: "launch_keys" });
    expect(rowsPlace("regional:workspaces/{workspaceId}/content_plans")).toEqual({ db: "regional", collection: "content_plans", under: "workspaces" });
    for (const place of ["gcs:brand/{tenantId}/{file}", "regional:people/{personId}/notes"]) expect(() => rowsPlace(place)).toThrow(/isn't rows/);
  });
});

describe("two brands side by side", () => {
  /** One row for each brand in every place whose rows go, under an idea or programme of its own where it sits in one. */
  const seedAll = (db: FakeFirestore, tenantId: string) => {
    for (const place of [...placesThat("rows"), ...placesThat("under")]) {
      const { collection, under } = rowsPlace(place);
      db.seed(under ? `${under}/${tenantId}_${under}/${collection}` : collection, `${tenantId}_${under ?? collection}`, { tenantId, words: `${tenantId}'s own` });
    }
  };
  const left = (db: FakeFirestore, tenantId: string) => [...db.cols].flatMap(([name, rows]) => [...rows.values()].filter((row) => row.tenantId === tenantId).map(() => name));

  it("every row of the one goes, and the other keeps every one of its own", async () => {
    const db = new FakeFirestore();
    // One's id starts with the other's.
    for (const id of ["ten_acme", "ten_acme-two", "ten_other"]) seedAll(db, id);
    const all = left(db, "ten_acme-two").length;
    expect(all).toBe(placesThat("rows").length + placesThat("under").length);
    const rows = wholeBrandRows({ tenantId: "ten_acme", region: "eu", source: "system" }, db);
    let counted = 0;
    for (const place of [...placesThat("under"), ...placesThat("rows")]) {
      const count = await rows.count(rowsPlace(place));
      expect(count, place).toBe(1);
      counted += await rows.deleteAll(rowsPlace(place));
    }
    expect(counted).toBe(all);
    expect(left(db, "ten_acme")).toEqual([]);
    const kept = [...db.cols].flatMap(([name, docs]) => [...docs].map(([id, row]) => `${name}/${id} ${JSON.stringify(row)}`));
    expect(kept.filter((row) => /ten_acme(?!-two)/.test(row))).toEqual([]);
    expect(left(db, "ten_acme-two")).toHaveLength(all);
    expect(left(db, "ten_other")).toHaveLength(all);
  });
});
