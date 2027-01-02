import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList } from "@/lib/audience/fieldList";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { buildSearchTokens } from "@/lib/crm/searchTokens";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import type { Company } from "@/lib/types/company";
import type { RecordField } from "@/lib/types/recordField";
import { addPasteBatch } from "./apply";
import { readPaste, type PasteDeps } from "./batch";
import { FIRM_NAME_HEADERS } from "./columns";
import { planColumns, readKeepRows } from "./keep";
import { parseSheet } from "./parse";
import { addField } from "./testing/world";

/**
 * The firm's name by the headings lists use: Investor, Angel group, Supplier and the like, and Name
 * on a row with nobody to reach, read only when the names look like the web addresses beside them.
 * And a firm saved with no name takes one from a later list. Made-up firms and people only.
 */

const companyField = (label: string) => ({ key: "fld_0000000cfirm", label, type: "text", object: "company", archivedAt: null, archivedBy: null, replacedBy: null, createdAt: "2026-12-01T00:00:00.000Z", createdBy: "u1" }) as RecordField;

function readList(text: string, company: RecordField[] = [], check = true) {
  const parsed = parseSheet(text, { wide: check });
  if (!parsed.ok) throw new Error(parsed.error);
  const plan = planColumns(parsed.sheet, { person: [], company }, { check });
  const read = readKeepRows(parsed.sheet, plan);
  const { rows, cut } = read;
  return {
    plan,
    read,
    cut,
    firms: rows.flatMap((r) => (r.kind === "company" ? [[r.domain, r.name]] : [])),
    /** The rows whose Name the card says it doesn't keep. */
    left: [...(plan.namesLeft ?? [])],
    people: rows.flatMap((r) => (r.kind === "person" ? [[r.key, [r.firstName, r.lastName].filter(Boolean).join(" "), r.firmName ?? null]] : [])),
    items: plan.items.map((i) => [i.headers.join(", "), i.object, i.kind]),
    readAs: (header: string) => plan.read.filter((c) => c.header === header).map((c) => c.as),
  };
}

const FIRMS = [
  ["Harbour Row Capital", "harbourrow.test"],
  ["Fennel Street Angels", "https://www.fennelstreet.test/about"],
  ["Oak Lane", "oaklane.test"],
];
const NAMED = [
  ["harbourrow.test", "Harbour Row Capital"],
  ["fennelstreet.test", "Fennel Street Angels"],
  ["oaklane.test", "Oak Lane"],
];

describe("a list of firms, with nobody to reach", () => {
  it.each([...FIRM_NAME_HEADERS, "Investor name", "Angel Groups", "Accelerator's name", "vc-firm", "Stockist Name"])("reads %s as the firm's name", (header) => {
    const { firms, items, readAs, plan } = readList([`${header},Website,Country`, ...FIRMS.map(([n, w]) => `${n},${w},Spain`)].join("\n"));
    expect(firms).toEqual(NAMED);
    // It is the name, so no field is made of it, and the card says so with an example.
    expect(items).toEqual([["Country", "company", "new"]]);
    expect(readAs(header)).toEqual(["Company name"]);
    expect(plan.read.find((c) => c.header === header)?.example).toBe("Harbour Row Capital");
  });

  it("reads the same with the column check off, with no example", () => {
    const { firms, plan } = readList("Name,Website\nHarbour Row,harbourrow.test", [], false);
    expect(firms).toEqual([["harbourrow.test", "Harbour Row"]]);
    expect(plan.read).toEqual([
      { header: "Website", as: "Web address" },
      { header: "Name", as: "Company name" },
    ]);
  });

  it.each([
    ["a yes or no", "Investor", ["Yes", "No", "Yes"]],
    ["an accelerator these startups went through", "Accelerator", ["Quayside", "Millpond", "Quayside"]],
    ["the partner who works there", "Partner", ["Jo Example", "Kim Sample", "Lee Test"]],
    ["a number", "Account", ["1042", "1043", "1044"]],
    ["an email", "Investor", ["jo@harbourrow.test", "kim@fennelstreet.test", "lee@oaklane.test"]],
  ])("keeps %s as a field, never as the name", (_what, header, values) => {
    const { firms, items } = readList([`${header},Website`, ...FIRMS.map(([, w], i) => `${values[i]},${w}`)].join("\n"));
    expect(firms.map((f) => f[1])).toEqual([null, null, null]);
    expect(items).toEqual([[header, "company", "new"]]);
  });

  it("never takes someone's name for their firm's, and says how many it didn't keep, since nobody can reach them", () => {
    const { firms, items, people, left } = readList("Name,Title,Website\nJo Example,Partner,harbourrow.test\nKim Sample,Partner,fennelstreet.test");
    expect(firms.map((f) => f[1])).toEqual([null, null]);
    expect(items).toEqual([["Title", "person", "new"]]);
    expect(people).toEqual([]);
    expect(left).toEqual([2, 3]);
    // With a contact's column of its own, only that is a person's: nothing is said of it.
    expect(readList("Contact Name,Website\nJo Example,harbourrow.test").left).toEqual([]);
  });

  it("isn't fooled by one name that fits on a list of people nobody can reach", () => {
    // Lee Tester trades under their own name; the others work at theirs.
    const { firms, left } = readList("Name,Title,Website\nLee Tester,Owner,leetester.test\nKim Sample,Partner,harbourrow.test\nMark Example,Partner,marketinghub.test");
    expect(firms).toEqual([["leetester.test", "Lee Tester"], ["harbourrow.test", null], ["marketinghub.test", null]]);
    expect(left).toEqual([3, 4]);
  });

  it("picks the column whose names fit the web addresses when two could be the name", () => {
    const person = ["Jo Example", "Kim Sample", "Lee Test"];
    const other = ["Blue Kiln", "Red Loom", "Green Anvil"];
    const lists = [
      ["Name,Investor", FIRMS.map(([n], i) => `${person[i]},${n}`)],
      ["Investor,Name", FIRMS.map(([n], i) => `${n},${person[i]}`)],
      ["Name,Supplier", FIRMS.map(([n], i) => `${n},${other[i]}`)],
      ["Supplier,Name", FIRMS.map(([n], i) => `${other[i]},${n}`)],
    ] as const;
    for (const [header, rows] of lists) {
      const { firms } = readList([`${header},Website`, ...rows.map((r, i) => `${r},${FIRMS[i]![1]}`)].join("\n"));
      expect(firms, header).toEqual(NAMED);
    }
  });

  it("reads each row's name where it is, when one column has a person or nothing there", () => {
    const rows = [
      ["Harbour Row", "Harbour Row", "harbourrow.test"],
      ["Oak Lane", "", "oaklane.test"],
      ["Fennel Street", "Fennel Street", "fennelstreet.test"],
      ["Jo Example", "Tansy Kiln", "tansykiln.test"],
      ["Mark Example", "Marketing Hub", "marketinghub.test"],
      ["Kim Sample", "The Quiet Club", "qx9.test"],
      ["", "Elm Yard", "elmyard.test"],
    ];
    for (const order of [[0, 1, 2], [1, 0, 2], [2, 1, 0]]) {
      const { firms, items, left, readAs, plan } = readList([["Name", "Investor", "Website"], ...rows].map((r) => order.map((i) => r[i]).join(",")).join("\n"));
      expect(firms, order.join()).toEqual([
        ["harbourrow.test", "Harbour Row"],
        ["oaklane.test", "Oak Lane"],
        ["fennelstreet.test", "Fennel Street"],
        ["tansykiln.test", "Tansy Kiln"],
        ["marketinghub.test", "Marketing Hub"],
        ["qx9.test", "The Quiet Club"],
        ["elmyard.test", "Elm Yard"],
      ]);
      expect(left).toEqual([]);
      expect(items).toEqual([]);
      expect(readAs("Investor")).toEqual(["Company name"]);
      expect(readAs("Name")).toEqual(["Company name"]);
      expect(plan.read.filter((c) => c.as === "Company name").map((c) => `${c.header}: ${c.example}`).sort()).toEqual(["Investor: Harbour Row", "Name: Oak Lane"]);
    }
  });

  it("takes a firm's name from Investor, not Name, where most Names are people's, whichever comes first", () => {
    const rows = [["Jo Example Ventures", "Jo Example", "joexample.test"], ["Harbour Row Capital", "Kim Sample", "harbourrow.test"], ["Fennel Street", "Lee Tester", "fennelstreet.test"]];
    for (const [header, order] of [["Investor,Name,Website", [0, 1, 2]], ["Name,Investor,Website", [1, 0, 2]]] as const) {
      const { firms, items } = readList([header, ...rows.map((r) => order.map((i) => r[i]).join(","))].join("\n"));
      expect(firms.map((f) => f[1]), header).toEqual(["Jo Example Ventures", "Harbour Row Capital", "Fennel Street"]);
      expect(items).toEqual([]);
    }
  });

  it.each([
    ["Client", "Elm Yard rebrand", "Elm Yard", "elmyard.test"],
    ["Funder", "Mill Gate Small Grants", "Mill Gate Foundation", "millgate.test"],
    ["Account", "Oak Lane renewal", "Oak Lane Ltd", "oaklane.test"],
    ["Investor", "Harbour Row seed round", "Harbour Row Capital", "harbourrow.test"],
    // Also where the project has more of the address than the firm does.
    ["Client", "Fennelby open day", "University of Fennelby", "fennelby.test"],
    ["Client", "Quill rebrand", "Studio Quill", "quill.test"],
    ["Client", "QV annual report", "Quay Ventures", "qv.test"],
    ["Brand", "Tansy mint tea", "Tansy", "tansytea.test"],
  ])("names the firm by %s, not after the project, grant, deal or product under Name: %s", (header, project, firm, site) => {
    expect(readList(`Name,${header},Website\n${project},${firm},${site}`).firms).toEqual([[site, firm]]);
    expect(readList(`${header},Name,Website\n${firm},${project},${site}`).firms).toEqual([[site, firm]]);
    // Nor is it anybody's name, so what the list says about the firm starts readable by Vizzy.
    expect(readList(`Name,${header},Website,Sector\n${project},${firm},${site},Home`).plan.items.map((i) => [i.label, i.vizzyReads])).toEqual([["Sector", true]]);
  });

  it("names every firm by Client on a list of campaigns, also one whose address says more than its name", () => {
    const rows = [["Acme Q1", "Acme", "acme.test"], ["Tansy spring", "Tansy", "gettansy.test"], ["Oak Lane", "Oak Lane", "oaklanehomes.test"], ["Harbour Row launch", "Harbour Row", "harbourrow.test"]];
    const firms = rows.map(([, client, site]) => [site, client]);
    for (const [header, order] of [["Name,Client,Website", [0, 1, 2]], ["Client,Name,Website", [1, 0, 2]]] as const) {
      const list = (more = "", cells = "") => readList([`${header}${more}`, ...rows.map((r) => `${order.map((i) => r[i]).join(",")}${cells}`)].join("\n"));
      expect(list().firms, header).toEqual(firms);
      // Nor does the person become the campaign, or the firm lose its name to them.
      const contact = list(",Contact Name,Email", ",Jo Example,hello@example.com");
      expect([contact.firms, contact.people.map((p) => p[1])], header).toEqual([firms, ["Jo Example"]]);
    }
    // One with no Client goes by its Name, which has the address in it, unless another of its rows has one.
    expect(readList("Name,Client,Website\nOak Lane rebrand,,oaklane.test\nHarbour Row launch,Harbour Row,harbourrow.test").firms.map((f) => f[1])).toEqual(["Oak Lane rebrand", "Harbour Row"]);
    expect(readList("Name,Client,Website\nOak Lane rebrand,,oaklane.test\nOak Lane spring,Oak Lane Ltd,oaklane.test").firms).toEqual([["oaklane.test", "Oak Lane Ltd"]]);
  });

  it("names every firm by Client where a contact's Title is beside campaigns with for in their names", () => {
    const { firms } = readList("Name,Client,Title,Email,Website,Budget\nSigns for spring,Quiet Club,Owner,jo@quietcl.test,quietcl.test,5000\nMenu for summer,Oak Lane,Owner,sam@oaklane.test,oaklane.test,70\nSigns for York,Elm Yard,Owner,robin@elmyard.test,elmyard.test,30");
    expect(firms.map((f) => f[1])).toEqual(["Quiet Club", "Oak Lane", "Elm Yard"]);
  });

  it("gives a firm no name rather than a campaign's where the list says whose the campaigns are, and says so", () => {
    const { firms, left, plan } = readList("Name,Client,Website\nQuill spring sale,Quill,quill.test\nCobble Gate offer,Cobble Gate Trust,qx63.test\nQuay launch,Slate Trading Ltd,quay.test");
    expect(firms).toEqual([["quill.test", "Quill"], ["qx63.test", null], ["quay.test", null]]);
    expect(left).toEqual([3, 4]);
    // What Client says of them is kept.
    expect(plan.items.map((i) => [i.label, i.object, i.filled])).toEqual([["Client", "company", 3]]);
  });

  it("gives it none either where Company, Firm or Organisation says whose the others are, in words or not", () => {
    for (const [list, left] of [
      ["Name,Company,Website\nFern Hill SEO,Fern Hill,fernhill.test\nOak Lane rebrand,Oak Lane,oaklane.test\nWebsite refresh,,qx9.test", [4]],
      ["Name,Company,Website\nFern Hill SEO,Fern Hill,fernhill.test\nOak Lane rebrand,Oak Lane,oaklane.test\nWebsite refresh,TBC,qx9.test", [4]],
      ["Name,Firm,Website\nFern Hill Fund I,Fern Hill Partners,fernhill.test\nOak Lane Seed Fund,Oak Lane Capital,oaklane.test\nOpportunity Fund II,,qx9.test", [4]],
      // Also with a mailbox or a phone, which could be anybody's, and beside one Company only.
      ["Name,Company,Website,Email\nFern Hill SEO,Fern Hill,fernhill.test,hello@fernhill.test\nOak Lane rebrand,Oak Lane,oaklane.test,\nWebsite refresh,,qx9.test,", [4]],
      ["Name,Company,Website,Phone\nFern Hill SEO,Fern Hill,fernhill.test,0113 496 0001\nOak Lane,,oaklane.test,\nWebsite refresh,,qx9.test,", [4]],
      ["Programme,Organisation,Website,Email\nFern Hill small grants,Fern Hill Trust,fernhill.test,hello@fernhill.test\nOak Lane community fund,Oak Lane Foundation,oaklane.test,hello@oaklane.test\nMain grants,,qx9.test,hello@qx9.test", []],
    ] as const) {
      const read = readList(list);
      expect([read.firms.at(-1), read.left], list).toEqual([["qx9.test", null], left]);
    }
    // One at all like its address is the firm's, and so are the rest where Company only repeats them.
    for (const [name, site] of [["Red Kite", "redkite.test"], ["Red Kite Ventures", "redkitevc.test"], ["Studio Quay", "quay.test"]]) {
      for (const beside of ["Company", "Client"]) expect(readList(`Name,${beside},Website\nFern Hill SEO,Fern Hill,fernhill.test\nOak Lane rebrand,Oak Lane,oaklane.test\n${name},,${site}`).firms.at(-1), beside).toEqual([site, name]);
    }
    for (const company of ["Fern Hill", "Fern Hill Ltd"]) expect(readList(`Name,Company,Website\nFern Hill,${company},fernhill.test\nOak Lane,,oaklane.test\nThe Quiet Club,,qx9.test`).firms.at(-1)).toEqual(["qx9.test", "The Quiet Club"]);
    // Another name under Investor says nothing of the Names.
    expect(readList("Name,Investor,Company,Website\nFern Hill,,,fernhill.test\n,Oak Lane Partners,Oak Lane Capital,oaklane.test\nThe Quiet Club,,,qx9.test\nRed Kite,,,redkite.test").firms.at(-2)).toEqual(["qx9.test", "The Quiet Club"]);
  });

  it.each([
    ["Customer", ["Yes", "No", "Yes"]],
    ["Accelerator", ["Quayside", "Millpond", "Quayside"]],
  ])("still names firms by Name where %s says something else of them", (header, values) => {
    const { firms, items, left } = readList([`Name,${header},Website`, `Harbour Row,${values[0]},harbourrow.test`, `The Quiet Club,${values[1]},qx9.test`, `Oak Lane,${values[2]},oaklane.test`].join("\n"));
    expect(firms.map((f) => f[1])).toEqual(["Harbour Row", "The Quiet Club", "Oak Lane"]);
    expect([items, left]).toEqual([[[header, "company", "new"]], []]);
  });

  it("doesn't take a first name under Investor for a firm, where only Name says who is on the row", () => {
    const list = "Investor,Name,Email,Website\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test\nFennel Street,Lee Tester,lee@fennelstreet.test,fennelstreet.test\nMark,Mark Example,hello@marketinghub.test,marketinghub.test";
    expect(readList(list).firms.map((f) => f[1])).toEqual(["Harbour Row", "Fennel Street", null]);
  });

  it("says a campaign's Name is left out where the firm and the person each have a name of their own", () => {
    const { plan, people, firms, readAs } = readList("Name,Client,Website,Contact Name,Email\nOak Lane rebrand,Oak Lane,oaklane.test,Jo Example,jo@oaklane.test");
    expect([people.map((p) => p[1]), firms.map((f) => f[1])]).toEqual([["Jo Example"], ["Oak Lane"]]);
    expect([readAs("Name"), readAs("Contact Name"), plan.left]).toEqual([[], ["Name"], ["Name"]]);
    // One that only repeats who is there says nothing new.
    const again = readList("Name,Client,Website,First Name,Last Name,Email\nJo Example,Oak Lane,oaklane.test,Jo,Example,jo@oaklane.test");
    expect([again.readAs("Name"), again.plan.left]).toEqual([["Name"], []]);
  });

  it("says a Name beside Company is left out where nobody keeps it, and not where it only repeats the firm", () => {
    const { firms, readAs, plan } = readList("Name,Company,Website,Status\nElm Yard rebrand,Elm Yard,elmyard.test,Live\nOak Lane,Oak Lane,oaklane.test,Draft");
    expect([firms.map((f) => f[1]), readAs("Name"), plan.left]).toEqual([["Elm Yard", "Oak Lane"], [], ["Name"]]);
    // A contact nobody can reach is on no list either.
    const nobody = readList("Company,Name,Website\nHarbour Row,Jo Example,harbourrow.test");
    expect([nobody.firms, nobody.people, nobody.plan.left]).toEqual([[["harbourrow.test", "Harbour Row"]], [], ["Name"]]);
    const same = readList("Name,Company,Website\nElm Yard,ELM YARD,elmyard.test");
    expect([same.readAs("Name"), same.plan.left]).toEqual([["Name"], []]);
    // Nor where one person goes by it.
    const one = readList("Company,Name,Email,Website\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test\nOak Lane,Kim Sample,,oaklane.test");
    expect([one.people.map((p) => p[1]), one.readAs("Name"), one.plan.left]).toEqual([["Jo Example"], ["Name"], []]);
  });

  it("never names a firm after a programme, which is one of the firm's, however like its address", () => {
    const rows = [
      ["Cobble Gate Trust", "Cobble Gate Small Grants", "cobblegate.test"],
      ["Sample Council", "Brightpath", "brightpath.test"],
      ["Marsh Foundation", "Marsh Seed Awards", "marsh.test"],
    ];
    for (const heading of ["Programme", "Program", "Programme name"]) {
      for (const [header, cells] of [
        [`Name,${heading},Website`, (r: string[]) => [r[0], r[1], r[2]]],
        [`${heading},Name,Email,Website`, (r: string[]) => [r[1], r[0], `hello@${r[2]}`, r[2]]],
        [`${heading},Email,Website`, (r: string[]) => [r[1], `hello@${r[2]}`, r[2]]],
        [`${heading},Website`, (r: string[]) => [r[1], r[2]]],
      ] as const) {
        for (const lines of [rows, [...rows].reverse()]) {
          const text = [header, ...lines.map((r) => cells(r).join(","))].join("\n");
          const { firms, people, items } = readList(text);
          expect([...firms.map((f) => f[1]), ...people.map((p) => p[2])].filter((name) => rows.some((r) => r[1] === name)), text).toEqual([]);
          // What each programme is stays in a field of its own.
          expect(items, text).toEqual([[heading, "company", "new"]]);
        }
      }
      // And the firm is called what the list says it is.
      expect(readList([`Name,${heading},Website`, ...rows.map((r) => r.join(","))].join("\n")).firms.filter((_, i) => i !== 1)).toEqual([["cobblegate.test", "Cobble Gate Trust"], ["marsh.test", "Marsh Foundation"]]);
    }
  });

  it("names the firm by the heading that has firms on most rows, not a person whose first name or surname is the address", () => {
    for (const [header, rows, mine] of [
      ["Client,Brand,Website", ["Ada Marsh,Oak Lane Ceramics,oaklane.test", "Poppy Sample,Poppy Ceramics,poppy.test", "Kim Tester,Fern Hill Soap,fernhill.test"], ["poppy.test", "Poppy Ceramics"]],
      ["Investor,VC Firm,Website", ['"Marsh, Kim",Marsh Capital,marsh.test', '"Quill, Ada",Oak Lane Ventures,oaklane.test', '"Tester, Jo",Fern Hill Partners,fernhill.test'], ["marsh.test", "Marsh Capital"]],
    ] as const) {
      for (const lines of [rows, [...rows].reverse()]) {
        const { firms, items } = readList([header, ...lines].join("\n"));
        expect(firms, lines.join()).toContainEqual(mine);
        expect(items, lines.join()).toEqual([[header.split(",")[0], "company", "new"]]);
      }
    }
  });

  it("names the firm by Funder, not Programme, and keeps what the programme is", () => {
    for (const [grant, funder, site] of [["Harbour Row Seed Grant", "Harbour Row Trust", "harbourrow.test"], ["Fennelby Small Grants", "Community Foundation for Fennelby", "fennelby.test"]]) {
      for (const text of [`Programme,Funder,Website\n${grant},${funder},${site}`, `Funder,Programme,Website\n${funder},${grant},${site}`]) {
        const { firms, plan } = readList(text);
        expect(firms).toEqual([[site, funder]]);
        expect(plan.items.map((i) => [i.label, i.example])).toEqual([["Programme", grant]]);
      }
    }
    const name = readList("Investor,Name,Website\nHarbour Row Fund II,Harbour Row,harbourrow.test");
    expect(name.firms).toEqual([["harbourrow.test", "Harbour Row"]]);
    expect(name.plan.items.map((i) => [i.label, i.example])).toEqual([["Investor", "Harbour Row Fund II"]]);
  });

  it("keeps names under Investor name that fit no address in a field of that name on Companies, never one called Name", () => {
    const { firms, plan, left } = readList("Investor name,Website\nThe Quiet Club,qx9.test\nOak Lane,zz1.test");
    expect(firms.map((f) => f[1])).toEqual([null, null]);
    expect(plan.items.map((i) => [i.object, i.kind, i.label, i.filled])).toEqual([["company", "new", "Investor name", 2]]);
    expect(left).toEqual([]);
  });

  it("isn't put off by a number under Position, which says nothing of a person", () => {
    const list = (positions: string[]) => readList(["Investor,Position,Website", ...["Harbour Row,harbourrow.test", "Fennel Street,fennelstreet.test", "The Quiet Club,qx9.test"].map((r, i) => r.replace(",", `,${positions[i]},`))].join("\n")).firms.map((f) => f[1]);
    expect(list(["1", "2", "3"])).toEqual(["Harbour Row", "Fennel Street", "The Quiet Club"]);
    expect(list(["", "", "Partner"])).toEqual(["Harbour Row", "Fennel Street", null]);
  });

  it("reads no name from a row that is left out, and keeps what the firm's other row says", () => {
    const { firms, plan } = readList("Investor,Website,Email\nHarbour Row Capital,harbourrow.test,not-an-email\nHR Cap Ltd,harbourrow.test,\nFennel Street,fennelstreet.test,");
    expect(firms).toEqual([["harbourrow.test", null], ["fennelstreet.test", "Fennel Street"]]);
    expect(plan.items.map((i) => [i.label, i.object])).toEqual([["Investor", "company"]]);
  });

  it("names a firm on several rows by the one that has its address, not by someone on another", () => {
    const { firms, left } = readList("Name,Website,City\nJo Example,harbourrow.test,Leeds\nHarbour Row,harbourrow.test,York\nOak Lane,oaklane.test,Bath\nFennel Street,fennelstreet.test,Hull");
    expect(firms).toEqual([["harbourrow.test", "Harbour Row"], ["oaklane.test", "Oak Lane"], ["fennelstreet.test", "Fennel Street"]]);
    expect(left).toEqual([2]);
    // Also when the address is only like it.
    const like = readList("Name,Website\nJo Example,harbourcap.test\nHarbour Row Capital,harbourcap.test\nOak Lane,oaklane.test\nFennel Street,fennelstreet.test");
    expect(like.firms[0]).toEqual(["harbourcap.test", "Harbour Row Capital"]);
  });

  it("never takes an angel's name for a firm that isn't theirs, where Fund names the others' firms", () => {
    const { firms } = readList("Investor,Fund,Website\nPat Example,Harbour Row Capital,harbourrow.test\nRobin Demo,Oak Lane Ventures,oaklane.test\nJo Quill,,joquill.test\nKim Sample,,kimsample.test\nLee Tester,,fernandco.test");
    expect(firms.map((f) => f[1])).toEqual(["Harbour Row Capital", "Oak Lane Ventures", "Jo Quill", "Kim Sample", null]);
  });

  it("leaves nobody on the list, so what it says about the firm starts readable by Vizzy, as under Company", () => {
    const vizzy = (heading: string) => readList(`${heading},Website,Sector\nHarbour Row,harbourrow.test,Home`).plan.items.map((i) => i.vizzyReads);
    expect(vizzy("Name")).toEqual(vizzy("Company"));
    expect(vizzy("Name")).toEqual([true]);
  });

  it("takes every name once more than half of them fit, and only the sure ones when fewer do", () => {
    const most = readList("Investor,Website\nHarbour Row,harbourrow.test\nOak Lane,oaklane.test\nThe Quiet Investors Club,qx9.test");
    expect(most.firms).toEqual([
      ["harbourrow.test", "Harbour Row"],
      ["oaklane.test", "Oak Lane"],
      ["qx9.test", "The Quiet Investors Club"],
    ]);
    expect(most.items).toEqual([]);
    // Fewer: the rest stay in a field called Investor, so nothing is lost.
    const few = readList("Investor,Website\nHarbour Row,harbourrow.test\nJo Example,oaklane.test\nKim Sample,birch.test");
    expect(few.firms.map((f) => f[1])).toEqual(["Harbour Row", null, null]);
    expect(few.items).toEqual([["Investor", "company", "new"]]);
    expect(few.readAs("Investor")).toEqual(["Company name", "Investor"]);
    expect(few.left).toEqual([]);
    // Name makes no field, so the card says which it didn't keep.
    const name = readList("Name,Website\nHarbour Row,harbourrow.test\nThe Quiet Investors Club,qx9.test\nWomen Who Weave,wit-grants.test");
    expect(name.firms.map((f) => f[1])).toEqual(["Harbour Row", null, null]);
    expect(name.left).toEqual([3, 4]);
  });

  it("reads the names funds and grants go by: in another order, or by their initials", () => {
    const { firms, left } = readList("Name,Website,City\nNorthern Growth Grants,ngg-trust.test,Leeds\nHarbour Row,harbourrow.test,York\nFund for Small Shops,smallshopfund.test,Bath\nWomen in Trade,wit-grants.test,Hull");
    expect(firms.map((f) => f[1])).toEqual(["Northern Growth Grants", "Harbour Row", "Fund for Small Shops", "Women in Trade"]);
    expect(left).toEqual([]);
  });

  it("leaves the name to a column that already says it, unless that one is empty", () => {
    expect(readList("Company,Investor,Website\nOak Lane,Harbour Row,harbourrow.test").firms).toEqual([["harbourrow.test", "Oak Lane"]]);
    expect(readList("Company,Investor,Website\n,Harbour Row,harbourrow.test").firms).toEqual([["harbourrow.test", "Harbour Row"]]);
    // A brand it stocks, whose site it is, is a fact of its own: nothing else is read as the name.
    const brand = readList("Company,Brand,Website\nOak Lane Foods,Harbour Row,harbourrow.test\nMill Gate Foods,Fennel Street,fennelstreet.test");
    expect(brand.firms.map((f) => f[1])).toEqual(["Oak Lane Foods", "Mill Gate Foods"]);
    expect(brand.items).toEqual([["Brand", "company", "new"]]);
    expect(brand.readAs("Brand")).toEqual(["Brand"]);
  });

  it("makes no field of a second heading that only says the same names", () => {
    const { firms, items } = readList("Investor,Supplier,Website\nHarbour Row,Harbour Row,harbourrow.test\nOak Lane,OAK LANE,oaklane.test");
    expect(firms.map((f) => f[1])).toEqual(["Harbour Row", "Oak Lane"]);
    expect(items).toEqual([]);
  });

  it("takes the name under the likelier heading when two are the web address, in either order", () => {
    for (const [header, row] of [["Brand,Client", "Oak Lane,Oaklane"], ["Client,Brand", "Oaklane,Oak Lane"]]) {
      expect(readList(`${header},Website\n${row},oaklane.test`).firms.map((f) => f[1]), header).toEqual(["Oaklane"]);
    }
  });

  it("reads a dash, N/A or TBC as no name, and makes no field of it", () => {
    for (const heading of ["Investor", "Name"]) {
      for (const nothing of ["-", "N/A", "TBC"]) {
        const { firms, items, left } = readList(`${heading},Website\n${nothing},harbourrow.test\nOak Lane,oaklane.test\nFennel Street,fennelstreet.test`);
        expect([firms.map((f) => f[1]), items, left], `${heading} ${nothing}`).toEqual([[null, "Oak Lane", "Fennel Street"], [], []]);
      }
    }
    // Nor under Company, so another heading can say it.
    expect(readList("Company,Investor,Website\nn/a,Harbour Row,harbourrow.test\nOak Lane,,oaklane.test").firms.map((f) => f[1])).toEqual(["Harbour Row", "Oak Lane"]);
    // A number is one.
    expect(readList("Investor,Website\n1517,1517.test").firms).toEqual([["1517.test", "1517"]]);
  });

  it("never names a firm after the branch, the fund or the group on a later row, when its own row's name is more like its address", () => {
    for (const [head, own, more, site, name] of [
      ["Name,Store", "Fern Hill Books", "Leeds", "fernhillbooks.test", "Fern Hill Books"],
      ["Name,Organisation", "Fern Hill Clinic", "North Vale Group", "fernhillclinic.test", "Fern Hill Clinic"],
      ["Investor,Fund", "Red Kite Ventures", "Growth Fund II", "redkitevc.test", "Red Kite Ventures"],
      ["Stockist,Store", "Fern Hill Books", "Leeds", "fernhillshop.test", "Fern Hill Books"],
      // A Name that isn't all of it can be a project's, so then it has none.
      ["Name,Fund", "Red Kite Ventures", "Growth Fund II", "redkite.test", null],
    ] as const) {
      const { firms } = readList(`${head},Website,Terms\n${own},,${site},30 days\n${own},${more},${site},\nOak Lane Deli,,oaklanedeli.test,Cash`);
      expect(firms, `${own}, ${more}`).toEqual([[site, name], ["oaklanedeli.test", "Oak Lane Deli"]]);
    }
    // Nor when none of them is like it, and the later row calls the firm something else too.
    expect(readList("Investor,Fund,Website,Terms\nRed Kite,,k4w.test,30 days\nRed Kite Ventures,Growth Fund II,k4w.test,\nOak Lane,,oaklane.test,Cash").firms[0]).toEqual(["k4w.test", null]);
    // Nor when it gives two names at once, or a phone can be the person's.
    expect(readList("Investor,Firm,Website,Notes\nBirch Kite Partners,,birchkitevc.test,Keen\nBirch Kite Growth,Birch Kite Growth,birchkitevc.test,\nOak Lane,Oak Lane,oaklane.test,").firms[0]).toEqual(["birchkitevc.test", "Birch Kite Partners"]);
    expect(readList("Stockist,Store,Phone,Website,Terms\nFern Hill Books,,01904 000100,fernhillshop.test,30 days\nFern Hill Books,Leeds,01904 000101,fernhillshop.test,\nOak Lane Deli,York,01904 000102,oaklanedeli.test,Cash").firms[0]).toEqual(["fernhillshop.test", null]);
  });

  it("says that a Company name was too long to keep, and takes no other for it", () => {
    const { firms, cut } = readList(`Company,Investor,Website\n${"Harbour ".repeat(300)},Harbour Row,harbourrow.test\n,Oak Lane,oaklane.test`);
    expect([firms.map((f) => f[1]), cut]).toEqual([[null, "Oak Lane"], true]);
  });

  it("names a firm by its Company on a later row only when that is nearer the web address than what its own row says", () => {
    const { firms, read, left } = readList("Name,Company,Website\nHarbour Row,,harbourrow.test\nOak Lane,,oaklane.test\nJo Example,,qx9.test\nKim Sample,The Quiet Club,qx9.test");
    expect(firms.map((f) => f[1])).toEqual(["Harbour Row", "Oak Lane", null]);
    expect([read.rows.filter((r) => r.kind === "company" && r.nameLeft).map((r) => r.row), left]).toEqual([[4], [4]]);
    for (const [head, own, more, site, name] of [
      ["Supplier,Company", "Red Kite Ventures", ["Kestrel House"], "k4w.test", null],
      ["Supplier,Company", "Fern Growth", ["Fern Hill Books", "Leeds"], "fernhillbooks.test", "Fern Hill Books"],
      // Branches, funds and projects, however many of them there are, and in any order.
      ["Name,Store", "Fern Hill Books", ["York", "Leeds"], "fernhill.test", null],
      ["Supplier,Store", "Marsh Holloway", ["Leeds", "Leeds"], "mh16.test", null],
      ["Name,Fund", "Oak Moor Partners", ["Oak Moor Growth Fund II", "Oak Moor Growth Fund II"], "oakmoor.test", null],
      ["Name,Fund", "Red Kite Ventures", ["Growth Fund II", "Seed Fund"], "redkite.test", null],
      ["Name,Fund", "Fern Hill Partners", ["Fern Hill Fund II"], "fernhill.test", null],
      ["Name,Fund", "Marsh Holloway", ["Growth Fund II"], "mh16.test", null],
      ["Name,Company", "Birchwood rebrand", ["Birchwood"], "birchwood.test", "Birchwood"],
      ["Name,Company", "Fern Hill Books", ["Leeds", "Fern Hill Books Ltd"], "fernhill.test", "Fern Hill Books Ltd"],
    ] as const) {
      const rows = more.map((m) => `${own},${m},${site}`).join("\n");
      expect(readList(`${head},Website\n${own},,${site}\n${rows}\nOak Lane,,oaklane.test\nMill Gate,,millgate.test\nPine Yard,,pineyard.test`).firms[0], `${own}: ${more}`).toEqual([site, name]);
    }
    // Also with nothing said on its own row.
    for (const own of ["", "TBC"]) for (const [name, is] of [["Fern Hill Ltd", "Fern Hill Ltd"], ["Leeds", null]] as const) expect(readList(`Store,Website,Terms\n${own},fernhill.test,30 days\n${name},fernhill.test,\nOak Lane,oaklane.test,Cash`).firms[0], `${own}: ${name}`).toEqual(["fernhill.test", is]);
    // One that no row can name is counted on the card, though Company says something on another of its rows.
    const open = readList("Name,Fund,Website\nRed Kite Ventures,,redkite.test\nRed Kite Ventures,Growth Fund II,redkite.test\nOak Lane,,oaklane.test");
    expect(open.firms).toEqual([["redkite.test", null], ["oaklane.test", "Oak Lane"]]);
    expect(open.read.rows.filter((r) => r.kind === "company" && r.nameLeft).map((r) => r.row)).toEqual([2]);
    const own = readList("Name,Company,Email,Website\nJo Example,,jo@joexample.test,joexample.test\nKim Sample,Example Studio,kim@joexample.test,joexample.test");
    expect([own.people.map((p) => p[1]), own.firms]).toEqual([["Jo Example", "Kim Sample"], [["joexample.test", null]]]);
    // Nor by a branch or a fund where the firm is called after its contact, whose Name that row's is taken for.
    for (const [site, head, more] of [["marshholloway.test", "Store", "Marsh Holloway Leeds"], ["marshholloway.test", "Fund", "Marsh Holloway Fund II"], ["mh16.test", "Store", "Leeds"]] as const) {
      expect(readList(`Name,${head},First Name,Last Name,Email,Website\nMarsh Holloway,,Ada,Marsh,ada@${site},${site}\nMarsh Holloway,${more},Kim,Sample,kim@${site},${site}\nOak Lane,,Lee,Tester,lee@oaklane.test,oaklane.test`).firms[0], more).toEqual([site, null]);
    }
    for (const [head, jo, kim] of [["Contact Name", "Jo Example", "Kim Sample"], ["First Name,Last Name", "Jo,Example", "Kim,Sample"]] as const) {
      const shop = readList(`Name,Store,${head},Email,Website,Terms\nJo Example Ceramics,,${jo},jo@joexample.test,joexample.test,\nJo Example Ceramics,Leeds,${kim},kim@joexample.test,joexample.test,30 days\nOak Lane,York,${jo.replace("Jo", "Ann")},ann@oaklane.test,oaklane.test,Cash`);
      expect([shop.firms[0], shop.people.map((p) => p[2])], head).toEqual([["joexample.test", null], [null, "Leeds", "York"]]);
    }
    const between = readList("Name,Store,Contact Name,Email,Website,Terms\nJo Example Ceramics,,Jo Example,jo@joexample.test,joexample.test,\n,,Kim Sample,kim@joexample.test,joexample.test,30 days\nJo Example Ceramics,Example Leeds,Ann Demo,ann@joexample.test,joexample.test,");
    expect(between.firms).toEqual([["joexample.test", null]]);
    // A branch's row fills what is blank, but isn't all kept. The next branch's is another's.
    const shops = readList("Stockist,Store,Website,Sector,Stage,Terms\nFern Hill Books,,fernhill.test,Food,,\nFern Hill Books,Leeds,fernhill.test,,Seed,\nFern Hill Books,York,fernhill.test,,,30 days\nOak Lane,Oak Lane,oaklane.test,Food,Seed,Cash");
    expect([shops.firms[0], shops.read.left.map((l) => l.row), Object.values(shops.read.rows[0]!.cells)]).toEqual([["fernhill.test", "Fern Hill Books"], [3, 4], ["Food", "Seed"]]);
    // A second row that gives the firm's own name again is all kept, also when that is less like the address than another of its names.
    const again = readList("Supplier,Company,Website,Terms,Last order\nFern Hill Books,FH Trading Ltd,fernhillbooks.test,30 days,\nFern Hill Books,FH Trading Ltd,fernhillbooks.test,,May\nOak Lane,Oak Lane Ltd,oaklane.test,Cash,June");
    expect([again.firms[0], again.read.left, Object.values(again.read.rows[0]!.cells)]).toEqual([["fernhillbooks.test", "FH Trading Ltd"], [], expect.arrayContaining(["30 days", "May"])]);
    // Nor by a branch or a fund whose firm stands under a heading that names none.
    for (const [by, head, more] of [["Chain", "Store", "Oak Lane Leeds"], ["Fund manager", "Fund", "Oak Lane Seed Fund"]] as const) expect(readList(`${by},${head},Website\nOak Lane,,oaklane.test\nOak Lane,${more},oaklane.test`).firms, more).toEqual([["oaklane.test", null]]);
    // The same name as any of its own rows gives does, however many come between.
    expect(readList("Stockist,Store,Phone,Website\nThe Quiet Club,,,qx9.test\n,,01904 000100,qx9.test\n,The Quiet Club,,qx9.test\nOak Lane,York,,oaklane.test").firms[0]).toEqual(["qx9.test", "The Quiet Club"]);
    // But not because another column of the firm's row says the same word: its City, or the round it backs.
    for (const [head, more, says] of [["Store", "City", "Leeds"], ["Fund", "Stage", "Seed"]] as const) expect(readList(`Stockist,${head},${more},Website\nThe Quiet Club,,${says},qx9.test\nThe Quiet Club,${says},${says},qx9.test\nOak Lane,,York,oaklane.test`).firms[0], says).toEqual(["qx9.test", null]);
    // Someone on a campaign's row works for its client, though the campaign is called something like the client's address.
    const campaign = readList("Name,Account,Website,Terms,Contact Email\nNorth push,The North Vale,thenorthvale.test,Cash,lee@thenorthvale.test\nWebsite refresh,Amber Hill,getamberhill.test,Cash,info@getamberhill.test\nAmber Hill SEO,,getamberhill.test,Later,kim@getamberhill.test");
    expect(campaign.people.map((p) => p[2])).toEqual(["The North Vale", "Amber Hill", "Amber Hill"]);
    // For someone with no web address too, whichever column comes first.
    const none = readList("Investor,Company,Email,Website\nHarbour Row,,jo@harbourrow.test,harbourrow.test\nThe Quiet Club,Fern Bank,kim@example.com,");
    expect(none.people.map((p) => p[2])).toEqual(["Harbour Row", "Fern Bank"]);
  });

  it("makes no field of a heading that only repeats Company, or the first of a firm's names", () => {
    const { firms, items } = readList("Company,Investor,Website\nHarbour Row,HARBOUR ROW,harbourrow.test\nHarbour Row Capital,Harbour Row,harbourrow.test\n,Oak Lane,oaklane.test");
    expect(firms.map((f) => f[1])).toEqual(["Harbour Row", "Oak Lane"]);
    expect(items).toEqual([]);
    const differs = readList("Company,Investor,Website\nHarbour Row,Quay Estate,harbourrow.test\n,Oak Lane,oaklane.test");
    expect(differs.items).toEqual([["Investor", "company", "new"]]);
  });

  it("names no firm by a heading that is only filled for people with none", () => {
    const { firms, items } = readList("Company,Investor,Email,Website\nHarbour Row,,jo@harbourrow.test,harbourrow.test\n,The Quiet Club,kim@example.com,");
    expect(firms).toEqual([["harbourrow.test", "Harbour Row"]]);
    expect(items).toEqual([["Investor", "company", "new"]]);
  });

  it("judges a column by the names beside a web address, and then takes the rest of them too", () => {
    const { people, firms } = readList("Investor,Email,Website\nHarbour Row,,harbourrow.test\nThe Quiet Club,kim@example.com,\nOak Estate,lee@example.com,");
    expect(firms).toEqual([["harbourrow.test", "Harbour Row"]]);
    expect(people.map((p) => p[2])).toEqual(["The Quiet Club", "Oak Estate"]);
    // The card's example is a firm's, not someone's, under each heading.
    const { plan } = readList("Investor,Supplier,Email,Website\nLee Tester,Lee Tester,lee@example.com,\nHarbour Row,Harbour Row,jo@harbourrow.test,harbourrow.test");
    expect(plan.read.filter((c) => c.as === "Company name").map((c) => [c.header, c.example])).toEqual([["Investor", "Harbour Row"], ["Supplier", "Harbour Row"]]);
  });

  it("reads the name and still fills a field the brand has under that heading", () => {
    const { firms, items, readAs } = readList("Investor,Website\nHarbour Row,harbourrow.test", [companyField("Investor")]);
    expect(firms).toEqual([["harbourrow.test", "Harbour Row"]]);
    expect(items).toEqual([["Investor", "company", "existing"]]);
    expect(readAs("Investor")).toEqual(["Company name", "Investor"]);
    // But a Shop or Store that is the brand's own field is only that, as it can be a branch.
    const shop = readList("Shop,Website\nHarbour Row,harbourrow.test", [companyField("Shop")]);
    expect([shop.firms, shop.items, shop.readAs("Shop")]).toEqual([[["harbourrow.test", null]], [["Shop", "company", "existing"]], ["Shop"]]);
    for (const head of ["Name", "Stockist", "Chain"]) {
      const { firms } = readList(`${head},Store,Website\nFern Hill Books,Fern Hill Books Leeds,fernhill.test\nTeal Bank Clinic,York,tealbank.test\n,Cobble Gate,cobblegate.test`, [companyField("Store")]);
      expect(firms, head).toEqual([["fernhill.test", head === "Chain" ? null : "Fern Hill Books"], ["tealbank.test", head === "Chain" ? null : "Teal Bank Clinic"], ["cobblegate.test", null]]);
    }
  });
});

describe("a list with people on it", () => {
  it("never calls someone by a dash, N/A or TBC, and takes their name from another column", () => {
    for (const nothing of ["-", "N/A", "TBC", "None", "?", ""]) {
      const { people, firms, readAs } = readList(`Name,Contact Name,Email,Website\nHarbour Row Capital,Jo Example,jo@harbourrow.test,harbourrow.test\nFennel Street,Lee Tester,lee@fennelstreet.test,fennelstreet.test\nKim Sample,${nothing},kim@example.com,\nRose Quill,${nothing},rose.quill@qx9.test,qx9.test`);
      expect(people.map((p) => p[1]), nothing).toEqual(["Jo Example", "Lee Tester", "Kim Sample", "Rose Quill"]);
      expect(firms.map((f) => f[1]), nothing).toEqual(["Harbour Row Capital", "Fennel Street", null]);
      expect(readAs("Name"), nothing).toEqual(["Name", "Company name"]);
      // Whatever the columns' order, and beside First Name and Last Name.
      expect(readList(`Contact Name,Name,Email\n${nothing},Kim Sample,kim@example.com`).people[0]![1]).toBe("Kim Sample");
      expect(readList(`First Name,Last Name,Name,Email\n${nothing},${nothing},Kim Sample,kim@example.com`).people[0]![1]).toBe("Kim Sample");
    }
    // With nothing else to go by they have no name, and a dash is never half of one.
    expect(readList("Name,Email\nN/A,kim@example.com").people[0]![1]).toBe("");
    expect(readList("First Name,Last Name,Email\nKim,-,kim@example.com").people[0]![1]).toBe("Kim");
    // Null is a surname, and Nil a first name.
    expect(readList("First Name,Last Name,Email\nJo,Null,jo@example.com\nNil,,nil@example.com\nN/A,N/A,kim@example.com\nUnknown,Tester,lee@example.com").people.map((p) => p[1])).toEqual(["Jo Null", "Nil", "", "Tester"]);
    // N/A is no job title, so it says nothing about who is on the row.
    expect(readList("Name,Title,Website\nHarbour Row,,harbourrow.test\nOak Lane,,oaklane.test\nThe Quiet Club,N/A,qx9.test").firms.map((f) => f[1])).toEqual(["Harbour Row", "Oak Lane", "The Quiet Club"]);
    // A list with nobody named is a list of firms, so Vizzy may read what it says of them.
    const vizzy = (name: string) => readList(`Firm,Website,Contact Name,Sector\nHarbour Row,harbourrow.test,${name},Home`).plan.items.map((i) => i.vizzyReads);
    expect([vizzy("N/A"), vizzy("Jo Example")]).toEqual([[true], [false]]);
  });

  it("gives an angel no firm of their own name", () => {
    const { people } = readList("Investor,Contact Name,Email,Website\nHarbour Row Capital,Jo Example,jo@harbourrow.test,harbourrow.test\nKim Sample,Kim Sample,kim@example.com,\nThe Quiet Club,Lee Tester,lee@example.com,");
    expect(people.map((p) => [p[1], p[2]])).toEqual([["Jo Example", "Harbour Row Capital"], ["Kim Sample", null], ["Lee Tester", "The Quiet Club"]]);
    // With a web address of that name, it is their firm.
    expect(readList("Investor,Contact Name,Email,Website\nHarbour Row Capital,Jo Example,jo@harbourrow.test,harbourrow.test\nKim Sample,Kim Sample,kim@kimsample.test,kimsample.test").people[1]).toEqual(["kim@kimsample.test", "Kim Sample", "Kim Sample"]);
    // A Company column says it as it is.
    expect(readList("Company,Name,Email\nKim Sample,Kim Sample,kim@example.com").people[0]).toEqual(["kim@example.com", "Kim Sample", "Kim Sample"]);
  });

  it("keeps Name as the person's name, and names their firm by it only when it is the web address", () => {
    // Jo trades under their own name. Quinn works at a firm called Quinn, and Kim at one with another name.
    const { people, firms, readAs, left } = readList("Name,Email,Website\nJo Example,jo@joexample.test,joexample.test\nQuinn Tester,q.tester@quinn.test,quinn.test\nKim Sample,kim@larchcapital.test,larchcapital.test");
    expect(people).toEqual([
      ["jo@joexample.test", "Jo Example", "Jo Example"],
      ["q.tester@quinn.test", "Quinn Tester", null],
      ["kim@larchcapital.test", "Kim Sample", null],
    ]);
    expect(firms.map((f) => f[1])).toEqual(["Jo Example", null, null]);
    expect(readAs("Name")).toEqual(["Name", "Company name"]);
    // They go by it, so nothing is said about it.
    expect(left).toEqual([]);
  });

  it("names firms by Name beside an address anyone there reads, and one that spells its letters out", () => {
    const { people, firms } = readList("Name,Email,Website\nStudio North,studio@studionorth.test,studionorth.test\nHello Plants,hello@helloplants.test,helloplants.test\nHighland Capital,hi@highland.test,highland.test\nMüller Ventures,info@muellerventures.test,muellerventures.test\nFernhill Plants,fernhillplants@example.com,fernhill.test");
    expect(firms.map((f) => f[1])).toEqual(["Studio North", "Hello Plants", "Highland Capital", "Müller Ventures", "Fernhill Plants"]);
    expect(people.map((p) => p[1])).toEqual(firms.map((f) => f[1]));
  });

  it("names a firm after the person at it when the address says so", () => {
    const list = readList("Name,Contact Name,Email,Website\nMarsh Capital,Jo C. Marsh,jo@marshcapital.test,marshcapital.test\nGrace Angels,Grace A. Hill,grace@graceangels.test,graceangels.test\nThe Barn,Barnaby Example,barnaby@thebarn.test,thebarn.test\nCooper & Co,Colin Cooper,colin@cooperandco.test,cooperandco.test\nJo Example Joinery,Jo Example,jo@joexamplejoinery.test,joexamplejoinery.test\nThe Joinery,Jo Thewlis,jo@thejoinery.test,thejoinery.test\nRose Garden,Rose,rose@rosegardencafe.test,rosegardencafe.test\nMarsh Foods,Ed,ed.marsh@marsh.test,marsh.test");
    expect(list.firms.map((f) => f[1])).toEqual(["Marsh Capital", "Grace Angels", "The Barn", "Cooper & Co", "Jo Example Joinery", "The Joinery", "Rose Garden", "Marsh Foods"]);
    expect(list.people.map((p) => p[1])).toEqual(["Jo C. Marsh", "Grace A. Hill", "Barnaby Example", "Colin Cooper", "Jo Example", "Jo Thewlis", "Rose", "Ed"]);
  });

  it("never names a firm after someone at it, however their email writes them", () => {
    const firms = "Harbour Row,info@harbourrow.test,harbourrow.test\nFennel Street,hello@fennelstreet.test,fennelstreet.test\nOak Lane,oak@oaklane.test,oaklane.test";
    for (const [name, mailbox] of [["Jo Example", "j.example"], ["Jo Example", "j_example"], ["Jo Example", "example"], ["Jo Example", "je"], ["Jo Example", "jo.quinn"], ["Ann Lee Marsh", "ann.marsh"], ["Ann Lee Marsh", "ann"], ["Jan Müller", "mueller"]]) {
      const list = readList(`Investor,Email,Website\n${firms}\n${name},${mailbox}@larchcapital.test,larchcapital.test`);
      expect(list.firms.map((f) => f[1]), mailbox).toEqual(["Harbour Row", "Fennel Street", "Oak Lane", null]);
      // Kept as it was, in a field.
      expect(list.items, mailbox).toEqual([["Investor", "company", "new"]]);
    }
  });

  it("never takes anyone's name because First Name is filled on one row", () => {
    // Jo trades under their own name, and only Jo has a web address.
    const sole = readList("Name,First Name,Email,Website\nJo Example,Jo,jo@joexample.test,joexample.test\nKim Sample,,kim@example.com,\nLee Tester,,lee@example.com,\nMo Person,,mo@example.com,");
    expect(sole.people).toEqual([
      ["jo@joexample.test", "Jo", "Jo Example"],
      ["kim@example.com", "Kim Sample", null],
      ["lee@example.com", "Lee Tester", null],
      ["mo@example.com", "Mo Person", null],
    ]);
    for (const other of ["First Name", "Contact Name"]) {
      const some = readList(`Name,${other},Email,Website\nHarbour Row,Jo,jo@harbourrow.test,harbourrow.test\nKim Sample,,kim@example.com,fennelstreet.test\nLee Test,,lee@example.com,oaklane.test`);
      expect(some.people.map((p) => p[1]), other).toEqual(["Jo", "Kim Sample", "Lee Test"]);
      expect(some.firms.map((f) => f[1]), other).toEqual(["Harbour Row", null, null]);
    }
  });

  it("names a firm after someone whose first and last names are there too only when the address is all of it", () => {
    const { people, firms, left } = readList("Name,First Name,Last Name,Email,Website\nJo Example,Jo,Example,jo@joexample.test,joexample.test\nKim Sample,Kim,Sample,kim@kim.test,kim.test\nLee Test,Lee,Test,lee@example.com,harbourrow.test");
    expect(people.map((p) => p[1])).toEqual(["Jo Example", "Kim Sample", "Lee Test"]);
    expect(firms.map((f) => f[1])).toEqual(["Jo Example", null, null]);
    // Nothing is lost: they are called that already.
    expect(left).toEqual([]);
  });

  it("names a firm on a row with nobody to reach only when the name is the address, and says so of the rest", () => {
    const { firms, left } = readList("Name,Email,Website\nJo Example,jo@example.com,oaklane.test\nKim Sample,,harbourrow.test\nFennel Street,,fennelstreet.test");
    expect(firms).toEqual([["oaklane.test", null], ["harbourrow.test", null], ["fennelstreet.test", "Fennel Street"]]);
    expect(left).toEqual([3]);
  });

  it("keeps the name of someone whose firm has the same one", () => {
    // Lee Tester invests under their own name; the others for a fund.
    for (const header of ["Name,Investor", "Investor,Name"]) {
      const { firms, people, readAs } = readList(`${header},Email,Website\nLee Tester,Lee Tester,lee@example.com,leetester.test`);
      expect(firms).toEqual([["leetester.test", "Lee Tester"]]);
      expect(people).toEqual([["lee@example.com", "Lee Tester", "Lee Tester"]]);
      expect(readAs("Name")).toEqual(["Name"]);
      expect(readAs("Investor")).toEqual(["Company name"]);
    }
  });

  it("reads Name for someone only when their first and last names are both empty, as before", () => {
    const { people } = readList("Name,First Name,Last Name,Email\nDr Kim Sample,,Sample,kim@example.com\nJo Example,Joanna,,jo@example.com\nLee Tester,,,lee@example.com");
    expect(people.map((p) => p[1])).toEqual(["Sample", "Joanna", "Lee Tester"]);
  });

  it("names the person by Contact Name on a list whose Name names firms, and counts the Name it doesn't keep", () => {
    const { people, firms, left } = readList("Name,Contact Name,Email,Website\nThe Quiet Club,Kim Sample,kim@qx9.test,qx9.test\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test");
    expect(people.map((p) => p[1])).toEqual(["Kim Sample", "Jo Example"]);
    expect(firms.map((f) => f[1])).toEqual([null, "Harbour Row"]);
    expect(left).toEqual([2]);
    // Kim has only a Name, so goes by it, as before.
    const only = readList("Name,Contact Name,Email,Website\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test\nKim Sample,,kim@qx9.test,qx9.test");
    expect([only.people.map((p) => p[1]), only.left]).toEqual([["Jo Example", "Kim Sample"], []]);
  });

  it("names the person by the first of Name and Contact Name with a value when no Name names a firm, as before", () => {
    const names = (text: string) => readList(text).people.map((p) => p[1]);
    expect(names("Name,Email,Contact Name\nJo Example,jo@example.com,Sam Keeper\n,kim@example.com,Kim Sample")).toEqual(["Jo Example", "Kim Sample"]);
    expect(names("Name,Email,Contact Name,Website\nJo Example,jo@harbourrow.test,Sam Keeper,harbourrow.test\nKim Sample,kim@fennelstreet.test,,fennelstreet.test")).toEqual(["Jo Example", "Kim Sample"]);
    for (const [name, contact] of [["Rose Garden", "Rose"], ["Jo Example", "Jo"]]) {
      expect(names(`Contact Name,Name,Email,Website\n${contact},${name},hello@example.com,oaklane.test`)).toEqual([contact]);
      expect(names(`Name,Contact Name,Email,Website\n${name},${contact},hello@example.com,oaklane.test`)).toEqual([name]);
    }
    // One too long to read is left off, as before.
    expect(names(`Contact Name,Name,Email\n${"long ".repeat(500)},Jo Example,jo@example.com`)).toEqual([""]);
  });

  it("calls the person by Contact Name where Name is a campaign, a grant or a project of the firm's", () => {
    const { people, firms } = readList("Name,Brand,Contact Name,Email,Website\nElm Yard spring,Elm Yard,Jo Example,jo@elmyard.test,elmyard.test\nRose Garden Nursery,Rose Garden,Rose,rose@rosegarden.test,rosegarden.test");
    expect(people.map((p) => p.slice(1))).toEqual([["Jo Example", "Elm Yard"], ["Rose", "Rose Garden"]]);
    expect(firms.map((f) => f[1])).toEqual(["Elm Yard", "Rose Garden"]);
    // Also where no campaign has its client's name in it, and one has no contact.
    const list = readList("Name,Client,Contact Name,Email,Website\nSpring launch,Harbour Row Deli,Jo Example,jo@harbourrow.test,harbourrow.test\nRebrand,Quill Stationers,Lee Tester,lee@quill.test,quill.test\nAutumn push,Oak Lane,,,oaklane.test");
    expect(list.people.map((p) => p[1])).toEqual(["Jo Example", "Lee Tester"]);
    expect(list.plan.left).toEqual(["Name"]);
    // But not for a Company beside them, as a list of contacts has: theirs under Contact Name can be someone else, as before.
    const contacts = readList("Name,Email,Company,Website,Contact Name\nJo Example,jo@harbourrow.test,Harbour Row,harbourrow.test,Pat Trial\nKim Sample,kim@oaklane.test,Oak Lane,oaklane.test,Pat Trial");
    expect(contacts.people).toEqual([["jo@harbourrow.test", "Jo Example", "Harbour Row"], ["kim@oaklane.test", "Kim Sample", "Oak Lane"]]);
  });

  it("keeps an angel's whole name where the list has only their first name after it, and goes by Contact Name when that is first, as before", () => {
    for (const [header, order, kim] of [["Name,Contact Name", [0, 1], "Kim Sample"], ["Contact Name,Name", [1, 0], "Kim"]] as const) {
      const rows = [["Harbour Row", "Jo Example", "jo@harbourrow.test,harbourrow.test"], ["Kim Sample", "Kim", "kim@example.com,"], ["Lee Tester", "Sam", "lee@example.com,"]];
      const { people, firms } = readList([`${header},Email,Website`, ...rows.map((r) => [...order.map((i) => r[i]), r[2]].join(","))].join("\n"));
      expect(people.map((p) => p[1]), header).toEqual(["Jo Example", kim, "Sam"]);
      expect(firms, header).toEqual([["harbourrow.test", "Harbour Row"]]);
    }
    // So nobody takes the name of a firm named for them.
    const own = readList("Contact Name,Name,Email,Website\nJo Example,Jo Example Photography,jo@jephoto.test,jephoto.test\nKim Sample,Bright Loom,kim@brightloom.test,brightloom.test");
    expect([own.people.map((p) => p[1]), own.left]).toEqual([["Jo Example", "Kim Sample"], [2]]);
    // Jones & Hill isn't what Jo is called, whatever it starts with.
    const jones = readList("Name,Contact Name,Email,Website\nHarbour Row,Kim Sample,kim@harbourrow.test,harbourrow.test\nThe Weavers,Lee Tester,lee@qx9.test,qx9.test\nJones & Hill,Jo,jo@qx8.test,qx8.test");
    expect([jones.people.map((p) => p[1]), jones.left]).toEqual([["Kim Sample", "Lee Tester", "Jo"], [3, 4]]);
  });

  it("never gives someone the name of the firm named for them", () => {
    for (const header of ["Contact Name,Name", "Contact Name,Company"]) {
      const { people, firms } = readList(`${header},Email,Website\nRose,Rose Garden Nursery,rose@rosegardennursery.test,rosegardennursery.test\nGrace,Grace Angels,grace@graceangelsfund.test,graceangelsfund.test`);
      expect([people.map((p) => p[1]), firms.map((f) => f[1])], header).toEqual([["Rose", "Grace"], ["Rose Garden Nursery", "Grace Angels"]]);
    }
  });

  it("counts a Name it doesn't keep because one of their names is there too", () => {
    const last = readList("Name,Last Name,Email,Website\nThe Quiet Club,Example,jo@example.com,harbourrow.test");
    expect([last.people.map((p) => p[1]), last.firms.map((f) => f[1]), last.left]).toEqual([["Example"], [null], [2]]);
    // One word of a name that is there in full: the firm may be Fennel too.
    const word = readList("Name,Contact Name,Email,Website\nFennel,Mo Fennel,mo@fennelwines.test,fennelwines.test\nHarbour Row,Sam Sample,sam@harbourrow.test,harbourrow.test");
    expect([word.people.map((p) => p[1]), word.firms.map((f) => f[1]), word.left]).toEqual([["Mo Fennel", "Sam Sample"], [null, "Harbour Row"], [2]]);
    // Even one that is theirs, as nobody goes by it.
    const first = readList("Name,First Name,Email,Website\nJo Example,Jo,jo@harbourrow.test,harbourrow.test");
    expect([first.people.map((p) => p[1]), first.firms.map((f) => f[1]), first.left]).toEqual([["Jo"], [null], [2]]);
  });

  it("reads Investor as the firm's name, for the firm and for the people at it", () => {
    const { people, firms, items } = readList("Investor,Contact Name,Email,Website\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test");
    expect(people).toEqual([["jo@harbourrow.test", "Jo Example", "Harbour Row"]]);
    expect(firms).toEqual([["harbourrow.test", "Harbour Row"]]);
    expect(items).toEqual([]);
    // Names that only may be the address count too, when another column says who is on their rows.
    const loose = "Harbour Capital,Jo Example,jo@harbourcap.test,harbourcap.test\nOak Partners,Kim Sample,kim@oakpartnership.test,oakpartnership.test";
    expect(readList(`Investor,Contact Name,Email,Website\n${loose}`).firms.map((f) => f[1])).toEqual(["Harbour Capital", "Oak Partners"]);
    // A Name beside it that people go by is theirs, and never shows as left out.
    const named = readList("Name,Investor,Email,Website\nJo Example,Harbour Row,jo@harbourrow.test,harbourrow.test");
    expect([named.people, named.readAs("Name"), named.plan.left]).toEqual([[["jo@harbourrow.test", "Jo Example", "Harbour Row"]], ["Name"], []]);
  });

  it("counts a Name with the contact's whole name in it, which may be their studio's", () => {
    const { people, firms, left } = readList("Name,Contact Name,Email,Website\nHarbour Row,Kim Sample,kim@harbourrow.test,harbourrow.test\nStudio Jo Example,Jo Example,jo@design-north.test,design-north.test");
    expect([people.map((p) => p[1]), firms.map((f) => f[1]), left]).toEqual([["Kim Sample", "Jo Example"], ["Harbour Row", null], [3]]);
  });

  it("keeps what Investor name says of someone with no firm, or with a firm of another name, on People", () => {
    const read = (rows: string) => {
      const { plan, firms, readAs, people } = readList(`Investor name,Email,Website\n${rows}`);
      return { firms, items: plan.items.map((i) => [i.label, i.object, i.kind, i.filled]), as: readAs("Investor name"), at: people.map((p) => p[2]) };
    };
    const kept = [["Investor name", "person", "new", 2]];
    // An angel with no website: they would have gone in with no name, and no word of it.
    expect(read("Harbour Row,jo@harbourrow.test,harbourrow.test\nLee Tester,me@example.com,")).toEqual({ firms: [["harbourrow.test", "Harbour Row"]], items: kept, as: ["Company name", "Investor name"], at: ["Harbour Row", "Lee Tester"] });
    expect(read("Wren Lane Ventures,jo@wren.test,wren.test\nWren Angels,kim@wren.test,wren.test")).toMatchObject({ firms: [["wren.test", "Wren Lane Ventures"]], items: kept });
    // Nothing else to say, so no field.
    expect(read("Harbour Row,jo@harbourrow.test,harbourrow.test\nHarbour Row,kim@harbourrow.test,harbourrow.test")).toMatchObject({ firms: [["harbourrow.test", "Harbour Row"]], items: [] });
    // Under a heading that is only a firm's, a field on Companies couldn't keep it either.
    expect(readList("Investor,Email,Website\nHarbour Row,jo@harbourrow.test,harbourrow.test\nLee Tester,lee@example.com,").items).toEqual([]);
  });

  it("names a firm that shares a word with the person who works there", () => {
    const list = readList("Name,Contact Name,Email,Website\nQuill Capital,Rose Quill,rose.quill@quillcapital.test,quillcapital.test\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test");
    expect(list.people.map((p) => p.slice(1))).toEqual([["Rose Quill", "Quill Capital"], ["Jo Example", "Harbour Row"]]);
    const linked = readList("Investor,Contact Name,LinkedIn,Website\nQuill Capital,Rose Quill,https://www.linkedin.com/in/rose-quill,quill.test");
    expect([linked.firms, linked.items]).toEqual([[["quill.test", "Quill Capital"]], []]);
  });

  it("says someone works for the firm their Name names, though their row has another Funder than its first", () => {
    const { people } = readList("Name,Funder,Website,Email\nFern Brook Ventures,Ash Family,getfernbrook.test,jo@getfernbrook.test\nOak Hill,,oakhill.test,sam@oakhill.test\nFern Brook Ventures,Elm Holdings,getfernbrook.test,kim@getfernbrook.test\nOak Hill,Amber Trust,oakhill.test,lee@example.com\nFern Brook Ventures,Kiln Yard,getfernbrook.test,");
    expect(people.map((p) => p[2])).toEqual(["Fern Brook Ventures", "Oak Hill", "Fern Brook Ventures", "Oak Hill"]);
  });
  it("names someone's own firm by Investor, and them by Name, when the address is both", () => {
    const { people, firms, items } = readList("Name,Investor,Email,Website\nJo Quill,Jo Quill Partners,hello@joquill.test,joquill.test");
    expect([people, firms, items]).toEqual([[["hello@joquill.test", "Jo Quill", "Jo Quill Partners"]], [["joquill.test", "Jo Quill Partners"]], []]);
  });

  it("reads Name as the firm's when another column says what the person is called", () => {
    const contact = readList("Name,Contact Name,Email,Website\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test\nFennel Street,Kim Sample,kim@fennelstreet.test,fennelstreet.test\nOak Lane,,,oaklane.test");
    expect(contact.people).toEqual([
      ["jo@harbourrow.test", "Jo Example", "Harbour Row"],
      ["kim@fennelstreet.test", "Kim Sample", "Fennel Street"],
    ]);
    expect(contact.firms.map((f) => f[1])).toEqual(["Harbour Row", "Fennel Street", "Oak Lane"]);
    expect(contact.readAs("Name")).toEqual(["Company name"]);
    const first = readList("Name,First Name,Email,Website\nHarbour Row,Jo,jo@harbourrow.test,harbourrow.test");
    expect(first.people).toEqual([["jo@harbourrow.test", "Jo", "Harbour Row"]]);
    // It is nobody's there, so the better fit of the two is the firm's, as on a row with nobody to reach.
    for (const [header, who] of [["First Name", "Jo"], ["Contact Name", "Jo Example"]] as const) {
      const beside = readList(`Name,Investor,${header},Email,Website\nHarbour Row,Harbour Group,${who},jo@harbourrow.test,harbourrow.test`);
      expect(beside.people).toEqual([["jo@harbourrow.test", who, "Harbour Row"]]);
    }
    // A last name alone may leave Name as their first, unless the address is all of it.
    const last = readList("Name,Last Name,Email,Website\nQuillon,Example,q@quillonexample.test,quillonexample.test");
    expect(last.firms.map((f) => f[1])).toEqual([null]);
    // Nobody goes by it either, so the card says it is left out.
    expect([last.readAs("Name"), last.plan.left]).toEqual([[], ["Name"]]);
  });

  it("fills the brand's own People field of that name with the firm's too, on each person", () => {
    // An Investor column pasted while the list had no web addresses.
    const field = (label: string, type = "text", options: string[] = []) => ({ ...companyField(label), object: "person", type, options: options.map((o) => ({ id: `opt_${o}`, label: o })) }) as unknown as RecordField;
    const read = (header: string, values: string, theirs: RecordField, company: RecordField[] = []) => {
      const parsed = parseSheet(`Email,${header},Website\n${values}`, { wide: true });
      if (!parsed.ok) throw new Error(parsed.error);
      const plan = planColumns(parsed.sheet, { person: [theirs], company }, { check: true });
      const { rows } = readKeepRows(parsed.sheet, plan);
      return { items: plan.items.map((i) => [i.headers[0], i.object, i.kind, i.fieldObject]), rows: rows.map((r) => [r.kind === "company" ? r.name : r.firmName, Object.values(r.cells)]) };
    };
    for (const header of ["Investor", "Account"]) {
      expect(read(header, "jo@example.com,Harbour Row,harbourrow.test\nkim@example.com,Fennel Street,", field(header)), header).toEqual({
        items: [[header, "person", "existing", undefined]],
        rows: [["Harbour Row", ["Harbour Row"]], ["Harbour Row", []], ["Fennel Street", ["Fennel Street"]]],
      });
    }
    expect(read("Investor", "jo@example.com,Harbour Row,harbourrow.test", field("Investor", "select", ["Harbour Row"])).items).toEqual([["Investor", "person", "existing", undefined]]);
    // Not one that can't hold names, nor when nobody on the list can keep it, nor where Companies have one too.
    const none = { items: [], rows: [["Harbour Row", []], ["Harbour Row", []]] };
    expect(read("Account", "jo@example.com,Harbour Row,harbourrow.test", field("Account", "number"))).toEqual(none);
    expect(read("Investor", ",Harbour Row,harbourrow.test", field("Investor"))).toEqual({ items: [], rows: [["Harbour Row", []]] });
    expect(read("Investor", "jo@example.com,Harbour Row,harbourrow.test", field("Investor"), [companyField("Investor")]).items).toEqual([["Investor", "company", "existing", undefined]]);
    // One that says something else too is asked about, as before, and so is the Store someone buys from, which names no firm.
    expect(read("Store", "jo@example.com,Harbour Row,harbourrow.test", field("Store")).items).toEqual([["Store", "company", "ask", "person"]]);
    expect(read("Investor", "jo@example.com,Harbour Row,harbourrow.test\nkim@example.com,Angel,oaklane.test", field("Investor")).items).toEqual([["Investor", "company", "ask", "person"]]);
  });

  it("reads Name by the row on a list with both: the person's where there is one, the firm's where there isn't", () => {
    const { people, firms, readAs, plan } = readList("Name,Email,Website\nJo Example,jo@example.com,oaklane.test\nHarbour Row,,harbourrow.test\nFennel Street,,fennelstreet.test");
    expect(people.map((p) => p[1])).toEqual(["Jo Example"]);
    expect(firms).toEqual([
      ["oaklane.test", null],
      ["harbourrow.test", "Harbour Row"],
      ["fennelstreet.test", "Fennel Street"],
    ]);
    expect(readAs("Name")).toEqual(["Name", "Company name"]);
    // The example is a firm's, never a person's.
    expect(plan.read.map((c) => c.example)).toEqual([undefined, undefined, "oaklane.test", "Harbour Row"]);
  });
});

describe("a firm saved with no name", () => {
  const company = (db: FakeFirestore, domain: string) => db.raw("companies", deterministicCompanyId(TENANT_ID, domain)) as unknown as Company | undefined;
  const deps = (db: FakeFirestore, at = T0): PasteDeps => ({ db, nowMs: at, fields: true, keepAll: true, columnCheck: true, meaning: false });
  const world = () => {
    const db = new FakeFirestore();
    seedWorld(db);
    return db;
  };
  async function read(db: FakeFirestore, text: string, at = T0) {
    const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, deps(db, at));
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r;
  }
  async function add(db: FakeFirestore, text: string, at = T0) {
    const r = await read(db, text, at);
    if (r.outcome !== "ready") throw new Error(r.outcome);
    const done = await addPasteBatch(ctx, r.batch.id, r.batch.rev, deps(db, at + 1000));
    if (!done.ok) throw new Error(JSON.stringify(done));
    return { batch: r.batch, done };
  }
  const LIST = "Investor,Website\nHarbour Row,harbourrow.test\nFennel Street,fennelstreet.test";

  it("takes it when the same list is pasted again, counted as filled, and a third time there is nothing to add", async () => {
    const db = world();
    // As an older paste of this list left it: no name, and the names in a field called Investor.
    await add(db, "Website\nharbourrow.test\nfennelstreet.test");
    await addField(ctx, db, "company", "fld_0000000invst", "Investor", "text");
    for (const [d, n] of [["harbourrow.test", "Harbour Row"], ["fennelstreet.test", "Fennel Street"]] as const) {
      db.seed("companies", deterministicCompanyId(TENANT_ID, d), { ...company(db, d)!, fields: { fld_0000000invst: n } });
    }
    expect(company(db, "harbourrow.test")!.name).toBeNull();

    const { batch, done } = await add(db, LIST, T0 + 60_000);
    expect(batch.counts).toMatchObject({ people: 0, companies: 0 });
    expect(batch.keep!.fills).toEqual({ people: 0, companies: 2, values: 2 });
    expect(done).toMatchObject({ added: { companies: 0 }, already: { companies: 2 }, keep: { fieldsMade: 0, filled: { people: 0, companies: 2, values: 2 } } });
    expect(company(db, "harbourrow.test")).toMatchObject({ name: "Harbour Row", fields: { fld_0000000invst: "Harbour Row" } });
    expect((await readFieldList(ctx, "company", db)).items).toHaveLength(1);
    // Found by its name in Companies and in a list's Find, and still by its web address.
    expect(company(db, "harbourrow.test")!.searchTokens).toEqual(expect.arrayContaining(buildSearchTokens(["Harbour Row", "harbourrow.test"])));
    expect((await read(db, LIST, T0 + 120_000)).outcome).toBe("nothing_to_add");
  });

  it("takes it from a card that was waiting when another list of the same source added the firm", async () => {
    const db = world();
    // Two lists read before either is added: the first leaves the firm with no name.
    const first = await read(db, "Website\nharbourrow.test");
    const second = await read(db, "Firm,Website\nHarbour Row,harbourrow.test", T0 + 1000);
    for (const [r, at] of [[first, 2000], [second, 3000]] as const) {
      if (r.outcome !== "ready") throw new Error(r.outcome);
      expect(await addPasteBatch(ctx, r.batch.id, r.batch.rev, deps(db, T0 + at))).toMatchObject({ ok: true });
    }
    expect(company(db, "harbourrow.test")).toMatchObject({ name: "Harbour Row" });
    expect(company(db, "harbourrow.test")!.searchTokens).toEqual(expect.arrayContaining(buildSearchTokens(["Harbour Row"])));
  });

  it("says on the card how many firms go in with no name, never one whose name is there or comes from another row", async () => {
    const db = world();
    await add(db, "Firm,Website\nBirch Works,birch.test");
    const LISTED = "Name,Website,Stage\nHarbour Row,harbourrow.test,Seed\nThe Quiet Club,qx9.test,Seed\nWomen Who Weave,wit-grants.test,Seed\nThe Paper People,birch.test,Seed\nAn Old Name,oaklane.test,Seed\nOak Lane,oaklane.test,Seed";
    const r = await read(db, LISTED, T0 + 60_000);
    if (r.outcome !== "ready") throw new Error(r.outcome);
    expect(r.batch.keep!.namesLeft).toBe(2);
    // Nothing to say, no line at all.
    const named = await read(db, "Name,Website\nHarbour Row,harbourrow.test", T0 + 61_000);
    if (named.outcome !== "ready") throw new Error(named.outcome);
    expect(named.batch.keep).not.toHaveProperty("namesLeft");
  });

  it("never changes a name that is there, whatever a later list says", async () => {
    const db = world();
    await add(db, "Firm,Website\nHarbour Row Capital,harbourrow.test");
    expect((await read(db, "Firm,Website\nHarbour Row LLP,harbourrow.test", T0 + 60_000)).outcome).toBe("nothing_to_add");
    // Kept on the card for its Stage, the name it has stays.
    await add(db, "Firm,Website,Stage\nHarbour Row LLP,harbourrow.test,Seed", T0 + 120_000);
    expect(company(db, "harbourrow.test")!.name).toBe("Harbour Row Capital");
  });

  it("fills the name together with the values it brings", async () => {
    const db = world();
    await add(db, "Website\nharbourrow.test");
    const { batch, done } = await add(db, "Name,Website,Country\nHarbour Row,harbourrow.test,Spain", T0 + 60_000);
    expect(batch.keep!.fills.values).toBe(2);
    expect(done).toMatchObject({ keep: { fieldsMade: 1, filled: { companies: 1, values: 2 } } });
    expect(company(db, "harbourrow.test")!.name).toBe("Harbour Row");
    expect(Object.values(company(db, "harbourrow.test")!.fields ?? {})).toEqual(["Spain"]);
  });

  it("leaves another brand's firm of that web address alone", async () => {
    const db = world();
    const other = { ...ctx, tenantId: "ten_other", userId: "usr_9" };
    const theirs = deterministicCompanyId("ten_other", "harbourrow.test");
    db.seed("companies", theirs, { tenantId: "ten_other", domain: "harbourrow.test", name: null, enrichmentStatus: "manual", profile: null, contactCount: 0, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" });
    await add(db, LIST);
    expect(db.raw("companies", theirs)).toMatchObject({ name: null, tenantId: other.tenantId });
  });
});
