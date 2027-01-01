import { describe, expect, it } from "vitest";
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
    ["7,50 €", 750],
    ["GBP 7.50", 750],
    ["1,200", 120_000],
    ["1.200", 120_000],
    ["1,200.50", 120_050],
    ["1.200,50", 120_050],
    ["0", 0],
  ])("reads %s", (text, minor) => expect(amountTyped(text, "GBP")).toBe(minor));
  it.each(["", "twelve", "-5", "12 or 15", "12-15", "1,2,3", "12.345.6", "1.20.50", "£", "99999999999"])("doesn't guess at %j", (text) => expect(amountTyped(text, "GBP")).toBeNull());
  it("counts in the currency's own units", () => {
    expect(amountTyped("1,200", "JPY")).toBe(1200);
    expect(amountTyped("1.5", "JPY")).toBeNull();
    expect(amountTyped("1.250", "KWD")).toBe(1250);
  });
  it("reads back every label it makes", () => {
    for (const [code] of PRICE_CURRENCIES) for (const minor of [5_000, 123_400]) expect([code, amountTyped(priceLabel(minor, code), code)]).toEqual([code, minor]);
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
  });
});
