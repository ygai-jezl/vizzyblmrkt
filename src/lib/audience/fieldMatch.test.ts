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
    expect(lookalikePairs([field("Start date", "date"), field("End date", "date"), field("Company size", "number"), field("Fund size", "number")])).toEqual([]);
  });

  it("finds the field in use with the same name", async () => {
    const { sameNameField } = await import("./fieldMatch");
    const s = field("Sectors", "multi_select", "company", { options: opts("A") });
    expect(sameNameField("sector", [s])).toBe(s);
    expect(sameNameField("Sector focus", [s])).toBeNull();
    expect(sameNameField("Sectors", [{ ...s, archivedAt: "2026-12-02T00:00:00.000Z" }])).toBeNull();
  });
});
