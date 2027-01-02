import { describe, expect, it } from "vitest";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { BRIEF_NEEDS, notOffered } from "@/lib/raise/brief/words";
import { amountOf, answersOf, countryIn, currenciesFor, draftOf, needsOf, needWords, type BriefDraft } from "./briefApi";

/** The form's pure helpers. Every business is made up. */

const SAVED: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };
const draft = (over: Partial<BriefDraft> = {}): BriefDraft => ({ ...draftOf(SAVED, null), ...over });

describe("the amount someone types", () => {
  it("reads one whole amount the ways people write it, in the currency it names or else the one picked", () => {
    const read: Record<string, [number, string]> = {
      "250000": [250_000, "SGD"],
      "250,000": [250_000, "SGD"],
      "250.000": [250_000, "SGD"],
      "250 000": [250_000, "SGD"],
      "£250k": [250_000, "GBP"],
      "1.5m USD": [1_500_000, "USD"],
      "€2 million": [2_000_000, "EUR"],
      "₹25,00,000": [2_500_000, "INR"],
      " A$300,000 ": [300_000, "AUD"],
    };
    for (const [typed, [amount, currency]] of Object.entries(read)) expect({ typed, read: amountOf({ amount: typed, currency: "SGD" }) }).toEqual({ typed, read: { amount, currency } });
  });

  it("takes a dollar sign for the dollar picked already, unless it says US", () => {
    const [aus, uk] = ["AUD", "GBP"].map((currency) => (amount: string) => amountOf({ amount, currency })?.currency);
    expect(["$500,000", "500k dollars", "US$500,000", "$500k USD", "500,000 US dollars", "CA$500,000"].map(aus!)).toEqual(["AUD", "AUD", "USD", "USD", "USD", "CAD"]);
    expect(["$500,000", "500k dollars"].map(uk!)).toEqual(["USD", "USD"]);
  });

  it("asks again when it can't tell, or can't keep it", () => {
    // Nothing, a figure in thousands nobody said, two amounts, pennies, too small, too big, and a currency nobody can pick here.
    for (const typed of ["", "about a quarter", "250", "£100k to £250k", "250,000.50", "£900", "£2bn", "CHF 250,000"]) expect({ typed, read: amountOf({ amount: typed, currency: "GBP" }) }).toEqual({ typed, read: null });
  });

  it("says when it is the currency that can't be picked, and keeps one the brand has already", () => {
    expect(needWords("amount", draft({ amount: "CHF 250,000" }))).toBe(notOffered("CHF"));
    expect(needWords("amount", draft({ amount: "£900" }))).toBe(BRIEF_NEEDS.amount);
    expect(needWords("country", draft({ amount: "CHF 250,000" }))).toBe(BRIEF_NEEDS.country);
    expect(amountOf({ amount: "CHF 250,000", currency: "CHF" })).toEqual({ amount: 250_000, currency: "CHF" });
  });
});

describe("the answers", () => {
  it("open at what is saved, else at what YouGrow knows, and never at an amount", () => {
    expect(draftOf(SAVED, null)).toEqual({ ...SAVED, amount: "250,000" });
    expect(draftOf(null, { round: "seed", sectors: ["health"], country: "IE", stage: null, currency: "EUR" })).toEqual({ round: "seed", amount: "", currency: "EUR", sectors: ["health"], country: "IE", stage: null });
    expect(draftOf(null, null)).toEqual({ round: null, amount: "", currency: "GBP", sectors: [], country: "", stage: null });
  });

  it("are saved as they are read, a currency typed with the amount over the one picked", () => {
    expect(answersOf(draft())).toEqual(SAVED);
    expect(answersOf(draft({ amount: "$1.2m" }))).toEqual({ ...SAVED, amount: 1_200_000, currency: "USD" });
    expect(answersOf(draft({ amount: "1.2m", currency: "EUR" }))).toMatchObject({ amount: 1_200_000, currency: "EUR" });
  });

  it("wait while one is missing, and say which, in the order the form asks", () => {
    expect(needsOf(draft())).toEqual([]);
    expect(needsOf(draftOf(null, null))).toEqual(["round", "amount", "sectors", "country", "stage"]);
    for (const [q, gone] of Object.entries({ round: { round: null }, amount: { amount: "some" }, sectors: { sectors: [] }, country: { country: "" }, stage: { stage: null } })) {
      expect({ q, needs: needsOf(draft(gone)), saved: answersOf(draft(gone)) }).toEqual({ q, needs: [q], saved: null });
    }
  });

  it("keep a currency that is no longer on offer, last in the list", () => {
    expect(currenciesFor("GBP")).not.toContain("SEK");
    expect(currenciesFor("SEK").at(-1)).toBe("SEK");
  });
});

it("names a country as the list does, or as the browser does while the list isn't here", () => {
  expect(countryIn([{ value: "GB", label: "United Kingdom" }], "GB")).toBe("United Kingdom");
  expect(countryIn([], "IE")).toBe("Ireland");
});
