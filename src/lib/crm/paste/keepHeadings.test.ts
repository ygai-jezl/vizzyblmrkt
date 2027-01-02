import { describe, expect, it } from "vitest";
import type { FieldType, RecordField, RecordFieldObject } from "@/lib/types/recordField";
import { firmMeaning, planColumns, readKeepRows } from "./keep";
import { parseSheet } from "./parse";

/**
 * The headings investor lists use for where a firm invests, its smallest and largest cheque and the
 * rounds it backs: one field each, however a list writes them, and never one filled with another's
 * values. Made-up firms only.
 */

let n = 0;
const field = (label: string, type: FieldType = "text", object: RecordFieldObject = "company", options?: string[]) =>
  ({
    key: `fld_${String((n += 1)).padStart(12, "0")}`,
    label,
    type,
    object,
    ...(options ? { options: options.map((o, i) => ({ id: `opt_${String(i).padStart(8, "0")}`, label: o })) } : {}),
    archivedAt: null,
    archivedBy: null,
    replacedBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    createdBy: "u1",
  }) as RecordField;

function readList(text: string, company: RecordField[] = [], person: RecordField[] = []) {
  const parsed = parseSheet(text, { wide: true });
  if (!parsed.ok) throw new Error(parsed.error);
  const plan = planColumns(parsed.sheet, { person, company }, { check: true });
  const { rows } = readKeepRows(parsed.sheet, plan);
  const labelOf = (id: string) => plan.items.find((i) => i.id === id)!.label;
  return {
    plan,
    items: plan.items.map((i) => [i.headers.join(", "), i.kind, i.kind === "existing" ? i.fieldLabel : i.label]),
    /** Each firm's values, by the field they go to. */
    firms: rows.flatMap((r) => (r.kind === "company" ? [Object.fromEntries(Object.entries(r.cells).map(([id, v]) => [labelOf(id), v]))] : [])),
  };
}
const oneColumn = (header: string, values: string[], fields: RecordField[] = []) => readList([`Firm,Website,${header}`, ...values.map((v, i) => `Firm ${i},firm${i}.test,"${v}"`)].join("\n"), fields);

/** The investor board's Stage, as Set up for raising makes it. */
const board = () => [{ ...field("Stage", "text", "person"), preset: "raise.stage" } as RecordField];

describe("a new field's name", () => {
  it.each(["Fund HQ", "Stages", "Check size (min)", "Total Number of Investments", "Countries of investment", "Investor type", "Company Linkedin URL", "First check-in"])("is its column's own: %s", (header) => {
    expect(oneColumn(header, ["One", "Two"]).items).toEqual([[header, "new", header]]);
  });

  it("is as much of a long heading as a field's name can have, with room for what goes after it", () => {
    const long = "What do you usually ask founders for before you agree to a first meeting?";
    expect(oneColumn(long, ["A deck", "A call"]).items).toEqual([[long, "new", "What do you usually ask founders for before you agree to a fi"]].map(([h, k, l]) => [h, k, l!.slice(0, 60)]));
    expect(oneColumn(long, ["A deck", "A call"], [field(long.slice(0, 60), "number")]).items).toEqual([[long, "ask", "What do you usually ask founders for before you agree (text)"]]);
  });

  it("has a heading's line break or second space as one space, so the next paste finds it", () => {
    for (const header of ['"Deal\nroute"', "Deal  route", "Deal\u00a0route"]) {
      expect(oneColumn(header, ["A founder", "A friend"]).items[0]!.slice(1)).toEqual(["new", "Deal route"]);
      expect(oneColumn(header, ["A founder", "A friend"], [field("Deal route", "number"), field("Deal route (text)")]).items[0]!.slice(1)).toEqual(["existing", "Deal route (text)"]);
    }
  });

  it("says something about the firm, so Vizzy may read it from the start on a list of firms", () => {
    for (const h of ["Geography", "Countries of investment", "Min cheque", "Max cheque", "Invests in", "Stage of investment"]) expect(firmMeaning(h), h).toBe(true);
  });
});

describe("the same fact under another heading", () => {
  it.each([
    ["Smallest cheque", "First cheque minimum"],
    ["First cheque minimum", "Min check size"],
    ["Largest cheque", "Maximum cheque size"],
    ["Geography", "Countries of investment"],
    ["Where it invests", "Regional focus"],
    ["Invests at", "Stage of investment"],
    ["Cheque size", "Average cheque"],
    ["Headquarters", "Global HQ"],
  ])("fills %s from %s", (label, header) => {
    expect(oneColumn(header, ["One", "Two"], [field(label)]).items).toEqual([[header, "existing", label]]);
  });
});

describe("two fields that could take a column", () => {
  it("a head office's address goes in the field for it, however each names it, and its city in one of its own", () => {
    const rows = "Red Kite,redkite.test,4 New St Derby DE1,Derby\nFern Hill,fernhill.test,5 Old St Hull HU1,Hull";
    for (const [has, office, city] of [["Headquarters", "HQ", "Headquarters City"], ["HQ", "Headquarters", "HQ City"], ["HQ", "Head office", "HQ City"]] as const) {
      expect(readList(`Firm,Website,${office},${city}\n${rows}`, [field(has)]).items, office).toEqual([[office, "existing", has], [city, "new", city]]);
    }
  });

  it("the second of two columns of one name takes the one that means the same, once the first has its own", () => {
    const own = [field("Tier", "select", "person", ["A", "B", "C"]), field("Investor tier", "text", "person")];
    const { items } = readList("Name,Email,Tier,Tier\nJo Example,jo@example.com,A,Gold\nKim Sample,kim@example.com,B,Silver\nLee Tester,lee@example.com,C,Tin", [], own);
    expect(items).toEqual([["Tier", "existing", "Tier"], ["Tier", "existing", "Investor tier"]]);
  });

  it("the one whose name means the same beats one that only shares its choices, whichever is first", () => {
    const band = field("Band", "select", "company", ["Small", "Medium", "Large"]);
    const cheque = field("Cheque size");
    for (const fields of [[band, cheque], [cheque, band]]) {
      const { items } = readList("Firm,Website,Ticket size,Group\nHarbour Row,harbourrow.test,Small,Large\nOak Lane,oaklane.test,Medium,Small\nMill Gate,millgate.test,Large,Medium", fields);
      expect(items).toEqual([["Ticket size", "existing", "Cheque size"], ["Group", "existing", "Band"]]);
    }
    // One that means the same and has its choices too is surest.
    const focus = field("Focus", "select", "company", ["Small", "Medium", "Large"]);
    expect(oneColumn("Sector", ["Small", "Medium", "Large"], [band, focus]).items).toEqual([["Sector", "existing", "Focus"]]);
  });

  it("the one that has its words for choices beats one that only shares a word with its name, whichever is first", () => {
    const [shares, choices] = [field("House style"), field("Approach", "select", "company", ["Hands on", "Hands off", "Hybrid"])];
    for (const fields of [[shares, choices], [choices, shares]]) expect(oneColumn("Working style", ["Hands on", "Hands off", "Hybrid"], fields).items).toEqual([["Working style", "existing", "Approach"]]);
    // Also beside one that means the same but has other choices.
    const other = field("Industry", "select", "company", ["Metals", "Chemicals", "Timber"]);
    const theme = field("Theme", "select", "company", ["Home", "Food", "Pets"]);
    for (const fields of [[other, theme], [theme, other]]) expect(oneColumn("Sector", ["Home", "Food", "Pets"], fields).items).toEqual([["Sector", "existing", "Theme"]]);
  });

  it("the one whose choices are in a list's cells, or in the lists of its own column, is found by them", () => {
    const choices = ["Home", "Food", "Pets"];
    expect(oneColumn("Likes", ["Home, Food", "Food, Pets", "Pets, Home"], [field("Theme", "multi_select", "company", choices)]).items).toEqual([["Likes", "existing", "Theme"]]);
    // One that takes one choice is asked about, starting at a new one, as it can't hold several.
    const one = oneColumn("Likes", ["Home, Food", "Food, Pets", "Pets, Home", "Home, Food"], [field("Theme", "select", "company", choices)]);
    expect(one.plan.items).toMatchObject([{ type: "multi_select", kind: "ask", fieldLabel: "Theme", defaultUse: "new", overlap: { matched: 3, of: 3 } }]);
  });

  it("the one with its name but for Investor before it is it, as an earlier list may have made it", () => {
    expect(oneColumn("Investor event", ["Autumn fair", "Spring fair"], [field("Trade event"), field("Event")]).items).toEqual([["Investor event", "existing", "Event"]]);
    expect(oneColumn("Event", ["Autumn fair", "Spring fair"], [field("Investor event")]).items).toEqual([["Event", "existing", "Investor event"]]);
    // As a list of people made it until December 2026.
    expect(readList("Email,Investor name\njo@example.com,Jo Example", [], [field("name", "text", "person")]).items).toEqual([["Investor name", "existing", "name"]]);
  });

  it("the one with the nearer name is it, whichever is first, spelt either way", () => {
    for (const labels of [["Typical cheque", "Check size"], ["Check size", "Typical cheque"]]) expect(oneColumn("Cheque size", ["£50k", "£100k"], labels.map((l) => field(l))).items).toEqual([["Cheque size", "existing", "Check size"]]);
    // Of two that have its word, the one with less besides.
    for (const labels of [["Average cheque size", "Cheque size"], ["Cheque size", "Average cheque size"]]) expect(oneColumn("Cheque", ["£50k", "£100k"], labels.map((l) => field(l))).items).toEqual([["Cheque", "existing", "Cheque size"]]);
  });

  it("the one of numbers is it for a column of them, whichever is first", () => {
    for (const fields of [[field("Portfolio"), field("Investments made", "number")], [field("Investments made", "number"), field("Portfolio")]]) expect(oneColumn("Deals", ["12", "7"], fields).items).toEqual([["Deals", "existing", "Investments made"]]);
  });

  it("the one that can hold the values beats one that can't, whichever is first", () => {
    const rounds = ["Seed", "Series A", "Series B"];
    for (const fields of [[field("Now", "select", "company", rounds), field("Next", "multi_select", "company", rounds)], [field("Next", "multi_select", "company", rounds), field("Now", "select", "company", rounds)]]) {
      expect(oneColumn("Backs", ["Seed, Series A", "Series A, Series B", "Seed, Series B", "Seed, Series A"], fields).items).toEqual([["Backs", "existing", "Next"]]);
    }
  });

  it("the one that says where a firm is beats one for where it works, whichever is first, so it isn't asked about", () => {
    for (const labels of [["Locations", "HQ"], ["HQ", "Locations"]]) expect(oneColumn("Based in", ["Leeds", "York"], labels.map((l) => field(l))).items).toEqual([["Based in", "existing", "HQ"]]);
    for (const labels of [["Country", "Countries"], ["Countries", "Country"]]) {
      expect(oneColumn("Country focus", ["Kenya", "Chile"], labels.map((l) => field(l))).plan.items[0]).toMatchObject({ kind: "ask", fieldLabel: "Countries", defaultUse: "existing" });
    }
  });
});

describe("two columns that could take a field", () => {
  it("the one whose own field can't hold what it says is asked about that one, not given one whose column is empty here", () => {
    const { items } = readList("Email,Role,Title\njo@example.com,Buyer,\nkim@example.com,Planner,", [], [field("Role", "select", "person", ["Admin", "Editor", "Viewer"]), field("Title", "text", "person")]);
    expect(items).toEqual([["Role", "ask", "Role (text)"], ["Title", "existing", "Title"]]);
  });

  it("the one with words fills it, without a question, when the one with its name is empty here", () => {
    const { items } = readList("Firm,Website,Industry,Sector\nHarbour Row,harbourrow.test,Food,\nOak Lane,oaklane.test,Homes,", [field("Sector")]);
    expect(items).toEqual([["Industry, Sector", "existing", "Sector"]]);
  });

  it("two that say the same are asked about it once, whichever has its name", () => {
    for (const [header, made] of [["Stage,Round", "Stage"], ["Round,Stage", "Round (text)"]] as const) {
      const { plan, items } = readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,Seed,Seed\nOak Lane,oaklane.test,Growth,Growth`, [field("Round", "number")]);
      expect(items).toEqual([[header.replace(",", ", "), "ask", made]]);
      expect(plan.items[0]).toMatchObject({ fieldLabel: "Round", defaultUse: "new" });
    }
  });

  it("the one that means the same is asked about it, not one before it that only shares a word", () => {
    const { plan } = readList("Firm,Website,Sector notes,Industry\nHarbour Row,harbourrow.test,Likes shops,Pets\nOak Lane,oaklane.test,Likes cafes,Garden", [field("Sector", "select", "company", ["Food", "Home"])]);
    expect(plan.items.map((i) => [i.headers[0], i.kind, i.fieldLabel])).toEqual([["Sector notes", "new", null], ["Industry", "ask", "Sector"]]);
  });

  it("the first of those that only share a word with its name is asked about it", () => {
    for (const [first, second, yours] of [["Portfolio help offered", "Portfolio support offered", "Portfolio support"], ["Contract end date", "Contract value", "Contract number"], ["Orders", "Account owner", "Owner"]] as const) {
      for (const [a, b] of [[first, second], [second, first]] as const) {
        const { plan } = readList(`Firm,Website,${a},${b}\nHarbour Row,harbourrow.test,Hiring,Sales\nOak Lane,oaklane.test,Press,Legal`, [field(yours)]);
        expect(plan.items.flatMap((i) => (i.kind === "ask" ? i.headers : [])), `${a},${b}`).toEqual([a]);
      }
    }
  });

  it("two that say the same are asked about one that only the second's name is close to", () => {
    const { plan } = readList("Firm,Website,Geography,Country focus\nHarbour Row,harbourrow.test,Kenya,Kenya\nOak Lane,oaklane.test,Chile,Chile", [field("Country notes")]);
    expect(plan.items).toMatchObject([{ headers: ["Geography", "Country focus"], label: "Geography", kind: "ask", fieldLabel: "Country notes", defaultUse: "new" }]);
  });
});

describe("a field that is another column's own", () => {
  it("isn't taken by one that only means the same, even when its own column can't fill it", () => {
    const hq = field("HQ", "select", "company", ["Alpha", "Beta"]);
    const { items } = readList("Firm,Website,Office location,HQ\nHarbour Row,harbourrow.test,Beta,Leeds\nOak Lane,oaklane.test,Alpha,York", [hq]);
    expect(items).toEqual([["Office location", "new", "Office location"], ["HQ", "ask", "HQ (text)"]]);
  });

  it("stays so while that column is empty here, for one that means the same and has another of yours to go to", () => {
    const fields = ["Sector", "Category"].map((l) => field(l, "text", "person"));
    expect(readList("Name,Email,Sectors,Sector focus\nJo Example,jo@example.com,,Pets\nKim Sample,kim@example.com,,Home", [], fields).items).toEqual([["Sectors", "existing", "Sector"], ["Sector focus", "ask", "Sector focus"]]);
  });

  it("doesn't keep the one a column means from it while that column is empty here, for one that is most likely another thing", () => {
    for (const [header, yours, other] of [["HQ City", "Location", "Billing City"], ["Headquarters", "Location", "Headquarters phone"], ["HQ City", "Location", "City tax"]] as const) {
      const fields = [field(yours), field(other)];
      const { items } = readList(`Firm,Website,Email,${header},City,Country\nHarbour Row,harbourrow.test,jo@harbourrow.test,Leeds,,\nOak Lane,oaklane.test,kim@oaklane.test,York,,`, fields);
      expect(items.find(([h]) => h === header), `${header}, ${other}`).toEqual([header, "existing", yours]);
    }
  });

  it("is that column's sooner than a field that only shares a word with its name", () => {
    for (const [header, blank, other] of [["Industry", "Sector", "Industry notes"], ["Industry", "Sector", "Sub-industry"], ["Cheque", "Cheque size", "First cheque"], ["AUM", "Fund size", "AUM year"], ["Investment stage", "Round", "Lifecycle stage"], ["Stage", "Round", "Stage notes"]] as const) {
      for (const fields of [[field(blank), field(other)], [field(other), field(blank)]]) {
        const { items } = readList(`Firm,Website,${header},${blank}\nHarbour Row,harbourrow.test,Food,\nOak Lane,oaklane.test,Law,`, fields);
        expect(items, `${header}, ${other}`).toEqual([[`${header}, ${blank}`, "existing", blank]]);
      }
    }
  });

  it("is asked about the first of two whose names share as much with it, a place's or not", () => {
    const read = (header: string, values: string, fields: RecordField[]) => readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${values}`, fields).plan.items.map((i) => [i.fieldLabel, i.kind, i.defaultUse]);
    for (const [header, first, second] of [["Address", "HQ address", "Billing address"], ["Address", "Billing address", "Head office address"], ["Warm intro", "Intro via", "Intro date"], ["Account owner", "Account manager", "Account number"], ["Order comments", "Order notes", "Orders"]] as const) {
      expect(read(header, "Rae", [field(first), field(second, / (date|number)$|Orders/.test(second) ? "date" : "text")]), header).toEqual([[first, "ask", "existing"]]);
    }
    expect(read("Onboarding stage", "Trial", [field("Stage"), field("Stage notes")])).toEqual([["Stage", "ask", "existing"]]);
    // Nor is one of another column's very name a reason to start at a new one, when yours means the same.
    expect(read("Industry,Industry focus", "Food,Bakery", [field("Industry"), { ...field("Sector"), createdAt: "2026-12-02T00:00:00.000Z" }])).toEqual([["Industry", "existing", undefined], ["Sector", "ask", "existing"]]);
    // One as near isn't nearer, though another column's: the question starts at yours.
    expect(read("HQ address,Shipping address", "1 New St,5 Dock Rd", [field("HQ address"), field("Delivery address")])).toEqual([["HQ address", "existing", undefined], ["Delivery address", "ask", "existing"]]);
  });

  it("is asked about by the one that means the same, whatever it holds, and else by the first that shares a word with it", () => {
    const asks = (header: string, values: string, yours: string) => {
      const { plan } = readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${values}`, [field(yours)]);
      expect(plan.items.map((i) => [i.kind, i.fieldLabel ?? yours, i.defaultUse ?? "new"]).sort(), header).toEqual([["ask", yours, "existing"], ["new", yours, "new"]]);
      return plan.items.find((i) => i.kind === "ask")!.headers[0];
    };
    for (const [a, b] of [["Deal size (GBP),Deal owner", "40000,Rae"], ["Deal owner,Deal size (GBP)", "Rae,40000"]] as const) expect(asks(a, b, "Deal size")).toBe("Deal size (GBP)");
    for (const [one, other, yours, a, b] of [
      ["Last meeting date", "Meeting notes", "Last meeting", "2026-10-01", "Liked the deck"],
      ["Last order date", "Min order", "Last order", "2026-10-01", "24 units"],
      ["Next step date", "Next action", "Next step", "2027-01-12", "Send the deck"],
      ["Account Owner", "Account Number", "Account manager", "Rae", "1001"],
      ["Grant amount", "Grant status", "Grant size", "10000", "Draft"],
    ] as const) {
      expect(asks(`${one},${other}`, `${a},${b}`, yours)).toBe(one);
      expect(asks(`${other},${one}`, `${b},${a}`, yours)).toBe(other);
    }
    // But not by one that is most likely another thing, while another isn't.
    expect(asks("Next contact,Last contacted", "2027-01-12,2026-11-01", "Last contact")).toBe("Last contacted");
    const { plan } = readList("Firm,Website,Industry,Focus notes,Sector\nHarbour Row,harbourrow.test,Food,Likes shops,Retail\nOak Lane,oaklane.test,Health,Met in May,Clinics", [field("Industry"), field("Industry focus")]);
    expect(plan.items.map((i) => [i.headers[0], i.kind, i.fieldLabel])).toEqual([["Industry", "existing", "Industry"], ["Focus notes", "new", null], ["Sector", "ask", "Industry focus"]]);
  });

  it("is never your field for rounds, for a Stage beside a column of them, whichever is first", () => {
    for (const object of ["company", "person"] as const) {
      const read = (header: string, rows: readonly string[], labels: string[]) => {
        const fields = labels.map((l) => field(l, "text", object));
        const text = [object === "company" ? `Website,${header}` : `Email,${header}`, ...rows.map((r, i) => `${object === "company" ? `firm${i}.test` : `jo${i}@example.com`},${r}`)].join("\n");
        const { plan } = object === "company" ? readList(text, fields) : readList(text, [], fields);
        return Object.fromEntries(plan.items.map((i) => [i.headers[0], [i.kind, i.fieldLabel, i.defaultUse]]));
      };
      for (const rounds of ["Round", "Rounds", "Stages", "Funding stage"]) {
        for (const [header, values] of [[`${rounds},Stage`, ["Seed,Contacted", "Growth,Met", "Angel,Passed"]], [`Stage,${rounds}`, ["Contacted,Seed", "Met,Growth", "Passed,Angel"]]] as const) {
          const why = `${object} ${header}`;
          expect(read(header, values, ["Investment stage"]), why).toEqual({ [rounds]: ["existing", "Investment stage", undefined], Stage: ["new", null, undefined] });
          expect(read(header, values, ["Deal stage", "Investment stage"]), why).toEqual({ [rounds]: ["existing", "Investment stage", undefined], Stage: ["ask", "Deal stage", "existing"] });
          expect(read(header, values, ["Deal stage"]).Stage, why).toEqual(["ask", "Deal stage", "existing"]);
        }
      }
      // With nothing beside it, it is.
      expect(read("Stage", ["Seed"], ["Investment stage"])).toEqual({ Stage: ["existing", "Investment stage", undefined] });
    }
  });

  it("is the first on the brand's list of those that only share a word with it, and a new one when that can't hold it", () => {
    for (const [header, value, other, yours, words] of [["Latest order", "2026-11-01", "By the door", field("Last order date", "date"), field("Order notes")], ["Contract amount", "15000", "By the door", field("Annual contract value", "number"), field("Contract type")], ["Deal close date", "2026-11-01", "By the door", field("Deal signed", "date"), field("Deal notes")], ["Price (trade)", "10", "On request", field("Retail price", "number"), field("Trade price")]] as const) {
      for (const fields of [[yours, words], [words, yours]]) {
        const read = (v: string) => readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${v}`, fields).plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]);
        expect(read(value), header).toEqual([["ask", fields[0]!.label, "existing"]]);
        expect(read(other), header).toEqual([["ask", fields[0]!.label, fields[0] === words ? "existing" : "new"]]);
      }
    }
    // So how many orders, donations or contracts there are isn't put in how much one is, nor an invoice's number in its amount.
    for (const [date, much, header, value] of [["Last order date", "Order value", "Number of orders", "45"], ["Last donation date", "Donation amount", "Number of donations", "12"], ["Contract start date", "Contract value", "Number of contracts", "3"], ["Invoice due date", "Invoice amount", "Invoice number", "10442"], ["Last order date", "Number of orders", "Order value", "250"]] as const) {
      const fields = [field(date, "date"), field(much, "number")];
      expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, fields).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: date, defaultUse: "new" }]);
    }
    // But first the one with its very name but for a unit, whatever that holds: a Retainer isn't how many months.
    for (const [header, value, type, yours, other] of [["Retainer (GBP)", "1500", "number", "Retainer", "Retainer months"], ["Order value (GBP)", "120", "number", "Order value", "Order count"], ["Cheque size (GBP)", "50000", "number", "Cheque size", "Cheque count"], ["Revenue 2026", "50000", "number", "Revenue", "Revenue target"], ["Revenue ($M)", "50", "number", "Revenue", "Revenue target"], ["Revenue £m", "50", "number", "Revenue", "Revenue target"], ["Revenue (thousands)", "50", "number", "Revenue", "Revenue target"], ["Revenue (£000s)", "50", "number", "Revenue", "Revenue target"], ["Revenue €bn", "50", "number", "Revenue", "Revenue target"], ["Revenue ($k)", "50", "number", "Revenue", "Revenue target"], ["Revenue GBP", "50000", "number", "Revenue", "Revenue target"], ["Annual revenue (£m)", "3", "number", "Annual revenue", "Annual revenue growth"]] as const) {
      for (const fields of [[field(yours), field(other, type)], [field(other, type), field(yours)]]) {
        expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, fields).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "existing" }]);
      }
    }
    // And never one that says the opposite: a Last contact isn't a Next contact date, though that holds dates and yours holds words.
    for (const [header, yours, other] of [["Last contact", "Last contact date", "Next contact date"], ["Last meeting date", "Last meeting", "Next meeting date"]] as const) {
      for (const fields of [[field(yours), field(other, "date")], [field(other, "date"), field(yours)]]) {
        expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,2026-11-01`, fields).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "existing" }]);
      }
    }
    // One a letter or two away is no nearer than one with the very word: the first of them, as with any two.
    for (const [header, value, yours, other] of [["Last contact", "2026-11-01", field("Last contacted", "date"), field("Last contact notes")], ["Orders", "45", field("Number of orders", "number"), field("Owner")], ["Contact", "Rae", field("Main contact"), field("Contract")]] as const) {
      for (const fields of [[yours, other], [other, yours]]) {
        expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, fields).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: fields[0]!.label, defaultUse: "existing" }]);
      }
    }
  });

  it("is asked about from a new one, when one before it that shares a word can't hold the column and is free", () => {
    const read = (header: string, rows: readonly string[], fields: RecordField[]) =>
      readList([`Firm,Website,${header}`, ...rows.map((r, i) => `Firm ${i},firm${i}.test,${r}`)].join("\n"), fields).plan.items.map((i) => [i.headers[0], i.fieldLabel, i.defaultUse ?? i.kind]);
    for (const [header, values, before, after] of [
      ["Investment stage", ["Seed", "Series A"], field("Number of investments", "number"), field("Investment thesis")],
      ["First gift date", ["2026-10-01", "2026-11-01"], field("Last gift amount", "number"), field("Gift type")],
      ["Investment type", ["Equity", "Loan"], field("Investment stage", "select", "company", ["Seed", "Series A"]), field("Investment thesis")],
      ["Next meeting", ["After the demo", "In Leeds"], field("Last meeting", "date"), field("Meeting notes")],
    ] as const) {
      expect(read(header, values, [before, after]), header).toEqual([[header, after.label, "new"]]);
    }
    // Not when another column has that one, when it comes after, when it shares no word, nor for a field that means the same.
    const [count, thesis] = [field("Number of investments", "number"), field("Gift notes")];
    expect(read("Gift type", ["Cash", "Card"], [field("Headcount", "number"), thesis])).toEqual([["Gift type", "Gift notes", "existing"]]);
    expect(read("Cheque range", ["£10k to £50k", "£20k to £80k"], [field("Cheque count", "number"), field("Ticket size (GBP)")])).toEqual([["Cheque range", "Ticket size (GBP)", "existing"]]);
    expect(read("Number of investments,Investment type", ["12,Equity", "40,Loan"], [count, field("Investment notes")])).toEqual([["Number of investments", "Number of investments", "existing"], ["Investment type", "Investment notes", "existing"]]);
    expect(read("Gift type", ["Cash", "Card"], [thesis, field("Last gift amount", "number")])).toEqual([["Gift type", "Gift notes", "existing"]]);
    // Nor for a word that says little of what either holds, such as size or last, nor for a field of the investor board's.
    for (const [header, values, before, after] of [
      ["Grant size", ["Up to £10k", "Varies"], field("Team size", "number"), field("Grant amount")],
      ["Last gift amount", ["75", "10"], field("Last contact", "date"), field("Last gift", "number")],
      ["Type of venue", ["Bar", "Barn"], field("Type", "select", "company", ["Customer", "Supplier"]), field("Venue type")],
      ["PR agency", ["Oak Lane", "Fern Hill"], field("PR budget", "number"), field("Agency")],
      ["Relationship manager", ["Rae", "Kim"], { ...field("Relationship", "select", "company", ["New", "Close"]), preset: "raise.relationship" } as RecordField, field("Relationship owner")],
    ] as const) {
      expect(read(header, values, [before, after]), header).toEqual([[header, after.label, "existing"]]);
    }
    // Nor for one that begins with the column's whole name, or a Stage by your Deal stage.
    expect(read("Intro", ["Rae", "Kim"], [field("Intro date", "date"), field("Intro from")])).toEqual([["Intro", "Intro from", "existing"]]);
    for (const before of [field("Consent to contact", "checkbox"), field("Preferred contact", "select", "company", ["Email", "Phone"])]) expect(read("Last contact", ["2026-10-01", "2026-11-01"], [before, field("Last contacted", "date")])).toEqual([["Last contact", "Last contacted", "existing"]]);
    expect(read("Stage", ["Contacted", "Met"], [field("Last stage change", "date"), field("Deal stage")])).toEqual([["Stage", "Deal stage", "existing"]]);
    // Which doesn't go before one that means the same.
    expect(read("Cheque", ["Ask first", "By the door"], [field("Ticket size", "number"), field("Cheque notes")])).toEqual([["Cheque", "Ticket size", "new"]]);
  });

  it("for a Stage is your Investment stage once one cell says only a round, or half name one, and else your Deal stage", () => {
    const fields = [field("Investment stage"), field("Deal stage")];
    for (const values of [["Seed", "Contacted", "Met"], ["Series", "Contacted", "Met"], ["Seed (UK)", "Pre-seed (led by us)"], ["Seed (UK)", "Met"], ["Series-A (UK)", "Met"]]) expect(oneColumn("Stage", values, fields).items, values.join()).toEqual([["Stage", "existing", "Investment stage"]]);
    for (const values of [["Seed (UK)", "Contacted", "Met"], ["Contacted", "Met", "Passed"]]) expect(oneColumn("Stage", values, fields).plan.items, values.join()).toMatchObject([{ kind: "ask", fieldLabel: "Deal stage", defaultUse: "existing" }]);
  });

  it("is one that can hold the column, of those that mean the same, whichever is first", () => {
    const starts = (header: string, values: readonly string[], fields: RecordField[]) => oneColumn(header, [...values], fields).plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]);
    for (const turned of [false, true]) {
      const both = (a: RecordField, b: RecordField) => (turned ? [b, a] : [a, b]);
      expect(starts("Sector", ["Climate", "Food"], both(field("Industry"), field("Vertical", "select", "company", ["Climate", "Food"])))).toEqual([["existing", "Vertical", undefined]]);
      expect(starts("Cheque size", ["50000", "20000"], both(field("Cheque siz", "number"), field("Ticket size (GBP)", "number")))).toEqual([["ask", "Ticket size (GBP)", "existing"]]);
      expect(starts("AUM", ["Small", "Large"], both(field("Fund size ($M)"), field("Fund size (GBP)", "number")))).toEqual([["ask", "Fund size ($M)", "existing"]]);
      for (const names of ["Recent investments", "Recent deals", "Portfolio companies"]) expect(starts("Portfolio", ["Mill Gate, Reed Works", "Lark Moor"], both(field("Portfolio size", "number"), field(names))), names).toEqual([["ask", names, "existing"]]);
      expect(starts("AUM", ["50", "80"], both(field("Fund size ($M)"), field("Fund size (GBP)", "number")))).toEqual([["ask", "Fund size (GBP)", "existing"]]);
    }
  });

  it("is filled by the rounds a firm backs, not by how many it did, whichever is first", () => {
    for (const [rounds, count] of [["Stage", "Number of rounds"], ["Investment stage", "Total rounds"], ["Funding stage", "Rounds done"]] as const) {
      for (const turned of [false, true]) {
        const text = [[rounds, count], ["Seed", "3"], ["Series A", "1"], ["Pre-seed", "4"]].map(([a, b], i) => `${i ? `Firm ${i},firm${i}.test` : "Firm,Website"},${turned ? `${b},${a}` : `${a},${b}`}`).join("\n");
        expect(readList(text, [field("Round")]).items.map(([h, kind]) => [h, kind]).sort(), text).toEqual([[rounds, "existing"], [count, "new"]].sort());
      }
    }
  });

  it("is for how many investments, or for their names, as the column is, whichever is first", () => {
    const [names, sizes] = [["Oak Lane (2021) and Fable", "12 Oaks", "Hall (2022)"], ["About 40", "About 100", "12"]];
    for (const [header, values, yours, other] of [
      ["Investments", names, "Portfolio", "Investments made"],
      ["Investments", sizes, "Investments made", "Portfolio"],
      ["Portfolio size", sizes, "Number of investments", "Portfolio"],
      ["Investments made", sizes, "Portfolio size", "Investments"],
      ["Portfolio", names, "Investments", "Total investments"],
    ] as const) {
      for (const fields of [[field(yours), field(other)], [field(other), field(yours)]]) expect(oneColumn(header, values, fields).items, header).toEqual([[header, "existing", yours]]);
    }
    // A number called Deals or Investments is how many already.
    for (const [header, yours] of [["Number of deals", "Deals"], ["Number of investments", "Investments"]] as const) {
      for (const size of [field("Portfolio size", "number"), field("Portfolio size", "currency")]) expect(oneColumn(header, ["5", "9", "4"], [field(yours, "number"), size]).items, header).toEqual([[header, "existing", yours]]);
    }
    // In words too: how many people goes in your Number of employees, and a range of them doesn't.
    for (const turned of [false, true]) {
      const [a, b] = [["Employees", "12", "40", "300"], ["Company size", "11-50", "11-50", "201-500"]];
      const [x, y] = turned ? [b, a] : [a, b];
      const { items } = readList(x!.map((v, i) => `${i ? `Firm ${i},firm${i}.test` : "Firm,Website"},${v},${y![i]}`).join("\n"), [field("Number of employees")]);
      expect(items.map((i) => i.slice(0, 2)), `${turned}`).toEqual(turned ? [["Company size", "new"], ["Employees", "existing"]] : [["Employees", "existing"], ["Company size", "new"]]);
    }
    // And a date is no investment's name.
    const dates = ["2026-08-01", "2026-07-02", "2026-06-09"];
    for (const names of ["Notable investments", "Portfolio companies"]) {
      for (const last of ["Last investment date", "Last investment"]) expect(oneColumn("Latest investment", dates, [field(names), field(last, "date")]).items, last).toEqual([["Latest investment", "existing", last]]);
      expect(oneColumn("Latest investment", dates, [field(names)]).items[0]![1], names).not.toBe("existing");
    }
    // Of two columns, the number goes in your Portfolio size, in words, and the names don't.
    for (const header of ["Investments", "Portfolio"]) {
      for (const turned of [false, true]) {
        const text = [["Number of investments", header], ["45", "Oak Lane and Fable"], ["12", "Ember"]].map(([a, b], i) => `${i ? `Firm ${i},firm${i}.test` : "Firm,Website"},${turned ? `${b},${a}` : `${a},${b}`}`).join("\n");
        expect(readList(text, [field("Portfolio size")]).items.sort(), text).toEqual([[header, "new", header], ["Number of investments", "existing", "Portfolio size"]].sort());
      }
    }
  });

  it("starts at a new one for where a firm is with you and the rounds it backs, and at yours for two that share another word", () => {
    for (const [header, yours, use] of [["Deal stage", "Investment stage", "new"], ["Pipeline stage", "Stages", "new"], ["Current stage", "Funding stage", "new"], ["Deal stage", "Deal notes", "existing"], ["Ticket owner", "Ticket size", "existing"], ["Sector notes", "Sector", "existing"], ["Sectors of interest", "Sector", "existing"], ["Order comments", "Order notes", "existing"], ["Sales stage", "Stages", "new"], ["Outreach stage", "Investment stage", "new"]] as const) {
      for (const [a, b] of [[header, yours], [yours, header]] as const) {
        expect(readList(`Firm,Website,${a}\nHarbour Row,harbourrow.test,By the door\nOak Lane,oaklane.test,At the back`, [field(b)]).plan.items, `${a} by ${b}`).toMatchObject([{ kind: "ask", fieldLabel: b, defaultUse: use }]);
      }
    }
    // How many investments it made is no amount of one.
    for (const [header, yours] of [["Deal value", "Deals"], ["Deal size", "Deals"], ["Deal amount", "Deals"], ["Number of investments", "Investment size"], ["Min deal", "Deals"], ["Maximum investment", "Number of investments"], ["Typical investment", "Investments made"], ["Average deal", "Deals"], ["Investment range", "Total investments"], ["Investment (£)", "Investments to date"], ["Investment", "Number of investments"], ["Deal count", "Deal value"]] as const) {
      for (const [a, b] of [[header, yours], [yours, header]] as const) expect(readList(`Firm,Website,${a}\nHarbour Row,harbourrow.test,40`, [field(b, "number")]).plan.items, `${a} by ${b}`).toMatchObject([{ kind: "ask", fieldLabel: b, defaultUse: "new" }]);
    }
    // An Investment (£) is how much, and so are two amounts of one. Two names for how many people work there are one, whatever size they say.
    for (const [a, b] of [["Investment amount (£)", "Investment (£)"], ["Number of employees", "Employee range"], ["Number of staff", "Staff size"], ["Number of team members", "Team size"]] as const) for (const [x, y] of [[a, b], [b, a]] as const) expect(readList(`Firm,Website,${x}\nHarbour Row,harbourrow.test,40`, [field(y, "number")]).plan.items, `${x} by ${y}`).toMatchObject([{ kind: "ask", fieldLabel: y, defaultUse: "existing" }]);
    expect(readList("Firm,Website,Number of employees\nHarbour Row,harbourrow.test,11-50", [field("Employee range")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Employee range", defaultUse: "existing" }]);
    expect(readList("Firm,Website,Number of employees\nHarbour Row,harbourrow.test,40", [field("Company size", "number")]).plan.items).toMatchObject([{ kind: "existing", fieldLabel: "Company size" }]);
    // And a Portfolio in words can be their names, as Investments and Deals can. But Investments made is how many, also in words.
    for (const [header, yours] of [["Investments to date", "Investments"], ["Number of investments", "Deals"]] as const) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,40`, [field(yours)]).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "existing" }]);
    for (const [header, yours] of [["Investments", "Investments"], ["Number of investments", "Investments made"]] as const) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,40`, [field(yours)]).plan.items, header).toMatchObject([{ kind: "existing", fieldLabel: yours }]);
    const names = [field("Portfolio")];
    for (const header of ["Number of investments", "Portfolio size"]) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,40`, names).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: "Portfolio", defaultUse: "existing" }]);
    expect(readList("Firm,Website,Number of investments,Portfolio companies\nHarbour Row,harbourrow.test,40,Mill Works", names).plan.items).toMatchObject([{ kind: "new", label: "Number of investments" }, { kind: "ask", fieldLabel: "Portfolio" }]);
    for (const [header, value, type] of [["Portfolio", "40", "text"], ["Investments", "Mill Works", "text"], ["Number of investments", "40", "number"]] as const) {
      expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, [field("Portfolio", type)]).plan.items, header).toMatchObject([{ kind: "existing", fieldLabel: "Portfolio" }]);
    }
    expect(readList("Firm,Website,Deals\nHarbour Row,harbourrow.test,40", [...names, field("Number of investments", "number")]).plan.items).toMatchObject([{ kind: "existing", fieldLabel: "Number of investments" }]);
    // Two names for how many are one thing, though, and so are two for the amounts.
    for (const [a, b] of [["Deals done", "Deals"], ["Portfolio companies", "Number of investments"], ["AUM", "Fund size ($MM)"], ["AUM", "Fund size ($B)"], ["Ticket size", "Cheque size (CHF)"], ["AUM (£ mn)", "Fund size"], ["AUM (000s)", "Fund size"], ["AUM (MM)", "Fund size"], ["Check size", "Initial cheque"]] as const) {
      for (const [x, y] of [[a, b], [b, a]] as const) expect(readList(`Firm,Website,${x}\nHarbour Row,harbourrow.test,40`, [field(y, "number")]).plan.items, `${x} by ${y}`).toMatchObject([{ kind: "ask", fieldLabel: y, defaultUse: "existing" }]);
    }
    expect(readList("Firm,Website,M&A focus\nHarbour Row,harbourrow.test,Roll ups", [field("Sector")]).plan.items).toMatchObject([{ kind: "new" }]);
    // An amount, a count or a date is no round, and how many there are isn't their names.
    for (const [header, value, yours] of [["Minimum investment", "250000", "Investment stage"], ["Last round", "2026-11-01", "Rounds"], ["Number of partners", "4", "Partner"], ["# of exits", "4", "Exit"], ["No. of exits", "4", "Exit"], ["Partner count", "4", "Partner"], ["Number of partners", "10+", "Partner"]] as const) {
      expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, [field(yours)]).plan.items, `${header} by ${yours}`).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "new" }]);
    }
    for (const header of ["Number of customers", "Customer count"]) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,12000`, [field("Customers")]).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: "Customers", defaultUse: "existing" }]);
    expect(readList("Firm,Website,Number of partners\nHarbour Row,harbourrow.test,4", [field("Partner", "number")]).plan.items).toMatchObject([{ kind: "ask", defaultUse: "existing" }]);
    expect(readList("Firm,Website,Partner count\nHarbour Row,harbourrow.test,4", [field("Number of partners (UK)")]).plan.items).toMatchObject([{ kind: "ask", defaultUse: "existing" }]);
    for (const [header, yours] of [["Number of orders", "Order count"], ["Number of stores", "Store count"]] as const) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,4`, [field(yours)]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "existing" }]);
    expect(readList("Firm,Website,Number of partners,Lead partner\nHarbour Row,harbourrow.test,4,Jo Example", [field("Partner")]).plan.items).toMatchObject([{ kind: "new", label: "Number of partners" }, { kind: "ask", fieldLabel: "Partner" }]);
    // Your Deal stage is for a Pipeline stage, before your Stage is, wherever it is on the list.
    for (const fields of [[field("Stage"), field("Deal stage")], [field("Deal stage"), field("Stage")]]) expect(readList("Firm,Website,Pipeline stage\nHarbour Row,harbourrow.test,Contacted", fields).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Deal stage", defaultUse: "existing" }]);
    // Each stage goes to its own kind: one of rounds never to your Deal stage, and one with none never to your rounds.
    for (const [yours, header, value, label] of [
      [["Investment stage", "Deal stage"], "Target stage", "Seed", "Investment stage"],
      [["Stages", "Deal stage"], "Typical stage", "Seed", "Stages"],
      [["Stage", "Target stage"], "Pipeline stage", "Contacted", "Stage"],
      [["Preferred stage", "Stage"], "Target stage", "Seed", "Preferred stage"],
    ] as const) {
      expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, yours.map((y) => field(y))).plan.items, `${header} by ${yours}`).toMatchObject([{ kind: "ask", fieldLabel: label, defaultUse: "existing" }]);
    }
    expect(readList("Firm,Website,Investment stage,Deal stage\nHarbour Row,harbourrow.test,Seed,Contacted", [field("Target stage")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Target stage", defaultUse: "existing" }, { kind: "new", label: "Deal stage" }]);
    // Nor is what says no round one of your rounds, though one names a stage. A number of rounds is no list of them, nor the size of one.
    expect(readList("Firm,Website,Investment thesis\nHarbour Row,harbourrow.test,Backs repeat founders\nOak Lane,oaklane.test,Backs seed stage climate teams\nMill Gate,millgate.test,B2B only", [field("Investment stage")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Investment stage", defaultUse: "new" }]);
    // A startup's stage can be a round too, when half of them name one.
    for (const [cells, use] of [[["Launched", "Scaling", "Idea"], "new"], [["Launched", "Scaling", "Seed"], "new"], [["Launched", "Series A", "Seed"], "existing"], [["Seed (UK)", "Scaling", "Pre-seed (led by us)"], "existing"], [["Launched", "Scaling", "Seed (UK)"], "new"]] as const) {
      expect(readList(`Firm,Website,Startup stage\nHarbour Row,harbourrow.test,${cells[0]}\nOak Lane,oaklane.test,${cells[1]}\nMill Gate,millgate.test,${cells[2]}`, [field("Company stage")]).plan.items, cells.join()).toMatchObject([{ kind: "ask", fieldLabel: "Company stage", defaultUse: use }]);
    }
    for (const [header, yours, type] of [["Rounds raised", "Number of rounds", "number"], ["Funding rounds", "Number of rounds", "number"], ["Rounds raised", "Rounds", "text"]] as const) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,3`, [field(yours, type)]).plan.items, `${header} by ${yours}`).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: type === "number" ? "existing" : "new" }]);
    expect(readList("Firm,Website,Number of rounds\nHarbour Row,harbourrow.test,3", [field("Round")]).plan.items).toMatchObject([{ kind: "existing", fieldLabel: "Round" }]);
    for (const yours of ["Rounds", "Number of rounds"]) expect(readList("Firm,Website,Round size\nHarbour Row,harbourrow.test,2000000", [field(yours, "number")]).plan.items, yours).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "new" }]);
    expect(readList("Firm,Website,Number of Funding Rounds\nHarbour Row,harbourrow.test,4", [field("Number of rounds", "number")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Number of rounds", defaultUse: "existing" }]);
    // Account # is its number, and not how many.
    expect(readList("Firm,Website,Account #\nHarbour Row,harbourrow.test,10442", [field("Account number")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Account number", defaultUse: "existing" }]);
    // Of two as near by name, one that begins with the column's and can hold it comes first, wherever it is in Settings.
    for (const [header, value, type, yours] of [["Retainer", "600", "number", "Retainer amount"], ["Intro", "Jo Example", "text", "Intro from"]] as const) {
      const two = [field(`${header} date`, "date"), field(yours, type)];
      for (const fields of [two, [...two].reverse()]) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, fields).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "existing" }]);
    }
    // But an Invoice number is no more the amount than the date.
    expect(readList("Firm,Website,Invoice number\nHarbour Row,harbourrow.test,10442", [field("Invoice date", "date"), field("Invoice amount", "number")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Invoice date", defaultUse: "new" }]);
    // Nor is the first of something the last.
    for (const [header, yours] of [["First order date", "Last order date"], ["Next meeting", "Last meeting date"], ["Contract starts", "Contract end date"], ["Min order", "Maximum order"], ["Minimum order", "Max order"]] as const) {
      for (const [a, b] of [[header, yours], [yours, header]] as const) expect(readList(`Firm,Website,${a}\nHarbour Row,harbourrow.test,2026-11-01`, [field(b)]).plan.items, `${a} by ${b}`).toMatchObject([{ kind: "ask", fieldLabel: b, defaultUse: "new" }]);
    }
    // Any other stage is one or the other by what it says.
    for (const header of ["Target stage", "Preferred investment stage", "Conversation stage"]) {
      for (const [value, use] of [["Seed", "existing"], ["Contacted", "new"]] as const) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${value}`, [field("Stages")]).plan.items, `${header}: ${value}`).toMatchObject([{ kind: "ask", fieldLabel: "Stages", defaultUse: use }]);
      expect(readList("Firm,Website,Stages\nHarbour Row,harbourrow.test,Seed", [field(header)]).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: header, defaultUse: "existing" }]);
    }
  });

  it("isn't a reason to start at a new one when it only shares a word, as your Deck sent does with a Deck sent on", () => {
    const { plan } = readList("Firm,Website,Deck sent,Deck sent on\nHarbour Row,harbourrow.test,Yes,2026-12-01\nOak Lane,oaklane.test,No,2026-12-05", [field("Deck sent", "checkbox"), field("Deck sent date", "date")]);
    expect(plan.items.map((i) => [i.headers[0], i.fieldLabel, i.kind, i.defaultUse])).toEqual([["Deck sent", "Deck sent", "existing", undefined], ["Deck sent on", "Deck sent date", "ask", "existing"]]);
  });

  it("is asked about when it means the same but for its unit, unless it is the investor board's", () => {
    for (const [a, b] of [["Ticket size", "Cheque size (GBP)"], ["AUM", "Fund size ($M)"], ["Assets under management", "AUM (millions)"]] as const) {
      for (const [header, yours] of [[a, b], [b, a]] as const) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,250`, [field(yours, "number")]).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "existing" }]);
    }
    // Before one that only shares a word, whatever that holds.
    for (const fields of [[field("Cheque date", "date"), field("Ticket size")], [field("Ticket size"), field("Cheque date", "date")]]) expect(readList("Firm,Website,Cheque (£k)\nHarbour Row,harbourrow.test,250", fields).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Ticket size" }]);
    // One that is sure with its unit is filled.
    const values = ["Retail", "Trade", "Online"];
    expect(oneColumn("Markets 2026", values, [field("Segment", "select", "company", values)]).items).toEqual([["Markets 2026", "existing", "Segment"]]);
    // Also by its very name, and not by another amount of the same unit or year.
    for (const [header, other, yours] of [["Fund size (USD)", "AUM growth", "Fund size"], ["Ticket size (GBP)", "Fund size (GBP)", "Cheque size (GBP)"], ["AUM (GBP)", "Cheque size (GBP)", "Fund size (GBP)"], ["Cheque (£k)", "Min cheque", "Cheque size"], ["Check size (USD)", "Max check size", "Ticket size"]] as const) {
      for (const fields of [[field(other, "number"), field(yours, "number")], [field(yours, "number"), field(other, "number")]]) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,250`, fields).plan.items, header).toMatchObject([{ kind: "ask", fieldLabel: yours, defaultUse: "existing" }]);
    }
    expect(readList("Firm,Website,Headcount 2026\nHarbour Row,harbourrow.test,12", [field("Revenue 2026", "number")]).plan.items).toMatchObject([{ kind: "new" }]);
    // The smallest and the largest cheque aren't your Cheque size, with a unit or without.
    for (const header of ["Min check size ($k),Max check size ($k)", "Min check,Max check", "Min ticket (€k),Max ticket (€k)"]) {
      for (const yours of ["Check size", "Ticket size"]) expect(readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,250,1000`, [field(yours, "number")]).plan.items.map((i) => [i.kind, i.label]), header).toEqual(header.split(",").map((h) => ["new", h]));
    }
    // A name that is only a unit is no other's.
    expect(readList("Firm,Website,USD\nHarbour Row,harbourrow.test,12", [field("GBP", "number")]).plan.items).toMatchObject([{ kind: "new" }]);
    // Dollars are never offered the board's Cheque, which is in pounds.
    const board = { ...field("Cheque", "currency", "person"), preset: "raise.cheque", currency: "GBP" } as RecordField;
    for (const header of ["Cheque (USD)", "Ticket size ($)"]) expect(readList(`Name,Email,${header}\nJo Example,jo@example.com,250000`, [], [board]).plan.items, header).toMatchObject([{ kind: "new", label: header }]);
  });

  it("stays so for a second column of its name, which is asked about one that only shares a word, starting at a new field", () => {
    const people = ["Jo Example,jo@harbourrow.test,Happy", "Kim Sample,kim@oaklane.test,Quiet", "Lee Tester,lee@millgate.test,At risk"];
    for (const [first, second, yours, other] of [["Status", "Status", "Status", "Account status"], ["Stage", "Stages", "Stage", "Deal stage"], ["Cheque size", "Cheque", "Cheque size", "Cheque notes"], ["Sector", "Industry", "Sector", "Industry notes"]] as const) {
      const text = `Client,Website,${first},Contact Name,Email,${second}\nHarbour Row,harbourrow.test,Active,${people[0]}\nOak Lane,oaklane.test,Paused,${people[1]}\nMill Gate,millgate.test,Won,${people[2]}`;
      const { plan } = readList(text, [field(yours), field(other)]);
      expect(plan.items.map((i) => [i.headers[0], i.fieldLabel, i.kind, i.defaultUse]), second).toEqual([[first, yours, "existing", undefined], [second, other, "ask", "new"]]);
    }
    // A contact's City and a firm's aren't two columns of one name: the firm's starts at your HQ City.
    const both = readList("Name,Email,Firm,Website,City\nJo Example,jo@harbourrow.test,Harbour Row,harbourrow.test,Leeds\nKim Sample,kim@quill.test,Quill,quill.test,Bath\n,,Oak Lane,oaklane.test,York\n,,Fern Hill,fernhill.test,Hull", [field("HQ City")]);
    expect(both.plan.items.map((i) => [i.object, i.fieldLabel, i.defaultUse])).toEqual([["person", null, undefined], ["company", "HQ City", "existing"]]);
    // A Round made later isn't one an earlier paste made for Rounds, which would be called that.
    const { plan } = readList("Firm,Website,Investment stage,Rounds\nHarbour Row,harbourrow.test,Seed,Pre-seed\nOak Lane,oaklane.test,Growth,Series A", [field("Deal stage"), { ...field("Round"), createdAt: "2026-12-02T00:00:00.000Z" }]);
    expect(plan.items.map((i) => [i.headers[0], i.fieldLabel, i.kind, i.defaultUse])).toEqual([["Investment stage", "Deal stage", "ask", "new"], ["Rounds", "Round", "existing", undefined]]);
  });

  it("stays so while that column is empty here, for one that means something else", () => {
    const { items } = readList("Firm,Website,Sector,Sector notes\nHarbour Row,harbourrow.test,,Likes shops\nOak Lane,oaklane.test,,Likes cafes", [field("Sector")]);
    expect(items).toEqual([["Sector", "existing", "Sector"], ["Sector notes", "new", "Sector notes"]]);
  });

  it("is its column's, not one a plural s away that comes first", () => {
    const { items } = readList("Firm,Website,Rounds,Round\nHarbour Row,harbourrow.test,Seed and later,12\nOak Lane,oaklane.test,Growth only,40", [field("Round")]);
    expect(items).toEqual([["Rounds", "new", "Rounds (text)"], ["Round", "existing", "Round"]]);
  });

  it("is open to one that says the same when the column a plural s away is another kind of place", () => {
    const covers = field("Countries", "multi_select", "company", ["Kenya", "Chile", "Peru"]);
    const { items } = readList("Firm,Website,Country,Countries of investment\nHarbour Row,harbourrow.test,Spain,Kenya\nOak Lane,oaklane.test,Italy,Chile\nMill Gate,millgate.test,France,Peru", [covers]);
    expect(items).toEqual([["Country", "new", "Country (text)"], ["Countries of investment", "existing", "Countries"]]);
  });
});

describe("a field a plural s away from a column", () => {
  it("is still its own beside one that means the same, which another column fills", () => {
    const { items } = readList("Firm,Website,Investments,Number of investments\nHarbour Row,harbourrow.test,Tansy Kiln and Elm Yard,12\nOak Lane,oaklane.test,Birch Tools,40", [field("Investment"), field("Investments made", "number")]);
    expect(items).toEqual([["Investments", "existing", "Investment"], ["Number of investments", "existing", "Investments made"]]);
  });

  it("is each column's own when the brand has both", () => {
    const { items, firms } = readList("Firm,Website,Sector,Sectors\nHarbour Row,harbourrow.test,Home,Health\nOak Lane,oaklane.test,Home,Food", [field("Sectors"), field("Sector")]);
    expect(items).toEqual([["Sector", "existing", "Sector"], ["Sectors", "existing", "Sectors"]]);
    expect(firms[0]).toEqual({ Sector: "Home", Sectors: "Health" });
  });
});

describe("a field with a type after its name", () => {
  it("is the one a paste made for that column, also once the field beside it has another name", () => {
    const seed = (fields: RecordField[]) => oneColumn("Stage", ["Seed", "Growth"], fields).plan.items.map((i) => [i.kind, i.fieldLabel, i.reason]);
    expect(seed([field("Stage", "number"), field("Stage (text)")])).toEqual([["existing", "Stage (text)", "made_before"]]);
    expect(seed([field("Status", "number"), field("Stage (text)")])).toEqual([["existing", "Stage (text)", "made_before"]]);
    // Also beside one that means the same, on a list of other firms.
    expect(oneColumn("Investments", ["Tansy Kiln", "Elm Yard"], [field("Investments made"), field("Investments (text)")]).items).toEqual([["Investments", "existing", "Investments (text)"]]);
  });

  it("is asked about by the name before the type: Country isn't Countries", () => {
    expect(oneColumn("Country", ["Spain", "Italy"], [field("Countries (text)")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Countries (text)", defaultUse: "new", label: "Country" }]);
  });

  it("is never one the brand named itself", () => {
    for (const own of ["Stage (old)", "Stage 2", "Stage (text) old"]) {
      expect(oneColumn("Stage", ["Seed", "Growth"], [field("Stage", "number"), field(own)]).plan.items, own).toMatchObject([{ kind: "ask", fieldLabel: "Stage", defaultUse: "new" }]);
    }
  });

  it("never takes the name of another column on the list", () => {
    const { items } = readList("Firm,Website,Exit,Exit (text)\nHarbour Row,harbourrow.test,Sold,To a bank\nOak Lane,oaklane.test,Listed,In London", [field("Exit", "number")]);
    expect(items).toEqual([["Exit", "ask", "Exit (text) 2"], ["Exit (text)", "new", "Exit (text)"]]);
  });
});

describe("a field that can't hold a list's values, under another word for its name", () => {
  it("is asked about, starting at a new one under the list's word", () => {
    for (const [header, has] of [["Check size", "Cheque size"], ["AUM", "Fund size"]] as const) {
      expect(oneColumn(header, ["About £50k", "Up to £2m"], [field(has, "number")]).plan.items[0]).toMatchObject({ kind: "ask", fieldLabel: has, defaultUse: "new", label: header });
    }
  });
});

describe("a column whose own field can't hold what it says", () => {
  it.each([
    ["company", "Round", "Invests at", "Stage", ["Lead", "Customer", "Lost"], "Seed", "Waiting"],
    ["company", "Based in", "Headquarters", "HQ", ["North", "South", "Remote"], "Leeds", "York"],
    ["company", "Ticket size", "Cheque size", "Cheque", ["Yes", "No", "Maybe"], "£25k to £50k", "Soft yes"],
    ["person", "Job title", "Title", "Role", ["Admin", "Editor", "Viewer"], "Buyer", "Speaker"],
  ] as const)("leaves the field that means the same to the column beside it, on %s: %s fills %s, not %s", (object, says, has, own, options, one, two) => {
    const brand = [field(has, "text", object), field(own, "select", object, [...options])];
    for (const [a, b] of [[says, own], [own, says]] as const) {
      const row = a === says ? `${one},${two}` : `${two},${one}`;
      const { items } = readList(object === "company" ? `Firm,Website,${a},${b}\nHarbour Row,harbourrow.test,${row}` : `Email,${a},${b}\njo@example.com,${row}`, object === "company" ? brand : [], object === "person" ? brand : []);
      expect(items).toEqual([a, b].map((h) => (h === says ? [says, "existing", has] : [own, "ask", `${own} (text)`])));
    }
  });

  it("is asked about one that begins with its name, when its own is only that by a plural s", () => {
    const read = (header: string, rows: readonly string[], fields: RecordField[]) =>
      readList([`Firm,Website,${header}`, ...rows.map((r, i) => `Firm ${i},firm${i}.test,${r}`)].join("\n"), fields).plan.items.map((i) => [i.headers[0], i.fieldLabel, i.defaultUse ?? i.kind]);
    for (const [one, many, name] of [["Project", "Projects", "Project name"], ["Event", "Events", "Event name"], ["Grant", "Grants", "Grant programme"]] as const) {
      const [count, called] = [field(many, "number"), field(name)];
      for (const fields of [[count, called], [called, count]]) {
        expect(read(one, ["Oak audit", "Hall film"], fields)).toEqual([[one, name, "existing"]]);
        expect(read(`${one},${many}`, ["Oak audit,2", "Hall film,6"], fields)).toEqual([[one, name, "existing"], [many, many, "existing"]]);
      }
      // How many there are is then asked about the one it left.
      expect(read(`${one},Number of ${many}`, ["Oak audit,2", "Hall film,6"], [count, called])).toEqual([[one, name, "existing"], [`Number of ${many}`, many, "existing"]]);
    }
    // Not when another column has that one, nor when its own can hold most of it.
    expect(read("Project name,Project", ["Oak audit,Phase one", "Hall film,Phase two"], [field("Projects", "number"), field("Project name")])).toEqual([["Project name", "Project name", "existing"], ["Project", "Projects", "new"]]);
    expect(read("Project", ["12", "40", "7", "9", "About 50"], [field("Projects", "number"), field("Project name")])).toEqual([["Project", "Projects", "existing"]]);
    // Its very own, and one it can go in, are asked about or filled as ever, and one that means something else by its words isn't.
    expect(read("Project", ["Oak audit", "Hall film"], [field("Project", "number"), field("Project name")])).toEqual([["Project", "Project", "new"]]);
    expect(read("Project", ["Oak audit", "Hall film"], [field("Projects"), field("Project name")])).toEqual([["Project", "Projects", "existing"]]);
    expect(read("Project", ["Oak audit", "Hall film"], [field("Projects", "number"), field("Main project")])).toEqual([["Project", "Projects", "new"]]);
  });

  const asks = (header: string, rows: readonly string[], fields: RecordField[]) =>
    readList([`Firm,Website,${header}`, ...rows.map((r, i) => `Firm ${i},firm${i}.test,${r}`)].join("\n"), fields).plan.items.map((i) => [i.headers[0], i.fieldLabel, i.defaultUse ?? i.kind]);

  it("is asked about the first on the brand's list that shares a word with it, when its own is only that by a plural s", () => {
    const [main, many, notes] = [field("Main product"), field("Products", "number"), field("Product notes")];
    expect(asks("Product,Number of products", ["Rugs,5", "Trays,9", "Vases,4"], [main, many, notes])).toEqual([["Product", "Main product", "existing"], ["Number of products", "Products", "existing"]]);
    expect(asks("Product", ["Rugs", "Trays", "Vases"], [main, many, notes])).toEqual([["Product", "Main product", "existing"]]);
    // As that is a number, and another column has it.
    expect(asks("Product,Products", ["Rugs,5", "Trays,9", "Vases,4"], [many, main])).toEqual([["Product", "Main product", "existing"], ["Products", "Products", "existing"]]);
    // But one of the board's is never asked about by a plural.
    const stage = { ...field("Stage", "select", "person", ["Research", "Contacted"]), preset: "raise.stage" } as RecordField;
    const stages = (fields: RecordField[]) => readList("Name,Email,Stages\nJo Example,jo@example.com,Seed\nKim Sample,kim@example.com,Series A\nLee Tester,lee@example.com,Pre-seed", [], fields).plan.items.map((i) => [i.kind, i.fieldLabel ?? null, i.defaultUse ?? null]);
    expect(stages([stage])).toEqual([["new", null, null]]);
    expect(stages([stage, field("Stages backed", "text", "person")])).toEqual([["ask", "Stages backed", "existing"]]);
  });

  it("is asked about one that begins with its name only by whole words, when the first that is free can't hold it", () => {
    const [last, count, status] = [field("Last order date", "date"), field("Number of orders", "number"), field("Order status")];
    for (const fields of [[last, count, status], [last, status]]) {
      const free = fields.includes(count) ? count.label : status.label;
      expect(asks("Last order date,Orders", ["2026-08-01,5", "2026-07-02,9"], fields)).toEqual([["Last order date", last.label, "existing"], ["Orders", free, "existing"]]);
      expect(asks("Orders", ["5", "9"], fields)).toEqual([["Orders", last.label, "new"]]);
    }
    expect(asks("Order", ["Rugs", "Trays"], [last, count, status])).toEqual([["Order", status.label, "existing"]]);
    expect(asks("Last contact", ["2026-08-01"], [field("Contact", "number"), field("Last contacted", "date")])).toEqual([["Last contact", "Last contacted", "existing"]]);
    // The first that is free can hold this one.
    const [start, now, notes] = [field("Project start date", "date"), field("Current project"), field("Project notes")];
    expect(asks("Project start date,Project", ["2026-08-01,Moor audit", "2026-07-02,Hall film"], [start, now, notes])).toEqual([["Project start date", start.label, "existing"], ["Project", now.label, "existing"]]);
    // And a Round has a meaning, so it is no Round size.
    expect(asks("Round", ["Seed", "Series A"], [field("Last round date", "date"), field("Round size")])).toEqual([["Round", "Last round date", "new"]]);
  });

  it("is asked about that field, starting at it, when only a value or two won't fit", () => {
    expect(oneColumn("Team size", ["12", "40", "7", "9", "About 50"], [field("Team size", "number")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Team size", defaultUse: "existing", label: "Team size (text)" }]);
  });
});

describe("the investor board's own Stage and Cheque", () => {
  it("is never filled with Stages, the rounds someone backs, which have a field of their own", () => {
    const { items } = readList("Email,Stages,Stage\njo@example.com,Seed,Contacted\nkim@example.com,Growth,Met", [], board());
    expect(items).toEqual([["Stages", "new", "Stages (text)"], ["Stage", "existing", "Stage"]]);
  });

  it("isn't what the rounds under a person's Stage are called, as Set up for raising takes a field of that name for the board's", () => {
    const people = (header: string, values: readonly string[], n = 2) => readList([`Email,${header}`, ...Array.from({ length: n }, (_, i) => `jo${i}@example.com,"${values[i % values.length]}"`)].join("\n")).plan.items.map((i) => [i.label, i.type]);
    for (const h of ["Stage", "Stages", "STAGE"]) {
      expect(people(h, ["Seed", "Pre-seed"]), h).toEqual([[`${h} (text)`, "text"]]);
      expect(people(h, ["Pre seed", "Seed", "Series A"], 9), h).toEqual([[`${h} (select)`, "select"]]);
      expect(people(h, ["Pre-seed, Seed", "Seed, Series A", "Growth"], 9), h).toEqual([[`${h} (multi select)`, "multi_select"]]);
    }
    // Where someone is with you is a Stage, and what an investor's says has a name of its own.
    for (const values of [["Early", "Late"], ["Growth stage", "Any"], ["Friends and family", "Angel round"], ["Early-stage", "Any"], ["Early / Growth", "Any"], ["Early to late stage", "Any"], ["Series-A", "Series-B"]]) expect(people("Stage", values)).toEqual([["Stage (text)", "text"]]);
    for (const values of [["Lead", "Customer"], ["First meeting", "Seedling"], ["Contacted", "Too early"], ["Growth plan sent", "Met an angel"]]) expect(people("Stage", values)).toEqual([["Stage", "select"]]);
    expect(people("Investor stage", ["Seed", "Series A"])).toEqual([["Investor stage", "text"]]);
    // Set up for raising reads no field of a firm's.
    expect(oneColumn("Stage", ["Seed", "Series A"]).items).toEqual([["Stage", "new", "Stage"]]);
  });

  it("has its name also after a column of the rounds someone backs, or of cheques in words, on the same list", () => {
    const people = (first: string, second: string, rows: ReadonlyArray<readonly [string, string]>, person: RecordField[] = []) => readList([`Email,${first},${second}`, ...rows.map(([a, b], i) => `jo${i}@example.com,"${a}",${b}`)].join("\n"), [], person).items;
    const [backs, cheques] = [[["Seed, Series A", "Contacted"], ["Pre-seed", "Meeting"], ["Seed", "Passed"]], [["£25k", "25000"], ["£50k", "50000"], ["£10k", "10000"]]] as const;
    expect(people("Stages", "Stage", backs)).toEqual([["Stages", "new", "Stages (text)"], ["Stage", "new", "Stage"]]);
    expect(people("Stage", "Stage", backs)).toEqual([["Stage", "new", "Stage (text)"], ["Stage", "new", "Stage"]]);
    expect(people("Stages", "Stage", backs, [field("Invests at", "text", "person")])).toEqual([["Stages", "existing", "Invests at"], ["Stage", "new", "Stage"]]);
    for (const h of ["Cheque", "Cheques"]) expect(people(h, "Cheque", cheques)).toEqual([[h, "new", `${h} (text)`], ["Cheque", "new", "Cheque"]]);
  });

  it("can be any other Stage of a person's, a select however few rows there are, while one that can't be has its type in its name", () => {
    const made = (values: string[], person: RecordField[] = []) => readList(["Email,Stage", ...values.map((v, i) => `jo${i}@example.com,${v}`)].join("\n"), [], person).plan.items.map(({ label, type, options }) => [label, type, options]);
    expect(made(["Contacted"])).toEqual([["Stage", "select", ["Contacted"]]]);
    expect(made(["To contact", "Met", "to contact"])).toEqual([["Stage", "select", ["To contact", "Met"]]]);
    expect(made(['"Met, waiting"', '"Met, waiting"', "Met", "Passed"])).toEqual([["Stage", "select", ["Met, waiting", "Met", "Passed"]]]);
    const many = Array.from({ length: 13 }, (_, i) => `Step ${"abcdefghijklm"[i]}`);
    expect(made(many.slice(1))).toEqual([["Stage", "select", many.slice(1)]]);
    for (const words of [many, ["Met", "Said to write again in May once the shop has opened"]]) expect(made(words)).toEqual([["Stage (text)", "text", []]]);
    expect(made(["1", "3", "2"])).toEqual([["Stage (number)", "number", []]]);
    expect(readList("Email,Stage\njo@example.com,Asked for the deck and a call in May", [], [field("Stage (text)", "text", "person")]).items).toEqual([["Stage", "existing", "Stage (text)"]]);
    // One beside a Stage the brand has is as any other column, and so is a firm's.
    expect(made(["Met", "Waiting"], board().map((x) => ({ ...x, type: "status" as const, options: [] })))).toEqual([["Stage (text)", "text", []]]);
    expect(oneColumn("Stage", ["Contacted", "Met"]).plan.items[0]!.type).toBe("text");
  });

  it("on a firm, in words, is no field for a later list's rounds where another has them for choices", () => {
    const made = [field("Stage"), field("Stages (multi select)", "multi_select", "company", ["Seed", "Pre-seed", "Series A"])];
    for (const company of [made, [...made].reverse()]) {
      for (const h of ["Round", "Investment stage", "Invests at"]) expect(readList(`Website,${h}\nharbourrow.test,"Seed, Pre-seed"\noaklane.test,Series A`, company).items, h).toEqual([[h, "existing", "Stages (multi select)"]]);
    }
  });

  it("isn't what a person's Cheque in words is called, as Set up for raising takes one of numbers for the board's", () => {
    const made = (values: string[], person: RecordField[] = []) => readList(["Email,Cheque", ...values.map((v, i) => `jo${i}@example.com,"${v}"`)].join("\n"), [], person).items;
    const words = ["£25,000", "£50k", "£10k-£20k"];
    expect(made(words)).toEqual([["Cheque", "new", "Cheque (text)"]]);
    // Cheque size, as a paste called it until December 2026.
    for (const label of ["Cheque (text)", "Cheque size"]) expect(made(words, [field(label, "text", "person")])).toEqual([["Cheque", "existing", label]]);
    expect(made(["25,000", "50000"])).toEqual([["Cheque", "new", "Cheque"]]);
    expect(oneColumn("Cheque", words).items).toEqual([["Cheque", "new", "Cheque"]]);
  });

  it("is any name for a person's cheque once Set up for raising has taken a number of theirs for the board's", () => {
    const taken = (label: string) => ({ ...field(label, "number", "person"), preset: "raise.cheque" }) as RecordField;
    const read = (header: string, rows: readonly string[], person: RecordField[]) => readList([`Email,${header}`, ...rows.map((v, i) => `jo${i}@example.com,${v}`)].join("\n"), [], person).items;
    for (const label of ["Check size", "Cheque"]) {
      for (const h of ["Cheque", "Cheque size", "Check size", "Ticket size", "Cheque (£)"]) expect(read(h, ["25000", "50000"], [taken(label)]), `${h} by ${label}`).toEqual([[h, "existing", label]]);
      // Neither how small one can be, nor what a table spends.
      for (const h of ["Min cheque", "Average check"]) expect(read(h, ["25000", "50000"], [taken(label)]), `${h} by ${label}`).toEqual([[h, "new", h]]);
    }
    // Nor does any other of the board's fields take it, or a Cheque with a currency: these are dollars.
    const money = { ...field("Cheque", "currency", "person"), currency: "GBP", preset: "raise.cheque" } as RecordField;
    expect(read("Check size", ['"$25,000"', '"$50,000"'], [money])).toEqual([["Check size", "new", "Check size"]]);
    expect(read("Cheque size", ["25000", "50000"], [{ ...field("Firm", "text", "person"), preset: "raise.firm" } as RecordField])).toEqual([["Cheque size", "new", "Cheque size"]]);
    // One of the column's own name comes first, and it asks about cheques in words.
    expect(read("Cheque size", ["25000", "50000"], [taken("Cheque"), field("Cheque size", "number", "person")])).toEqual([["Cheque size", "existing", "Cheque size"]]);
    expect(read("Cheque,Cheque size", ["25000,10000", "50000,20000"], [taken("Cheque")])).toEqual([["Cheque", "existing", "Cheque"], ["Cheque size", "new", "Cheque size"]]);
    expect(read("Cheque size", ["£10k-£20k", "£50k"], [taken("Check size")])).toEqual([["Cheque size", "ask", "Cheque size"]]);
  });

  it("is asked about your Deal stage beside a Round that is blank on this list, as when it isn't", () => {
    const made = [field("Deal stage"), field("Round")];
    const rows = (rounds: readonly [string, string]) => readList(`Firm,Website,Stage,Round\nReed Works,reedworks.test,Contacted,${rounds[0]}\nMoss Gate,mossgate.test,Met,${rounds[1]}`, made);
    for (const rounds of [["", ""], ["Seed", ""], ["Seed", "Series A"]] as const) {
      const { items, plan } = rows(rounds);
      expect(items, rounds.join()).toEqual([["Stage", "ask", "Stage"], ["Round", "existing", "Round"]]);
      expect(plan.items[0]!.fieldLabel).toBe("Deal stage");
    }
    // It starts there also when a field that shares as much was there first, or one of dates. But Stages are rounds.
    for (const other of [field("Stage notes"), field("Last stage change", "date")]) {
      const { plan } = readList("Firm,Website,Stage\nReed Works,reedworks.test,Contacted\nMoss Gate,mossgate.test,Met", [other, field("Deal stage")]);
      expect(plan.items.map((i) => [i.fieldLabel, i.kind, i.defaultUse]), other.label).toEqual([["Deal stage", "ask", "existing"]]);
    }
    expect(readList("Firm,Website,Stages,Round\nReed Works,reedworks.test,Seed,\nMoss Gate,mossgate.test,Growth,", made).items).toEqual([["Stages, Round", "existing", "Round"]]);
    // With no other field for it, the blank one's is the best there is.
    expect(readList("Firm,Website,Sector,Industry\nReed Works,reedworks.test,,Crafts\nMoss Gate,mossgate.test,,Health", [field("Sector")]).items).toEqual([["Industry, Sector", "existing", "Sector"]]);
  });

  it("on a firm, isn't where rounds go when you have a field for those, whichever is first", () => {
    for (const other of ["Round", "Invests at", "Funding stage"]) {
      for (const fields of [[field("Stage"), field(other)], [field(other), field("Stage")]]) expect(oneColumn("Stage of investment", ["Seed", "Growth"], fields).items, other).toEqual([["Stage of investment", "existing", other]]);
    }
  });

  it("on a firm, is asked about by a column of rounds, as it can be where a firm is with you: the first of the two on the list", () => {
    const starts = (text: string, fields: Parameters<typeof readList>[1]) => readList(text, fields).plan.items.map((i) => [i.headers[0], i.kind, i.fieldLabel, i.defaultUse]);
    for (const rounds of ["Stage of investment", "Round", "Funding stage"]) {
      expect(starts(`Firm,Website,${rounds}\nHarbour Row,harbourrow.test,Seed\nOak Lane,oaklane.test,Growth`, [field("Stage")]), rounds).toEqual([[rounds, "ask", "Stage", "existing"]]);
      for (const tracker of ["Deal stage", "Pipeline stage"]) {
        for (const [header, one, two] of [[`${tracker},${rounds}`, "Contacted,Seed", "Met,Growth"], [`${rounds},${tracker}`, "Seed,Contacted", "Growth,Met"]] as const) {
          const read = starts(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${one}\nOak Lane,oaklane.test,${two}`, [field("Stage")]);
          const [first, second] = header.split(",");
          expect(read, header).toEqual([[first, "ask", "Stage", "existing"], [second, "new", null, undefined]]);
        }
      }
    }
    // One with the rounds for its choices needs no question.
    for (const values of [["Seed", "Growth", "Series A"], ["Seed", "Growth"]]) expect(oneColumn("Round", values, [field("Stage", "select", "company", ["Seed", "Growth", "Series A"])]).items).toEqual([["Round", "existing", "Stage"]]);
  });

  it("is asked about by your Deal stage, not your notes on either", () => {
    const start = (header: string, fields: Parameters<typeof readList>[1]) => readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,Contacted\nOak Lane,oaklane.test,Met`, fields).plan.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]);
    expect(start("Deal stage", [field("Deal notes"), field("Stage")])).toEqual([["ask", "Stage", "existing"]]);
    expect(start("Stage", [field("Stage notes"), field("Deal stage")])).toEqual([["ask", "Deal stage", "existing"]]);
    expect(start("Stage notes", [field("Stage")])).toEqual([["ask", "Stage", "existing"]]);
    for (const rounds of ["Investment stage", "Stage of investment", "Round"]) {
      for (const fields of [[field(rounds), field("Deal stage")], [field("Deal stage"), field(rounds)]]) expect(start("Stage", fields), rounds).toEqual([["ask", "Deal stage", "existing"]]);
    }
    // Only a Stage is: a Deal contact goes by the order of your fields.
    expect(start("Deal contact", [field("Deal owner"), field("Deal stage")])).toEqual([["ask", "Deal owner", "existing"]]);
    // Of two columns, the one of its kind asks.
    expect(readList("Firm,Website,Stage notes,Deal stage\nHarbour Row,harbourrow.test,By the door,Contacted", [field("Stage")]).plan.items.map((i) => [i.headers[0], i.fieldLabel])).toEqual([["Stage notes", null], ["Deal stage", "Stage"]]);
    // And not a Stage of rounds after it.
    for (const header of ["Pipeline stage", "Outreach stage"]) {
      const rows = (a: string, b: string) => `Firm,Website,${a},${b}\nHarbour Row,harbourrow.test,${a === "Stage" ? "Seed,Contacted" : "Contacted,Seed"}`;
      expect(readList(rows(header, "Stage"), [field("Deal stage")]).plan.items.map((i) => [i.headers[0], i.kind, i.fieldLabel]), header).toEqual([[header, "ask", "Deal stage"], ["Stage", "new", null]]);
    }
    // One that can take it comes before a Round that can't.
    expect(start("Stage", [field("Round", "number"), field("Deal stage")])).toEqual([["ask", "Deal stage", "existing"]]);
    // Usage isn't one of its kind, though it is spelt much the same.
    expect(readList("Firm,Website,Round,Usage\nHarbour Row,harbourrow.test,Seed,Daily", [field("Stage")]).plan.items.map((i) => [i.headers[0], i.fieldLabel])).toEqual([["Round", "Stage"], ["Usage", null]]);
  });

  it("knows more rounds than Seed, so they never go to your Deal stage", () => {
    for (const round of ["Early Stage Venture", "A", "Pre-A", "Buyout", "Growth equity", "Pre-revenue", "Idea", "MVP", "Prototype"]) {
      for (const fields of [[field("Investment stage"), field("Deal stage")], [field("Deal stage"), field("Investment stage")]]) expect(oneColumn("Stage", [round], fields).items, round).toEqual([["Stage", "existing", "Investment stage"]]);
    }
  });

  it("fills the field with its choices, not your one for rounds, whichever is first", () => {
    const status = field("Status", "select", "company", ["Contacted", "Met", "Passed"]);
    for (const fields of [[status, field("Investment stage")], [field("Investment stage"), status]]) expect(oneColumn("Stage", ["Contacted", "Met", "Passed"], fields).items).toEqual([["Stage", "existing", "Status"]]);
    // Nor another stage of yours, which only shares its name.
    for (const other of ["Lifecycle stage", "Deal stage", "Target stage"]) {
      for (const fields of [[status, field(other)], [field(other), status]]) expect(oneColumn("Stage", ["Contacted", "Met", "Passed"], fields).items, other).toEqual([["Stage", "existing", "Status"]]);
    }
    const deal = field("Deal stage", "select", "company", ["Contacted", "Met", "Passed"]);
    for (const other of ["Investment stage", "Invests at", "Round"]) {
      for (const fields of [[deal, field(other)], [field(other), deal]]) {
        expect(oneColumn("Stage", ["Contacted", "Met", "Passed"], fields).items, other).toEqual([["Stage", "existing", "Deal stage"]]);
        expect(oneColumn("Stage", ["Seed", "Growth", "Series A"], fields).items, other).toEqual([["Stage", "existing", other]]);
      }
    }
  });

  it("leaves the rounds under Stage to the Invests at an earlier list made", () => {
    const list = "Email,Stage\njo@example.com,Seed\nkim@example.com,Series A";
    expect(readList(list, [], [field("Invests at", "text", "person")]).items).toEqual([["Stage", "existing", "Invests at"]]);
    expect(readList(list, [], [field("Invests at", "number", "person")]).items).toEqual([["Stage", "ask", "Stage (text)"]]);
  });

  it("leaves each part of a pipeline's Round and Stage to the fields the first part made", () => {
    const status = { ...field("Stage", "status", "person", ["Research", "Contacted", "Passed"]), preset: "raise.stage" } as RecordField;
    const part = (row: string, made: string[] = []) => readList(`Name,Email,Round,Stage\n${row}`, [], [status, ...made.map((l) => field(l, "text", "person"))]).items;
    expect(part("Jo Example,jo@example.com,Seed,Emailed")).toEqual([["Round", "new", "Round"], ["Stage", "ask", "Stage (text)"]]);
    // Invests at, as it was called until December 2026.
    for (const made of ["Round", "Invests at"]) expect(part("Kim Sample,kim@example.com,Growth,Waiting", [made, "Stage (text)"])).toEqual([["Round", "existing", made], ["Stage", "existing", "Stage (text)"]]);
  });

  it("is as the board's Tier: filled by its own name, with Investor before it or not, and by no other", () => {
    const tier = { ...field("Tier", "select", "person", ["A", "B", "C"]), preset: "raise.tier" } as RecordField;
    const filled = (header: string) => readList(`Email,${header}\njo@example.com,A\nkim@example.com,B`, [], [tier]).items;
    for (const h of ["Tier", "Investor Tier", "INVESTOR TIER"]) expect(filled(h)).toEqual([[h, "existing", "Tier"]]);
    for (const h of ["Tiers", "Investor tiers", "Firm tier"]) expect(filled(h).map(([, kind]) => kind)).toEqual(["new"]);
  });

  it("is never asked about for the Stage of a firm someone works at", () => {
    const { plan } = readList("First Name,Email,Firm,Website,Stage\nJo,jo@harbourrow.test,Harbour Row,harbourrow.test,Seed\nKim,kim@oaklane.test,Oak Lane,oaklane.test,Growth", [], board());
    expect(plan.items.map((i) => [i.object, i.kind, i.fieldObject])).toEqual([["company", "new", undefined]]);
  });

  it("is no reason to keep two columns that say the same apart, and never theirs", () => {
    const { items } = readList("Email,Round,Stages\njo@example.com,Seed,Seed\nkim@example.com,Growth,Growth", [], board());
    expect(items).toEqual([["Round, Stages", "new", "Round"]]);
    expect(readList("Email,Investor stage\njo@example.com,Seed\nkim@example.com,Growth", [], board()).items).toEqual([["Investor stage", "new", "Investor stage"]]);
  });
});

describe("near ones that mean something else", () => {
  it.each([
    ["Smallest cheque", "Largest cheque"],
    ["Cheque size", "Min cheque"],
    ["Invests at", "Invests in"],
    ["Invests at", "Countries of investment"],
    ["Investment stage", "Investment focus"],
    ["Sector focus", "Geographic focus"],
    ["Stage focus", "Sector focus"],
    ["Smallest cheque", "Minimum investment"],
    ["Headquarters", "Location focus"],
    // Where it is based is one thing, and one country of it another.
    ["Headquarters", "Country"],
    ["Headquarters", "Countries"],
  ])("a field %s is neither filled nor asked about for %s", (label, header) => {
    expect(oneColumn(header, ["One", "Two"], [field(label)]).items).toEqual([[header, "new", header]]);
  });

  it.each([["State", "Stage"], ["State", "Status"], ["Status", "State"], ["Country", "County"]])("a %s on firms isn't a misspelt %s", (header, has) => {
    expect(oneColumn(header, ["Texas", "Ohio"], [field(has)]).items).toEqual([[header, "new", header]]);
  });

  it.each([["Warmht", "Warmth"], ["Catagory", "Category"], ["Contry", "Country"]])("a misspelt %s is asked about, starting at your %s", (header, has) => {
    expect(oneColumn(header, ["Spain", "Kenya"], [field(has)]).plan.items[0]).toMatchObject({ kind: "ask", reason: "typo", fieldLabel: has, defaultUse: "existing" });
  });

  it.each([
    ["Headquarters Location", ["HQ", "Headquarters", "Head office", "Location"]],
    ["Main office", ["HQ"]],
    ["Country/Region", ["Country"]],
    ["State/Region", ["State", "Region"]],
    ["State/Province", ["State"]],
    ["Town/City", ["City"]],
    ["City/Town", ["City"]],
  ])("%s, as other tools export it, fills your %s", (header, own) => {
    for (const has of own) expect(oneColumn(header, ["Spain", "Kenya"], [field(has)]).items).toEqual([[header, "existing", has]]);
  });

  it.each([["Primary location", "Location"], ["HQ State/Province", "State"], ["HQ Country/Territory/Region", "Country"], ["Main office country", "Country"], ["Head Office Country", "Country"], ["Country of HQ", "Country"]])("%s is asked about, starting at your %s", (header, has) => {
    expect(oneColumn(header, ["Spain", "Kenya"], [field(has)]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: has, defaultUse: "existing" }]);
  });

  it("still asks when it could be the same: what it invests in and where, two names for one word, and where a person is", () => {
    for (const [header, has] of [["Country focus", "Country"], ["City", "Current city"]] as const) {
      const { plan } = readList(`Email,${header}\njo@example.com,Exampleton`, [], [field(has, "text", "person")]);
      expect(plan.items).toMatchObject([{ label: header, kind: "ask", fieldLabel: has, defaultUse: "existing" }]);
    }
    expect(oneColumn("Invests in", ["Spain", "Health"], [field("Where it invests")]).items).toEqual([["Invests in", "ask", "Invests in"]]);
    expect(oneColumn("Sectr focus", ["Home"], [field("Sector focus")]).plan.items[0]).toMatchObject({ kind: "ask", reason: "shared_word" });
  });
});

describe("where a firm is, where it works and where its contact is", () => {
  it("keeps Country and Countries as two fields whose names can't be taken for each other", () => {
    const text = "Firm,Website,Country,Countries\nHarbour Row,harbourrow.test,Spain,Kenya\nOak Lane,oaklane.test,France,Chile";
    const first = [["Country", "new", "Country"], ["Countries", "new", "Countries (text)"]];
    expect(readList(text).items).toEqual(first);
    // Beside a field the brand has, the one with its name fills it.
    expect(readList(text, [field("Country")]).items).toEqual([["Country", "existing", "Country"], first[1]]);
    expect(readList(text, [field("Countries")]).items).toEqual([["Country", "new", "Country (text)"], ["Countries", "existing", "Countries"]]);
    // And each fills its own from then on.
    expect(readList(text, [field("Country"), field("Countries (text)")]).items).toEqual([["Country", "existing", "Country"], ["Countries", "existing", "Countries (text)"]]);
  });

  it.each([
    // Only a plural s between them: most likely the field the brand has.
    ["Region", "Regions", "existing"],
    ["Country", "HQ Country", "existing"],
    // Another thing about it, by its name.
    ["Countries", "Country", "new"],
    ["Location", "Locations", "new"],
    ["Country of origin", "Country", "new"],
    ["Country", "Country focus", "new"],
    ["Region", "Investment region", "new"],
    ["City", "Contact City", "new"],
    ["Countries", "Fund country", "new"],
    // However many words a tool or a person puts in it.
    ["Country/Region", "Countries", "new"],
    ["Countries", "Country/Region", "new"],
    ["Countries", "HQ Country/Region", "new"],
    ["Country", "Countries/Regions", "new"],
    ["State/Region", "Regions", "new"],
    ["Regions", "State/Region", "new"],
    ["Town/City", "Towns and cities", "new"],
    ["Towns and cities", "Town or City", "new"],
    ["Country", "Countries/Region", "new"],
    ["HQ", "Office locations", "new"],
    // Only a place's word in it, on either side.
    ["Country", "Billing country", "new"],
    ["Delivery city", "City", "new"],
    // Or another part of a place.
    ["Region", "Country/Region", "new"],
    ["Country/Region", "State/Region", "new"],
    ["Region", "County/Region", "existing"],
    ["Location", "Location (City)", "existing"],
    ["Sector", "Main sector", "existing"],
  ])("asks about a field %s for %s, and starts at the likelier answer", (label, header, use) => {
    expect(oneColumn(header, ["One", "Two"], [field(label)]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: label, defaultUse: use }]);
  });

  it("never reads how many places a firm has as where it is", () => {
    expect(oneColumn("Number of locations", ["12", "3"], [field("Headquarters")]).items).toEqual([["Number of locations", "new", "Number of locations"]]);
    for (const [header, has] of [["Number of locations", "Location"], ["No. of countries", "Countries"]] as const) expect(oneColumn(header, ["12", "3"], [field(has)]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: has, defaultUse: "new" }]);
    // Nor how many places a person has: it is asked about the one that says how many, whichever is first.
    for (const place of ["Office location", "Delivery location"]) {
      const [where, many] = [field(place, "text", "person"), field("Number of locations", "number", "person")];
      const read = (fields: RecordField[]) => readList("Name,Email,Locations\nJo Example,jo@example.com,14\nKim Sample,kim@example.com,6", [], fields).plan.items;
      for (const fields of [[where, many], [many, where]]) expect(read(fields), place).toMatchObject([{ kind: "ask", fieldLabel: "Number of locations", defaultUse: "existing" }]);
      expect(read([where]), place).toMatchObject([{ kind: "ask", fieldLabel: place, defaultUse: "new" }]);
    }
    // In words or not.
    expect(readList("Name,Email,Locations\nJo Example,jo@example.com,14\nKim Sample,kim@example.com,6", [], [field("Number of locations", "text", "person")]).plan.items).toMatchObject([{ kind: "ask", fieldLabel: "Number of locations", defaultUse: "existing" }]);
    // One of yours that holds numbers can be how many, whatever its name.
    expect(oneColumn("Locations", ["14", "6"], [field("Office locations", "number")]).items).toEqual([["Locations", "existing", "Office locations"]]);
  });

  it("keeps Countries by itself beside the city it is in", () => {
    const { items, firms } = readList('Firm,Website,City,Countries\nHarbour Row,harbourrow.test,Leeds,"Spain, France"\nOak Lane,oaklane.test,York,Spain');
    expect(items).toEqual([
      ["City", "new", "City"],
      ["Countries", "new", "Countries"],
    ]);
    expect(firms).toEqual([{ City: "Leeds", Countries: "Spain, France" }, { City: "York", Countries: "Spain" }]);
  });
});

describe("two columns of one list that mean the same", () => {
  it("are two fields when they mostly say different things, each under its own name, so nothing is lost", () => {
    const text = "Firm,Website,Stage,Stage of investment\nHarbour Row,harbourrow.test,Pre-seed,Prototype\nOak Lane,oaklane.test,Seed,Early revenue\nFennel Street,fennelstreet.test,Seed,Scaling";
    const { items, firms, plan } = readList(text);
    expect(items).toEqual([
      ["Stage", "new", "Stage"],
      ["Stage of investment", "new", "Stage of investment"],
    ]);
    expect(firms[0]).toEqual({ Stage: "Pre-seed", "Stage of investment": "Prototype" });
    expect(plan.items.every((i) => !i.conflicts)).toBe(true);
    // Pasted again once the fields are there, each fills its own.
    const again = readList(text, [field("Stage"), field("Stage of investment")]);
    expect(again.items).toEqual([
      ["Stage", "existing", "Stage"],
      ["Stage of investment", "existing", "Stage of investment"],
    ]);
  });

  it("are two when yours can't hold all that the other says, though they never differ", () => {
    const says = (header: string, rows: string[], has: RecordField) => readList([`Website,${header}`, ...rows.map((r, i) => `firm${i}.test,${r}`)].join("\n"), [has]).items;
    expect(says("Employees,Headcount", ["40,40", ",50 to 100"], field("Employees", "number"))).toEqual([["Employees", "existing", "Employees"], ["Headcount", "new", "Headcount"]]);
    expect(says("Employees,Headcount", ["40,40", ",50"], field("Employees", "number"))).toEqual([["Employees, Headcount", "existing", "Employees"]]);
    // A choice it doesn't have yet can be added to it.
    expect(says("Sector,Industry", ["Food,Food", "Pets,Pets", ",Home"], field("Sector", "select", "company", ["Food", "Pets"]))).toEqual([["Sector, Industry", "existing", "Sector"]]);
  });

  it("are named for themselves even when one could take the tidy name, which is the other's own", () => {
    const list = (one: string, two: string) => readList(`Firm,Website,${one},${two}\nHarbour Row,harbourrow.test,One,Two\nOak Lane,oaklane.test,Three,Four`).items;
    for (const [one, two] of [["AUM", "Fund size"], ["Fund HQ", "Headquarters"], ["Portfolio companies", "Recent investments"], ["First cheque", "Cheque size"], ["Investor type", "Type"]] as const) {
      expect(list(one, two)).toEqual([[one, "new", one], [two, "new", two]]);
      expect(list(two, one)).toEqual([[two, "new", two], [one, "new", one]]);
    }
  });

  it("are named for themselves when one is a list of choices and the other isn't", () => {
    const rows = [["Early", "Pre-seed, Seed"], ["Late", "Series A, Growth"], ["Early", "Seed, Pre-seed"], ["Late", "Growth, Series A"]];
    const { items, plan } = readList(["Firm,Website,Stage,Stage of investment", ...rows.map(([a, b], i) => `Firm ${i},firm${i}.test,${a},"${b}"`)].join("\n"));
    expect(items).toEqual([
      ["Stage", "new", "Stage"],
      ["Stage of investment", "new", "Stage of investment"],
    ]);
    expect(plan.items.map((i) => i.type)).toEqual(["text", "multi_select"]);
  });

  it("have the first's name when they are one name, though one is empty, and an empty column by itself has its own", () => {
    expect(readList("Website,Stage,Stages\nharbour.test,Seed,").items).toEqual([["Stage, Stages", "new", "Stage"]]);
    expect(readList("Website,Sector,Stage\nharbour.test,Food,").items).toEqual([["Sector", "new", "Sector"], ["Stage", "new", "Stage"]]);
  });

  it("are one when either is empty, named for the one with words, so the other can fill a field of its own later", () => {
    for (const [none, says] of [["Invests at", "Stage of investment"], ["Check size", "Typical cheque"], ["Round", "Stage"]] as const) {
      for (const header of [`${none},${says}`, `${says},${none}`]) {
        const said = (v: string) => (header.startsWith(none) ? `,${v}` : `${v},`);
        const { items, firms } = readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,${said("Seed")}\nOak Lane,oaklane.test,${said("Growth")}`);
        expect(items).toEqual([[`${says}, ${none}`, "new", says]]);
        expect(firms).toEqual([{ [says]: "Seed" }, { [says]: "Growth" }]);
        const later = readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,One,Two`, [field(says)]);
        expect(later.items.map((i) => i[2])).toEqual(header.split(","));
      }
    }
  });

  it("are two fields on a brand that has one of them too", () => {
    const text = "Firm,Website,Geography,Countries of investment\nHarbour Row,harbourrow.test,Europe,Spain\nOak Lane,oaklane.test,Europe,France";
    // The first of two as near.
    expect(readList(text, [field("Where it invests")]).items).toEqual([
      ["Geography", "existing", "Where it invests"],
      ["Countries of investment", "new", "Countries of investment"],
    ]);
  });

  it.each([
    ["Focus", "Sector", "Focus"],
    ["Sector", "Focus", "Focus"],
    ["Fund HQ", "Headquarters", "Fund HQ"],
    // Not Cheque size, beside a field Check size.
    ["Typical cheque", "Check size", "Typical cheque"],
    ["Investor type", "Type", "Investor type"],
  ])("leave a field the brand has to the column with its name, whichever comes first: %s, %s", (first, second, made) => {
    const has = made === first ? second : first;
    const { items, plan } = readList(`Firm,Website,${first},${second}\nHarbour Row,harbourrow.test,One,Two\nOak Lane,oaklane.test,Three,Four`, [field(has)]);
    expect(items).toEqual([first, second].map((h) => [h, h === has ? "existing" : "new", h === has ? has : made]));
    expect(plan.items.every((i) => !i.conflicts)).toBe(true);
  });

  it.each([
    ["Location", "HQ", "Headquarters"],
    ["Typical cheque", "Cheque size", "Check size"],
  ])("leave a field of another name to the one nearer to it, whichever comes first: %s, %s", (far, near, has) => {
    for (const header of [[far, near], [near, far]]) {
      const { items } = readList(`Firm,Website,${header}\nHarbour Row,harbourrow.test,One,Two\nOak Lane,oaklane.test,Three,Four`, [field(has)]);
      expect(items).toEqual(header.map((h) => (h === near ? [h, "existing", has] : [h, "new", h])));
    }
  });

  it("each fill the field the brand has for it, though one is empty, they never share a row or both are lists of choices", () => {
    for (const rows of [["Seed,", "Growth,"], [",Seed", ",Growth"], ["Seed,", ",Waiting"]]) {
      const { items } = readList(`Firm,Website,Round,Stage\nHarbour Row,harbourrow.test,${rows[0]}\nOak Lane,oaklane.test,${rows[1]}`, [field("Invests at"), field("Stage")]);
      expect(items).toEqual([["Round", "existing", "Invests at"], ["Stage", "existing", "Stage"]]);
    }
    const options = ["Home", "Food", "Pets"];
    const rows = ['"Home, Food","Pets, Home"', '"Food, Pets","Home, Food"', '"Home, Pets","Food, Home"', '"Pets, Food","Pets, Home"'];
    const { items } = readList(["Firm,Website,Sectors,Focus", ...rows.map((r, i) => `Firm ${i},firm${i}.test,${r}`)].join("\n"), [field("Industry", "multi_select", "company", options), field("Focus", "multi_select", "company", options)]);
    expect(items).toEqual([["Sectors", "existing", "Industry"], ["Focus", "existing", "Focus"]]);
  });

  it("do the same on People, and on a list with nobody's firm", () => {
    const { items } = readList("Email,Title,Role,Focus,Sector\njo@example.com,Partner,Lead,Founders,Home\nsam@example.com,Principal,Scout,Science,Food", [], [field("Role", "text", "person"), field("Sector", "text", "person")]);
    expect(items).toEqual([
      ["Title", "new", "Title"],
      ["Role", "existing", "Role"],
      ["Focus", "new", "Focus"],
      ["Sector", "existing", "Sector"],
    ]);
  });

  it("share the brand's field when they agree, and have one each when they are lists of choices that differ", () => {
    expect(readList("Firm,Website,Fund HQ,Headquarters\nHarbour Row,harbourrow.test,Leeds,Leeds\nOak Lane,oaklane.test,York,York", [field("Headquarters")]).items).toEqual([["Headquarters, Fund HQ", "existing", "Headquarters"]]);
    const rows = [
      ["Home, Food", "Pets"],
      ["Food, Pets", "Home, Food"],
      ["Home, Pets", "Food, Home"],
      ["Home, Food", "Pets, Home"],
    ];
    const { items, firms } = readList(["Firm,Website,Focus,Sectors", ...rows.map(([a, b], i) => `Firm ${i},firm${i}.test,"${a}","${b}"`)].join("\n"), [field("Sectors", "multi_select", "company", ["Home", "Food", "Pets"])]);
    expect(items).toEqual([
      ["Focus", "new", "Focus"],
      ["Sectors", "existing", "Sectors"],
    ]);
    expect(firms[0]).toEqual({ Focus: "Home, Food", Sectors: "Pets" });
  });

  it("take the value of the column with the field's own name where two of one name differ, wherever it is in the list", () => {
    const owner = [field("Title", "text", "person")];
    const text = "Email,Titles,Title\na@example.com,Owner,Owner\nb@example.com,Champion,Buyer";
    const parsed = parseSheet(text, { wide: true });
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = planColumns(parsed.sheet, { person: owner, company: [] }, { check: true });
    const { rows } = readKeepRows(parsed.sheet, plan);
    expect(plan.items.map((i) => [i.headers, i.kind, i.fieldLabel])).toEqual([[["Title", "Titles"], "existing", "Title"]]);
    expect(rows.map((r) => Object.values(r.cells))).toEqual([["Owner"], ["Buyer"]]);
    expect(plan.items[0]!.conflicts).toBe(1);
  });

  it("share one when they mostly agree, when one fills the other's gaps, or when they have the same name", () => {
    const same = readList("Firm,Website,Stage,Stage of investment\nHarbour Row,harbourrow.test,Seed,Seed\nOak Lane,oaklane.test,,Seed\nFennel Street,fennelstreet.test,Pre-seed,");
    expect(same.items).toEqual([["Stage, Stage of investment", "new", "Stage"]]);
    expect(same.firms).toEqual([{ Stage: "Seed" }, { Stage: "Seed" }, { Stage: "Pre-seed" }]);
    const named = readList("Firm,Website,Sector,Sectors\nHarbour Row,harbourrow.test,Home,Health\nOak Lane,oaklane.test,Home,Food");
    expect(named.items).toEqual([["Sector, Sectors", "new", "Sector"]]);
    expect(named.plan.items[0]!.conflicts).toBe(2);
  });

  it("are two fields when a plural s means something else, or one is numbers beside the other's words", () => {
    const text = (a: string, b: string) => `Firm,Website,${a},${b}\nHarbour Row,harbourrow.test,£50k,12\nOak Lane,oaklane.test,£20k,40`;
    const said = (one: string, two: string) => [{ [one]: "£50k", [two]: "12" }, { [one]: "£20k", [two]: "40" }];
    for (const [a, b, one, two] of [
      ["Investment", "Investments", "Investment", "Investments (number)"],
      ["Exit", "Exits", "Exit", "Exits (number)"],
      ["Exits", "Exit", "Exits", "Exit (number)"],
      ["Notes", "Notes", "Notes", "Notes (number)"],
    ] as const) {
      const { items, firms, plan } = readList(text(a, b));
      expect(items).toEqual([[a, "new", one], [b, "new", two]]);
      expect(firms).toEqual(said(one, two));
      expect(plan.items.every((i) => !i.conflicts)).toBe(true);
      // And each finds its own again, or the brand's when it has one of that name.
      expect(readList(text(a, b), [field(one), field(two, "number")]).items).toEqual([[a, "existing", one], [b, "existing", two]]);
      const own = readList(text(a, b), [field(a)]);
      expect(own.items).toEqual([[a, "existing", a], [b, "new", two]]);
      expect(own.firms).toEqual(said(one, two));
    }
    // The count alone goes to the field an earlier list made for it.
    expect(oneColumn("Investments", ["12"], [field("Investment"), field("Investments (number)", "number")]).items).toEqual([["Investments", "existing", "Investments (number)"]]);
  });

  it("are two fields when a row says two things and they share few values, as a firm's Status and its contact's", () => {
    const text = (a: string, b: string, rows: string[]) => [`Firm,Website,${a},${b}`, ...rows.map((r, i) => `Firm ${i},firm${i}.test,${r}`)].join("\n");
    const few = ["Active,Emailed", "Closed,Replied", "Active,To contact"];
    const more = Array.from({ length: 10 }, (_, i) => few[i % 3]!);
    for (const [a, b, rows, two] of [
      ["Status", "Status", few, "Status (text)"],
      ["Type", "Types", more, "Types (select)"],
      // Also when one is a list of choices: a tracker's Stage is no round.
      ["Stage", "Stages", ["Contacted", "Research", "Passed", "Contacted"].map((v, i) => `${v},"${["Seed, Growth", "Growth", "Seed", "Scaling, Growth"][i]}"`), "Stages (multi select)"],
    ] as const) {
      const { items, firms, plan } = readList(text(a, b, [...rows]));
      expect(items).toEqual([[a, "new", a], [b, "new", two]]);
      expect(firms.every((f) => f[a] && f[two])).toBe(true);
      // And each finds its own again.
      const [one, other] = plan.items.map((i) => field(i.label, i.type, "company", i.options));
      expect(readList(text(a, b, [...rows]), [one!, other!]).items).toEqual([[a, "existing", a], [b, "existing", two]]);
    }
    // Where no row has both, one field takes them all.
    expect(readList(text("Notes", "Notes", ["Backs shops,", ",Met in May", ",Slow", ",Friend of Sam"]))).toMatchObject({ items: [["Notes, Notes", "new", "Notes"]], firms: [{ Notes: "Backs shops" }, { Notes: "Met in May" }, { Notes: "Slow" }, { Notes: "Friend of Sam" }] });
    // And where they share their values, a row that differs is counted.
    const shared = readList(text("Sector", "Sectors", ["Home,Home", "Food,Food", "Pets,Home"]));
    expect(shared.items).toEqual([["Sector, Sectors", "new", "Sector"]]);
    expect(shared.plan.items[0]!.conflicts).toBe(1);
    // Unless the brand has a field for each, as when only this week's rows are pasted.
    const week = ["Open,Emailed", "Closed,Replied"];
    expect(readList(text("Status", "Status", week)).items).toEqual([["Status, Status", "new", "Status"]]);
    expect(readList(text("Status", "Status", week), [field("Status"), field("Status (text)")]).items).toEqual([["Status", "existing", "Status"], ["Status", "existing", "Status (text)"]]);
    // Or a field an earlier list made for the second, with its type after the name, whichever took the first.
    const second = field("Status (text)");
    for (const rows of [["Open,Emailed"], week, few]) expect(readList(text("Status", "Status", [...rows]), [second]).items).toEqual([["Status", "new", "Status"], ["Status", "existing", "Status (text)"]]);
    expect(readList(text("Stage", "Stages", ["Contacted,Growth"]), [field("Stages (select)", "select", "company", ["Seed", "Growth"])]).items).toEqual([["Stage", "new", "Stage"], ["Stages", "existing", "Stages (select)"]]);
    const [one, two] = [["Status", "existing", "Status (text)"], ["Status", "existing", "Status (text) 2"]];
    expect(readList(text("Status", "Status", week), [second, field("Status (text) 2")]).items).toEqual([one, two]);
    // Not when a field has the very name, and the first went to the other as that one can't hold it.
    expect(readList(text("Status", "Status", few), [field("Status", "select", "company", ["Emailed", "Replied", "To contact"]), second]).items).toEqual([one, ["Status", "existing", "Status"]]);
    // Nor does either count when the two mostly agree and have one field between them, whichever comes first.
    const agree = ["Home,Home", "Food,Food", "Pets,Home"];
    expect(readList(text("Sectors", "Sector", agree), [field("Sector")]).items).toEqual([["Sector, Sectors", "existing", "Sector"]]);
    expect(readList(text("Sector", "Sectors", agree), [field("Sectors", "select", "company", ["Retail", "Trade"]), field("Sectors (text)")]).items).toEqual([["Sectors, Sector", "existing", "Sectors (text)"]]);
    // Nor on People, where a Stage of rounds has its type after its name for the board's sake.
    const rounds = (a: string, b: string) => readList(`Name,Email,${a},${b}\nJo Example,jo@example.com,Seed,Seed\nKim Sample,kim@example.com,Growth,Growth\nLee Tester,lee@example.com,Seed,Growth`, [], [field("Stage (text)", "text", "person")]).items;
    expect([rounds("Stages", "Stage"), rounds("Stage", "Stage")]).toEqual([[["Stages, Stage", "existing", "Stage (text)"]], [["Stage, Stage", "existing", "Stage (text)"]]]);
    expect(readList(text("Stage", "Stage", ["Contacted,Growth"]), [field("Stage (text)")]).items).toEqual([["Stage", "new", "Stage"], ["Stage", "existing", "Stage (text)"]]);
    // One Status is what that field was made of, as far as anyone can say.
    expect(readList("Firm,Website,Status\nHarbour Row,harbourrow.test,Open", [second]).items).toEqual([["Status", "existing", "Status (text)"]]);
    // The second has its type after its name also when the first goes to a field of yours.
    expect(readList(text("Industry", "Industry", ["Home,Shops", "Food,Drinks", "Pets,Vets"]), [field("Sector")]).items).toEqual([["Industry", "existing", "Sector"], ["Industry", "new", "Industry (text)"]]);
    const pick = (options: string[]) => [field("Status", "select", "company", options), field("Status (text)")];
    expect(readList(text("Status", "Status", week), pick(["Open", "Closed"])).items).toEqual([["Status", "existing", "Status"], ["Status", "existing", "Status (text)"]]);
    // But not where one of those can take neither: this list only ever filled the other.
    expect(readList(text("Status", "Status", week), pick(["Lead", "Lost"])).items).toEqual([["Status, Status", "existing", "Status (text)"]]);
    // Where the second only repeats the first, it is one all the same.
    expect(readList(text("Status", "Status", ["Open,Open", "Closed,"]), [field("Status"), field("Status (text)")]).items).toEqual([["Status, Status", "existing", "Status"]]);
  });

  it("are one, the first kept and the rest counted, when the second is about someone else", () => {
    for (const [header, rows, label] of [
      ["Contact Name,Title,Email,Contact Name,Title,Email", ["Jo Example,Partner,jo@example.com,Ann Placeholder,Analyst,ann@example.com", "Kim Sample,Principal,kim@example.com,Bo Specimen,Associate,bo@example.com", "Lee Tester,Founder,lee@example.com,Cy Fixture,Chief of staff,cy@example.com"], "Title"],
      ["Name,Role,Email,Assistant email,Role", ["Jo Example,Partner,jo@example.com,ann@example.com,PA", "Kim Sample,Principal,kim@example.com,bo@example.com,Secretary", "Lee Tester,Founder,lee@example.com,cy@example.com,Office lead"], "Role"],
      ["Contact Name,Notes,Email,Contact Name,Notes,Email", ["Jo Example,Warm,jo@example.com,Ann Placeholder,New,ann@example.com", "Kim Sample,Cold,kim@example.com,Bo Specimen,Left,bo@example.com", "Lee Tester,Met,lee@example.com,Cy Fixture,Away,cy@example.com"], "Notes"],
    ] as const) {
      const { plan } = readList([header, ...rows].join("\n"));
      expect(plan.items.filter((i) => i.label.startsWith(label)).map((i) => [i.label, i.headers.length, i.conflicts]), header).toEqual([[label, 2, 3]]);
    }
  });

  it("put their choices together when they have the same name and either is a list of them", () => {
    const rows = [["Home", "Food, Pets"], ["Food", "Home, Pets"], ["Pets", "Home"], ["Home", "Pets, Food"]];
    const text = (a: string, b: string, at: 0 | 1) => [`Firm,Website,${a},${b}`, ...rows.map((r, i) => `Firm ${i},firm${i}.test,"${r[at]}","${r[1 - at]}"`)].join("\n");
    for (const { items, firms, plan } of [readList(text("Sector", "Sectors", 0)), readList(text("Sector", "Sectors", 0), [field("Sector", "multi_select", "company", ["Home", "Food", "Pets"])])]) {
      expect(items).toEqual([["Sector, Sectors", plan.items[0]!.kind, "Sector"]]);
      expect(plan.items[0]).toMatchObject({ type: "multi_select", options: ["Home", "Food", "Pets"] });
      expect(plan.items[0]!.conflicts).toBeUndefined();
      expect(firms).toEqual([{ Sector: "Home, Food, Pets" }, { Sector: "Food, Home, Pets" }, { Sector: "Pets, Home" }, { Sector: "Home, Pets, Food" }]);
    }
    expect(readList(text("Sectors", "Sector", 1)).firms[0]).toEqual({ Sectors: "Food, Pets, Home" });
    // Also when no row's lists are the same, as it is their choices that are.
    const lists = readList('Firm,Website,Sector,Sectors\nA,a.test,Home,"Food, Pets"\nB,b.test,Food,"Home, Pets"\nC,c.test,Pets,"Home, Food"\nD,d.test,Home,"Pets, Food"');
    expect(lists.items).toEqual([["Sector, Sectors", "new", "Sector"]]);
    expect(lists.firms[2]).toEqual({ Sector: "Pets, Home, Food" });
    // So does a text field of the brand's own.
    expect(readList(text("Sector", "Sectors", 0), [field("Sector")]).firms[0]).toEqual({ Sector: "Home, Food, Pets" });
    // One that takes one choice is filled by the column with its name, as before.
    const one = readList(text("Sector", "Sectors", 0), [field("Sector", "select", "company", ["Home", "Food", "Pets"])]);
    expect(one.items).toEqual([["Sector, Sectors", "existing", "Sector"]]);
    expect(one.firms.map((f) => f.Sector)).toEqual(["Home", "Food", "Pets", "Home"]);
    expect(one.plan.items[0]!.conflicts).toBe(4);
    // When both are lists of choices, that one can't hold either, and the new field beside it takes them all.
    const both = readList('Firm,Website,Sector,Sectors\nA,a.test,"Home, Food",Pets\nB,b.test,"Food, Pets",Home\nC,c.test,"Pets, Home",Food\nD,d.test,"Home, Food","Pets, Home"', [field("Sector", "select", "company", ["Home", "Food", "Pets"])]);
    expect(both.items).toEqual([["Sector, Sectors", "ask", "Sector (multi select)"]]);
    expect(both.firms[0]).toEqual({ "Sector (multi select)": "Home, Food, Pets" });
  });
});
