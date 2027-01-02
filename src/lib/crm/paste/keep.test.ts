import { describe, expect, it } from "vitest";
import type { FieldType, RecordField, RecordFieldObject } from "@/lib/types/recordField";
import { parseSheet, type Sheet } from "./parse";
import { inferType, missingOptions, partsOf, planColumns, readKeepRows, storedValue, withVizzyMatches } from "./keep";

/** Made-up firms and people only, at .test and example.com. */

let n = 0;
function field(label: string, type: FieldType = "text", object: RecordFieldObject = "company", extra: Partial<RecordField> = {}): RecordField {
  n += 1;
  const options = extra.options ?? (["select", "multi_select", "status"].includes(type) ? [] : undefined);
  return {
    key: `fld_${String(n).padStart(12, "0")}`,
    label,
    type,
    object,
    ...(options ? { options } : {}),
    archivedAt: null,
    archivedBy: null,
    replacedBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    createdBy: "u1",
    ...extra,
  } as RecordField;
}
const opts = (...labels: string[]) => labels.map((label, i) => ({ id: `opt_${String(i + 1).padStart(8, "0")}`, label }));

function sheetOf(text: string): Sheet {
  const p = parseSheet(text);
  if (!p.ok) throw new Error(p.error);
  return p.sheet;
}

/** The kit's 15 headers, three made-up rows and a repeat. */
const KIT = [
  "First Name,Last Name,Title,Personal Linkedin URL,Company Name,Website,Company Linkedin URL,Investor City,Investor State,Investor's Country,Fund HQ,Total Number of Investments,Recent Investments,Sectors,Stages",
  'Jo,Example,General Partner,https://www.linkedin.com/in/jo-example,Meadow Seed Fund,meadowseed.test,https://www.linkedin.com/company/meadow-seed,Austin,TX,United States,San Francisco,212,"Acme, Brightpath, Coastline","Fintech, Health","Seed, Series A"',
  'Kim,Sample,Partner,linkedin.com/in/kim-sample,Oak Lane Capital,oaklane.test,https://www.linkedin.com/company/oak-lane,London,,United Kingdom,London,48,"Dovetail, Ember","Fintech, Climate","Pre-seed, Seed"',
  'Lee,Test,Principal,https://uk.linkedin.com/in/lee-test/,Cobble Street Capital,cobble.test,,Berlin,,Germany,Berlin,90,"Fable, Grove","Health, Climate","Seed"',
  'Mo,Person,Associate,https://www.linkedin.com/in/mo-person,Meadow Seed Fund,meadowseed.test,https://www.linkedin.com/company/meadow-seed,Austin,TX,United States,San Francisco,212,"Acme","Fintech","Seed"',
  'Ann,Demo,Partner,https://www.linkedin.com/in/ann-demo,Birch Ventures,birch.test,https://www.linkedin.com/company/birch,New York,NY,United States,New York,300,"Hops, Ivy","Fintech, Health","Seed, Series A"',
].join("\n");

describe("planColumns: the kit's list on a brand with no fields", () => {
  const sheet = sheetOf(KIT);
  const plan = planColumns(sheet, { person: [], company: [] });

  it("keeps all 15 columns", () => {
    expect(plan.left).toEqual([]);
    expect(plan.linkedin).toBe(true);
    expect(plan.isHeader).toBe(true);
  });

  it("offers one field each, with its type and list, and Location from three columns", () => {
    const shown = plan.items.map((i) => [i.label, i.object, i.type, i.kind, i.headers.length]);
    expect(shown).toEqual([
      ["Location", "person", "text", "new", 3],
      ["Title", "person", "text", "new", 1],
      ["Company Linkedin URL", "company", "link", "new", 1],
      ["Fund HQ", "company", "text", "new", 1],
      ["Total Number of Investments", "company", "number", "new", 1],
      ["Recent Investments", "company", "text", "new", 1],
      ["Sectors", "company", "multi_select", "new", 1],
      ["Stages", "company", "multi_select", "new", 1],
    ]);
    expect(plan.items.find((i) => i.label === "Sectors")!.options).toEqual(["Fintech", "Health", "Climate"]);
    expect(plan.items.find((i) => i.label === "Fund HQ")!.type).toBe("text");
    expect(plan.items.find((i) => i.label === "Title")!.vizzyReads).toBe(true);
    expect(plan.items.every((i) => i.ticked)).toBe(true);
  });

  it("reads each row as a person and their firm, linked; a second partner at a firm adds no second firm", () => {
    const r = readKeepRows(sheet, plan);
    expect(r.left).toEqual([]);
    const people = r.rows.filter((x) => x.kind === "person");
    const firms = r.rows.filter((x) => x.kind === "company");
    expect(people.map((p) => p.kind === "person" && [p.key, p.firm, p.linkedin])).toEqual([
      ["li:jo-example", "meadowseed.test", "https://www.linkedin.com/in/jo-example"],
      ["li:kim-sample", "oaklane.test", "https://www.linkedin.com/in/kim-sample"],
      ["li:lee-test", "cobble.test", "https://www.linkedin.com/in/lee-test"],
      ["li:mo-person", "meadowseed.test", "https://www.linkedin.com/in/mo-person"],
      ["li:ann-demo", "birch.test", "https://www.linkedin.com/in/ann-demo"],
    ]);
    expect(firms.map((f) => f.kind === "company" && f.domain)).toEqual(["meadowseed.test", "oaklane.test", "cobble.test", "birch.test"]);
    const loc = plan.items.find((i) => i.label === "Location")!.id;
    const jo = people[0]!;
    expect(jo.cells[loc]).toBe("Austin, TX, United States");
    const kim = people[1]!;
    expect(kim.cells[loc]).toBe("London, United Kingdom");
    // Person columns stay on the person, firm columns on the firm.
    const title = plan.items.find((i) => i.label === "Title")!.id;
    expect(jo.cells[title]).toBe("General Partner");
    expect(firms[0]!.cells[title]).toBeUndefined();
  });
});

describe("planColumns: the look-alike check decides", () => {
  it("uses fields the brand has by name and meaning, and asks when only close", () => {
    const hq = field("HQ city");
    const sectors = field("Sectors", "multi_select", "company", { options: opts("Fintech", "Health") });
    const portfolio = field("Portfolio size", "number");
    const notes = field("Investment notes");
    const plan = planColumns(sheetOf(KIT), { person: [], company: [hq, sectors, portfolio, notes] });
    const by = (label: string) => plan.items.find((i) => i.headers.includes(label))!;
    expect(by("Fund HQ")).toMatchObject({ kind: "existing", fieldKey: hq.key, reason: "synonym" });
    expect(by("Sectors")).toMatchObject({ kind: "existing", fieldKey: sectors.key, reason: "same_name" });
    expect(by("Total Number of Investments")).toMatchObject({ kind: "existing", fieldKey: portfolio.key, reason: "synonym" });
    expect(by("Recent Investments")).toMatchObject({ kind: "ask", fieldKey: notes.key, reason: "shared_word" });
  });

  it("never fills the investor board's Stage from the kit's Stages", () => {
    const stage = field("Stage", "status", "person", { preset: "raise.stage", options: opts("Research", "Contacted") });
    const plan = planColumns(sheetOf(KIT), { person: [stage], company: [] });
    const stages = plan.items.find((i) => i.headers.includes("Stages"))!;
    expect(stages).toMatchObject({ kind: "new", object: "company", label: "Stages" });
  });

  it("two columns of one paste that mean the same make one new field when one only repeats the other, and two when they differ", () => {
    const made = (last: string) => planColumns(sheetOf(`Website,Industry,Sectors\nmeadowseed.test,Fintech,Fintech\noaklane.test,Health,${last}`), { person: [], company: [] }).items.map((i) => [i.label, i.headers]);
    expect(made("Health")).toEqual([["Industry", ["Industry", "Sectors"]]]);
    expect(made("Climate")).toEqual([
      ["Industry", ["Industry"]],
      ["Sectors", ["Sectors"]],
    ]);
  });

  it("a mostly empty column is offered unticked", () => {
    const rows = Array.from({ length: 12 }, (_, i) => `jo${i}@example.com,${i === 0 ? "Met at a demo day" : ""}`);
    const plan = planColumns(sheetOf(["Email,Notes 2", ...rows].join("\n")), { person: [], company: [] });
    expect(plan.items[0]).toMatchObject({ label: "Notes 2", object: "person", ticked: false, filled: 1 });
  });

  it("shows a day as a column's example, and never someone's email or phone", () => {
    const plan = planColumns(sheetOf("Website,Last close date,Reach\nmeadowseed.test,2026-11-11,+44 7700 900123\noaklane.test,2026-10-02,jo@example.com"), { person: [], company: [] });
    expect(plan.items.map((i) => [i.label, i.type, i.example])).toEqual([
      ["Last close date", "date", "2026-11-11"],
      ["Reach", "text", null],
    ]);
  });

  it("Vizzy's matches turn new fields into questions, never into answers", () => {
    const ps = field("Liquidity events", "number");
    const plan = planColumns(sheetOf("Website,Exits\nmeadowseed.test,12\noaklane.test,3"), { person: [], company: [ps] });
    expect(plan.items[0]!.kind).toBe("new");
    const asked = withVizzyMatches(plan, [{ item: plan.items[0]!.id, fieldKey: ps.key }], { person: [], company: [ps] });
    expect(asked.items[0]).toMatchObject({ kind: "ask", fieldKey: ps.key, reason: "vizzy" });
    // A field Vizzy names that the brand doesn't have changes nothing.
    expect(withVizzyMatches(plan, [{ item: plan.items[0]!.id, fieldKey: "fld_nothere00000" }], { person: [], company: [ps] }).items[0]!.kind).toBe("new");
  });
});

describe("rows", () => {
  it("leaves out a row with nothing to reach or key", () => {
    const plan = planColumns(sheetOf("First Name,Title\nJo,Partner"), { person: [], company: [] });
    const r = readKeepRows(sheetOf("First Name,Title\nJo,Partner"), plan);
    expect(r.rows).toEqual([]);
    expect(r.left).toEqual([{ row: 2, reason: "no_contact" }]);
  });

  it("email stays the key when a row has both, with the profile kept", () => {
    const text = "Email,LinkedIn\njo@example.com,linkedin.com/in/jo-example";
    const sheet = sheetOf(text);
    const r = readKeepRows(sheet, planColumns(sheet, { person: [], company: [] }));
    expect(r.rows[0]).toMatchObject({ kind: "person", key: "jo@example.com", linkedin: "https://www.linkedin.com/in/jo-example" });
  });
});

describe("types and values", () => {
  it("works out a type from the values", () => {
    expect(inferType(["https://a.test", "www.b.test"]).type).toBe("link");
    expect(inferType(["1", "2,500", "3.5"]).type).toBe("number");
    expect(inferType(["2026-01-02", "2025-12-31"]).type).toBe("date");
    expect(inferType(["Yes", "no", "yes"]).type).toBe("checkbox");
    expect(inferType(["Fintech, Health", "Health", "Climate, Fintech", "Climate, Health"])).toEqual({ type: "multi_select", options: ["Fintech", "Health", "Climate"] });
    expect(inferType(["A", "B", "A", "B", "A", "A", "B", "A", "B"])).toEqual({ type: "select", options: ["A", "B"] });
    expect(inferType(["A", "B", "A", "B", "A", "A", "B"]).type).toBe("text");
    expect(inferType(["Acme, Brightpath, Coastline", "Dovetail, Ember", "Fable, Grove"]).type).toBe("text");
    expect(inferType([]).type).toBe("text");
  });

  it("takes a list apart, but never an amount at its own commas", () => {
    expect(partsOf("Seed,Series A; Growth|Seed, 2025")).toEqual(["Seed", "Series A", "Growth", "Seed", "2025"]);
    for (const amount of ["$1,000,000", "$500,000 - $2,000,000", "₹2,00,00,000", "10,000+"]) expect(partsOf(amount)).toEqual([amount]);
    expect(partsOf("£1,000, £2,000,£3,000")).toEqual(["£1,000", "£2,000", "£3,000"]);
    // Nor is one between two ranges, as bands of size are written.
    expect(partsOf("11-50,51-200,201-500,501-1000")).toEqual(["11-50", "51-200", "201-500", "501-1000"]);
    // The smallest and the largest of them can be open ended.
    expect(partsOf("50-249,250+")).toEqual(["50-249", "250+"]);
    expect(partsOf("201-500, 501+")).toEqual(["201-500", "501+"]);
    expect(partsOf("<100,100-500,500+")).toEqual(["<100", "100-500", "500+"]);
    expect(partsOf("Under 100,100\u2013500")).toEqual(["Under 100", "100\u2013500"]);
    expect(partsOf("0-100,100-250")).toEqual(["0-100", "100-250"]);
    expect(partsOf("0-99,100+")).toEqual(["0-99", "100+"]);
    for (const first of ["Less than 100", "Fewer than 100", "Up to 100", "Below 100", "\u2264100"]) expect(partsOf(`${first},100-500`)).toEqual([first, "100-500"]);
    for (const amount of ["$50,000-100,000", "\u00a3250,000-500,000+", "\u00a31,500-2,500+", "\u00a31,500 - 2,500", "\u00a31,000-2,500+", "\u00a310,000-100,250+", "100-1,500+"]) expect(partsOf(amount)).toEqual([amount]);
    // A comma after a word is never an amount's.
    expect(partsOf("Harbour Row,500 Lane")).toEqual(["Harbour Row", "500 Lane"]);
    // Years, and small numbers, are a list.
    expect(partsOf("2024,2025,2026")).toEqual(["2024", "2025", "2026"]);
    expect(partsOf("1,2,3")).toEqual(["1", "2", "3"]);
  });

  it("keeps a list's cheques whole", () => {
    const cheques = ["$500,000", "$1,000,000", "$250,000", "$500,000", "$100,000", "$1,000,000", "$250,000", "$500,000", "$2,000,000", "$100,000", "$1,000,000", "$250,000"];
    expect(inferType(cheques, "Smallest cheque")).toEqual({ type: "text", options: [] });
    expect(inferType(cheques.map((c) => `${c} - $5,000,000`), "Cheque size").type).toBe("text");
    expect(inferType([...cheques, ...cheques], "Smallest cheque")).toEqual({ type: "select", options: ["$500,000", "$1,000,000", "$250,000", "$100,000", "$2,000,000"] });
    // Each amount on a list of them is a choice.
    expect(inferType(["$250,000, $1,000,000", "$1,000,000", "$250,000, $500,000", "$500,000, $1,000,000"], "Cheques").options).toEqual(["$250,000", "$1,000,000", "$500,000"]);
  });

  it("stores values as the field holds them, matching options' variants", () => {
    const sectors = field("Sectors", "multi_select", "company", { options: opts("Fintech", "Health") });
    expect(storedValue(sectors, "FinTech, health, Robotics")).toEqual(["opt_00000001", "opt_00000002"]);
    expect(missingOptions(sectors, "FinTech, health, Robotics")).toEqual(["Robotics"]);
    expect(storedValue(field("N", "number"), "1,250")).toBe(1250);
    expect(storedValue(field("L", "link"), "www.example.test")).toBe("https://www.example.test");
    expect(storedValue(field("T"), "x".repeat(2500))).toHaveLength(2000);
  });
});
