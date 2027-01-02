import { describe, expect, it } from "vitest";
import { meaningOf } from "@/lib/audience/fieldMatch";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import type { FieldValues, RecordField } from "@/lib/types/recordField";
import { judge } from "./judge";
import { factFields, investorSays } from "./roles";

/** A home refill business raising its first money, as on the plan. Made up. */
const REFILLS: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };

/** One firm's list, by its headings, as the words the panel shows: "fits: Pre-seed". */
function on(row: Record<string, string>, brief: RaiseBriefAnswers = REFILLS) {
  const fields = Object.keys(row).map((label, i) => ({ id: `fld_${i}`, key: `f_${i}`, label, type: "text", object: "company", archived: false }) as unknown as RecordField);
  const values = Object.fromEntries(Object.values(row).map((v, i) => [`f_${i}`, v])) as FieldValues;
  const checks = judge(investorSays(factFields(fields, "company"), values), brief);
  return Object.fromEntries(Object.entries(checks).map(([k, c]) => [k, c.says === null ? c.verdict : `${c.verdict}: ${c.says}`]));
}

describe("one firm beside what a brand is raising", () => {
  it("shows the founder's words where the list has them, and the list's own where it says it another way", () => {
    expect(on({ Stage: "Pre-seed, Seed", Sector: "Home, Pets", "Invests in": "UK", "Cheque size": "£25k to £150k" })).toEqual({
      round: "fits: Pre-seed",
      sector: "fits: Home",
      country: "fits: United Kingdom",
      cheque: "fits: £25,000 to £150,000",
      idea: "unknown",
    });
    expect(on({ Stage: "Idea or prototype", Sector: "Consumer", Geography: "Europe" })).toMatchObject({ round: "fits: Idea or prototype", sector: "fits: Consumer", country: "fits: Europe", idea: "fits: Backs ideas" });
    expect(on({ Stage: "Stage agnostic", Sector: "Sector agnostic", Geography: "Global" })).toMatchObject({ round: "fits: Any round", sector: "fits: Any sector", country: "fits: Anywhere" });
  });

  it("says what a firm backs instead when its list rules the business out", () => {
    expect(on({ Stage: "Series A, Series B", Sector: "Fintech, Cybersecurity", Geography: "United States, Canada", "Cheque size": "£1m to £5m" })).toEqual({
      round: "out: Series A, Series B",
      sector: "out: Money and finance, Security",
      country: "out: United States, Canada",
      cheque: "out: £1,000,000 to £5,000,000",
      idea: "unknown",
    });
    expect(on({ Sector: "Any sector except home" })).toMatchObject({ sector: "out: Not Home" });
    expect(on({ Sector: "Anything except homeware and pets" }, { ...REFILLS, sectors: ["home", "pets"] })).toMatchObject({ sector: "out: Not Home or Pets" });
    expect(on({ Stage: "Post revenue" })).toMatchObject({ round: "out: Post revenue", idea: "out: Wants sales first" });
  });

  it("shows no more than three of a long list, and says how many more", () => {
    expect(on({ Sector: "Fintech, Cybersecurity, Travel, Property, Farming" }).sector).toBe("out: Money and finance, Security, Travel and 2 more");
    // Cut between two words, so nobody is named in part.
    expect(on({ Sector: `Femcare for ${"very ".repeat(8)}small teams, ask Jo Example` }).sector).toBe(`unknown: Says Femcare for ${"very ".repeat(8)}small…`);
  });

  it("calls what it can't read not known, and shows the list's words for it", () => {
    expect(on({})).toEqual({ round: "unknown", sector: "unknown", country: "unknown", cheque: "unknown", idea: "unknown" });
    expect(on({ Sector: "Health, Femcare" }).sector).toBe("unknown: Says Health, Femcare");
    expect(on({ "Cheque size": "$1M" }).cheque).toBe("unknown: $1,000,000");
    expect(on({ "Cheque size": "25k to 150k" }).cheque).toBe("unknown: 25,000 to 150,000");
  });

  it("takes being based there as a fit only when the list doesn't say where it invests, and being based abroad as nothing", () => {
    expect(on({ City: "Leeds" }).country).toBe("fits: United Kingdom");
    expect(on({ "HQ country": "Germany" }).country).toBe("unknown: Based in Germany");
    expect(on({ "HQ country": "Netherlands" }).country).toBe("unknown: Based in the Netherlands");
    expect(on({ "HQ country": "USA", Geography: "Global" }).country).toBe("fits: Anywhere");
    expect(on({ City: "London", Geography: "US only" }).country).toBe("out: United States");
  });

  it("asks whether a firm backs ideas only of a business that is still one", () => {
    expect(on({ Stage: "Early revenue" }, { ...REFILLS, round: "seed", stage: "running" })).toEqual({ round: "fits: Early revenue", sector: "unknown", country: "unknown", cheque: "unknown" });
  });

  it("reads the headings Paste a list gives its own fields", () => {
    // The names the paste makes for what it understands, so a pasted list's fields are always read.
    for (const label of ["Invests at", "Sector", "Invests in", "Cheque size", "Smallest cheque", "Largest cheque", "Fund size", "HQ location"]) expect([label, meaningOf(label)]).not.toEqual([label, null]);
  });
});
