import { describe, expect, it } from "vitest";
import type { FieldType, RecordField, RecordFieldObject } from "@/lib/types/recordField";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  addFieldWarning,
  contentWords,
  editDistance,
  lookalikePairs,
  matchField,
  matchOption,
  matchReasonWords,
  MATCH_WORDS,
  meaningOf,
  nameKey,
  optionKey,
  optionOverlap,
  SYNONYMS,
  typeFits,
} from "./fieldMatch";

let n = 0;
function field(label: string, type: FieldType = "text", object: RecordFieldObject = "company", extra: Partial<RecordField> = {}): RecordField {
  n += 1;
  const key = `fld_${String(n).padStart(12, "0")}`;
  const options = extra.options ?? (["select", "multi_select", "status"].includes(type) ? [] : undefined);
  return {
    key,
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
const opts = (...labels: string[]) => labels.map((label, i) => ({ id: `opt_${String(i).padStart(8, "0")}`, label }));

describe("names", () => {
  it("compares names ignoring case, spaces, accents and a plural", () => {
    expect(nameKey("Sectors")).toBe("sector");
    expect(nameKey("Cities")).toBe("city");
    expect(nameKey("Fund HQ")).toBe("fundhq");
    expect(nameKey("Café")).toBe("cafe");
    expect(nameKey("Status")).toBe("statu");
    expect(nameKey("Address")).toBe("address");
  });

  it("keeps only the words that say what a field holds", () => {
    expect(contentWords("Total Number of Investments")).toEqual(["investment"]);
    expect(contentWords("Fund HQ")).toEqual(["hq"]);
    expect(contentWords("Company Linkedin URL")).toEqual(["linkedin"]);
    expect(contentWords("Investor's Country")).toEqual(["country"]);
  });

  it("knows names that mean the same thing", () => {
    expect(meaningOf("Fund HQ")).toBe(meaningOf("Headquarters"));
    expect(meaningOf("HQ city")).toBe(meaningOf("Based in"));
    expect(meaningOf("Industries")).toBe(meaningOf("Sectors"));
    expect(meaningOf("Job Title")).toBe(meaningOf("Role"));
    expect(meaningOf("Stages")).toBe(meaningOf("Invests at"));
    expect(meaningOf("Total Number of Investments")).toBe(meaningOf("Portfolio size"));
    expect(meaningOf("Notes")).toBeNull();
  });

  it("knows how lists write where a firm invests, the rounds it backs and its cheques", () => {
    const same = (...names: string[]) => expect(new Set(names.map((n) => meaningOf(n))).size, names.join(", ")).toBe(1);
    same("Geography", "Geographies", "Geographic focus", "Countries of investment", "Investment region", "Where they invest");
    same("Invests at", "Stage of investment", "Stages they invest in", "Funding stages", "Round focus");
    same("Smallest cheque", "Min check size", "Check size (min)", "First cheque minimum", "Minimum ticket size", "Min. cheque");
    same("Largest cheque", "Maximum check size", "Ticket size max", "First check size maximum", "Biggest cheque");
    same("Cheque size", "Cheque range", "Average cheque", "Typical ticket size");
    // A firm's first cheque isn't surely its usual one: asked, never filled.
    for (const [a, b] of [["First cheque", "Cheque size"], ["Initial cheque", "Check size"], ["Ticket size", "First cheque size"]] as const) {
      expect(matchField({ label: a }, [field(b)]), a).toMatchObject({ kind: "close", reason: "synonym", word: "a cheque size" });
    }
    expect(matchField({ label: "First cheque" }, [field("Smallest cheque")])).toMatchObject({ kind: "close", reason: "shared_word" });
    same("First cheque", "Initial check size");
    same("Investments made", "Total investments to date", "Deals to date");
    // But a Deal date is when it was, an investment to date is how much, and Jobs to date are no Job title.
    for (const h of ["Deal date", "Investment date", "Total investment to date", "Jobs to date", "Rounds to date"]) expect([h, meaningOf(h)]).toEqual([h, null]);
    same("Notable investments", "Example portfolio companies");
    const five = ["Geography", "Invests at", "Smallest cheque", "Largest cheque", "Cheque size"].map((n) => meaningOf(n));
    expect(new Set(five).size).toBe(5);
    expect(five).not.toContain(null);
    // "Invests in" could be sectors or places, never the rounds of "Invests at".
    expect(meaningOf("Invests in")).not.toBeNull();
    for (const h of ["Invests at", "Geography", "Sectors"]) expect(meaningOf("Invests in")).not.toBe(meaningOf(h));
    // A place that isn't where a firm invests, and a least that isn't a cheque.
    for (const h of ["Country", "Region", "City"]) expect(meaningOf(h)).not.toBe(meaningOf("Geography"));
    expect(meaningOf("Minimum order")).toBeNull();
    expect(meaningOf("Target")).toBeNull();
  });

  it("leaves other businesses' names alone: a hotel's check-in, a restaurant's average check, a franchise's minimum investment", () => {
    for (const h of ["Check in", "Check-in", "First check-in", "Check in date", "Checked out", "Check-ins", "Average check", "Average ticket", "Minimum investment", "Investment range", "Funding round", "Target region", "Preferred country"]) expect(meaningOf(h), h).toBeNull();
    // So none of them fills, or is asked against, a field about cheques, places or rounds.
    for (const [name, has] of [["First check-in", "Cheque size"], ["Average ticket", "Tickets"], ["Minimum investment", "Smallest cheque"], ["Preferred country", "Where it invests"]] as const) {
      expect(["same", "meaning"], name).not.toContain(matchField({ label: name }, [field(has)]).kind);
    }
  });

  it("knows a count of places isn't one: Number of locations, and never a country, by its values or its word", () => {
    for (const name of ["Number of locations", "No. of locations", "Total locations", "Location count"]) expect(meaningOf(name), name).toBeNull();
    expect(meaningOf("Number of investments")).toBe(meaningOf("Portfolio size"));
    expect(meaningOf("Office location")).toBe(meaningOf("HQ"));
  });

  it("knows each name a pasted list gave a new field until December 2026", () => {
    const MADE = [["HQ", "Headquarters"], ["Based in", "Location"], ["Stages", "Invests at"], ["Deals", "Investments made"], ["Portfolio companies", "Recent investments"], ["LinkedIn", "LinkedIn page"], ["Twitter", "X account"], ["Role", "Title"], ["Ticket", "Cheque size"], ["AUM", "Fund size"]];
    for (const [header, made] of MADE) expect(matchField({ label: header! }, [field(made!)]).kind, header).toBe("meaning");
  });

  it("measures letters apart", () => {
    expect(editDistance("sector", "sectro")).toBe(2);
    expect(editDistance("industry", "industy")).toBe(1);
    expect(editDistance("abc", "abcdefgh", 2)).toBe(3);
  });
});

describe("matchField: the ladder", () => {
  it("1. same name, plural and case ignored", () => {
    const sectors = field("Sectors", "text");
    expect(matchField({ label: "Sector" }, [sectors])).toMatchObject({ kind: "same", field: sectors, reason: "same_name" });
    expect(matchField({ label: "sectors" }, [sectors]).kind).toBe("same");
  });

  it("2. same meaning by a synonym: Fund HQ uses Headquarters, and HQ city", () => {
    const hq = field("Headquarters");
    expect(matchField({ label: "Fund HQ", type: "text" }, [hq])).toMatchObject({ kind: "meaning", field: hq, reason: "synonym" });
    const hqCity = field("HQ city");
    expect(matchField({ label: "Fund HQ", type: "text" }, [hqCity])).toMatchObject({ kind: "meaning", field: hqCity });
  });

  it("2. same meaning by values: most Industries values are Sectors options", () => {
    const sectors = field("Sectors", "multi_select", "company", { options: opts("Fintech", "Health", "Climate", "SaaS") });
    const m = matchField({ label: "Industries", type: "multi_select", values: ["FinTech", "health", "Climate", "Robotics"] }, [sectors]);
    expect(m).toMatchObject({ kind: "meaning", field: sectors, reason: "options", overlap: { matched: 3, of: 4 } });
  });

  it("3. close: a shared word, a typo, or some values in common", () => {
    const made = field("Investments made", "number");
    expect(matchField({ label: "Recent investments", type: "text" }, [made])).toMatchObject({ kind: "close", reason: "shared_word" });
    const sector = field("Sector focus");
    expect(matchField({ label: "Sectr focus" }, [sector])).toMatchObject({ kind: "close" });
    const tags = field("Tags", "multi_select", "company", { options: opts("A", "B", "C", "D", "E") });
    expect(matchField({ label: "Labels", type: "multi_select", values: ["A", "B", "X", "Y", "Z"] }, [tags])).toMatchObject({ kind: "close", reason: "some_options" });
  });

  it("3. close: a synonym of a type that can't hold it is asked, not used", () => {
    const hq = field("Headquarters", "number");
    expect(matchField({ label: "Fund HQ", type: "text" }, [hq])).toMatchObject({ kind: "close", reason: "synonym" });
  });

  it("3. close: a synonym whose values aren't the field's options is asked", () => {
    const stage = field("Funding stage", "select", "company", { options: opts("Lead", "Customer", "Churned") });
    expect(matchField({ label: "Stages", type: "multi_select", values: ["Seed", "Series A", "Pre-seed"] }, [stage])).toMatchObject({ kind: "close", reason: "synonym" });
  });

  it("never close: two names known to mean two things, whatever words or letters they share", () => {
    for (const [a, b] of [["Stage focus", "Sector focus"], ["Smallest cheque", "Largest cheque"], ["Cheque size", "Max cheque"], ["Stage of investment", "Countries of investment"], ["State", "Stage"], ["State", "Status"], ["Country", "County"], ["Location", "Location focus"], ["Invests in", "Invests at"]] as const) {
      expect(matchField({ label: a }, [field(b)]).kind, `${a} and ${b}`).toBe("none");
      expect(matchField({ label: b }, [field(a)]).kind, `${b} and ${a}`).toBe("none");
      expect(lookalikePairs([field(a), field(b)]), `${a} and ${b}`).toEqual([]);
    }
  });

  it("never the same by their values alone when both are amounts, or both are places", () => {
    const amounts = ["£25k", "£50k", "£100k"];
    const smallest = field("Smallest cheque", "select", "company", { options: opts(...amounts) });
    expect(matchField({ label: "Max check size", values: amounts }, [smallest])).toMatchObject({ kind: "none", field: null });
    expect(matchField({ label: "Min check size", values: amounts }, [smallest])).toMatchObject({ kind: "meaning", field: smallest });
    // A name nobody knows is still matched by them.
    expect(matchField({ label: "Amounts", values: amounts }, [smallest])).toMatchObject({ kind: "meaning", reason: "options" });
    const places = field("Based in", "select", "company", { options: opts("Spain", "France", "Kenya") });
    expect(matchField({ label: "Geographic focus", values: ["Spain", "France", "Kenya"] }, [places])).toMatchObject({ kind: "none", field: null });
    // And so are two that can be one fact: a Country whose values are the regions it covers.
    for (const [label, has] of [["Country", "Region"], ["City", "Region"], ["Country", "Based in"], ["Region", "Based in"], ["City", "Based in"]] as const) {
      const one = field(has, "select", "company", { options: opts("Spain", "France", "Kenya") });
      expect(matchField({ label, values: ["Spain", "France", "Kenya"] }, [one]), `${label} and ${has}`).toMatchObject({ kind: "meaning", reason: "options" });
    }
  });

  it("the same by their values when a name has another meaning here: a Site is a place, and a Role a kind", () => {
    const shown = (...labels: string[]) => ({ options: opts(...labels) });
    for (const [label, has, values] of [
      ["Site", "Location", ["Leeds", "York", "Bath"]],
      ["Round", "Region", ["North", "South", "East"]],
      ["Role", "Category", ["Stockist", "Maker", "Buyer"]],
    ] as const) {
      expect(matchField({ label, values: [...values] }, [field(has, "select", "company", shown(...values))]), label).toMatchObject({ kind: "meaning", reason: "options" });
      expect(matchField({ label, values: [...values, "Other one", "Other two"] }, [field(has, "select", "company", shown(values[0], values[1]))]), label).toMatchObject({ kind: "close", reason: "some_options" });
      // With nothing to go by but the names, they are two.
      expect(matchField({ label }, [field(has)]), label).toMatchObject({ kind: "none", field: null });
    }
  });

  it("still close: two that can be one fact given two ways, and any name nobody knows", () => {
    for (const [a, b] of [["Investment size", "Investments"], ["HQ city", "City"], ["Country focus", "Country"], ["Investment region", "Region"], ["Invests in", "Where it invests"], ["Cheque notes", "Cheque size"], ["Sector notes", "Sector focus"]] as const) {
      expect(matchField({ label: a }, [field(b)]), `${a} and ${b}`).toMatchObject({ kind: "close", reason: "shared_word" });
      expect(matchField({ label: b }, [field(a)]), `${b} and ${a}`).toMatchObject({ kind: "close", reason: "shared_word" });
    }
    expect(matchField({ label: "Stagee" }, [field("Stage")])).toMatchObject({ kind: "close", reason: "typo" });
    // Two counts of them are asked about, and so are two of their names. A Portfolio of names is its investments, and one of how many isn't.
    for (const [a, b] of [["Portfolio companies", "Number of investments"], ["# Portfolio companies", "Portfolio size"]] as const) {
      for (const [x, y] of [[a, b], [b, a]] as const) expect(matchField({ label: x, type: "number" }, [field(y, "number")]), x).toMatchObject({ kind: "close", reason: "synonym" });
    }
    expect(matchField({ label: "Portfolio", type: "text" }, [field("Recent investments")])).toMatchObject({ kind: "close", reason: "synonym", word: "its investments" });
    expect(matchField({ label: "Portfolio", type: "text" }, [field("Portfolio companies")])).toMatchObject({ kind: "close", reason: "synonym" });
    expect(matchField({ label: "Portfolio", type: "number" }, [field("Recent investments")]).kind).toBe("none");
    // Notable ones needn't be its latest, so either is asked about the other, and never filled.
    for (const [a, b] of [["Notable investments", "Portfolio companies"], ["Selected investments", "Recent investments"], ["Key portfolio companies", "Portfolio"]] as const) {
      for (const [label, yours] of [[a, b], [b, a]] as const) expect(matchField({ label, type: "text" }, [field(yours)]), label).toMatchObject({ kind: "close" });
    }
    expect(matchField({ label: "Number of investments", type: "number" }, [field("Notable investments")]).kind).toBe("close");
    for (const many of ["Portfolio size", "Number of investments", "# of investments", "Total investments", "Investments made"]) {
      // Though written in words: 20+.
      expect(matchField({ label: many, type: "text" }, [field("Recent deals")]).kind, many).toBe("none");
      expect(matchField({ label: "Recent deals", type: "text" }, [field(many)]).kind, many).toBe("none");
    }
    expect(matchField({ label: "Portfolio", type: "text" }, [field("Cheque")]).kind).toBe("none");
    expect(matchField({ label: "Recent investments", type: "text" }, [field("Portfolio size", "number")]).kind).toBe("none");
  });

  it("4. none: nothing alike", () => {
    expect(matchField({ label: "Recent Investments" }, [field("Sectors"), field("Headquarters")]).kind).toBe("none");
    expect(matchField({ label: "" }, [field("Sectors")]).kind).toBe("none");
  });

  it("Total Number of Investments uses Portfolio size by meaning", () => {
    const ps = field("Portfolio size", "number");
    expect(matchField({ label: "Total Number of Investments", type: "number" }, [ps])).toMatchObject({ kind: "meaning", field: ps });
  });

  it("the best match wins: same beats meaning beats close", () => {
    const close = field("Sector notes");
    const meaning = field("Industry");
    const same = field("Sector");
    expect(matchField({ label: "Sectors" }, [close, meaning, same]).field).toBe(same);
    expect(matchField({ label: "Sectors" }, [close, meaning]).field).toBe(meaning);
  });

  it("never matches archived fields, or email, phone and team member fields", () => {
    const archived = field("Sectors", "text", "company", { archivedAt: "2026-12-02T00:00:00.000Z" });
    expect(matchField({ label: "Sectors" }, [archived]).kind).toBe("none");
    expect(matchField({ label: "Work email" }, [field("Work email", "email", "person")]).kind).toBe("none");
  });

  it("skips fields another column took", () => {
    const a = field("Sectors");
    expect(matchField({ label: "Sectors" }, [a], { exclude: new Set([a.key]) }).kind).toBe("none");
  });
});

describe("matchField: the board's own fields", () => {
  const stage = field("Stage", "status", "person", { preset: "raise.stage", options: opts("Research", "Contacted", "Replied", "Passed") });

  it("matches a board field only by its exact label", () => {
    expect(matchField({ label: "Stage" }, [stage]).kind).toBe("same");
    expect(matchField({ label: "Stages" }, [stage]).kind).toBe("none");
    expect(matchField({ label: "Invests at" }, [stage]).kind).toBe("none");
    expect(matchField({ label: "Stag" }, [stage]).kind).toBe("none");
  });

  it("never by meaning or values: the kit's Stages never fills the board's Stage", () => {
    expect(matchField({ label: "Funding stage", values: ["Seed", "Series A", "Pre-seed"] }, [stage]).kind).toBe("none");
  });

  it("an exact label whose values aren't its options is only close", () => {
    expect(matchField({ label: "Stage", values: ["Seed", "Series A", "Pre-seed"] }, [stage])).toMatchObject({ kind: "close", reason: "same_name_other_options" });
  });

  it("a company's own Stage with other values is asked, not filled", () => {
    const own = field("Stage", "select", "company", { options: opts("Lead", "Customer", "Churned") });
    expect(matchField({ label: "Stages", values: ["Seed", "Series A", "Pre-seed"] }, [own])).toMatchObject({ kind: "close", reason: "same_name_other_options" });
  });
});

describe("options", () => {
  it("matches variants of one option", () => {
    const o = opts("Fintech", "Pre-seed", "Series A", "AI", "Health & Wellness");
    expect(matchOption("FinTech", o)?.label).toBe("Fintech");
    expect(matchOption("pre seed", o)?.label).toBe("Pre-seed");
    expect(matchOption("PreSeed", o)?.label).toBe("Pre-seed");
    expect(matchOption("series-a", o)?.label).toBe("Series A");
    expect(matchOption("Artificial Intelligence", o)?.label).toBe("AI");
    expect(matchOption("Health and wellness", o)?.label).toBe("Health & Wellness");
    expect(matchOption("Robotics", o)).toBeNull();
    expect(optionKey("Pre-Seed Round")).toBe("preseed");
  });

  it("never matches an archived option", () => {
    expect(matchOption("Fintech", [{ id: "opt_00000001", label: "Fintech", archivedAt: "2026-12-01T00:00:00.000Z" }])).toBeNull();
  });

  it("counts distinct values once", () => {
    const f = field("Sectors", "multi_select", "company", { options: opts("Fintech", "Health") });
    expect(optionOverlap(["Fintech", "fintech", "FinTech", "Robotics"], f)).toEqual({ matched: 1, of: 2 });
  });
});

describe("types", () => {
  it("text holds anything; a number never holds a link", () => {
    expect(typeFits("link", "text")).toBe(true);
    expect(typeFits("link", "number")).toBe(false);
    expect(typeFits("multi_select", "select")).toBe(true);
    expect(typeFits("number", "currency")).toBe(true);
    expect(typeFits("text", "email")).toBe(false);
  });
});

describe("lookalikePairs", () => {
  it("lists twins a brand already has, on one list, never board fields", () => {
    const a = field("Headquarters", "text", "company");
    const b = field("HQ city", "text", "company");
    const c = field("Sectors", "text", "company");
    const d = field("Sectors", "text", "person");
    const e = field("Stage", "status", "company", { preset: "raise.stage", options: opts("Research") });
    const f = field("Stages", "text", "company");
    const pairs = lookalikePairs([a, b, c, d, e, f]);
    expect(pairs.map((p) => [p.a.label, p.b.label, p.kind])).toEqual([["Headquarters", "HQ city", "meaning"]]);
  });

  it("matches two option fields by their options", () => {
    const a = field("Sectors", "multi_select", "company", { options: opts("Fintech", "Health", "Climate") });
    const b = field("Industries", "multi_select", "company", { options: opts("Fintech", "Health", "Climate", "Robotics") });
    expect(lookalikePairs([a, b])[0]).toMatchObject({ kind: "meaning" });
  });
});

describe("words", () => {
  it("says why, in house style", () => {
    expect(matchReasonWords({ reason: "synonym", word: "where it is based" }, "Fund HQ", "HQ city")).toBe("Fund HQ and HQ city both name where it is based.");
    expect(matchReasonWords({ reason: "options", overlap: { matched: 14, of: 18 } }, "Industries", "Sectors")).toBe("14 of 18 values are already options of Sectors.");
    expect(matchReasonWords({ reason: "vizzy" }, "Total Number of Investments", "Portfolio size")).toBe("Vizzy thinks Total Number of Investments may mean the same as Portfolio size.");
    expect(addFieldWarning({ label: "HQ city", object: "company" })).toBe("You have HQ city on Companies, which looks like the same thing.");
    const all = [
      ...["same_name", "same_name_other_options", "synonym", "options", "some_options", "shared_word", "typo", "vizzy"].map((r) =>
        matchReasonWords({ reason: r as never, word: "x", overlap: { matched: 1, of: 2 } }, "A", "B"),
      ),
      addFieldWarning({ label: "B", object: "person" }),
      MATCH_WORDS.keepExisting("B"),
      MATCH_WORDS.createAnyway("A"),
      MATCH_WORDS.lookalikesTitle,
      MATCH_WORDS.lookalikesLead,
      MATCH_WORDS.lookalikesNone,
      MATCH_WORDS.sameNameHint,
    ];
    for (const { meaning } of SYNONYMS) all.push(matchReasonWords({ reason: "synonym", word: meaning }, "A", "B"));
    expect(all).toContain("A and B both name the places it covers.");
    for (const s of all) expect([...dashesIn(s), ...aiTellsIn(s)]).toEqual([]);
  });
});

describe("review fixes", () => {
  it("B1: company size, fund size and a bare Size stay apart", () => {
    expect(meaningOf("Fund size")).toBe(meaningOf("AUM"));
    expect(meaningOf("Company Size")).toBe(meaningOf("Employees"));
    expect(meaningOf("Company Size")).not.toBe(meaningOf("Fund size"));
    expect(meaningOf("Size")).toBeNull();
    expect(meaningOf("Size of fund")).toBe(meaningOf("Fund size"));
    expect(matchField({ label: "Company Size" }, [field("Fund size", "number")]).kind).not.toBe("meaning");
    expect(matchField({ label: "AUM" }, [field("Company size", "number")]).kind).toBe("none");
    // The record's own word is dropped only when the name means nothing with it.
    expect(meaningOf("Fund HQ")).toBe(meaningOf("Headquarters"));
  });

  it("a city is not where a firm is based, and a People City never takes Location", () => {
    expect(meaningOf("City")).not.toBe(meaningOf("Location"));
    expect(matchField({ label: "Location", type: "text" }, [field("City", "text", "person")]).kind).toBe("none");
    expect(matchField({ label: "Fund HQ", type: "text" }, [field("HQ city")]).kind).toBe("meaning");
  });

  it("names that share only a general word are not close", () => {
    expect(matchField({ label: "Start date" }, [field("End date", "date")]).kind).toBe("none");
    expect(matchField({ label: "First name" }, [field("Last name")]).kind).toBe("none");
    // Typical and average aren't: they say more.
    for (const [a, b] of [["Average order value", "Average spend"], ["Average check size", "Average cheque"]] as const) for (const [x, y] of [[a, b], [b, a]] as const) expect(matchField({ label: x }, [field(y)]).kind, x).toBe("close");
    expect(lookalikePairs([field("Start date", "date"), field("End date", "date"), field("Company size", "number"), field("Fund size", "number")])).toEqual([]);
  });

  it("a date under investments is when the firm last made one, and is asked about one in words that means the same", () => {
    const close = (label: string, type: FieldType, has: string, its: FieldType) => matchField({ label, type }, [field(has, its)]);
    for (const has of ["Recent investment", "Last investment", "Last investment date"]) expect(close("Latest investment", "date", has, "date"), has).toMatchObject({ kind: "meaning", reason: "synonym" });
    // Dates with a None yet among them make a field of words.
    for (const [type, its] of [["date", "text"], ["text", "date"]] as const) expect(close("Recent investment", type, "Latest investment", its), type).toMatchObject({ kind: "close", reason: "synonym" });
    for (const last of ["Last investment", "Last investment date"]) {
      expect(close(last, "date", "Latest investment", "text"), last).toMatchObject({ kind: "close", reason: "synonym" });
      expect(close("Latest investment", "text", last, "date"), last).toMatchObject({ kind: "close", reason: "synonym" });
    }
    // Recent investments in words are their names, not when the last one was.
    for (const last of ["Last investment", "Last investment date"]) expect(close(last, "date", "Recent investments", "text").reason, last).not.toBe("synonym");
    expect(close("Last investment committee", "date", "Last investment date", "date")).toMatchObject({ kind: "close", reason: "shared_word" });
    // Not what it invested in, when the names have no word in common, nor what it looks for.
    for (const has of ["Portfolio companies", "Investment focus", "Number of investments"]) expect(close("Latest investment", "date", has, has.startsWith("Number") ? "number" : "text").kind, has).toBe("none");
  });

  it("finds the field in use with the same name", async () => {
    const { sameNameField } = await import("./fieldMatch");
    const s = field("Sectors", "multi_select", "company", { options: opts("A") });
    expect(sameNameField("sector", [s])).toBe(s);
    expect(sameNameField("Sector focus", [s])).toBeNull();
    expect(sameNameField("Sectors", [{ ...s, archivedAt: "2026-12-02T00:00:00.000Z" }])).toBeNull();
  });
});
