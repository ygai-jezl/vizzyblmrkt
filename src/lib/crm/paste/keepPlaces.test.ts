import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList } from "@/lib/audience/fieldList";
import { personIdOf } from "@/lib/audience/personSync";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import type { Company } from "@/lib/types/company";
import type { Contact } from "@/lib/types/contact";
import type { FieldType, RecordField, RecordFieldObject } from "@/lib/types/recordField";
import { addPasteBatch } from "./apply";
import { readPaste, type PasteDeps } from "./batch";
import { planColumns, readKeepRows, type PlanItem } from "./keep";
import { parseSheet } from "./parse";
import { addField } from "./testing/world";

/**
 * A place stays with the firm: on a row with a firm and nobody to reach, City, State, Country and
 * Location say where the firm is, so they go to Companies, each to a field of its own. On a row with a
 * person they stay the person's, joined as one Location as before. Made-up firms and people only, at
 * .test and example.com.
 */

function field(key: string, label: string, object: RecordFieldObject = "company", type: FieldType = "text"): RecordField {
  return { key: `fld_${key.padStart(12, "0")}`, label, type, object, archivedAt: null, archivedBy: null, replacedBy: null, createdAt: "2026-12-01T00:00:00.000Z", createdBy: "u1" } as RecordField;
}

/** The plan and every row's cells by the name of the field they go to. */
function readList(text: string, fields: { person?: RecordField[]; company?: RecordField[] } = {}, check = true) {
  const parsed = parseSheet(text, { wide: check });
  if (!parsed.ok) throw new Error(parsed.error);
  const plan = planColumns(parsed.sheet, { person: fields.person ?? [], company: fields.company ?? [] }, { check });
  const read = readKeepRows(parsed.sheet, plan);
  const named = (cells: Record<string, string>) => Object.fromEntries(Object.entries(cells).map(([id, v]) => [nameOf(plan.items.find((i) => i.id === id)!), v]));
  const rows = read.rows.map((r) => [r.kind === "person" ? r.key : r.domain, named(r.cells)] as const);
  return { plan, read, rows, items: plan.items.map((i) => [i.headers.join(", "), i.object, i.kind, nameOf(i)]) };
}
const nameOf = (i: PlanItem) => (i.kind === "existing" ? i.fieldLabel! : i.label);

describe("a list of firms, with nobody to reach", () => {
  it("keeps Country with the firm, under its own name, and makes nothing on People", () => {
    const { items, rows, plan } = readList("Firm,Website,Country\nHarbour Row,harbourrow.test,United Kingdom\nFennel Street,fennelstreet.test,Germany");
    expect(items).toEqual([["Country", "company", "new", "Country"]]);
    expect(rows).toEqual([
      ["harbourrow.test", { Country: "United Kingdom" }],
      ["fennelstreet.test", { Country: "Germany" }],
    ]);
    // It says something about the firm itself, so Vizzy may read it, as a sector or a stage.
    expect(plan.items[0]).toMatchObject({ ticked: true, vizzyReads: true, filled: 2, example: "United Kingdom" });
    expect(plan.items[0]!.rows).toBeUndefined();
  });

  it.each([
    ["City", "Leeds"],
    ["State", "Texas"],
    ["Investor Country", "Spain"],
    ["Location", "Leeds, United Kingdom"],
    ["Investor Location", "Leeds, United Kingdom"],
  ])("keeps a lone %s as well", (header, value) => {
    const { items, rows } = readList(`Firm\tWebsite\t${header}\nHarbour Row\tharbourrow.test\t${value}`);
    expect(items).toEqual([[header, "company", "new", header]]);
    expect(rows).toEqual([["harbourrow.test", { [header]: value }]]);
  });

  it("keeps City, State and Country each in a field of its own, like every other column, and joins nothing", () => {
    const { items, rows } = readList("Country,Firm,City,Website,State\nUnited States,Harbour Row,Austin,harbourrow.test,TX\nUnited Kingdom,Fennel Street,London,fennelstreet.test,");
    expect(items).toEqual([
      ["Country", "company", "new", "Country"],
      ["City", "company", "new", "City"],
      ["State", "company", "new", "State"],
    ]);
    expect(rows).toEqual([
      ["harbourrow.test", { Country: "United States", City: "Austin", State: "TX" }],
      ["fennelstreet.test", { Country: "United Kingdom", City: "London" }],
    ]);
  });

  it("isn't fooled by columns for people that nobody filled", () => {
    const { items, rows } = readList("Firm,Website,Email,Phone,LinkedIn,City,Country\nHarbour Row,harbourrow.test,,,,Leeds,United Kingdom\nFennel Street,fennelstreet.test,,,https://www.linkedin.com/company/fennel-street,Bath,United Kingdom");
    expect(items.filter((i) => i[0] !== "LinkedIn")).toEqual([
      ["City", "company", "new", "City"],
      ["Country", "company", "new", "Country"],
    ]);
    expect(rows[0]).toEqual(["harbourrow.test", { City: "Leeds", Country: "United Kingdom" }]);
  });

  it("isn't fooled by a contact whose email can't be read, as their whole row is left out", () => {
    const { items, read } = readList("Firm,Website,Email,LinkedIn,Country\nHarbour Row,harbourrow.test,,,United Kingdom\nOak Lane,oaklane.test,jo at oaklane.test,linkedin.com/in/jo-example,Germany");
    expect(items).toEqual([["Country", "company", "new", "Country"]]);
    expect(read.left).toEqual([{ row: 3, reason: "bad_email" }]);
  });

  it("reads the same with the column check off", () => {
    const text = "Firm,Website,City,Country\nHarbour Row,harbourrow.test,Leeds,United Kingdom";
    expect(readList(text, {}, false).items).toEqual(readList(text).items);
    expect(readList(text, {}, false).rows).toEqual(readList(text).rows);
  });

  it("keeps a list's own column for where firms are based apart from its City and Country, so neither is lost or mixed", () => {
    const { items, rows } = readList("Firm,Website,Fund HQ,City,Country\nHarbour Row,harbourrow.test,San Francisco,Austin,United States");
    expect(items).toEqual([
      ["Fund HQ", "company", "new", "Fund HQ"],
      ["City", "company", "new", "City"],
      ["Country", "company", "new", "Country"],
    ]);
    expect(rows).toEqual([["harbourrow.test", { "Fund HQ": "San Francisco", City: "Austin", Country: "United States" }]]);
  });

  it("isn't fooled by an empty Location beside them: HQ says where a firm is based, and City keeps its own", () => {
    const { items, rows } = readList("Firm,Website,Location,City,HQ\nHarbour Row,harbourrow.test,,Leeds,Austin\nFennel Street,fennelstreet.test,,Bath,Boston");
    expect(items).toEqual([
      ["City", "company", "new", "City"],
      ["HQ, Location", "company", "new", "HQ"],
    ]);
    expect(rows.map((r) => r[1])).toEqual([
      { HQ: "Austin", City: "Leeds" },
      { HQ: "Boston", City: "Bath" },
    ]);
  });

  it("puts Location and Headquarters in one field when one only repeats the other, and keeps both where they differ", () => {
    for (const header of ["Location,Headquarters", "Headquarters,Location"]) {
      const read = (last: string) => readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,Leeds,Leeds\nFennel Street,fennelstreet.test,Bath,${last}`);
      const [one, two] = header.split(",") as [string, string];
      const same = read("Bath");
      expect(same.items).toEqual([[`${one}, ${two}`, "company", "new", one]]);
      expect(same.rows.map((r) => r[1])).toEqual([{ [one]: "Leeds" }, { [one]: "Bath" }]);
      const apart = read("York");
      expect(apart.items).toEqual([
        [one, "company", "new", one],
        [two, "company", "new", two],
      ]);
      expect(apart.rows[1]).toEqual(["fennelstreet.test", { [one]: "Bath", [two]: "York" }]);
      expect(apart.plan.items.every((i) => !i.conflicts)).toBe(true);
    }
  });

  it("still keeps nothing about a person nobody can reach: names, titles and a contact's own city", () => {
    const { items, rows, plan } = readList("Firm,Website,Contact Name,Title,Contact City,Contact Country\nHarbour Row,harbourrow.test,Jo Example,Partner,Leeds,United Kingdom");
    expect(rows).toEqual([["harbourrow.test", {}]]);
    expect(items).toEqual([
      ["Contact City, Contact Country", "person", "new", "Location"],
      ["Title", "person", "new", "Title"],
    ]);
    // And the card doesn't offer to keep them: nobody would get a value.
    expect(plan.items.map((i) => [i.ticked, i.filled, i.example])).toEqual([
      [false, 0, "Leeds"],
      [false, 0, "Partner"],
    ]);
  });

  it("keeps a contact's own city with the contacts when City and Country go to the firm", () => {
    const { items, rows, plan } = readList("Firm,Website,City,Country,Contact City\nHarbour Row,harbourrow.test,Leeds,United Kingdom,York");
    expect(items).toEqual([
      ["Contact City", "person", "new", "Location"],
      ["City", "company", "new", "City"],
      ["Country", "company", "new", "Country"],
    ]);
    expect(rows).toEqual([["harbourrow.test", { City: "Leeds", Country: "United Kingdom" }]]);
    expect(plan.items[0]).toMatchObject({ ticked: false, filled: 0 });
  });

  it("never says a firm is where its contact is without asking: a lone Contact City starts at a field of its own", () => {
    const company = [field("cty", "City"), field("cry", "Country"), field("hq", "Location")];
    for (const [header, near] of [["Contact City", "City"], ["Contact Country", "Country"], ["Contact's Location", "Location"], ["Person City", "City"]] as const) {
      const text = `Firm,Website,${header}\nHarbour Row,harbourrow.test,Leeds\nFennel Street,fennelstreet.test,Bath`;
      const { plan, rows } = readList(text, { company });
      expect(plan.items.map((i) => [i.headers, i.object, i.kind, i.fieldLabel, i.defaultUse, i.label]), header).toEqual([[[header], "company", "ask", near, "new", header]]);
      expect(rows.map((r) => r[1])).toEqual([{ [header]: "Leeds" }, { [header]: "Bath" }]);
      // With nothing like it there, no question.
      expect(readList(text).items).toEqual([[header, "company", "new", header]]);
    }
    // Its own field, once it is there.
    expect(readList("Firm,Website,Contact City\nHarbour Row,harbourrow.test,Leeds", { company: [field("cty", "City"), field("ccy", "Contact City")] }).items).toEqual([["Contact City", "company", "existing", "Contact City"]]);
  });

  it("keeps where a firm works apart from where it is: Regions, beside State", () => {
    const { items, rows } = readList("Firm,Website,City,State,Regions\nHarbour Row,harbourrow.test,Austin,TX,Europe");
    expect(items).toEqual([
      ["City", "company", "new", "City"],
      ["State", "company", "new", "State"],
      ["Regions", "company", "new", "Regions"],
    ]);
    expect(rows).toEqual([["harbourrow.test", { City: "Austin", State: "TX", Regions: "Europe" }]]);
  });

  it("makes no field on Companies for a place only the people have", () => {
    const { items } = readList("Email,Firm,Website,City,State,Country\njo@example.com,Harbour Row,harbourrow.test,Austin,TX,United States\n,Fennel Street,fennelstreet.test,Berlin,,Germany");
    expect(items).toEqual([
      ["City, State, Country", "person", "new", "Location"],
      ["City", "company", "new", "City"],
      ["Country", "company", "new", "Country"],
    ]);
  });

  it("leaves a lone Region or Town with the firm on every row, as before: neither is only a person's", () => {
    for (const header of ["Region", "Town"]) {
      const { items, rows } = readList(`Email,Firm,Website,${header}\njo@example.com,Harbour Row,harbourrow.test,Yorkshire\n,Fennel Street,fennelstreet.test,Bavaria`);
      expect(items).toEqual([[header, "company", "new", header]]);
      expect(rows.map((r) => r[1])).toEqual([{}, { [header]: "Yorkshire" }, { [header]: "Bavaria" }]);
    }
  });

  it("doesn't read a place in a longer word: a Constructor isn't a country or a town", () => {
    const { items } = readList("Firm,Website,Constructor\nHarbour Row,harbourrow.test,Mill Works");
    expect(items).toEqual([["Constructor", "company", "new", "Constructor"]]);
  });

  it("fills a firm's place and name from a later row of its own, and says so of no row", () => {
    const { rows, read } = readList("Firm,Website,City,Country\n,harbourrow.test,,\nHarbour Row,harbourrow.test,Leeds,United Kingdom\nHarbour Row LLP,harbourrow.test,York,");
    expect(rows).toEqual([["harbourrow.test", { City: "Leeds", Country: "United Kingdom" }]]);
    expect(read.rows[0]).toMatchObject({ row: 2, name: "Harbour Row" });
    // The third row's York isn't kept, so it is listed.
    expect(read.left).toEqual([{ row: 4, reason: "repeated" }]);
  });

  it("reads as before when no column is a web address, since there is no firm to keep it on", () => {
    const { items, rows } = readList("Name,Email,City,Country\nJo Example,jo@example.com,Leeds,United Kingdom");
    expect(items).toEqual([["City, Country", "person", "new", "Location"]]);
    expect(rows).toEqual([["jo@example.com", { Location: "Leeds, United Kingdom" }]]);
  });
});

describe("a list of people", () => {
  const PEOPLE = "First Name,Email,Firm,Website,City,Country\nJo,jo@example.com,Harbour Row,harbourrow.test,Leeds,United Kingdom\nKim,kim@example.com,Fennel Street,fennelstreet.test,Bath,United Kingdom";

  it("keeps the place on each person, and nothing about it on their firm, as before", () => {
    const { items, rows, plan } = readList(PEOPLE);
    expect(items).toEqual([["City, Country", "person", "new", "Location"]]);
    expect(rows).toEqual([
      ["jo@example.com", { Location: "Leeds, United Kingdom" }],
      ["harbourrow.test", {}],
      ["kim@example.com", { Location: "Bath, United Kingdom" }],
      ["fennelstreet.test", {}],
    ]);
    expect(plan.items[0]).toMatchObject({ ticked: true, filled: 2 });
    expect(plan.items[0]!.rows).toBeUndefined();
  });

  it("writes a place as people do, whatever order its columns are in", () => {
    expect(readList("Email,Country,State,City\njo@example.com,United States,TX,Austin").rows).toEqual([["jo@example.com", { Location: "Austin, TX, United States" }]]);
  });

  it("puts a column that says part of the place in the same field, as nothing of it is lost", () => {
    const { items, rows, plan } = readList("Email,City,Country,Based in\njo@example.com,Leeds,United Kingdom,Leeds\nkim@example.com,York,United Kingdom,york");
    expect(items).toEqual([["City, Country, Based in", "person", "new", "Location"]]);
    expect(rows.map((r) => r[1])).toEqual([{ Location: "Leeds, United Kingdom" }, { Location: "York, United Kingdom" }]);
    expect(plan.items[0]!.conflicts).toBeUndefined();
    // Another place is a fact of its own.
    expect(readList("Email,City,Country,Based in\njo@example.com,Leeds,United Kingdom,Oslo").items.map((i) => i[3])).toEqual(["Location", "Based in"]);
  });

  it("counts someone with only a phone or a LinkedIn profile as someone to reach", () => {
    const { items } = readList("Name,Phone,LinkedIn,Website,Country\nJo Example,+44 7700 900123,,harbourrow.test,United Kingdom\nKim Sample,,linkedin.com/in/kim-sample,fennelstreet.test,Germany");
    expect(items).toEqual([["Country", "person", "new", "Country"]]);
  });

  it("isn't changed by firms on it that give no place", () => {
    const { items, plan } = readList(`${PEOPLE}\n,,Oak Lane,oaklane.test,,`);
    expect(items).toEqual([["City, Country", "person", "new", "Location"]]);
    expect(plan.items[0]!.rows).toBeUndefined();
    // Nor by one with no web address, which is left out.
    expect(readList(`${PEOPLE}\n,,Oak Lane,,York,United Kingdom`).items).toEqual([["City, Country", "person", "new", "Location"]]);
  });
});

describe("people and firms in one list", () => {
  const BOTH = "First Name,Email,Firm,Website,City,Country\nJo,jo@example.com,Harbour Row,harbourrow.test,Leeds,United Kingdom\n,,Fennel Street,fennelstreet.test,Berlin,Germany";

  it("keeps each row's place with who the row is about, and says which rows each field takes", () => {
    const { items, rows, plan } = readList(BOTH);
    expect(items).toEqual([
      ["City, Country", "person", "new", "Location"],
      ["City", "company", "new", "City"],
      ["Country", "company", "new", "Country"],
    ]);
    expect(rows).toEqual([
      ["jo@example.com", { Location: "Leeds, United Kingdom" }],
      ["harbourrow.test", {}],
      ["fennelstreet.test", { City: "Berlin", Country: "Germany" }],
    ]);
    expect(plan.items.map((i) => [i.rows, i.filled, i.ticked, i.example])).toEqual([
      ["people", 1, true, "Leeds, United Kingdom"],
      ["firms", 1, true, "Berlin"],
      ["firms", 1, true, "Germany"],
    ]);
    expect(plan.read.filter((r) => r.header === "Country").map((r) => r.as)).toEqual(["Location", "Country"]);
    expect(plan.left).toEqual([]);
  });

  it.each([
    ["First Name,Last Name,Company,Website,City", "Sam,Sample,Globex Cafe,globexcafe.test,Dublin"],
    ["Company,Contact Name,Website,City", "Globex Cafe,Sam Sample,globexcafe.test,Dublin"],
    ["Name,Contact Name,Website,City", "Globex Cafe,Sam Sample,globexcafe.test,Dublin"],
    // Both name the firm.
    ["Name,Company,Website,City", "Globex Cafe,Globex Cafe Ltd,globexcafe.test,Dublin"],
    ["Name,Website,City", "Blue Kiln,globexcafe.test,Dublin"],
  ])("gives the place on a row with nobody to reach to the firm, whoever the row names: %s", (header, row) => {
    const { items, rows } = readList(`${header}\n${row}`);
    expect(items).toEqual([["City", "company", "new", "City"]]);
    expect(rows).toEqual([["globexcafe.test", { City: "Dublin" }]]);
  });

  it("does so on a list with others who can be reached", () => {
    // A contacts export.
    const contacts = readList("First Name,Last Name,Company,Website,City,Email\nJo,Example,Acme Bakery,acmebakery.test,Leeds,jo@acmebakery.test\nSam,Sample,Globex Cafe,globexcafe.test,Dublin,\n,,Fern Works,fernworks.test,Bath,");
    expect(contacts.rows).toEqual([["jo@acmebakery.test", { City: "Leeds" }], ["acmebakery.test", {}], ["globexcafe.test", { City: "Dublin" }], ["fernworks.test", { City: "Bath" }]]);
    // A list of firms, with a name at one and no email for them.
    const firms = readList("Firm,Website,City,Contact Name,Email\nHarbour Row,harbourrow.test,Leeds,Jo Example,jo@harbourrow.test\nOak Lane,oaklane.test,Dublin,Kim Sample,");
    expect(firms.rows).toEqual([["jo@harbourrow.test", { City: "Leeds" }], ["harbourrow.test", {}], ["oaklane.test", { City: "Dublin" }]]);
  });

  it("keeps a firm's own row under its person's row", () => {
    const { rows, read } = readList("Company,Website,Email,First Name,City,Country\nHarbour Row,harbourrow.test,jo@example.com,Jo,York,United Kingdom\nHarbour Row,harbourrow.test,,,Berlin,Germany");
    expect(rows).toEqual([
      ["jo@example.com", { Location: "York, United Kingdom" }],
      ["harbourrow.test", { City: "Berlin", Country: "Germany" }],
    ]);
    expect(read.left).toEqual([]);
  });

  it("does the same for a lone Country", () => {
    const { items, rows } = readList("Email,Firm,Website,Country,Sector\njo@example.com,Harbour Row,harbourrow.test,United Kingdom,Home\n,Fennel Street,fennelstreet.test,Germany,Home");
    expect(items).toEqual([
      ["Country", "person", "new", "Country"],
      ["Country", "company", "new", "Country"],
      ["Sector", "company", "new", "Sector"],
    ]);
    expect(rows).toEqual([
      ["jo@example.com", { Country: "United Kingdom" }],
      ["harbourrow.test", { Sector: "Home" }],
      ["fennelstreet.test", { Country: "Germany", Sector: "Home" }],
    ]);
    // And each finds its own again, by the name it had when Country was in use.
    const again = readList("Firm,Website,Contact Name,Email,Country\nHarbour Row,harbourrow.test,,,Spain\nOak Lane,oaklane.test,Jo Example,jo@oaklane.test,Italy", { person: [field("1", "Country (text)", "person")], company: [field("2", "Country (text)")] });
    expect(again.items).toEqual([["Country", "person", "existing", "Country (text)"], ["Country", "company", "existing", "Country (text)"]]);
  });

  it.each([
    ["City,Company City", "Leeds,Madrid", "Oslo,Berlin"],
    ["Location,HQ", "Leeds,Madrid", "Oslo,Berlin"],
    ["Location,Company Location", "Leeds,Madrid", "Oslo,Berlin"],
    ["Country,HQ Country", "Kenya,Spain", "Norway,Germany"],
    ["City,Headquarters City", "Leeds,Madrid", "Oslo,Berlin"],
    ["City,Office City", "Leeds,Madrid", "Oslo,Berlin"],
    ["City,Company Town/City", "Leeds,Madrid", "Oslo,Berlin"],
    ["City,Firm's City", "Leeds,Madrid", "Oslo,Berlin"],
    ["City,Supplier City", "Leeds,Madrid", "Oslo,Berlin"],
    ["Country,Shop Country", "Kenya,Spain", "Norway,Germany"],
    ["State,HQ State/Province", "Kent,Texas", "Viken,Ohio"],
    ["Country,Company Country/Region", "Kenya,Spain", "Norway,Germany"],
    ["Country,HQ Region/Country", "Kenya,Spain", "Norway,Germany"],
  ])("leaves a place with the people when the firm has its own column beside it: %s", (header, jo, kim) => {
    const [theirs, own] = header.split(",") as [string, string];
    // Supplier City is the firm's own where Supplier says which firm.
    const firm = /^(Supplier|Shop)\b/.exec(own)?.[0] ?? "Company";
    const text = `Name,${firm},Email,Website,${header}\nJo Example,Harbour Row,jo@harbourrow.test,harbourrow.test,${jo}\nKim Sample,Oak Lane,,oaklane.test,${kim}`;
    const firms = (label: string) => [["harbourrow.test", { [label]: jo.split(",")[1] }], ["oaklane.test", { [label]: kim.split(",")[1] }]];
    const { items, rows, plan } = readList(text);
    expect(items).toEqual([[theirs, "person", "new", theirs], [own, "company", "new", own]]);
    expect(rows).toEqual([["jo@harbourrow.test", { [theirs]: jo.split(",")[0] }], ...firms(own)]);
    expect(plan.items.map((i) => i.rows)).toEqual([undefined, undefined]);
    // The brand's own field is the firm's, whatever the other column is called.
    const brand = readList(text, { company: [field("own", theirs)] });
    expect(brand.items[1]!.slice(1)).toEqual(["company", brand.plan.items[1]!.kind, brand.plan.items[1]!.kind === "ask" ? own : theirs]);
    expect(brand.plan.items[1]).toMatchObject({ fieldLabel: theirs });
    expect(brand.plan.items[1]!.defaultUse ?? "existing").toBe("existing");
  });

  it("does so for every part of a place once one has the firm's own column, also when nobody can be reached", () => {
    const list = (email: string) => `First Name,Last Name,Company,Email,Website,City,State,Country,Company City,Company Country\nJo,Example,Harbour Row,${email},harbourrow.test,Leeds,Yorkshire,Kenya,Madrid,Spain\nKim,Sample,Oak Lane,,oaklane.test,Oslo,Viken,Norway,Berlin,Germany`;
    for (const email of ["jo@harbourrow.test", ""]) {
      const { items, rows, plan } = readList(list(email));
      expect(items).toEqual([
        ["City, State, Country", "person", "new", "Location"],
        ["Company City", "company", "new", "Company City"],
        ["Company Country", "company", "new", "Company Country"],
      ]);
      expect(rows.filter((r) => r[0] !== email)).toEqual([
        ["harbourrow.test", { "Company City": "Madrid", "Company Country": "Spain" }],
        ["oaklane.test", { "Company City": "Berlin", "Company Country": "Germany" }],
      ]);
      expect(plan.items[0]).toMatchObject({ ticked: !!email, filled: email ? 1 : 0 });
    }
  });

  it("does so for a Location, which is all of a place, once the firm's own columns make one", () => {
    const list = (own: string, jo: string, kim: string) => readList(`Name,Email,Company,Website,Location,${own}\nJo Example,jo@harbourrow.test,Harbour Row,harbourrow.test,Leeds,${jo}\nKim Sample,,Oak Lane,oaklane.test,Oslo,${kim}`).rows.at(-1);
    expect(list("Company City,Company State,Company Country", "Madrid,Madrid,Spain", "Berlin,Berlin,Germany")).toEqual(["oaklane.test", { "Company City": "Berlin", "Company State": "Berlin", "Company Country": "Germany" }]);
    expect(list("Company City,Company Country", "Madrid,Spain", "Berlin,Germany")).toEqual(["oaklane.test", { "Company City": "Berlin", "Company Country": "Germany" }]);
  });

  it("still gives a firm its City and State beside a Territory, which is where someone sells", () => {
    for (const sales of ["Territory", "Sales territory"]) {
      const { rows } = readList(`Company,Email,Website,City,State,${sales}\nHarbour Row,jo@harbourrow.test,harbourrow.test,Austin,TX,South\nOak Lane,,oaklane.test,Denver,CO,West`);
      expect(rows.at(-1)).toEqual(["oaklane.test", { City: "Denver", State: "CO", [sales]: "West" }]);
    }
  });

  it("still gives a firm its Country beside an HQ, which says another part of the place", () => {
    const { items, rows } = readList("Firm,Email,Website,HQ,Country\nHarbour Row,jo@harbourrow.test,harbourrow.test,Leeds,United Kingdom\nOak Lane,,oaklane.test,Oslo,Norway");
    expect(items).toEqual([
      ["HQ", "company", "new", "HQ"],
      ["Country", "person", "new", "Country"],
      ["Country", "company", "new", "Country"],
    ]);
    expect(rows.at(-1)).toEqual(["oaklane.test", { HQ: "Oslo", Country: "Norway" }]);
  });

  it("still says where a firm works, and any other part of where it is, beside the firm's own column for one", () => {
    const list = (header: string, jo: string, kim: string) => readList(`Name,Company,Email,Website,${header}\nJo Example,Harbour Row,jo@harbourrow.test,harbourrow.test,${jo}\nKim Sample,Oak Lane,,oaklane.test,${kim}`).rows.at(-1);
    // Country is the person's. Countries is where the firm works.
    expect(list("Country,Countries,Company Country", "Kenya,Spain; Italy,Spain", "Norway,Germany; France,Germany")).toEqual(["oaklane.test", { Countries: "Germany; France", "Company Country": "Germany" }]);
    // No column of the firm's own says its city.
    expect(list("City,Countries,HQ Country", "Leeds,Spain; Italy,Spain", "Oslo,Germany; France,Germany")).toEqual(["oaklane.test", { City: "Oslo", Countries: "Germany; France", "HQ Country": "Germany" }]);
    expect(list("City,Company City", "Leeds,", "Oslo,")).toEqual(["oaklane.test", { City: "Oslo" }]);
    // One with the city and more is all of it, as Location is.
    expect(list("Location,HQ City/State", "Leeds,Austin TX", "Oslo,Reno NV")).toEqual(["oaklane.test", { "HQ City/State": "Reno NV" }]);
    expect(list("Location,Country/Region", "Leeds,Spain", "Oslo,Germany")).toEqual(["oaklane.test", { Location: "Oslo", "Country/Region": "Germany" }]);
    // Where it works isn't where it is.
    for (const works of ["Geography", "Office locations", "Countries/Regions"]) expect(list(`Location,${works}`, "Leeds,Spain; Italy", "Oslo,Germany; France")).toEqual(["oaklane.test", { Location: "Oslo", [works]: "Germany; France" }]);
  });

  it("makes only the firm's field when only the firms give a place", () => {
    const { items, plan } = readList("Email,Firm,Website,City,Country\njo@example.com,Harbour Row,harbourrow.test,,\n,Fennel Street,fennelstreet.test,Berlin,Germany");
    expect(items).toEqual([
      ["City", "company", "new", "City"],
      ["Country", "company", "new", "Country"],
    ]);
    expect(plan.items.map((i) => i.rows)).toEqual(["firms", "firms"]);
  });

  it("never asks whether a firm's place belongs on People: nobody is on those rows", () => {
    const { plan } = readList("Email,Firm,Website,Country\njo@example.com,Harbour Row,harbourrow.test,\n,Fennel Street,fennelstreet.test,Germany", { person: [field("ploc", "Country", "person")] });
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]).toMatchObject({ object: "company", kind: "new", label: "Country" });
    expect(plan.items[0]!.fieldObject).toBeUndefined();
  });

  it("offers a new firm field unticked when fewer than 1 row in 10 would fill it, and keeps the people's as it was", () => {
    const people = Array.from({ length: 19 }, (_, n) => `jo${n}@example.com,Firm ${n},firm${n}.test,United Kingdom`);
    const { plan } = readList(["Email,Firm,Website,Country", ...people, ",Fennel Street,fennelstreet.test,Germany"].join("\n"));
    expect(plan.items.map((i) => [i.object, i.ticked, i.filled])).toEqual([
      ["person", true, 19],
      ["company", false, 1],
    ]);
    // The other way round, the few people on a list of firms keep their place, as before.
    const firms = Array.from({ length: 19 }, (_, n) => `,Firm ${n},firm${n}.test,United Kingdom`);
    const few = readList(["Email,Firm,Website,Country", ...firms, "jo@example.com,Fennel Street,fennelstreet.test,Germany"].join("\n"));
    expect(few.plan.items.map((i) => [i.object, i.ticked, i.filled])).toEqual([
      ["person", true, 1],
      ["company", true, 19],
    ]);
  });
});

describe("a place that is somebody else's", () => {
  const TWO = "Mill Gate,millgate.test,Germany\nOak Lane,oaklane.test,Spain";
  const asked = (header: string, label: string, firm = "Company") => {
    const [i] = readList(`${firm},Website,${header}\n${TWO}`, { company: [field("own", label)] }).plan.items;
    return [i!.kind, i!.fieldLabel, i!.defaultUse, i!.label];
  };

  it.each(["Client", "Customer", "Supplier", "Vendor", "Account", "Brand", "Startup", "Lender", "Shop", "Billing", "Partner"])("starts at a field of its own on a list where Company names the firm: %s Country, by your Country", (whose) => {
    const theirs = `${whose} Country`;
    expect(asked(theirs, "Country")).toEqual(["ask", "Country", "new", theirs]);
    expect(asked("Country", theirs)).toEqual(["ask", theirs, "new", "Country"]);
  });

  it("is the firm's own under the heading that names it", () => {
    for (const whose of ["Client", "Supplier", "Shop"]) {
      expect(asked(`${whose} Country`, "Country", whose)).toEqual(["ask", "Country", "existing", `${whose} Country`]);
      expect(asked(`${whose} Country`, "Country", `${whose} Name`)[2]).toBe("existing");
      expect(asked("Country", `${whose} Country`, whose)).toEqual(["ask", `${whose} Country`, "existing", "Country"]);
      expect(asked(`${whose} Country`, "Country", "Company")[2]).toBe("new");
    }
  });

  it("leaves the firm its own City and Country beside it", () => {
    for (const whose of ["Client", "Supplier", "Billing"]) {
      const { rows } = readList(`Company,Website,Contact Name,Email,City,Country,${whose} Country\nMill Gate Labs,millgate.test,Jo Example,jo@millgate.test,Leeds,United Kingdom,Germany\nOak Lane Studio,oaklane.test,,,Oslo,Norway,Spain`);
      expect(rows).toEqual([
        ["jo@millgate.test", { Location: "Leeds, United Kingdom" }],
        ["millgate.test", { [`${whose} Country`]: "Germany" }],
        ["oaklane.test", { City: "Oslo", Country: "Norway", [`${whose} Country`]: "Spain" }],
      ]);
    }
    // A word names the firm only when it does so by itself: an Investment Firm's Investment Country is where it invests.
    for (const [firm, word] of [["Investment Firm", "Investment"], ["Grant Body", "Grant"]]) {
      const { rows } = readList(`${firm},Website,Contact Name,Email,City,Country,${word} Country\nMill Gate Labs,millgate.test,Jo Example,jo@millgate.test,Leeds,United Kingdom,Germany\nOak Lane Studio,oaklane.test,,,Oslo,Norway,Spain`);
      expect(rows).toEqual([
        ["jo@millgate.test", { Location: "Leeds, United Kingdom" }],
        ["millgate.test", { [`${word} Country`]: "Germany" }],
        ["oaklane.test", { City: "Oslo", Country: "Norway", [`${word} Country`]: "Spain" }],
      ]);
    }
    // Only a heading that names the firm says whose a place is, not Work Email.
    const work = readList("Company,Website,Contact Name,Work Email,Country,Work Country\nMill Gate Labs,millgate.test,Jo Example,jo@millgate.test,Germany,Spain\nOak Lane Studio,oaklane.test,,,Norway,Kenya");
    expect(work.rows).toEqual([
      ["jo@millgate.test", { Country: "Germany" }],
      ["millgate.test", { "Work Country": "Spain" }],
      ["oaklane.test", { Country: "Norway", "Work Country": "Kenya" }],
    ]);
  });

  it("is never taken for another that is somebody else's too: Billing Country, and your Country of Origin", () => {
    const { plan } = readList("Company,Website,Country,Billing Country\nMill Gate,millgate.test,Norway,Germany\nOak Lane,oaklane.test,Kenya,Spain", { company: [field("c", "Country"), field("o", "Country of Origin")] });
    expect(plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse])).toEqual([["existing", "Country", undefined], ["ask", "Country of Origin", "new"]]);
    const people = readList("Name,Email,City,Shipping City\nJo Example,jo@example.com,Leeds,York\nKim Sample,kim@example.com,Oslo,Bergen", { person: [field("c", "City", "person"), field("b", "Billing City", "person")] });
    expect(people.plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse])).toEqual([["existing", "City", undefined], ["ask", "Billing City", "new"]]);
    // The same words the other way round are one.
    expect(asked("Country of Billing", "Billing Country")).toEqual(["ask", "Billing Country", "existing", "Country of Billing"]);
  });

  it("asks where a firm serves by your first field for a country, and starts at a new one", () => {
    for (const labels of [["HQ Country", "Countries"], ["Countries", "HQ Country"]]) {
      const { plan } = readList(`Company,Website,Countries served\n${TWO}`, { company: labels.map((l) => field(l.slice(0, 2), l)) });
      expect(plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse])).toEqual([["ask", labels[0], "new"]]);
    }
  });
});

describe("a brand that has the field already never gets a twin", () => {
  const FIRMS = "Firm,Website,City,Country\nHarbour Row,harbourrow.test,Leeds,United Kingdom";

  it("leaves Headquarters to a column that says where a firm is based: City and Country keep their own, with no question", () => {
    for (const label of ["Headquarters", "HQ", "Location", "Based in"]) {
      const { items, rows } = readList(FIRMS, { company: [field("hq", label)] });
      expect(items).toEqual([
        ["City", "company", "new", "City"],
        ["Country", "company", "new", "Country"],
      ]);
      expect(rows[0]![1]).toEqual({ City: "Leeds", Country: "United Kingdom" });
      expect(readList("Firm,Website,Location\nHarbour Row,harbourrow.test,Leeds", { company: [field("hq", label)] }).items).toEqual([["Location", "company", "existing", label]]);
    }
  });

  it("fills Country with Country, and the rest keeps its own name", () => {
    const { items, rows } = readList(FIRMS, { company: [field("cty", "Country")] });
    expect(items).toEqual([
      ["City", "company", "new", "City"],
      ["Country", "company", "existing", "Country"],
    ]);
    expect(rows[0]![1]).toEqual({ City: "Leeds", Country: "United Kingdom" });
  });

  it("asks when only a plural s is between where a firm is and where it works, starting at the field the brand has for a region", () => {
    for (const [header, label, use] of [["Country", "Countries", "new"], ["Region", "Regions", "existing"], ["Regions", "Region", "existing"]] as const) {
      const text = `Firm,Website,${header}\nHarbour Row,harbourrow.test,Spain`;
      const { plan } = readList(text, { company: [field("own", label)] });
      expect(plan.items.map((i) => [i.kind, i.fieldLabel, i.reason, i.defaultUse, i.label]), header).toEqual([["ask", label, "same_name", use, `${header} (new)`]]);
      // Once they said it is another fact, the field that made is filled.
      expect(readList(text, { company: [field("own", label), field("new", `${header} (new)`)] }).items).toEqual([[header, "company", "existing", `${header} (new)`]]);
    }
  });

  it("asks about Regions for a Region, starting there, also when the brand has a State", () => {
    const text = "Firm,Website,Region\nHarbour Row,harbourrow.test,Europe\nOak Lane,oaklane.test,Asia";
    for (const fields of [["Regions", "State"], ["State", "Regions"]]) {
      const { plan } = readList(text, { company: fields.map((label) => field(label, label)) });
      expect(plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse])).toEqual([["ask", "Regions", "existing"]]);
    }
  });

  it.each([
    ["Head office", "Location"],
    ["Headquarters", "Location"],
    ["Based in", "Location"],
    ["Head office", "Based in"],
    ["Headquarters", "Based in"],
  ])("gives the brand's HQ to the list's %s, not to the %s before it, which gets a field of its own", (own, before) => {
    for (const label of ["HQ", "Headquarters"]) {
      const { items } = readList(`Stockist,Website,${before},${own}\nHarbour Row,harbourrow.test,Leeds,London\nOak Lane,oaklane.test,York,Paris`, { company: [field("hq", label)] });
      expect(items, label).toEqual([[before, "company", "new", before], [own, "company", "existing", label]]);
    }
  });

  it.each([
    ["City", "existing"],
    // All of a place, as its HQ is: most likely another thing.
    ["Location", "new"],
  ])("asks about the brand's %s for HQ City when another column has its HQ, starting at the %s one", (other, start) => {
    const { plan } = readList("Firm,Website,HQ Location,HQ City\nHarbour Row,harbourrow.test,Austin TX,Austin\nOak Lane,oaklane.test,Reno NV,Reno", { company: [field("hq", "HQ"), field("oth", other)] });
    expect(plan.items.map((i) => [i.headers.join(), i.kind, i.fieldLabel, i.defaultUse])).toEqual([
      ["HQ Location", "existing", "HQ", undefined],
      ["HQ City", "ask", other, start],
    ]);
  });

  it("puts all of a place in Location, not in HQ City beside it, and asks about Country for Supplier Country and the other way round", () => {
    for (const fields of [["Location", "HQ City"], ["HQ City", "Location"]]) {
      expect(readList("Firm,Website,HQ\nHarbour Row,harbourrow.test,Austin TX", { company: fields.map((label) => field(label.slice(0, 2), label)) }).items).toEqual([["HQ", "company", "existing", "Location"]]);
    }
    for (const [header, label] of [["Supplier Country", "Country"], ["Country", "Supplier Country"], ["Country Name", "Country"], ["Base Country", "Country"]] as const) {
      expect(readList(`Supplier,Website,${header}\nOak Lane,oaklane.test,Spain`, { company: [field("own", label)] }).plan.items[0]).toMatchObject({ kind: "ask", fieldLabel: label, defaultUse: "existing" });
    }
  });

  it("gives Location to the column that says all of a place, not to the city beside it, whichever comes first", () => {
    const made = { company: [field("loc", "Location")] };
    for (const [city, all] of [["Headquarters City", "Head office"], ["HQ City", "HQ"]] as const) {
      const read = (a: string, b: string, ...cells: string[]) => readList(`Firm,Website,${a},${b}\nReed Works,reedworks.test,${cells[0]}\nMoss Gate,mossgate.test,${cells[1]}`, made).items.map((i) => [i[0], i[3]]);
      expect(read(city, all, "Leeds,1 Mill Lane", "York,2 High Street")).toEqual([[city, city], [all, "Location"]]);
      expect(read(all, city, "1 Mill Lane,Leeds", "2 High Street,York")).toEqual([[all, "Location"], [city, city]]);
    }
  });

  it("asks about HQ Country for a Country, not about Countries, which is where a firm works", () => {
    for (const fields of [["HQ Country", "Countries"], ["Countries", "HQ Country"]]) {
      const { plan } = readList("Firm,Website,Country\nHarbour Row,harbourrow.test,Spain", { company: fields.map((label) => field(label.slice(0, 2), label)) });
      expect(plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse])).toEqual([["ask", "HQ Country", "existing"]]);
    }
  });

  it("keeps a County as words, as it does a City, however few they are", () => {
    const shops = Array.from({ length: 9 }, (_, n) => `Shop ${n},shop${n}.test,${["Kent", "Somerset", "Cornwall"][n % 3]},${["Kent", "Somerset", "Cornwall"][n % 3]}`);
    const { plan } = readList(["Shop,Website,County,Tier", ...shops].join("\n"));
    expect(plan.items.map((i) => [i.label, i.type])).toEqual([["County", "text"], ["Tier", "select"]]);
  });

  it("asks about Country by the column that says where a firm is, before the one that says where it works", () => {
    for (const header of ["Countries,HQ Country", "HQ Country,Countries"]) {
      const { plan } = readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,Spain,Spain\nOak Lane,oaklane.test,Kenya,Norway`, { company: [field("cry", "Country")] });
      const [asked, made] = ["HQ Country", "Countries"].map((h) => plan.items.find((i) => i.headers[0] === h)!);
      expect([asked!.kind, asked!.fieldLabel, asked!.defaultUse], header).toEqual(["ask", "Country", "existing"]);
      expect([made!.kind, made!.label]).toEqual(["new", "Countries (text)"]);
    }
  });

  it("fills both again when a list has Country and Countries, each its own", () => {
    const { items, rows } = readList("Firm,Website,Country,Countries\nHarbour Row,harbourrow.test,Spain,Kenya", { company: [field("cry", "Country"), field("wrk", "Countries (text)")] });
    expect(items).toEqual([
      ["Country", "company", "existing", "Country"],
      ["Countries", "company", "existing", "Countries (text)"],
    ]);
    expect(rows[0]![1]).toEqual({ Country: "Spain", "Countries (text)": "Kenya" });
  });

  it("asks before a Country goes to a field that only has countries for choices, starting at a new one", () => {
    const ships = { ...field("shp", "Ships to", "company", "multi_select"), options: ["Spain", "France", "Kenya"].map((label, i) => ({ id: `opt_0000000${i}`, label })) } as RecordField;
    const { plan } = readList("Firm,Website,Country\nA,a.test,Spain\nB,b.test,France\nC,c.test,Kenya", { company: [ships] });
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]).toMatchObject({ kind: "ask", fieldLabel: "Ships to", reason: "options", defaultUse: "new", label: "Country" });
    // Also when it has only half of them.
    expect(readList("Firm,Website,Country\nA,a.test,Spain\nB,b.test,France\nC,c.test,Chile\nD,d.test,Peru", { company: [ships] }).plan.items[0]).toMatchObject({ kind: "ask", fieldLabel: "Ships to", reason: "some_options", defaultUse: "new" });
  });

  it("fills a field that means the same and has the list's places for choices, without asking", () => {
    const places = ["Leeds", "York", "Bath"];
    for (const [header, label] of [["Location", "HQ"], ["Investor City", "Town"]] as const) {
      const own = { ...field("own", label, "company", "select"), options: places.map((l, i) => ({ id: `opt_0000000${i}`, label: l })) } as RecordField;
      expect(readList(`Firm,Website,${header}\nA,a.test,Leeds\nB,b.test,York\nC,c.test,Bath`, { company: [own] }).items).toEqual([[header, "company", "existing", label]]);
    }
  });

  it("asks against a Location whose choices can't hold the list's, and makes one with its type after its name beside it", () => {
    const location = { ...field("loc", "Location", "company", "select"), options: ["UK", "US", "Germany"].map((label, i) => ({ id: `opt_0000000${i}`, label })) } as RecordField;
    const text = "Firm,Website,Location\nA,a.test,UK\nB,b.test,France\nC,c.test,Spain\nD,d.test,Kenya";
    expect(readList(text, { company: [location] }).plan.items[0]).toMatchObject({ kind: "ask", fieldLabel: "Location", defaultUse: "new", label: "Location (text)" });
    // Pasted again, it is the one that paste made, not another that means the same.
    expect(readList(text, { company: [location, field("hq", "Headquarters"), field("made", "Location (text)")] }).items).toEqual([["Location", "company", "existing", "Location (text)"]]);
  });

  it("asks about a field of that name whose options are something else, rather than joining past it", () => {
    const country = { ...field("cty", "Country", "company", "select"), options: ["Open", "Closed", "Maybe"].map((label, i) => ({ id: `opt_0000000${i}`, label })) } as RecordField;
    const { plan } = readList("Firm,Website,City,Country\nA,a.test,Leeds,Spain\nB,b.test,Bath,France\nC,c.test,York,Italy", { company: [country] });
    expect(plan.items.map((i) => [i.headers.join(), i.kind, i.reason])).toEqual([
      ["City", "new", null],
      ["Country", "ask", "same_name_other_options"],
    ]);
  });

  it("asks before a Country goes to a Based in whose choices are countries, starting at a new one, and no twin comes of it", () => {
    const text = "Firm,Website,Country\nA,a.test,Spain\nB,b.test,France\nC,c.test,Kenya";
    for (const [options, reason] of [[["Spain", "France", "Kenya"], "options"], [["Spain", "Chile", "Peru"], "some_options"]] as const) {
      const based = { ...field("bas", "Based in", "company", "select"), options: options.map((label, i) => ({ id: `opt_0000000${i}`, label })) } as RecordField;
      const { plan } = readList(text, { company: [based] });
      expect(plan.items.map((i) => [i.kind, i.fieldLabel, i.reason, i.defaultUse, i.label])).toEqual([["ask", "Based in", reason, "new", "Country"]]);
      // The field that made is Country's own from then on.
      expect(readList(text, { company: [based, field("cry", "Country")] }).items).toEqual([["Country", "company", "existing", "Country"]]);
    }
  });

  it("makes nothing of a Country nobody filled, whatever it would be asked against", () => {
    const [works, people] = [field("wrk", "Country focus"), field("pst", "Stage", "person")];
    const country = readList("Firm,Website,City,Country\nHarbour Row,harbourrow.test,Leeds,", { company: [works] });
    expect(country.plan.items[1]).toMatchObject({ headers: ["Country"], kind: "ask", fieldLabel: "Country focus", filled: 0, defaultUse: "existing" });
    // Nor of a firm's column that a People field already means.
    const stage = readList("Email,Firm,Website,Stage\njo@example.com,Harbour Row,harbourrow.test,", { person: [people] });
    expect(stage.plan.items[0]).toMatchObject({ headers: ["Stage"], object: "company", kind: "ask", fieldObject: "person", filled: 0, defaultUse: "existing" });
  });

  it("gives each of the list's places a field when two of them could be the one the brand has", () => {
    const { items } = readList("Firm,Website,Region,State,City\nHarbour Row,harbourrow.test,North East,MA,Boston", { company: [field("sta", "State")] });
    expect(items).toEqual([
      ["Region", "company", "new", "Region"],
      ["State", "company", "existing", "State"],
      ["City", "company", "new", "City"],
    ]);
  });

  it("doesn't ask when the list has its own column for Headquarters", () => {
    const { items } = readList("Firm,Website,HQ,Country\nHarbour Row,harbourrow.test,Leeds,United Kingdom", { company: [field("hq", "Headquarters")] });
    expect(items).toEqual([
      ["HQ", "company", "existing", "Headquarters"],
      ["Country", "company", "new", "Country"],
    ]);
  });

  it("looks at each list's own fields only: Location on People is no reason to skip or ask on Companies", () => {
    const { items } = readList("Email,Firm,Website,City,Country\njo@example.com,Harbour Row,harbourrow.test,Leeds,United Kingdom\n,Fennel Street,fennelstreet.test,Berlin,Germany", {
      person: [field("ploc", "Location", "person")],
      company: [field("cty", "City")],
    });
    expect(items).toEqual([
      ["City, Country", "person", "existing", "Location"],
      ["City", "company", "existing", "City"],
      ["Country", "company", "new", "Country"],
    ]);
  });
});

describe("added to a brand", () => {
  const company = (db: FakeFirestore, domain: string) => db.raw("companies", deterministicCompanyId(TENANT_ID, domain)) as unknown as Company | undefined;
  const contact = (db: FakeFirestore, key: string) => db.raw("contacts", personIdOf(TENANT_ID, key)) as unknown as Contact | undefined;
  const deps = (db: FakeFirestore, at = T0): PasteDeps => ({ db, nowMs: at, fields: true, keepAll: true, columnCheck: true, meaning: false });
  const world = () => {
    const db = new FakeFirestore();
    seedWorld(db);
    return db;
  };
  async function read(db: FakeFirestore, text: string, at = T0, source = "A test list") {
    const r = await readPaste(ctx, { text, source, from: "box" }, deps(db, at));
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r;
  }
  async function add(db: FakeFirestore, text: string, at = T0, source = "A test list") {
    const r = await read(db, text, at, source);
    if (r.outcome !== "ready") throw new Error(r.outcome);
    const done = await addPasteBatch(ctx, r.batch.id, r.batch.rev, deps(db, at + 1000));
    if (!done.ok) throw new Error(JSON.stringify(done));
    return { batch: r.batch, done };
  }
  const labelled = async (db: FakeFirestore, object: RecordFieldObject, fields: Record<string, unknown> | undefined) => {
    const list = (await readFieldList(ctx, object, db)).items;
    return Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [list.find((f) => f.key === k)!.label, v]));
  };

  it("keeps each place where the card said, on people and on firms", async () => {
    const db = world();
    const { batch, done } = await add(db, "First Name,Email,Firm,Website,City,Country\nJo,jo@example.com,Harbour Row,harbourrow.test,Leeds,United Kingdom\n,,Fennel Street,fennelstreet.test,Berlin,Germany");
    expect(batch.keep!.items.map((i) => [i.label, i.object, i.rows])).toEqual([
      ["Location", "person", "people"],
      ["City", "company", "firms"],
      ["Country", "company", "firms"],
    ]);
    expect(done).toMatchObject({ added: { people: 1, companies: 2 }, keep: { fieldsMade: 3, notKept: 0 } });
    expect(await labelled(db, "person", contact(db, "jo@example.com")!.fields)).toEqual({ Location: "Leeds, United Kingdom" });
    expect(await labelled(db, "company", company(db, "harbourrow.test")!.fields)).toEqual({});
    expect(await labelled(db, "company", company(db, "fennelstreet.test")!.fields)).toEqual({ City: "Berlin", Country: "Germany" });
  });

  it("fills what an older list lost when that list is pasted again, once, and changes nothing already there", async () => {
    const db = world();
    // As an older paste left them: the firms, without the Country their list had.
    await add(db, "Firm,Website\nHarbour Row,harbourrow.test\nFennel Street,fennelstreet.test", T0, "An older list");
    await addField(ctx, db, "company", "fld_0000000cntry", "Country", "text");
    const held = company(db, "fennelstreet.test")!;
    db.seed("companies", deterministicCompanyId(TENANT_ID, "fennelstreet.test"), { ...held, fields: { fld_0000000cntry: "Typed by hand" } });

    const LIST = "Firm,Website,Country\nHarbour Row,harbourrow.test,United Kingdom\nFennel Street,fennelstreet.test,Germany";
    const { batch, done } = await add(db, LIST, T0 + 60_000);
    expect(batch.keep!.fills).toEqual({ people: 0, companies: 1, values: 1 });
    expect(done).toMatchObject({ added: { people: 0, companies: 0 }, keep: { fieldsMade: 0, filled: { people: 0, companies: 1, values: 1 } } });
    expect(company(db, "harbourrow.test")!.fields).toEqual({ fld_0000000cntry: "United Kingdom" });
    expect(company(db, "fennelstreet.test")!.fields).toEqual({ fld_0000000cntry: "Typed by hand" });
    expect((await read(db, LIST, T0 + 120_000)).outcome).toBe("nothing_to_add");
  });

  it("keeps a country the brand has nowhere for, even when Fund HQ already says a city", async () => {
    const db = world();
    await add(db, "Firm,Website,Fund HQ\nHarbour Row,harbourrow.test,Leeds", T0, "An older list");
    const { batch } = await add(db, "Firm,Website,Country\nHarbour Row,harbourrow.test,United Kingdom", T0 + 60_000);
    expect(batch.keep!.items[0]).toMatchObject({ kind: "new", label: "Country" });
    expect(await labelled(db, "company", company(db, "harbourrow.test")!.fields)).toEqual({ "Fund HQ": "Leeds", Country: "United Kingdom" });
  });
});
