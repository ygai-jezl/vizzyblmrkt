import { afterEach, describe, expect, it, vi } from "vitest";
import { RAISE_CURRENCIES } from "@/lib/raise/pipeline/presets";
import { allowedCurrencies, currenciesIn, deckCurrencies, isCurrency, offeredCurrencies } from "./currencies";
import { formatMoney, formatValue } from "./text";
import { CURRENCIES, FIRST_CURRENCIES, MetricBlockSchema } from "./types";
import { MONEY_WORDS, OP_ISSUES } from "./words";
import { numbersIn } from "./checks";
import { madeUpFigures } from "@/lib/raise/said/intro";
import { termsIn } from "@/lib/raise/updates/checks";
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
  const GBP = ["MRR: £14,200 a month"];
  const CAD = ["MRR: C$14,200 a month"];
  const INR = ["MRR: ₹12,34,567 a month"];

  it("read a figure after C$, NZ$ or ₹ as the same figure the deck shows", () => {
    expect(numbersIn("We sold C$14,200 and ₹12,34,567 last year")).toEqual(["14,200", "12,34,567"]);
  });

  it("off, give dev's result for every figure, a new sign reading as a bare figure", () => {
    off();
    // Each pair is [words, facts, dev's result].
    const DEV: Array<[string, string[], string[]]> = [
      ["Our MRR is C$99,000.", GBP, ["99000"]],
      ["Our MRR is CAD 99,000.", GBP, ["99000"]],
      ["Our MRR is S$1.2m.", GBP, ["1200000"]],
      ["Our MRR is C$14,200.", GBP, []],
      ["Our MRR is CAD 14,200.", GBP, []],
      ["Our MRR is ₹14,200.", GBP, []],
      ["Our MRR is A$14,200.", GBP, []],
      ["Our MRR is $14,200.", GBP, ["$14200"]],
      ["Our MRR is £14,200.", CAD, ["£14200"]],
      ["Our MRR is A$14,200.", CAD, []],
      ["Our MRR is C$14,200 a month.", CAD, []],
      ["Our MRR is ₹12.3 lakh.", INR, ["12.3"]],
      ["We make ₹4 crore a year.", ["Clinics: 4"], []],
      ["Revenue is ₹50 lakh.", ["Team: 50"], []],
      ["We make £4 million a year.", ["Clinics: 4"], ["£4000000"]],
      ["Sales reached C$15,000.", CAD, ["15000"]],
    ];
    for (const [t, facts, dev] of DEV) expect(madeUpFigures(t, facts), t).toEqual(dev);
  });

  it("keeps the intro's own figure rule: sizes in mm and a set in pc are no figures, and a date's year is read as dev reads it", () => {
    // The cap table match reads its extra forms (mm, mn, mln with a currency, scientific notation) in capFigures.ts only.
    expect(madeUpFigures("3mm aligners in a 12pc set, and 10mm implants.", [])).toEqual([]);
    expect(madeUpFigures("On June 1, 2000 clinics joined.", [])).toEqual(["2000"]);
  });

  it("on, a figure in one currency never passes for the same digits in another", () => {
    on();
    for (const t of ["Our MRR is C$14,200.", "Our MRR is A$14,200.", "Our MRR is ₹14,200.", "Our MRR is CAD 14,200.", "Our MRR is $14,200."]) {
      expect(madeUpFigures(t, GBP), t).toHaveLength(1);
    }
    expect(madeUpFigures("Our MRR is A$14,200.", CAD)).toEqual(["AUD:14200"]);
    expect(madeUpFigures("Our MRR is £14,200.", CAD)).toEqual(["GBP:14200"]);
    expect(madeUpFigures("Our MRR is C$99,000.", GBP)).toEqual(["CAD:99000"]);
  });

  it("on, the same currency written another way passes, and a bare figure still matches one with a sign", () => {
    on();
    expect(madeUpFigures("Our MRR is C$14,200 a month.", CAD)).toEqual([]);
    expect(madeUpFigures("Our MRR is CAD 14,200.", CAD)).toEqual([]);
    expect(madeUpFigures("Our MRR is C$14.2k.", CAD)).toEqual([]);
    expect(madeUpFigures("Our MRR is 14,200.", CAD)).toEqual([]);
    expect(madeUpFigures("Our MRR is ₹1,234,567.", INR)).toEqual([]);
    expect(madeUpFigures("Our MRR is INR 12,34,567.", INR)).toEqual([]);
    expect(madeUpFigures("Our MRR is USD 14,200.", ["MRR: $14,200"])).toEqual([]);
    expect(madeUpFigures("Our MRR is £14,200 and 4,310 people signed up.", [...GBP, "Sign-ups: 4,310"])).toEqual([]);
  });

  it("on, lakh and crore scale a figure, so a small fact never covers it", () => {
    on();
    expect(madeUpFigures("We make ₹4 crore a year.", ["Clinics: 4"])).toEqual(["INR:40000000"]);
    expect(madeUpFigures("Revenue is ₹50 lakh.", ["Team: 50"])).toEqual(["INR:5000000"]);
    expect(madeUpFigures("Revenue is 12 lakh rupees a month.", ["Runway: 12 months"])).toEqual(["1200000"]);
    expect(madeUpFigures("Our MRR is ₹12.3 lakh.", INR)).toEqual(["INR:1230000"]);
    expect(madeUpFigures("We raised ₹1.5 crore.", ["Raised: ₹1,50,00,000"])).toEqual([]);
  });
});

describe("terms in an update", () => {
  const terms = (intro: string) => termsIn({ title: "November update", intro, wins: [], hard: [], help: [] });

  it("off, catch exactly the caps dev catches", () => {
    off();
    expect(terms("A $4m cap on the note.")).toHaveLength(1);
    expect(terms("A C$4m cap on the note.")).toHaveLength(1);
    for (const t of ["A ₹40 crore cap on the note.", "An INR 40 crore cap.", "A 50 lakh cap.", "A ₹400000000 cap."]) expect(terms(t), t).toEqual([]);
  });

  it("on, also catch a cap in rupees, with a code, or in lakh or crore", () => {
    on();
    for (const t of ["A ₹40 crore cap on the note.", "An INR 40 crore cap.", "A 50 lakh cap.", "A ₹4,00,00,000 cap.", "A ₹400000000 valuation cap.", "An SGD 2m cap.", "A $4m cap on the note."]) {
      expect(terms(t), t).toHaveLength(1);
    }
    for (const t of ["Our usage cap is 50 lakh rows.", "We raised the cap to 40 crore requests.", "Each plan has a cap."]) expect(terms(t), t).toEqual([]);
  });

  it("follow the switch the page passes, since the browser can't read it", () => {
    off();
    const u = { title: "November update", intro: "A ₹40 crore cap on the note.", wins: [], hard: [], help: [] };
    expect(termsIn(u, true)).toHaveLength(1);
    expect(termsIn(u, false)).toEqual([]);
  });
});
