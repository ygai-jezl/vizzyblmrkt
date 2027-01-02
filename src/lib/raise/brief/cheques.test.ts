import { describe, expect, it } from "vitest";
import { chequeOf, chequeOfMinor, chequeVerdict, chequeWords, readCheque } from "./cheques";

const words = (text: string, heading?: string) => {
  const c = readCheque(text, heading);
  return c ? chequeWords(c) : null;
};
const suits = (text: string, amount = 250_000, currency = "GBP") => chequeVerdict(readCheque(text), { amount, currency });

describe("a firm's cheques, in a list's words", () => {
  it.each<[string, string | null]>([
    ["£25k to £150k", "£25,000 to £150,000"],
    ["£25k\u2013£150k", "£25,000 to £150,000"],
    ["£25-150k", "£25,000 to £150,000"],
    ["£25,000 to £150,000", "£25,000 to £150,000"],
    ["$1M", "$1,000,000"],
    ["$1MM - $5MM", "$1,000,000 to $5,000,000"],
    ["$500k-2M", "$500,000 to $2,000,000"],
    ["$0.5-2M", "$500,000 to $2,000,000"],
    ["€100.000 - €500.000", "€100,000 to €500,000"],
    ["€1,5M", "€1,500,000"],
    ["250 000 €", "€250,000"],
    ["USD 1,000,000", "$1,000,000"],
    ["$250K CAD", "C$250,000"],
    ["CHF 100k", "CHF 100,000"],
    ["₹2 cr", "₹2,00,00,000"],
    ["up to £500k", "Up to £500,000"],
    ["<$250k", "Up to $250,000"],
    ["£50k+", "From £50,000"],
    ["from £50k", "From £50,000"],
    ["£100k avg, 3-5 deals a year", "£100,000"],
    ["10% for £150k", "£150,000"],
    ["Fund III 2021, $1M-$3M", "$1,000,000 to $3,000,000"],
    ["2024 fund: £500k to £1m", "£500,000 to £1,000,000"],
    ["100000", "100,000"],
    ["varies", null],
    ["n/a", null],
    ["", null],
  ])("reads %s", (text, shown) => {
    expect(words(text)).toBe(shown);
  });

  it("takes the currency and the unit from the heading when the value has none", () => {
    expect(words("250000", "Check size (USD)")).toBe("$250,000");
    expect(words("25-100", "Check size ($k)")).toBe("$25,000 to $100,000");
    expect(words("1-5", "Cheque size (£m)")).toBe("£1,000,000 to £5,000,000");
    expect(words("£250k", "Check size (USD)")).toBe("£250,000");
  });

  it("puts a smallest and a largest together, and never two currencies", () => {
    expect(chequeWords(chequeOf({ smallest: readCheque("£25k"), largest: readCheque("£150k") })!)).toBe("£25,000 to £150,000");
    expect(chequeWords(chequeOf({ largest: readCheque("£150k") })!)).toBe("Up to £150,000");
    expect(chequeWords(chequeOf({ smallest: readCheque("£25k"), largest: readCheque("$150k") })!)).toBe("From £25,000");
    expect(chequeOf({})).toBeNull();
  });

  it("takes a smallest that says up to, or a largest that says from, as it reads", () => {
    expect(chequeWords(chequeOf({ smallest: readCheque("up to £50k") })!)).toBe("Up to £50,000");
    expect(chequeWords(chequeOf({ largest: readCheque("from £50k") })!)).toBe("From £50,000");
    expect(chequeWords(chequeOf({ smallest: readCheque("up to £50k"), largest: readCheque("£150k") })!)).toBe("Up to £150,000");
  });

  it("turns round a smallest and a largest that are the wrong way round", () => {
    expect(chequeWords(chequeOf({ smallest: readCheque("£150k"), largest: readCheque("£25k") })!)).toBe("£25,000 to £150,000");
  });

  it("reads an amount kept in minor units", () => {
    expect(chequeWords(chequeOfMinor(25_000_00, "GBP")!)).toBe("£25,000");
    expect(chequeWords(chequeOfMinor(5_000_000, "JPY")!)).toBe("JPY 5,000,000");
    expect(chequeOfMinor(500, "GBP")).toBeNull();
  });
});

describe("whether they suit a round", () => {
  it("suits when the smallest is no more than the round, and not when it is bigger than all of it", () => {
    expect(suits("£25k to £150k")).toBe("fits");
    expect(suits("£250k")).toBe("fits");
    expect(suits("up to £1m")).toBe("fits");
    expect(suits("£1m to £5m")).toBe("out");
    expect(suits("£250,001")).toBe("out");
  });

  it("never compares another currency, or one nobody said", () => {
    expect(suits("$1M")).toBe("unknown");
    expect(suits("€25k")).toBe("unknown");
    expect(suits("25-150k")).toBe("unknown");
    expect(suits("varies")).toBe("unknown");
  });

  it("only a largest cheque says it suits when even that is no more than the round", () => {
    expect(chequeVerdict(chequeOf({ largest: readCheque("£150k") }), { amount: 250_000, currency: "GBP" })).toBe("fits");
    expect(chequeVerdict(chequeOf({ largest: readCheque("£1m") }), { amount: 250_000, currency: "GBP" })).toBe("unknown");
  });
});
