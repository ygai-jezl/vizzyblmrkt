import { afterEach, describe, expect, it, vi } from "vitest";
import { amountText, amountTyped, currencyName, isPriceCurrency, PRICE_CURRENCIES, priceIn, priceLabel, startCurrency } from "./price";

describe("a price as people read it", () => {
  it("leaves the pence off a whole amount, and keeps them on any other", () => {
    expect(priceLabel(1200, "GBP")).toBe("£12");
    expect(priceLabel(750, "GBP")).toBe("£7.50");
    expect(priceLabel(120_000, "EUR")).toBe("€1,200");
    expect(priceLabel(0, "USD")).toBe("$0");
  });
  it("knows a currency with no pence, and one with three places", () => {
    expect(priceLabel(1200, "JPY")).toBe("¥1,200");
    expect(priceLabel(1250, "KWD")).toMatch(/^\S+ ?1\.250$/);
  });
  it("has an ordinary space where there is one, so a label compares as it is typed", () => {
    for (const [code] of PRICE_CURRENCIES) expect(priceLabel(1000, code)).not.toMatch(/[\u00a0\u202f]/);
  });
});

describe("an amount as people type it", () => {
  it.each([
    ["12", 1200],
    ["£12", 1200],
    ["12.5", 1250],
    ["7,50 £", 750],
    ["£12 GBP", 1200],
    ["GBP 7.50", 750],
    ["1,200", 120_000],
    ["1.200", 120_000],
    ["1,200.50", 120_050],
    ["1.200,50", 120_050],
    ["0", 0],
  ])("reads %s", (text, minor) => expect(amountTyped(text, "GBP")).toBe(minor));
  it.each(["", "twelve", "-5", "12 or 15", "12-15", "1,2,3", "12.345.6", "1.20.50", "£", "99999999999", "50p", "12k", "5m", "€12", "$12", "1,50,000"])("doesn't guess at %j", (text) => expect(amountTyped(text, "GBP")).toBeNull());
  it("counts in the currency's own units", () => {
    expect(amountTyped("1,200", "JPY")).toBe(1200);
    expect(amountTyped("1.5", "JPY")).toBeNull();
    expect(amountTyped("1.250", "KWD")).toBe(1250);
    expect(amountTyped("1,200", "KWD")).toBe(1_200_000);
  });
  it("reads lakhs as they are written there", () => {
    expect([amountTyped("₹1,50,000", "INR"), amountTyped("12,50,000", "PKR"), amountTyped("1,50,00", "INR")]).toEqual([15_000_000, 1_250_000, null]);
  });
  it("has room for a big price in a small currency", () => {
    expect([amountTyped("₦1,500,000", "NGN"), amountTyped("25,000,000", "VND")]).toEqual([150_000_000, 25_000_000]);
  });
  it("reads back every label it makes", () => {
    for (const [code] of PRICE_CURRENCIES) for (const minor of [5_000, 123_400]) expect([code, amountTyped(priceLabel(minor, code), code)]).toEqual([code, minor]);
  });
});

describe("the same price in every browser and on the server", () => {
  const Real = Intl.NumberFormat;
  afterEach(() => void (Intl.NumberFormat = Real));
  // Safari gives these two digits of pence, and Node gives them none.
  it.each(["IDR", "HUF", "COP", "PKR"])("whatever this runtime says of %s", (code) => {
    const said = [0, 2].map((digits) => {
      Intl.NumberFormat = vi.fn((locale?: string, o?: Intl.NumberFormatOptions) => new Real(locale, o && o.maximumFractionDigits === undefined ? { ...o, minimumFractionDigits: digits, maximumFractionDigits: digits } : o)) as never;
      return [amountTyped("50000", code), amountText(50_000, code), priceLabel(50_000, code)];
    });
    expect(said[0]).toEqual(said[1]);
    expect(said[0]!.slice(0, 2)).toEqual([50_000, "50000"]);
    expect(said[0]![2]).toMatch(/50,000$/);
  });
});

it("offers each currency once, with a name", () => {
  expect(new Set(PRICE_CURRENCIES.map(([c]) => c)).size).toBe(PRICE_CURRENCIES.length);
  expect(isPriceCurrency("GBP")).toBe(true);
  expect(isPriceCurrency("gbp")).toBe(false);
  expect(isPriceCurrency(undefined)).toBe(false);
  expect(currencyName("GBP")).toBe("British pounds");
  expect(currencyName("XYZ")).toBe("XYZ");
});

it("puts an amount back in the box as it was typed", () => {
  expect([amountText(1200, "GBP"), amountText(750, "GBP"), amountText(1200, "JPY"), amountText(0, "USD")]).toEqual(["12", "7.50", "1200", "0"]);
  for (const [code] of PRICE_CURRENCIES) for (const minor of [5_000, 1_234_567]) expect([code, amountTyped(amountText(minor, code), code)]).toEqual([code, minor]);
});

describe("what a line about price costs", () => {
  it.each([
    ["£12 a box", "GBP", 1200],
    ["£12", "GBP", 1200],
    ["12 GBP a box", "GBP", 1200],
    ["€7,50 each", "EUR", 750],
    ["7,50 € each", "EUR", 750],
    ["£1,200.", "GBP", 120_000],
    ["¥1,200 a bowl", "JPY", 1200],
  ])("reads %s", (line, currency, minor) => expect(priceIn(line, currency)).toBe(minor));
  it.each([
    ["€12 a box", "GBP"],
    ["Free, with £5 parking", "GBP"],
    ["£12, or £20 for two", "GBP"],
    ["£12 for 6", "GBP"],
    ["£10-15", "GBP"],
    ["from £12", "GBP"],
    ["12 a box", "GBP"],
    ["Free", "GBP"],
    ["", "GBP"],
    [null, "GBP"],
    ["£12k a year", "GBP"],
  ])("says nothing for %j in %s", (line, currency) => expect(priceIn(line, currency)).toBeNull());
  it("starts a question in that currency, else the first offered", () => {
    expect([startCurrency("R$45 a class"), startCurrency("$9 a month"), startCurrency("€3"), startCurrency("45 NOK"), startCurrency("Free"), startCurrency(undefined)]).toEqual(["BRL", "USD", "EUR", "NOK", "GBP", "GBP"]);
    // A sign several share goes by the code beside it, and the yen before the yuan.
    expect([startCurrency("$12 CAD a box"), startCurrency("$49 AUD/month"), startCurrency("¥1,200 a bowl"), startCurrency("¥80 CNY")]).toEqual(["CAD", "AUD", "JPY", "CNY"]);
  });
});
