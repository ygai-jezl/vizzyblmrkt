import { describe, expect, it } from "vitest";
import type { FieldType, FieldValue, RecordField, RecordFieldObject } from "@/lib/types/recordField";
import { chequeVerdict } from "./cheques";
import { verdictOf } from "./phrases";
import { factFields, factOf, investorSays, provesInvestor, type FactKey } from "./roles";

/**
 * Which of a brand's own fields say what an investor backs, and what one firm's values say through
 * them. Made-up firms only.
 */

let n = 0;
const field = (label: string, type: FieldType = "text", more: { options?: string[]; currency?: string; object?: RecordFieldObject; archivedAt?: string } = {}) =>
  ({
    key: `fld_${String((n += 1)).padStart(12, "0")}`,
    label,
    type,
    object: more.object ?? "company",
    ...(more.options ? { options: more.options.map((o, i) => ({ id: `opt_${String(i).padStart(8, "0")}`, label: o })) } : {}),
    ...(more.currency ? { currency: more.currency } : {}),
    archivedAt: more.archivedAt ?? null,
    archivedBy: null,
    replacedBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    createdBy: "u1",
  }) as RecordField;

/** What a firm says, from its fields and their values: a choice by its place among the options. */
function says(...cells: Array<[RecordField, FieldValue]>) {
  const pickedOf = (f: RecordField, v: FieldValue): FieldValue => (Array.isArray(v) ? v.map((label) => f.options!.find((o) => o.label === label)!.id) : v);
  return investorSays(factFields(cells.map(([f]) => f), "company"), Object.fromEntries(cells.map(([f, v]) => [f.key, pickedOf(f, v)])));
}

describe("factOf", () => {
  it.each<[FactKey, string[]]>([
    ["rounds", ["Invests at", "Invests at (multi select)", "Invests at 2", "Stage", "Stages", "Stage of investment", "Funding round", "Target stage", "Stage preference", "Rounds"]],
    ["sectors", ["Sector", "Sectors", "Industry", "Focus", "Target sector", "Sectors of interest", "Investment thesis", "Category"]],
    ["invests", ["Where it invests", "Countries of investment", "Geography", "Region focus", "Target countries", "Countries", "Locations", "Regions (text)", "Investor countries"]],
    ["based", ["Headquarters", "HQ", "HQ country", "HQ city", "Location", "Country", "City", "State", "Investor Country", "Based in"]],
    ["either", ["Invests in", "What they invest in", "Target market"]],
    ["smallest", ["Smallest cheque", "Min cheque", "Min cheque GBP", "Minimum investment", "Min check ($k)", "Check size (min)", "Ticket from"]],
    ["largest", ["Largest cheque", "Max check size (USD)", "Maximum investment", "Ticket max"]],
    ["size", ["Cheque size", "Check size (USD)", "Cheque £k", "Average check", "First check", "Investment range", "Sweet spot"]],
    ["fund", ["Fund size", "AUM", "Fund size ($M)", "Assets under management"]],
    ["kind", ["Type", "Investor type", "Type of investor"]],
  ])("reads %s from the names lists give it", (fact, names) => {
    expect(names.map((name) => [name, factOf(name)])).toEqual(names.map((name) => [name, fact]));
  });

  it("reads nothing from a name that says something else", () => {
    const names = ["Notes", "Founded", "Website", "Investments made", "Portfolio companies", "Description", "Team size", "Title", "Contact City", "Deal size", "Revenue", "Budget", "Size", "Company size", "Check in", "Leads rounds", "Next step", "Ships to"];
    expect(names.filter((name) => factOf(name))).toEqual([]);
  });
});

describe("factFields", () => {
  it("takes a brand's fields in use that can say it, in the list's order", () => {
    const [stage, sector] = [field("Stage", "multi_select", { options: ["Seed"] }), field("Sector")];
    const others = [field("Sector", "text", { archivedAt: "2026-12-02T00:00:00.000Z" }), field("Fund size", "link"), field("Founded", "date"), field("Stage", "text", { object: "person" })];
    expect(factFields([...others, stage, sector], "company")).toEqual([
      { fact: "rounds", field: stage },
      { fact: "sectors", field: sector },
    ]);
  });

  it("takes only where they are from a person's", () => {
    const [stage, sector, location, title] = ["Stage", "Sector", "Location", "Title"].map((l) => field(l, "text", { object: "person" }));
    expect(factFields([stage!, sector!, location!, title!], "person")).toEqual([{ fact: "based", field: location }]);
  });
});

describe("investorSays", () => {
  it("reads a home refill shop's investor from a pasted list", () => {
    const firm = says(
      [field("Type"), "Angel group"],
      [field("Invests at", "multi_select", { options: ["Pre-seed", "Seed", "Series A"] }), ["Pre-seed", "Seed"]],
      [field("Sector", "multi_select", { options: ["Home", "Food & drink", "Climate"] }), ["Home", "Climate"]],
      [field("Headquarters"), "Leeds, United Kingdom"],
      [field("Cheque size"), "£25k to £150k"],
    );
    expect([...firm.rounds.yes.keys()]).toEqual(["pre_seed", "seed"]);
    expect([...firm.sectors.yes]).toEqual([
      ["home", "Home"],
      ["climate", "Climate and energy"],
    ]);
    expect([...firm.based.yes.keys()]).toEqual(["GB"]);
    expect(firm).toMatchObject({ kind: "Angel group", where: "Leeds, United Kingdom", cheque: { min: 25_000, max: 150_000, currency: "GBP" }, fund: false });
  });

  it("shows a long value on one line, cut between two words", () => {
    const long = `A syndicate of ${"many ".repeat(6)}angels.\n Ask Jo Example`;
    expect(says([field("Type"), long], [field("Headquarters"), long])).toMatchObject({ kind: `A syndicate of ${"many ".repeat(6)}angels. Ask…`, where: `A syndicate of ${"many ".repeat(6)}angels. Ask…` });
  });

  it("puts two fields of one kind together, and leaves out what either leaves out", () => {
    const firm = says([field("Sector"), "Health, Pets"], [field("Focus"), "Dental; no pets"], [field("Countries"), "United Kingdom"], [field("Geography"), "Nordics"]);
    expect([...firm.sectors.yes.keys()]).toEqual(["health"]);
    expect([...firm.sectors.not]).toEqual(["pets"]);
    expect([...firm.invests.yes.keys()].sort()).toEqual(["DK", "FI", "GB", "IS", "NO", "SE"]);
  });

  it("reads a smallest and a largest cheque, a number by its heading and money by its currency", () => {
    expect(says([field("Min cheque ($k)", "number"), 25], [field("Max cheque ($k)", "number"), 500]).cheque).toEqual({ min: 25_000, max: 500_000, currency: "USD" });
    expect(says([field("Smallest cheque", "currency", { currency: "GBP" }), 2_500_000], [field("Largest cheque"), "£100k"]).cheque).toEqual({ min: 25_000, max: 100_000, currency: "GBP" });
    expect(says([field("Average check"), "varies"]).cheque).toBeNull();
  });

  it("reads no amount from choices an older paste cut in two", () => {
    const cut = (options: string[]) => says([field("First cheque", "multi_select", { options }), options]).cheque;
    expect(cut(["$1", "000", "000 to $5"])).toBeNull();
    expect(cut(["£25k", "£100k"])).toEqual({ min: 25_000, max: 100_000, currency: "GBP" });
    expect(cut(["£1,000,000"])).toEqual({ min: 1_000_000, max: 1_000_000, currency: "GBP" });
  });

  it("reads nothing from a dash, N/A or a cell that says it isn't known", () => {
    for (const none of ["-", "N/A", "TBC", "Unknown"]) {
      const firm = says([field("Stage"), none], [field("Sector"), none], [field("Invests in"), none], [field("HQ"), none], [field("Type"), none], [field("Fund size"), none]);
      expect(firm, none).toMatchObject({ kind: null, where: null, fund: false, cheque: null });
      expect([firm.rounds, firm.sectors, firm.invests, firm.based].map((s) => [s.yes.size, s.any, s.unread])).toEqual(Array(4).fill([0, null, []]));
    }
  });

  it("says a fund's size is there, whatever it is written as, and an empty one isn't", () => {
    expect(says([field("AUM"), "$40M"]).fund).toBe(true);
    expect(says([field("Fund size", "number"), 40]).fund).toBe(true);
    expect(says([field("Fund size"), ""]).fund).toBe(false);
  });

  it("shows a firm's city first, then its headquarters, its country and its region", () => {
    const [state, country, hq, city] = [field("State"), field("Country"), field("HQ"), field("City")];
    expect(says([state, "Yorkshire"], [country, "United Kingdom"], [hq, "Leeds, UK"], [city, "Leeds"]).where).toBe("Leeds");
    expect(says([state, "Yorkshire"], [country, "United Kingdom"], [hq, "Leeds, UK"]).where).toBe("Leeds, UK");
    expect(says([state, "Yorkshire"], [country, "United Kingdom"]).where).toBe("United Kingdom");
    expect(says([state, "Yorkshire"]).where).toBe("Yorkshire");
  });

  it("reads a state's letters as a state only under a state's heading", () => {
    expect([...says([field("HQ state"), "CA"]).based.yes.keys()]).toEqual(["US"]);
    expect([...says([field("Regions"), "CA"]).invests.yes.keys()]).toEqual(["US"]);
    expect([...says([field("HQ country"), "CA"]).based.yes.keys()]).toEqual(["CA"]);
  });

  describe("Invests in", () => {
    it("is sectors and places, each from its own words", () => {
      const firm = says([field("Invests in"), "Clinics, Dental, Austin, TX"]);
      expect([...firm.sectors.yes.keys()]).toEqual(["health"]);
      expect([...firm.invests.yes.keys()]).toEqual(["US"]);
      expect(verdictOf(firm.sectors, ["home"])).toBe("out");
      expect(verdictOf(firm.invests, ["GB"])).toBe("out");
    });

    it("rules nothing out by a word that is neither", () => {
      const firm = says([field("Invests in"), "Fintech, Bravery"]);
      expect(verdictOf(firm.sectors, ["money"])).toBe("fits");
      expect(verdictOf(firm.sectors, ["home"])).toBe("unknown");
    });
  });

  describe("a rounds field that holds more than rounds", () => {
    it("adds a fit for the sectors and places an older paste put there, and never rules a firm out by them", () => {
      const firm = says([field("Invests at"), "Seed, Fintech, Kenya"]);
      expect(verdictOf(firm.rounds, ["seed"])).toBe("fits");
      expect(verdictOf(firm.sectors, ["money"])).toBe("fits");
      expect(verdictOf(firm.sectors, ["home"])).toBe("unknown");
      expect(verdictOf(firm.invests, ["KE"])).toBe("fits");
      expect(verdictOf(firm.invests, ["GB"])).toBe("unknown");
    });

    it("says nothing about sectors with a stage of the brand's own", () => {
      const firm = says([field("Stage"), "Research"]);
      expect(verdictOf(firm.sectors, ["home"])).toBe("unknown");
      expect(verdictOf(firm.rounds, ["seed"])).toBe("unknown");
    });

    it("gives way to the firm's own sector", () => {
      const firm = says([field("Stage"), "Research"], [field("Sector"), "Home"]);
      expect([...firm.sectors.yes.keys()]).toEqual(["home"]);
      expect(verdictOf(firm.sectors, ["science"])).toBe("out");
    });
  });

  it("backs an idea when one field says so, and doesn't when the only word on it is sales", () => {
    expect(says([field("Stage"), "Prototype"], [field("Funding round"), "Early Revenue"]).rounds.idea).toBe("fits");
    expect(says([field("Funding round"), "Early Revenue"]).rounds.idea).toBe("out");
    expect(says([field("Funding round"), "Seed"]).rounds.idea).toBe("unknown");
  });

  it("reads nothing from numbers where words belong, an option that has gone or a firm with no values", () => {
    const sector = field("Sector", "multi_select", { options: ["Home"] });
    expect(investorSays(factFields([sector], "company"), { [sector.key]: ["opt_99999999"] }).sectors.yes.size).toBe(0);
    expect(says([field("Stage", "number"), 3]).rounds).toMatchObject({ any: null, unread: [] });
    const none = investorSays(factFields([sector], "company"), undefined);
    expect(none).toMatchObject({ cheque: null, fund: false, kind: null, where: null });
    expect(chequeVerdict(none.cheque, { amount: 250_000, currency: "GBP" })).toBe("unknown");
  });
});

describe("what proves a list is of investors, when nobody said it was", () => {
  const proof = (...cells: Array<[RecordField, FieldValue]>) => provesInvestor(factFields(cells.map(([f]) => f), "company"), Object.fromEntries(cells.map(([f, v]) => [f.key, v])));
  it.each<[string, string, boolean]>([
    // The money it manages or the cheques it writes: no customer's record says either.
    ["Fund size", "£40m", true],
    ["AUM", "$120M", true],
    ["Fund size", "Not said", false],
    ["Cheque size", "£25k to £150k", true],
    ["Check size ($)", "250k", true],
    ["Smallest cheque", "£25,000", true],
    // A number nobody gave a currency for, a sale, and a customer who pays by one.
    ["Cheque size", "25000", false],
    ["Ticket size", "£25,000", false],
    ["Check", "£250", false],
    ["Check total ($)", "$1,250", false],
    ["Check amount", "$1,250", false],
    // The rounds it backs: several, or any of them. One is as often a customer's own.
    ["Stage", "Pre-seed, Seed", true],
    ["Stage", "Any stage", true],
    ["Stage", "Any", false],
    ["Stage", "Seed", false],
    ["Invests at", "Series A", false],
    ["Stage", "N/A", false],
    // Words a sales pipeline or a business has too.
    ["Stage", "Idea, Prototype", false],
    ["Stage", "Won", false],
    ["Sector", "Fintech, Health", false],
    ["Country", "United Kingdom", false],
    // Names only Find investors reads, never the paste: a brand can call a field of its own that.
    ["Minimum investment", "£25,000", false],
    ["Funding round", "Seed, Series A", false],
  ])("%s: %s is %s", (label, value, expected) => {
    expect(proof([field(label), value])).toBe(expected);
  });

  it("takes any of what a firm says, and nothing from an empty one", () => {
    expect(proof([field("Stage"), "Seed"], [field("Fund size"), "£40m"])).toBe(true);
    expect(proof([field("Stage"), "Seed"], [field("Invests at"), "Seed, Series A"])).toBe(true);
    expect(proof([field("Invests at"), "Seed, Series A"], [field("Stage"), "Seed"])).toBe(true);
    expect(proof([field("Stage"), ""])).toBe(false);
    expect(provesInvestor(factFields([field("Fund size")], "company"), undefined)).toBe(false);
  });

  it("reads an amount kept as money, and never a round from a number", () => {
    expect(proof([field("Cheque size", "currency", { currency: "GBP" }), 2_500_000])).toBe(true);
    expect(proof([field("Stage", "number"), 2])).toBe(false);
  });
});
