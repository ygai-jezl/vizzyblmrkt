import { afterEach, describe, expect, it, vi } from "vitest";
import { RAISE_CURRENCIES } from "@/lib/raise/pipeline/presets";
import { allowedCurrencies, currenciesIn, deckCurrencies, isCurrency, offeredCurrencies } from "./currencies";
import { formatMoney, formatValue } from "./text";
import { CURRENCIES, FIRST_CURRENCIES, MetricBlockSchema } from "./types";
import { MONEY_WORDS, OP_ISSUES } from "./words";
import { numbersIn } from "./checks";
import { madeUpFigures } from "@/lib/raise/said/intro";
import { block, slide } from "./testing/fixtures";

afterEach(() => vi.unstubAllEnvs());

const on = () => {
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
};
const off = () => vi.stubEnv("RAISE_KIT_ENABLED", "true");

const ALL = ["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"];

describe("one list of currencies", () => {
  it("is Raise setup's own list, so the board and the deck never drift apart", () => {
    expect(CURRENCIES).toBe(RAISE_CURRENCIES);
    expect([...CURRENCIES].sort()).toEqual([...ALL].sort());
    expect(FIRST_CURRENCIES).toEqual(["GBP", "USD", "EUR"]);
  });

  it.each([
    ["off", off],
    ["on", on],
  ])("parses a stored amount in any of the eight with the switch %s", (_, set) => {
    set();
    for (const currency of ALL) {
      const b = { ...block({ meaning: "typed", unit: "money", value: 14200, display: formatMoney(14200, currency as never) }), currency };
      expect(MetricBlockSchema.safeParse(b).success, currency).toBe(true);
    }
    expect(MetricBlockSchema.safeParse({ ...block({ meaning: "typed", unit: "money", value: 1 }), currency: "JPY" }).success).toBe(false);
  });

  it("knows a currency code", () => {
    expect(isCurrency("CAD")).toBe(true);
    expect(isCurrency("cad")).toBe(false);
    expect(isCurrency("JPY")).toBe(false);
    expect(isCurrency(null)).toBe(false);
  });
});

describe("what is offered (RAISE_MORE_CURRENCIES_ENABLED)", () => {
  it("off: pounds, dollars and euros, in that order", () => {
    off();
    expect(offeredCurrencies()).toEqual(["GBP", "USD", "EUR"]);
    expect(allowedCurrencies()).toEqual(["GBP", "USD", "EUR"]);
  });

  it("off without the Raise kit too", () => {
    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
    expect(offeredCurrencies()).toEqual(["GBP", "USD", "EUR"]);
  });

  it("on: all eight, the first three first", () => {
    on();
    expect(offeredCurrencies()).toEqual(ALL);
  });

  it("off, a deck already in CAD keeps CAD, after the three", () => {
    off();
    const slides = [slide({ blocks: [{ ...block({ meaning: "typed", unit: "money", value: 5 }), currency: "CAD" }, block({ meaning: "typed", unit: "count", value: 3 })] })];
    expect([...deckCurrencies(slides)]).toEqual(["CAD"]);
    expect(allowedCurrencies(deckCurrencies(slides))).toEqual(["GBP", "USD", "EUR", "CAD"]);
  });

  it("counts only amounts' currencies", () => {
    expect([...currenciesIn([{ unit: "count", currency: "INR" as never }, { unit: "money", currency: "SGD" }, { unit: "money" }])]).toEqual(["SGD"]);
  });
});

describe("amounts on a slide", () => {
  it("are exactly as before for pounds, dollars and euros", () => {
    const cases: Array<[number, string]> = [
      [14200, "14,200"],
      [0, "0"],
      [12.5, "12.5"],
      [12.345, "12.35"],
      [99.999, "100"],
      [1234.5, "1,235"],
      [1234567, "1,234,567"],
    ];
    const sign = { GBP: "£", USD: "$", EUR: "€" } as const;
    for (const c of FIRST_CURRENCIES) {
      for (const [v, words] of cases) expect(formatValue({ value: v, unit: "money", currency: c }), `${c} ${v}`).toBe(`${sign[c]}${words}`);
      expect(formatValue({ value: -14200, unit: "money", currency: c })).toBe(`-${sign[c]}14,200`);
      expect(formatValue({ value: 14200, unit: "money", currency: c, per: "month" })).toBe(`${sign[c]}14,200 a month`);
    }
    // No currency is pounds, as in S1.
    expect(formatValue({ value: 14200, unit: "money" })).toBe("£14,200");
  });

  it("show each other currency's own sign, and say whose dollars", () => {
    expect(formatValue({ value: 14200, unit: "money", currency: "CAD" })).toBe("C$14,200");
    expect(formatValue({ value: 14200, unit: "money", currency: "AUD" })).toBe("A$14,200");
    expect(formatValue({ value: 14200, unit: "money", currency: "NZD" })).toBe("NZ$14,200");
    expect(formatValue({ value: 14200, unit: "money", currency: "SGD" })).toBe("S$14,200");
    expect(formatValue({ value: 14200, unit: "money", currency: "INR" })).toBe("₹14,200");
    expect(formatValue({ value: -3.25, unit: "money", currency: "CAD", per: "year" })).toBe("-C$3.25 a year");
  });

  it("group rupees in lakhs and crores, and every other currency in thousands", () => {
    expect(formatMoney(1234567, "INR")).toBe("₹12,34,567");
    expect(formatMoney(123456789, "INR")).toBe("₹12,34,56,789");
    expect(formatMoney(1234567, "SGD")).toBe("S$1,234,567");
    expect(formatMoney(12.5, "INR")).toBe("₹12.5");
  });
});

describe("words", () => {
  it("ask for a currency exactly as before when only the three are offered", () => {
    expect(OP_ISSUES.currencyNeededOf(FIRST_CURRENCIES)).toBe(OP_ISSUES.currencyNeeded);
    expect(OP_ISSUES.currencyNotOffered("CAD", FIRST_CURRENCIES)).toBe("amounts here can't be in CAD: use GBP, USD or EUR");
    expect(MONEY_WORDS.otherCurrencyOf("Acme Pay", "MRR", "JPY", ALL)).toBe("Acme Pay gives MRR in JPY. Decks show GBP, USD, EUR, CAD, AUD, NZD, INR or SGD for now, so type it in one of those.");
  });
});

describe("figure checks on the new signs", () => {
  it("read a figure after C$, NZ$ or ₹ as the same figure the deck shows", () => {
    expect(numbersIn("We sold C$14,200 and ₹12,34,567 last year")).toEqual(["14,200", "12,34,567"]);
    // Words that quote a deck's figure with its own sign are no made-up figure; a US dollar sign on Canadian dollars is.
    const facts = ["Monthly sales: C$14,200", "Costs: ₹12,34,567", "Users: NZ$900"];
    expect(madeUpFigures("Sales reached C$14,200 and costs ₹12,34,567.", facts)).toEqual([]);
    expect(madeUpFigures("Costs were ₹1,234,567.", facts)).toEqual([]);
    expect(madeUpFigures("Sales reached $14,200.", facts)).toEqual(["$14200"]);
    expect(madeUpFigures("Sales reached C$15,000.", facts)).toEqual(["15000"]);
  });
});
