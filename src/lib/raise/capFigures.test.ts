import { describe, expect, it } from "vitest";
import type { UseRead } from "@/lib/connectors/byUse";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { LANGUAGES } from "@/lib/signals/markets";
import { CAP_MEANINGS_MATCHED, capCouldMatch, capFigureReadingsIn, capFiguresIn, capPlaceMatches, capPlacesThatCouldMatch, capValueMatch, capValuesOf, FIGURE_WORDS, normaliseFigureText, NOT_A_FIGURE, NOT_A_FIGURE_BEFORE, PER_SHARE_WORDS, PHONE_WORDS, type CapPlace } from "./capFigures";

// A made up company's cap table, as readByUse gives it.
function read(stream: string, rows: Array<{ keys?: Record<string, string | null>; m: Partial<Record<MeaningKey, number | null>> }>): UseRead {
  return { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream, from: "live", period: null, rows: rows.map((r) => ({ keys: r.keys ?? {}, m: r.m })), more: false, notes: [], meanings: {} };
}

/** The reviewers' seed company: two classes, one plan, two rounds, SAFEs and two 409As. */
const SEED: UseRead[] = [
  read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_240_000 } }]),
  read("share_classes", [{ keys: { day: "2024-01-10", classId: "1" }, m: { capAuthorizedShares: 10_000_000 } }, { keys: { day: "2025-03-03", classId: "2" }, m: { capAuthorizedShares: 2_200_000 } }]),
  read("option_pool", [{ keys: { day: "2034-01-10", planId: "11" }, m: { capPoolReserved: 1_500_000, capPoolAvailable: 410_000 } }]),
  read("valuations", [
    { keys: { day: "2025-06-01", currency: "USD", status: "expired", priceType: "fmv" }, m: { capFmvPerShare: 0.12 } },
    { keys: { day: "2026-06-01", currency: "USD", status: "active", priceType: "fmv" }, m: { capFmvPerShare: 0.21 } },
  ]),
  read("rounds", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capCashRaised: 3_000_000 } }]),
  read("round_values", [
    { keys: { day: "2025-02-01", currency: "USD", kind: "share_class" }, m: { capPostMoney: 4_000_000 } },
    { keys: { day: "2026-05-05", currency: "USD", kind: "share_class" }, m: { capPostMoney: 12_000_000 } },
  ]),
  read("convertibles", [{ keys: { day: "2026-12-15", currency: "USD" }, m: { capConvertiblesInvested: 1_200_000, capNotesOutstanding: null, capSafeCount: 3 } }]),
];
const TODAY = capValuesOf(SEED);
const seed = (t: string) => capPlaceMatches([{ where: "answer", text: t }], [], TODAY).map((m) => m.meaning);

/** A company with figures that show many digits, for the forms. */
const FORMS = capValuesOf([
  read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_234_567 } }]),
  read("round_values", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capPostMoney: 19_850_000 } }]),
  read("valuations", [{ keys: { day: "2026-06-01", currency: "USD", status: "active", priceType: "fmv" }, m: { capFmvPerShare: 0.25 } }]),
  read("option_pool", [{ keys: { day: null }, m: { capPoolReserved: 120_000 } }]),
  read("convertibles", [{ keys: { currency: "GBP" }, m: { capNotesOutstanding: 1_500_000 } }]),
]);
const forms = (t: string) => capPlaceMatches([{ where: "answer", text: t }], [], FORMS).map((m) => m.meaning);

describe("the cap figures matched", () => {
  it("are today's: totals, the price in force and the latest round, never one class, one plan, a past round or an old 409A", () => {
    expect(TODAY.map((v) => `${v.meaning}:${v.value}${v.currency ? ` ${v.currency}` : ""}`).sort()).toEqual(
      ["capAuthorizedShares:12200000", "capConvertiblesInvested:1200000 USD", "capFmvPerShare:0.21 USD", "capFullyDiluted:10240000", "capPoolAvailable:410000", "capPoolReserved:1500000", "capPostMoney:12000000 USD"].sort(),
    );
    expect(TODAY.every((v) => v.connectionId === "dcn_cap" && v.connector === "Carta")).toBe(true);
    expect(CAP_MEANINGS_MATCHED).not.toContain("capCashRaised");
    expect(CAP_MEANINGS_MATCHED).not.toContain("capSafeCount");
  });

  it("are every row as well with all, for a caller that shows them", () => {
    const all = capValuesOf(SEED, { all: true }).map((v) => `${v.meaning}:${v.value}`);
    expect(all).toEqual(expect.arrayContaining(["capAuthorizedShares:10000000", "capAuthorizedShares:2200000", "capPostMoney:4000000", "capFmvPerShare:0.12", "capAuthorizedShares:12200000"]));
  });
});

describe("ordinary lines pass on the seed company, and its own figures don't", () => {
  it.each([
    "We passed $1M ARR",
    "2 million bookings",
    "SMS reminders cost $0.12 each",
    "Shipping is $1",
    "We are raising $4M",
    "Our post money was $4.0M last year",
    "2.2 million patients booked",
    "Churn fell to 12%",
    "In 2019 we had 1200 clinics",
    "We sent 10,234 reminders",
    "A $500k pilot",
    "Revenue grew from $0.4M to $1.9M",
    "3mm aligners in a 12pc set",
    "10mm implants",
    "On June 1, 2000 clinics joined",
    "Fees are 1.2 percent",
    "We raised $3M in May",
  ])("passes: %s", (line) => {
    expect(seed(line)).toEqual([]);
  });

  it.each([
    ["Fully diluted, 10,240,000 shares", "capFullyDiluted"],
    ["10.24 million shares", "capFullyDiluted"],
    ["12.2 million shares authorized", "capAuthorizedShares"],
    ["A pool of 1.5 million", "capPoolReserved"],
    ["410,000 options left", "capPoolAvailable"],
    ["$12M post money", "capPostMoney"],
    ["twelve million dollars", "capPostMoney"],
    ["$1.2M in SAFEs", "capConvertiblesInvested"],
    ["$0.21 a share", "capFmvPerShare"],
    ["21 cents a share", "capFmvPerShare"],
    ["0.21 per share", "capFmvPerShare"],
  ])("refuses: %s", (line, meaning) => {
    expect(seed(line)).toEqual([meaning]);
  });
});

describe("matching figures against the cap figures", () => {
  it("matches at the precision a figure shows, with two significant digits at least", () => {
    expect(forms("We closed at $20M post.")).toEqual(["capPostMoney"]);
    expect(forms("Valued at $19.9M.")).toEqual(["capPostMoney"]);
    expect(forms("We were valued at $19,850,000.")).toEqual(["capPostMoney"]);
    expect(forms("Valued at $19M.")).toEqual([]);
    expect(forms("Valued at $20,000,000.")).toEqual([]);
    expect(forms("10m shares")).toEqual(["capFullyDiluted"]);
    expect(forms("1.2 million")).toEqual([]);
    expect(forms("2e7 dollars")).toEqual([]);
  });

  it.each([
    "$20MM",
    "$20mm",
    "$20mn",
    "$20mln",
    "$12-million and $19.85-million",
    "$19.85 M",
    "$20 M",
    "$19.85 millions",
    "USD 19.85m",
    "19.85M USD",
    "$19,850k",
    "1.985e7 dollars",
    "$0.0199bn",
    "twenty million dollars",
    "nineteen point eight five million dollars",
  ])("reads %s as the post money", (t) => {
    expect(forms(t)).toEqual(["capPostMoney"]);
  });

  it("reads groups, words and prices however they are written", () => {
    expect(forms("10 234 567 shares")).toEqual(["capFullyDiluted"]);
    expect(forms("10.234.567 shares")).toEqual(["capFullyDiluted"]);
    expect(forms("10 234 567 shares")).toEqual(["capFullyDiluted"]);
    expect(forms("a hundred and twenty thousand options")).toEqual(["capPoolReserved"]);
    expect(forms("one and a half million pounds of notes")).toEqual(["capNotesOutstanding"]);
    expect(forms("half a million pounds")).toEqual([]);
    expect(forms("25 cents a share")).toEqual(["capFmvPerShare"]);
    expect(forms("0.25 per share")).toEqual(["capFmvPerShare"]);
    expect(forms("$0.25 each")).toEqual(["capFmvPerShare"]);
    expect(forms("0.25 each")).toEqual([]);
  });

  it("never matches money without a currency, a count with one, a percent, or a length", () => {
    expect(forms("19.85 million")).toEqual([]);
    expect(forms("nineteen point eight five million")).toEqual([]);
    expect(forms("£19.85M")).toEqual([]);
    expect(forms("C$19.85M")).toEqual([]);
    expect(forms("$10.23M shares")).toEqual([]);
    expect(forms("19.85%")).toEqual([]);
    expect(forms("10 m of cable and 20mm screws")).toEqual([]);
  });

  it("reads plain forms of money and price per share: codes and words either side, signs after a scale, and cents", () => {
    // Post money $12,000,000, a $0.21 409A, \u20ac1.5M in SAFEs and a 1,500,000 share pool.
    const plain = capValuesOf([
      read("round_values", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capPostMoney: 12_000_000 } }]),
      read("valuations", [{ keys: { day: "2026-06-01", currency: "USD", status: "active", priceType: "fmv" }, m: { capFmvPerShare: 0.21 } }]),
      read("convertibles", [{ keys: { currency: "EUR" }, m: { capConvertiblesInvested: 1_500_000 } }]),
      read("option_pool", [{ keys: {}, m: { capPoolReserved: 1_500_000 } }]),
    ]);
    const meaning = (t: string) => capPlaceMatches([{ where: "answer", text: t }], [], plain).map((m) => m.meaning);
    for (const t of ["12 million US dollars", "twelve million USD", "USD twelve million", "12 M$", "12M (USD)", "twelve million US dollars"]) expect(meaning(t), t).toEqual(["capPostMoney"]);
    expect(meaning("1,5 M\u20ac")).toEqual(["capConvertiblesInvested"]);
    for (const t of ["$.21 a share", "0.21/share", "twenty-one cents a share", "21 cents a share"]) expect(meaning(t), t).toEqual(["capFmvPerShare"]);
    // "A million and a half" is 1,500,000, never 1,000,000.5.
    expect(meaning("a million and a half shares")).toEqual(["capPoolReserved"]);
    expect(meaning("two million and a half shares")).toEqual([]);
    // A sign before the next number stays with it, and a decimal with no leading zero needs a sign.
    expect(meaning("12 $5M")).toEqual([]);
    expect(meaning("version .21 a share")).toEqual([]);
  });

  it("reads every ISO code before or after a number, lakh groups with rupees only, and the other plain forms", () => {
    // Post money $12,000,000 and a $0.21 409A; CHF 1,500,000 in SAFEs; notes of \u00a51.2B, \u20aa40M, SEK 120M and \u20b915 lakh outstanding; 10,240,000 shares.
    const many = capValuesOf([
      read("round_values", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capPostMoney: 12_000_000 } }]),
      read("valuations", [{ keys: { day: "2026-06-01", currency: "USD", status: "active", priceType: "fmv" }, m: { capFmvPerShare: 0.21 } }]),
      read("convertibles", [
        { keys: { currency: "CHF" }, m: { capConvertiblesInvested: 1_500_000 } },
        { keys: { currency: "JPY" }, m: { capNotesOutstanding: 1_200_000_000 } },
        { keys: { currency: "ILS" }, m: { capNotesOutstanding: 40_000_000 } },
        { keys: { currency: "SEK" }, m: { capNotesOutstanding: 120_000_000 } },
        { keys: { currency: "INR" }, m: { capNotesOutstanding: 1_500_000 } },
      ]),
      read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_240_000 } }]),
    ]);
    const meaning = (t: string) => capPlaceMatches([{ where: "answer", text: t }], [], many).map((m) => m.meaning);
    const table: Array<[string, string]> = [
      ["a 12-million-dollar post money", "capPostMoney"],
      ["a twelve-million-dollar post money", "capPostMoney"],
      ["12 million U.S. dollars", "capPostMoney"],
      ["12'000'000 USD", "capPostMoney"],
      ["12\u2019000\u2019000 USD", "capPostMoney"],
      ["12 Mio. USD", "capPostMoney"],
      ["USD 12M", "capPostMoney"],
      ["21 US cents a share", "capFmvPerShare"],
      ["twenty-one US cents a share", "capFmvPerShare"],
      ["CHF 1,500,000", "capConvertiblesInvested"],
      ["1,500,000 CHF", "capConvertiblesInvested"],
      ["CHF 1.5M", "capConvertiblesInvested"],
      ["1.5M CHF", "capConvertiblesInvested"],
      ["\u00a51.2B JPY", "capNotesOutstanding"],
      ["JPY 1.2 billion", "capNotesOutstanding"],
      ["ILS 40M", "capNotesOutstanding"],
      ["SEK 120 million", "capNotesOutstanding"],
      ["\u20b915,00,000", "capNotesOutstanding"],
      ["INR 15,00,000", "capNotesOutstanding"],
      // A code that is a word too, in capitals: read as money in it and as a plain number.
      ["ALL 10,240,000 shares", "capFullyDiluted"],
    ];
    for (const [t, m] of table) expect(meaning(t), t).toEqual([m]);
    // Ordinary lines still pass: a code another currency's, a word in lower case, lakh groups without rupees, and a short unit after a space with no currency.
    for (const t of ["CHF 12M raised", "12M SEK in revenue", "ILS 1.5M grant", "We serve all 12M shops", "Top 12M brands", "15,00,000 visits", "$15,00,000", "10.24 M shares", "1.5 m options", "the 12 million"]) expect(meaning(t), t).toEqual([]);
    expect(capCouldMatch([{ where: "answer", text: "We serve all 15 shops" }])).toBe(false);
    expect(capCouldMatch([{ where: "answer", text: "SEK 15M" }])).toBe(true);
  });

  it("reads each figure with its own currency: a code after a figure never takes the next figure's, and only narrows a dollar or yen sign", () => {
    // Post money $19,850,000.
    for (const t of [
      "Our post money was $19.85M (EUR 18.2M).",
      "Post money US$19,850,000 (GBP 15,600,000)",
      "Valued at $19.9 million (EUR 18 million)",
      "$19.85M EUR equivalent",
      "Post money $19.85M (CHF 17.5M)",
      "Valued at $19.85M ILS-equivalent",
      "Valued at nineteen point eight five million dollars (EUR 18M)",
      "\u20ac18.2M (USD 19.85M)",
      "Post money \u20ac18.2M (USD 19,850,000)",
      "Post money \u00a315.6M (US$19.85M)",
      "(USD) 19.85M",
      "Valued at $19.85M (USD)",
    ])
      expect(forms(t), t).toEqual(["capPostMoney"]);
    // A code after a "$" narrows it to that dollar.
    expect(forms("Post money of $19.85M SGD")).toEqual([]);
    expect(forms("Post money of $19.85M USD")).toEqual(["capPostMoney"]);
  });

  it("reads US$ and US-Dollar after a number, Mio and Mn. with a dot, HK$, R$, RMB, and Rs with lakh groups", () => {
    // Post money $19,850,000.
    for (const t of ["19,85 Mio. US-Dollar", "19.85 Mio US$", "19.85M U.S.$", "19.85M US$", "19.85 Mio. USD", "USD 19,85 Mio.", "19.85 Mn. USD", "19.85 Mln. USD", "nineteen point eight five million US-dollars"]) expect(forms(t), t).toEqual(["capPostMoney"]);
    const on = (currency: string, value: number) => {
      const cap = capValuesOf([read("round_values", [{ keys: { day: "2026-05-05", currency }, m: { capPostMoney: value } }])]);
      return (t: string) => capPlaceMatches([{ where: "answer", text: t }], [], cap).map((m) => m.meaning);
    };
    const hkd = on("HKD", 120_000_000);
    for (const t of ["HK$120M", "HK$ 120 million", "Post money $120M HKD", "$120M"]) expect(hkd(t), t).toEqual(["capPostMoney"]);
    expect(on("USD", 120_000_000)("HK$120M")).toEqual([]);
    const cny = on("CNY", 120_000_000);
    for (const t of ["RMB 120M", "RMB120M", "120M RMB", "rmb 120 million", "\u00a5120M", "RMB one hundred and twenty million"]) expect(cny(t), t).toEqual(["capPostMoney"]);
    for (const t of ["R$12M", "R$ 12,000,000"]) expect(on("BRL", 12_000_000)(t), t).toEqual(["capPostMoney"]);
    const inr = on("INR", 19_850_000);
    for (const t of ["Rs 1,98,50,000", "Rs. 1,98,50,000", "Rs.1,98,50,000", "Rs 1.985 crore", "\u20b91,98,50,000"]) expect(inr(t), t).toEqual(["capPostMoney"]);
    // Ordinary text names no currency: Rs only at the start of a word, lakh groups only with rupees.
    for (const t of ["Mrs 1,98,50,000", "Over 5 yrs 1,98,50,000 rides", "1,98,50,000 visits", "Errs 19.85M times"]) expect(inr(t), t).toEqual([]);
  });

  it("reads a code that is a word or an abbreviation too both ways, as money and as a plain number", () => {
    // SAR is stock appreciation rights as well as riyals; the others are words or abbreviations a deck uses.
    for (const t of ["SAR 10,234,567 units outstanding", "We have 10,234,567 SAR units", "IRR 10,234,567", "10,234,567 TMT shares", "RUB 10,234,567 rows", "COP 10,234,567", "PHP 10,234,567 lines", "AMD 10,234,567", "SDG 10,234,567"]) expect(forms(t), t).toEqual(["capFullyDiluted"]);
    // A word after a dollar figure is no code for it.
    for (const t of ["$19.85M ALL IN", "$19.85M TOP-UP", "$19.85M ALL in", "$19.85M SAR pool"]) expect(forms(t), t).toEqual(["capPostMoney"]);
    // Read as money in that currency too: a riyal cap figure matches.
    const sar = capValuesOf([read("round_values", [{ keys: { day: "2026-05-05", currency: "SAR" }, m: { capPostMoney: 75_000_000 } }])]);
    expect(capPlaceMatches([{ where: "answer", text: "Post money SAR 75M" }], [], sar).map((m) => m.meaning)).toEqual(["capPostMoney"]);
  });

  it("reads a figure in quotes, and never the middle of an apostrophe group", () => {
    for (const t of ["Post money: '19.85M USD'", "'$19.85M'", "Post money: \u201819.85M USD\u2019", "\"$19,850,000\""]) expect(forms(t), t).toEqual(["capPostMoney"]);
    for (const t of ["'10,234,567'", "\u201810,234,567\u2019", "'10.234.567 shares'", "'10'234'567' shares", "10\u2019234\u2019567 shares"]) expect(forms(t), t).toEqual(["capFullyDiluted"]);
    // The part after a group mark is no number of its own: 10'234'567 is one figure, so its tail 234'567 matches nothing.
    const tail = capValuesOf([read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 234_567 } }])]);
    expect(capPlaceMatches([{ where: "answer", text: "10'234'567 shares" }], [], tail)).toEqual([]);
    expect(capPlaceMatches([{ where: "answer", text: "'234'567' shares" }], [], tail).map((m) => m.meaning)).toEqual(["capFullyDiluted"]);
  });

  it("reads a currency code only at the start of a word, so fraud, Europe or a cadence names none", () => {
    const aud = capValuesOf([read("round_values", [{ keys: { day: "2026-05-05", currency: "AUD" }, m: { capPostMoney: 12_000_000 } }])]);
    const on = (t: string) => capPlaceMatches([{ where: "answer", text: t }], [], aud).map((m) => m.meaning);
    for (const t of ["Stopped fraud 12 million times", "Stopped fraud 12M times", "Applaud 12,000,000 sign-ups", "Mercad 12M visits", "Europe 12M people"]) expect(on(t), t).toEqual([]);
    expect(on("AUD 12M post money")).toEqual(["capPostMoney"]);
    expect(on("Stopped fraud, AUD 12M post money")).toEqual(["capPostMoney"]);
    expect(capCouldMatch([{ where: "answer", text: "Blocked fraud 15 times" }])).toBe(false);
    expect(capCouldMatch([{ where: "answer", text: "AUD 15M" }])).toBe(true);
  });

  it("reads a label's code, sign or scale before a colon for the number after it on the same line", () => {
    expect(seed("Post money (USD): 12,000,000")).toEqual(["capPostMoney"]);
    expect(seed("Post money, USD: 12M")).toEqual(["capPostMoney"]);
    expect(seed("Post money ($M): 12")).toEqual(["capPostMoney"]);
    expect(seed("Fully diluted (millions): 10.24")).toEqual(["capFullyDiluted"]);
    expect(seed("Available (thousands): 410")).toEqual(["capPoolAvailable"]);
    // A scale alone counts only in brackets and a short one only with a currency, a label on the line before never, and a number's own code wins.
    expect(seed("Post money M: 12")).toEqual([]);
    expect(seed("Length (m): 10.24")).toEqual([]);
    expect(seed("Post money ($M):\n12")).toEqual([]);
    expect(seed("Post money (EUR): $12M")).toEqual(["capPostMoney"]);
  });
  it("checks numbers typed, in a series or charted by equality, with their unit and a currency for money", () => {
    const m = capPlaceMatches(
      [
        { where: "slides.2.blocks.1", values: [{ value: 12_000_000, unit: "money", currency: "USD" }] },
        { where: "slides.2.blocks.2", values: [{ value: 12_000_000, unit: "money" }] },
        { where: "slides.3.blocks.1", values: [{ value: 9 }, { value: 10_240_000, unit: "count" }] },
        { where: "slides.4.blocks.1", values: [{ value: 4_000_000, unit: "money", currency: "USD" }] },
        { where: "slides.5.blocks.1", values: [{ value: 1_200_000, unit: "money", currency: "USD" }] },
        { where: "slides.6.blocks.1", values: [{ value: 3_000_000, unit: "money", currency: "USD" }, { value: 3, unit: "count" }] },
        { where: "slides.7.blocks.1", values: [{ value: 12_000_000, unit: "percent" }, { value: null }] },
      ],
      [],
      TODAY,
    );
    expect(m.map((x) => [x.where, x.meaning])).toEqual([
      ["slides.2.blocks.1", "capPostMoney"],
      ["slides.3.blocks.1", "capFullyDiluted"],
      ["slides.5.blocks.1", "capConvertiblesInvested"],
    ]);
    expect(capValueMatch({ value: 0.21, unit: "money", currency: "USD" }, TODAY)?.meaning).toBe("capFmvPerShare");
    expect(capValueMatch({ value: 3_000_000, unit: "money", currency: "USD" }, TODAY)).toBeNull();
  });

  it("matches a typed round number that equals a cap figure, however few digits it shows, and never one near it", () => {
    const round = capValuesOf([
      read("round_values", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capPostMoney: 20_000_000 } }]),
      read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_000_000 } }]),
    ]);
    const typed = (v: { value: number; unit?: string; currency?: string | null }) => capPlaceMatches([{ where: "slides.2.blocks.1", values: [v] }], [], round).map((m) => m.meaning);
    expect(typed({ value: 20_000_000, unit: "money", currency: "USD" })).toEqual(["capPostMoney"]);
    expect(typed({ value: 10_000_000, unit: "count" })).toEqual(["capFullyDiluted"]);
    expect(typed({ value: 10_000_000 })).toEqual(["capFullyDiluted"]);
    // Equality, not the two digit rule words follow: $20M in words matches a $19.85M post money, a typed 20,000,000 doesn't.
    expect(typed({ value: 20_000_000, unit: "money" })).toEqual([]);
    expect(typed({ value: 19_999_999, unit: "money", currency: "USD" })).toEqual([]);
    expect(capValueMatch({ value: 20_000_000, unit: "money", currency: "USD" }, FORMS)).toBeNull();
    // Before anything is read, a typed number could match when it is money with a currency, or a count of 10,000 or more.
    expect(capCouldMatch([{ where: "b", values: [{ value: 20_000_000, unit: "money", currency: "USD" }] }])).toBe(true);
    expect(capCouldMatch([{ where: "b", values: [{ value: 10_000, unit: "count" }] }])).toBe(true);
    expect(capCouldMatch([{ where: "b", values: [{ value: 9_999, unit: "count" }] }])).toBe(false);
    expect(capCouldMatch([{ where: "b", values: [{ value: 20_000_000, unit: "money" }] }])).toBe(false);
  });

  it("judges new figures by place, and keeps a rewrite of a figure that matched the same cap figure there", () => {
    const at = (key: string, text: string): CapPlace => ({ where: key, text });
    expect(capPlaceMatches([at("answer", "Post money was $12M.")], [at("answer", "We closed at $12M.")], TODAY)).toEqual([]);
    // The same figure in another place is new there.
    expect(capPlaceMatches([at("slides.2.headline", "$12M post")], [at("slides.1.headline", "$12M post")], TODAY).map((x) => x.where)).toEqual(["slides.2.headline"]);
    // A slide's place goes by its key, so a slide moved keeps what it held.
    expect(capPlaceMatches([{ where: "slides.3.headline", key: "s_ab.headline", text: "$12M post" }], [{ where: "slides.2.headline", key: "s_ab.headline", text: "$12M post" }], TODAY)).toEqual([]);
    // "$19.85M" rewritten as "$19.9M" matches the same post money, so it is kept.
    expect(capPlaceMatches([at("answer", "Valued at $19.9M.")], [at("answer", "Valued at $19.85M.")], FORMS)).toEqual([]);
    expect(capPlaceMatches([at("answer", "Valued at $19.9M and 10.2 million shares.")], [at("answer", "Valued at $19.85M.")], FORMS).map((x) => x.meaning)).toEqual(["capFullyDiluted"]);
    expect(capPlaceMatches([{ where: "slides.1.blocks.1", values: [{ value: 12_000_000, unit: "money", currency: "USD" }] }], [{ where: "slides.1.blocks.1", values: [{ value: 12_000_000, unit: "money", currency: "USD" }] }], TODAY)).toEqual([]);
  });

  it("keeps a figure only by the same cap figure: the same value in another unit or currency there before keeps nothing", () => {
    const at = (text: string): CapPlace => ({ where: "slides.3.points.2", key: "s.points", text });
    const was = (text: string): CapPlace => ({ where: "slides.3.points.1", key: "s.points", text });
    for (const old of ["12 million bookings a year", "We serve 12,000,000 patients", "A EUR 12M grant"]) {
      expect(capPlaceMatches([at("Our post money was $12M")], [was(old)], TODAY).map((x) => x.meaning), old).toEqual(["capPostMoney"]);
      expect(capPlacesThatCouldMatch([at("Our post money was $12M")], [was(old)]), old).toHaveLength(1);
    }
    // A typed count there before keeps no money of the same value.
    expect(capPlaceMatches([{ where: "b", values: [{ value: 12_000_000, unit: "money", currency: "USD" }] }], [{ where: "b", values: [{ value: 12_000_000 }] }], TODAY).map((x) => x.where)).toEqual(["b"]);
    // The same figure said the same way needs no read at all.
    expect(capPlacesThatCouldMatch([at("Our post money was $12M")], [was("Raised at $12M")])).toEqual([]);
  });

  it("keeps a figure only when it shows the cap figure no more closely than the old one there did", () => {
    const at = (text: string): CapPlace => ({ where: "answer", text });
    // A rounded "$20M" there before never lets the exact post money in beside it, nor a closer "$19.9M".
    expect(capPlaceMatches([at("We are raising $20M this spring, after a $19,850,000 post money.")], [at("We are raising $20M this spring.")], FORMS).map((x) => x.meaning)).toEqual(["capPostMoney"]);
    expect(capPlaceMatches([at("Valued at $19.9M.")], [at("Valued at $20M.")], FORMS).map((x) => x.meaning)).toEqual(["capPostMoney"]);
    // The same or a rounder figure is kept, and anything after the exact figure was there.
    expect(capPlaceMatches([at("Valued at twenty million dollars.")], [at("Valued at $20M.")], FORMS)).toEqual([]);
    expect(capPlaceMatches([at("Valued at $20M.")], [at("Valued at $19.9M.")], FORMS)).toEqual([]);
    expect(capPlaceMatches([at("Valued at $19,850,000.")], [at("Valued at $19.85M.")], FORMS)).toEqual([]);
    // A number typed is exact: one there before keeps any figure for it, and a new one is kept only after an exact one.
    const block = (value: number, text?: string): CapPlace => ({ where: "b", values: [{ value, unit: "money", currency: "USD" }], ...(text ? { text } : {}) });
    expect(capPlaceMatches([{ where: "b", text: "Post money $19.9M" }], [block(19_850_000)], FORMS)).toEqual([]);
    expect(capPlaceMatches([block(19_850_000)], [{ where: "b", text: "Post money $19.9M" }], FORMS).map((x) => x.meaning)).toEqual(["capPostMoney"]);
    expect(capPlaceMatches([block(19_850_000)], [{ where: "b", text: "Post money $19.85M" }], FORMS)).toEqual([]);
  });

  it("never lets a reader's could hide an exact match: the same value said with no scale there before is new beside one said with a scale", () => {
    // Round 12: a one digit figure counts only with a scale, so "3e6" before keeps nothing and "3 million" after must be read and compared.
    const values = [{ meaning: "capFullyDiluted" as const, connector: "Carta", connectionId: "dcn_cap", money: false, currency: null, value: 3_000_000 }];
    for (const [old, now] of [["Fully diluted: 3e6 shares", "Fully diluted: 3 million shares"], ["Fully diluted: 3e6 shares", "\u5b8c\u5168\u5e0c\u8584\u5316\u5f8c3\u767e\u4e07\u682a"]]) {
      const places: CapPlace[] = [{ where: "answer", text: now! }];
      const before: CapPlace[] = [{ where: "answer", text: old! }];
      expect(capPlaceMatches(places, before, values).map((x) => x.meaning), now).toEqual(["capFullyDiluted"]);
      expect(capPlacesThatCouldMatch(places, before, { reader: true }), now).toHaveLength(1);
    }
  });

  it("never lets a rounder guess there before, such as an investor's question, unlock the exact figure", () => {
    // What a caller passing an investor's "around $20M?" as before would let in, and what it gets with the brand's own words only.
    const answer: CapPlace[] = [{ where: "answer", text: "Close: $19,850,000." }];
    expect(capPlaceMatches(answer, [], FORMS).map((x) => x.meaning)).toEqual(["capPostMoney"]);
    expect(capPlaceMatches(answer, [{ where: "answer", text: "Is your post money around $20M?" }], FORMS).map((x) => x.meaning)).toEqual(["capPostMoney"]);
  });

  it("says whether a write could match at all before anything is read", () => {
    expect(capCouldMatch([{ where: "answer", text: "We have 2 offices, 12% churn." }])).toBe(false);
    // One significant digit counts with a currency or a scale word (the owner's rule, round 11b), and then matches only exactly.
    // For a member who can't read the cap table it could match only as money with both, or with a per share word.
    expect(capCouldMatch([{ where: "answer", text: "We passed $1M ARR" }])).toBe(true);
    expect(capCouldMatch([{ where: "answer", text: "2 million bookings" }])).toBe(false);
    expect(capCouldMatch([{ where: "answer", text: "2 million bookings" }], [], { reader: true })).toBe(true);
    for (const t of ["Thanks a million", "From $9 a month per seat", "We charge $0.05 per message", "1\u4e07\u4ef6\u306e\u6ce8\u6587"]) {
      expect(capCouldMatch([{ where: "answer", text: t }]), t).toBe(false);
      expect(capCouldMatch([{ where: "answer", text: t }], [], { reader: true }), t).toBe(true);
    }
    for (const t of ["Post money \u20ac2 million", "Post money 2 Mio. USD", "Post money \u20b92 crore", "Exercise price: $2 a share", "Option strike: $2"]) expect(capCouldMatch([{ where: "answer", text: t }]), t).toBe(true);
    expect(capCouldMatch([{ where: "slides.1.headline", text: "Traction" }, { where: "slides.1.blocks.1", values: [{ value: 5, unit: "count" }] }])).toBe(false);
    expect(capCouldMatch([{ where: "answer", text: "1,200 clinics" }])).toBe(false);
    expect(capCouldMatch([{ where: "answer", text: "$12M" }], [{ where: "answer", text: "$12M" }])).toBe(false);
    expect(capCouldMatch([{ where: "answer", text: "$12M" }])).toBe(true);
    expect(capCouldMatch([{ where: "answer", text: "10.2 million shares" }])).toBe(true);
    expect(capCouldMatch([{ where: "slides.1.blocks.1", values: [{ value: 12_000_000, unit: "money", currency: "USD" }] }])).toBe(true);
  });

  it("finds where each matching figure is in some words, for a caller that shows them", () => {
    const t = "Post money $19.9M, $3M raised, 10.23 million shares and twenty million dollars again.";
    expect(capFiguresIn(t, FORMS).map((f) => [t.slice(f.at, f.end), f.meaning, f.connector])).toEqual([
      ["$19.9M", "capPostMoney", "Carta"],
      ["10.23 million", "capFullyDiluted", "Carta"],
      ["twenty million dollars", "capPostMoney", "Carta"],
    ]);
    expect(capFiguresIn(t, [])).toEqual([]);
    // One number is one figure with one span, the whole figure: its code, digits, scale and the code after.
    // A code is read on its number's own line only, so a code before a line break is never the next figure's.
    const two = "Post money 19,850,000 USD, then 10,234,567 shares; 19,850,000 USD\n10,234,567 shares";
    expect(capFiguresIn(two, FORMS).map((f) => [two.slice(f.at, f.end), f.meaning])).toEqual([
      ["19,850,000 USD", "capPostMoney"],
      ["10,234,567", "capFullyDiluted"],
      ["19,850,000 USD", "capPostMoney"],
      ["10,234,567", "capFullyDiluted"],
    ]);
    // A code between two figures on one line is a reading of each, so it is in the span of the one that matches.
    const rupees = capValuesOf([read("round_values", [{ keys: { day: "2026-05-05", currency: "INR" }, m: { capPostMoney: 19_850_000 } }])]);
    for (const [text, caps, span] of [
      ["Post money \u20ac18.2M (USD 19,850,000)", FORMS, "USD 19,850,000"],
      ["EUR 18.2M USD 19.85M", FORMS, "USD 19.85M"],
      ["Our post money was Rs 1,98,50,000 in May.", rupees, "Rs 1,98,50,000"],
      ["Post money Rs 1.985 crore.", rupees, "Rs 1.985 crore"],
    ] as const) {
      expect(capFiguresIn(text, caps).map((f) => text.slice(f.at, f.end))).toEqual([span]);
    }
    // Read from the normalised text, placed in the words as written: full width, Arabic and zero width characters stay in the span.
    const wide = "Post money \uff04\uff11\uff19\uff0c\uff18\uff15\uff10\uff0c\uff10\uff10\uff10 USD; \u0661\u0660\u066c\u0662\u0663\u0664\u066c\u0665\u0666\u0667 shares, then 19\u200b,850,000 USD.";
    expect(capFiguresIn(wide, FORMS).map((f) => [wide.slice(f.at, f.end), f.meaning])).toEqual([
      ["\uff04\uff11\uff19\uff0c\uff18\uff15\uff10\uff0c\uff10\uff10\uff10 USD", "capPostMoney"],
      ["\u0661\u0660\u066c\u0662\u0663\u0664\u066c\u0665\u0666\u0667", "capFullyDiluted"],
      ["19\u200b,850,000 USD", "capPostMoney"],
    ]);
    // Two parts of one number joined by spaces alone are one figure, shown whole; scale words in other languages run to their code.
    const parts = "Post money $19 million 850 thousand, or nineteen million eight hundred fifty thousand dollars, or 1985\u4e07\u30c9\u30eb, or 19,85 millones de d\u00f3lares.";
    expect(capFiguresIn(parts, FORMS).map((f) => [parts.slice(f.at, f.end), f.meaning])).toEqual([
      ["$19 million 850 thousand", "capPostMoney"],
      ["nineteen million eight hundred fifty thousand dollars", "capPostMoney"],
      ["1985\u4e07\u30c9\u30eb", "capPostMoney"],
      ["19,85 millones de d\u00f3lares", "capPostMoney"],
    ]);
  });
});

describe("capFigureReadingsIn, every figure with every way it may be read, for Carta in the Room", () => {
  const spans = (t: string) => capFigureReadingsIn(t).map((f) => t.slice(f.at, f.end));
  const values = (t: string) => capFigureReadingsIn(t).map((f) => [t.slice(f.at, f.end), ...f.readings.map((r) => r.value)]);
  it("gives every figure where it is written, single digits and zero too, which the matcher never matches", () => {
    const t = "Fully diluted 10,240,000 in 4 classes, 0 debt, $19.8M post and zero notes";
    expect(spans(t)).toEqual(["10,240,000", "4", "0", "$19.8M", "zero"]);
    const [fd, four, zero, post, word] = capFigureReadingsIn(t);
    expect(fd!.readings).toEqual([{ value: 10_240_000, precision: 1, currency: null, percent: false, perShare: false, decimals: 0 }]);
    expect(four!.readings).toEqual([{ value: 4, precision: 1, currency: null, percent: false, perShare: false, decimals: 0 }]);
    expect(zero!.readings.map((r) => r.value)).toEqual([0]);
    expect(post!.readings).toMatchObject([{ value: 19_800_000, currency: "$", percent: false, perShare: false, decimals: 1 }]);
    expect(word!.readings.map((r) => r.value)).toEqual([0]);
    expect(capFigureReadingsIn("   ")).toEqual([]);
  });
  it("says how many digits are written after a decimal mark, however the number is written", () => {
    const decimals = (t: string) => capFigureReadingsIn(t).flatMap((f) => f.readings.map((r) => r.decimals));
    expect(decimals("19.8")).toEqual([1]);
    expect(decimals("19,800,000")).toEqual([0]);
    expect(decimals("$.21 a share")).toEqual([2]);
    expect(decimals("1,5 Mio. EUR")).toEqual([1]);
    expect(decimals("1\u00bd million")).toEqual([0]);
    expect(decimals("nineteen point eight five million dollars")).toEqual([2]);
    expect(decimals("1.5\u5104\u5186")).toEqual([1]);
  });
  it("reads percents, prices per share, scales, currencies by kind, every reading of a code that is a word too, and ranges", () => {
    expect(capFigureReadingsIn("12 bps")[0]!.readings).toMatchObject([{ value: 12, percent: true }]);
    expect(capFigureReadingsIn("$0.21 per share")[0]!.readings).toMatchObject([{ value: 0.21, currency: "$", perShare: true }]);
    expect(values("3 dozen, 12 hundred and $12 grand")).toEqual([["3 dozen", 36], ["12 hundred", 1200], ["$12 grand", 12_000]]);
    expect(capFigureReadingsIn("12 francs, \u20bf12 and 12 grand").map((f) => f.readings.map((r) => r.currency))).toEqual([["fr"], ["*"], ["*"]]);
    expect(capFigureReadingsIn("PHP 45")[0]!.readings.map((r) => r.currency)).toEqual(["PHP", null]);
    expect(values("between 1.5 and 2 million")).toEqual([["1.5", 1.5, 1_500_000], ["2 million", 2_000_000]]);
  });
  it("gives each part of a number in two parts, and the whole as one more figure over both", () => {
    expect(values("10 million 410,000 options")).toEqual([["10 million", 10_000_000], ["10 million 410,000", 10_410_000], ["410,000", 410_000]]);
    expect(values("$12M 2026 round")).toEqual([["$12M", 12_000_000], ["2026", 2026]]);
  });
  it("is the matcher's own reading: a figure it matches is a figure here, in the same place", () => {
    for (const t of ["Valued at $19.9M", "Fully diluted, 10,240,000 shares.", "Strike price: PHP 45", "1億2千万円"]) {
      const found = capFiguresIn(t, TODAY);
      for (const f of found) expect(capFigureReadingsIn(t).some((g) => g.at === f.at && g.end === f.end), t).toBe(true);
    }
  });
});

describe("normaliseFigureText, the text a figure is read from", () => {
  it("reads digits from any script, full width signs and marks, and Arabic separators", () => {
    expect(normaliseFigureText("\uff04\uff11\uff19\uff0c\uff18\uff15\uff10")).toBe("$19,850");
    expect(normaliseFigureText("\u0661\u0669\u066c\u0668\u0665\u0660\u066b\u0665")).toBe("19,850.5");
    expect(normaliseFigureText("\u06f1\u06f9 \u0967\u096f \u09e7\u09ef \u0e51\u0e59")).toBe("19 19 19 19");
    expect(normaliseFigureText("\ud835\udfcf\ud835\udfd7")).toBe("19");
  });
  it("turns figure, thin and narrow spaces into a space, and drops invisible characters wherever they are", () => {
    expect(normaliseFigureText("19\u2007850\u2009000\u202f000")).toBe("19 850 000 000");
    expect(normaliseFigureText("$\u200b19\u200c,850\u2060,0\u00ad00\u200dM")).toBe("$19,850,000M");
    expect(normaliseFigureText("a\u200bb \ud83d\udc68\u200d\ud83d\udc69")).toBe("ab \ud83d\udc68\ud83d\udc69");
    expect(normaliseFigureText("USD\u200e 19,850,000")).toBe("USD 19,850,000");
  });
  it("keeps unit signs as they are, so a size never becomes a number and a scale", () => {
    expect(normaliseFigureText("10\u33a1 and 12\u338f")).toBe("10\u33a1 and 12\u338f");
    expect(normaliseFigureText("\uff11\uff10\uff4d")).toBe("10m");
  });
  it("drops the marks that set a direction next to a digit", () => {
    expect(normaliseFigureText("$\u200e19,850,000 and US$\u200f19,850,000 and \u202a19\u202c,850")).toBe("$19,850,000 and US$19,850,000 and 19,850");
  });
  it("drops every format character next to a digit, in runs, and reads the Arabic comma as a group mark", () => {
    expect(normaliseFigureText("\u06f1\u06f9\u060c\u06f8\u06f5\u06f0\u060c\u06f0\u06f0\u06f0")).toBe("19,850,000");
    expect(normaliseFigureText("$\u061c\u2066\u206919\ufeff,850\u0600,000")).toBe("$19,850,000");
  });
  it("keeps the rial and rupee signs as signs, which NFKC would turn into letters, so they read before a number", () => {
    expect(normaliseFigureText("\ufdfc12M")).toBe("\ufdfc12M");
    expect(normaliseFigureText("\u20a815,00,000")).toBe("\u20a815,00,000");
    expect(readsAs("\u20a815,00,000", 1_500_000, "INR")).toBe(true);
    expect(readsAs("\ufdfc12M", 12_000_000, "riyal")).toBe(true);
  });
  it("leaves plain text, superscripts and other number signs as they are", () => {
    const plain = "Post money $19.85M, 10,234,567 shares.";
    expect(normaliseFigureText(plain)).toBe(plain);
    expect(normaliseFigureText("10\u00b2 and \u00bd and \u2469")).toBe("10\u00b2 and \u00bd and \u2469");
  });
});

describe("time", () => {
  it("normalises and reads in time linear in the text's length", () => {
    const ms = (f: () => unknown) => {
      f();
      const t0 = performance.now();
      f();
      return performance.now() - t0;
    };
    // Each takes a few milliseconds, where a pass quadratic in the length takes seconds. The limits are generous, for a busy machine.
    expect(ms(() => normaliseFigureText("\u200b".repeat(20_000)))).toBeLessThan(500);
    const numbers = Array.from({ length: 10_000 }, (_, i) => String(i % 100)).join(" ").slice(0, 30_000);
    expect(ms(() => capPlaceMatches([{ where: "answer", text: numbers }], [{ where: "answer", text: numbers.slice(0, 15_000) }], FORMS))).toBeLessThan(500);
    expect(ms(() => capCouldMatch([{ where: "answer", text: `$19 million${" ".repeat(30_000)}x 850 thousand` }]))).toBeLessThan(500);
    // Space groups read in one pass, however many (round 10 m1: 120 KB of " 000" groups then a digit).
    const groups = `1${" 000".repeat(30_000)} 1`;
    expect(groups.length).toBeGreaterThan(120_000);
    expect(ms(() => capCouldMatch([{ where: "answer", text: groups }]))).toBeLessThan(500);
    // A label's colon is looked for in the 8 characters before a number only (round 11 m-1). Four times the text costs about
    // four times the time, where a search back to the start costs 14 to 18 times; a ratio holds on a busy machine.
    const best = (f: () => unknown) => Math.min(...[0, 1, 2].map(() => ms(f)));
    const small = "1 ".repeat(30_000), big = "1 ".repeat(120_000);
    expect(big.length).toBe(240_000);
    expect(best(() => capFigureReadingsIn(big)) / best(() => capFigureReadingsIn(small))).toBeLessThan(7);
  }, 60_000);
});

/** A thousand and a million in each language a brand writes in (LANGUAGES), each read as a count with no currency. */
const SCALE_WORDS: Record<string, { thousand: string[]; million: string[] }> = {
  en: { thousand: ["thousand"], million: ["million", "millions"] },
  de: { thousand: ["Tausend", "Tsd."], million: ["Million", "Millionen", "Mio."] },
  fr: { thousand: ["mille"], million: ["million", "millions"] },
  nl: { thousand: ["duizend"], million: ["miljoen"] },
  es: { thousand: ["mil"], million: ["mill\u00f3n", "millones"] },
  it: { thousand: ["mila", "mille"], million: ["milione", "milioni"] },
  pt: { thousand: ["mil"], million: ["milh\u00e3o", "milh\u00f5es"] },
  sv: { thousand: ["tusen"], million: ["miljon", "miljoner"] },
  nb: { thousand: ["tusen"], million: ["million", "millioner"] },
  da: { thousand: ["tusind"], million: ["million", "millioner", "mio."] },
  fi: { thousand: ["tuhat", "tuhatta"], million: ["miljoona", "miljoonaa", "milj."] },
  pl: { thousand: ["tys.", "tysi\u0105ce", "tysi\u0119cy"], million: ["milion", "miliony", "milion\u00f3w"] },
  ja: { thousand: ["\u5343"], million: ["\u767e\u4e07"] },
  ko: { thousand: ["\ucc9c"], million: ["\ubc31\ub9cc"] },
};

describe("a thousand and a million in every language a brand writes in", () => {
  it("has the words for each language in LANGUAGES, so a language added there fails until it has them", () => {
    for (const lang of Object.keys(LANGUAGES)) {
      expect(SCALE_WORDS[lang]?.thousand.length, lang).toBeGreaterThan(0);
      expect(SCALE_WORDS[lang]?.million.length, lang).toBeGreaterThan(0);
    }
  });
  it("reads each as its scale", () => {
    const counts = capValuesOf([read("option_pool", [{ keys: {}, m: { capPoolReserved: 750_000 } }]), read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 12_000_000 } }])]);
    for (const [lang, words] of Object.entries(SCALE_WORDS)) {
      const sep = lang === "ja" || lang === "ko" ? "" : " ";
      for (const w of words.thousand) expect(capFiguresIn(`750${sep}${w}`, counts).map((f) => f.meaning), `${lang} ${w}`).toEqual(["capPoolReserved"]);
      for (const w of words.million) expect(capFiguresIn(`12${sep}${w}`, counts).map((f) => f.meaning), `${lang} ${w}`).toEqual(["capFullyDiluted"]);
    }
  });
});

/** Short forms that are a scale only with a currency ("12 k" after a space, "12 mm", "12 Md"), as digitsFound reads them. */
const WITH_CURRENCY = new Set(["k", "m", "b", "mm", "mn", "mill", "md", "mds", "mdr", "mia", "mi", "bi", "bil", "bln"]);
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
const readsAs = (text: string, value: number, currency: string | null) => capFigureReadingsIn(text).some((f) => f.readings.some((r) => near(r.value, value) && r.currency === currency));

describe("each brand language's words for a figure (FIGURE_WORDS)", () => {
  it("has a thousand, a million, a billion, a dollar and the euro for each language in LANGUAGES, so a language added there fails until it has them", () => {
    for (const lang of Object.keys(LANGUAGES)) {
      const words = FIGURE_WORDS[lang];
      for (const kind of ["thousand", "million", "billion"] as const) expect(words?.[kind].length, `${lang} ${kind}`).toBeGreaterThan(0);
      expect((words?.money.$?.length ?? 0) + (words?.money.USD?.length ?? 0), `${lang} dollar`).toBeGreaterThan(0);
      expect(words?.money.EUR?.length, `${lang} euro`).toBeGreaterThan(0);
    }
  });
  it("reads each scale word as its scale, as a count and as money, and each currency word as its currency", () => {
    for (const [lang, words] of Object.entries(FIGURE_WORDS)) {
      const sep = lang === "ja" || lang === "ko" ? "" : " ";
      const money = Object.entries(words.money);
      for (const [scale, list] of [[1e3, words.thousand], [1e6, words.million], [1e9, words.billion]] as const) {
        for (const w of list) {
          if (!WITH_CURRENCY.has(w.toLowerCase().replace(/\./g, ""))) expect(readsAs(`12${sep}${w}`, 12 * scale, null), `${lang} ${w}`).toBe(true);
          expect(money.some(([currency, said]) => readsAs(`12${sep}${w}${sep}${said[0]}`, 12 * scale, currency)), `${lang} ${w} with a currency`).toBe(true);
        }
      }
      for (const [currency, said] of money) for (const w of said) expect(readsAs(`19,85${sep}${words.million[0]}${sep}${w}`, 19_850_000, currency), `${lang} ${w}`).toBe(true);
    }
  });
  it("reads a scale and a currency in one, before or after a number", () => {
    for (const [text, value, currency] of [
      ["198,5 MSEK", 198_500_000, "SEK"],
      ["MEUR 19,85", 19_850_000, "EUR"],
      ["19,85 MNOK", 19_850_000, "NOK"],
      ["19,85 MDKK", 19_850_000, "DKK"],
      ["MUSD 19.85", 19_850_000, "USD"],
      ["TSEK 19 850", 19_850_000, "SEK"],
      ["TEUR 19.850", 19_850_000, "EUR"],
      ["500 kEUR", 500_000, "EUR"],
      ["12 Mkr", 12_000_000, "kr"],
    ] as const) expect(readsAs(text, value, currency), text).toBe(true);
  });
});

/** Languages whose number words are read elsewhere: English by WORDS; Japanese and Korean number words are a known limit. */
const NUMBERS_ELSEWHERE = new Set(["en", "ja", "ko"]);
const TENS = [20, 30, 40, 50, 60, 70, 80, 90];
const readingsOf = (text: string) => capFigureReadingsIn(text).flatMap((f) => f.readings);

describe("each brand language's number words (round 12 X7)", () => {
  it("has zero to twenty, each ten and a hundred for each language in LANGUAGES, so a language added there fails until it has them", () => {
    for (const lang of Object.keys(LANGUAGES)) {
      if (NUMBERS_ELSEWHERE.has(lang)) continue;
      const words = FIGURE_WORDS[lang]?.numbers?.words ?? {};
      for (const v of [...Array.from({ length: 21 }, (_, i) => i), ...TENS, 100]) expect(words[v]?.trim(), `${lang} ${v}`).toBeTruthy();
    }
  });
  it("reads every form of every number before the language's scale words, with its currency, and never zero", () => {
    for (const [lang, fw] of Object.entries(FIGURE_WORDS)) {
      const million = fw.million.find((w) => w.toLowerCase() !== "million")!;
      const thousand = fw.thousand.find((w) => !w.includes("."))!;
      const euro = fw.money.EUR![0]!;
      for (const [v, forms] of Object.entries(fw.numbers?.words ?? {})) {
        for (const form of forms.split(" ")) {
          const value = Number(v);
          expect(readsAs(`${form} ${million} ${euro}`, value * 1e6, "EUR"), `${lang} ${form} ${million}`).toBe(value > 0);
          expect(readsAs(`${form} ${thousand} ${euro}`, value * 1e3, "EUR"), `${lang} ${form} ${thousand}`).toBe(value > 0);
        }
      }
    }
  });
  it("reads numbers in parts as each language writes them: in one word, with a hyphen, or with spaces and its word for and", () => {
    for (const [text, value, currency] of [
      ["zweihundertdreiundzwanzig Millionen Euro", 223e6, "EUR"],
      ["Bewertung: dreiundzwanzig Millionen Euro", 23e6, "EUR"],
      ["tweehonderd twee\u00ebntwintig miljoen euro", 222e6, "EUR"],
      ["tv\u00e5hundrafemtio miljoner kronor", 250e6, "SEK"],
      ["tjue\u00e5tte millioner kroner", 28e6, "kr"],
      ["\u00e5tteogtyve millioner kroner", 28e6, "kr"],
      ["to hundrede og halvtreds millioner kroner", 250e6, "kr"],
      ["kaksisataakaksikymment\u00e4kaksi miljoonaa euroa", 222e6, "EUR"],
      ["kahdellakymmenell\u00e4 miljoonalla eurolla", 20e6, "EUR"],
      ["duecentoventitr\u00e9 milioni di euro", 223e6, "EUR"],
      ["ventotto milioni di euro", 28e6, "EUR"],
      ["cento e vinte milh\u00f5es de reais", 120e6, "BRL"],
      ["ciento veintid\u00f3s millones de euros", 122e6, "EUR"],
      ["deux cent quatre-vingt-dix-neuf millions d'euros", 299e6, "EUR"],
      ["soixante-douze millions d'euros", 72e6, "EUR"],
      ["vingt et un millions d'euros", 21e6, "EUR"],
      ["dwie\u015bcie dwadzie\u015bcia dwa miliony z\u0142otych", 222e6, "PLN"],
      ["dwunastoma milionami z\u0142otych", 12e6, "PLN"],
      ["zweitausend Euro", 2e3, "EUR"],
      ["kaksituhatta euroa", 2e3, "EUR"],
      ["Post money: acht Mio. Euro", 8e6, "EUR"],
      ["ocho mil millones de d\u00f3lares", 8e9, "$"],
    ] as const) expect(readsAs(text, value, currency), text).toBe(true);
  });
  it("never reads a number word alone, before another language's scale word, before million after anything but one, or two numbers apart as one", () => {
    for (const t of ["Das kostet zw\u00f6lf Euro.", "We grew to million-dollar ARR.", "fire million", "ocho millions", "zw\u00f6lf Mitarbeiter und acht Standorte"]) expect(capFigureReadingsIn(t), t).toEqual([]);
    expect(readsAs("zwischen zwei und zwanzig Millionen Nutzer", 22e6, null)).toBe(false);
    expect(readsAs("zwischen zwei und zwanzig Millionen Nutzer", 2e6, null)).toBe(true);
    expect(readsAs("entre treinta y cuarenta millones de d\u00f3lares", 70e6, "$")).toBe(false);
    expect(readsAs("entre treinta y cuarenta millones de d\u00f3lares", 30e6, "$")).toBe(true);
    expect(readsAs("3acht Millionen Euro", 8e6, "EUR")).toBe(false);
    // English "to" is Danish and Norwegian two only before a scale word in lower case that a currency or a share word follows (round 13).
    for (const t of ["Huge thanks to Mio, our new designer.", "The wheat goes to mill.", "Send the deck to Mia EUR team"]) expect(capFigureReadingsIn(t), t).toEqual([]);
    for (const [t, value, currency] of [["to millioner kroner", 2e6, "kr"], ["to mio. kr.", 2e6, "kr"], ["to mia. kroner", 2e9, "kr"], ["to millioner aksjer", 2e6, null], ["to millioner norske kroner", 2e6, "NOK"], ["NOK to millioner", 2e6, "NOK"], ["to mio. \u20ac", 2e6, "EUR"]] as const) expect(readsAs(t, value, currency), t).toBe(true);
  });
  it("shows a number that ends in a hundred to the hundred, as WORDS shows two hundred, and keeps the places of the words", () => {
    expect(readingsOf("doscientos millones de d\u00f3lares")).toEqual(readingsOf("two hundred million dollars"));
    expect(readingsOf("doscientos cincuenta millones de d\u00f3lares")).toEqual([expect.objectContaining({ value: 250e6, precision: 1e6 })]);
    const text = "Valuation: zweihunderttausend Euro, then acht Millionen Euro.";
    expect(capFigureReadingsIn(text).map((f) => text.slice(f.at, f.end))).toEqual(["zweihunderttausend Euro", "acht Millionen Euro"]);
  });
});

describe("number words, pieces and multiples (round 11 X6)", () => {
  it("says a pair of numbers in hundreds, never as a sum: nineteen fifty is 1950, never 69", () => {
    for (const [t, v] of [["nineteen fifty options", 1950], ["twenty twenty", 2020], ["nineteen fifty-five", 1955], ["one twenty", 120], ["twenty-one", 21], ["one hundred and twenty three", 123], ["a hundred twenty five thousand", 125_000]] as const) {
      expect(readsAs(t, v, null), t).toBe(true);
    }
    expect(readsAs("nineteen fifty options", 69, null)).toBe(false);
  });
  it("reads pc after a count of four or more digits, or a grouped one, as pieces, and after a smaller one as per cent", () => {
    expect(capFigureReadingsIn("Common: 7,450 pc").flatMap((f) => f.readings)).toContainEqual(expect.objectContaining({ value: 7450, percent: false }));
    expect(capFigureReadingsIn("12 pc").flatMap((f) => f.readings)).toEqual([expect.objectContaining({ value: 12, percent: true })]);
  });
  it("reads a price with a decimal comma both ways when a per share word is near, and only then", () => {
    expect(readsAs("Preis je Aktie: 1,235 EUR", 1.235, "EUR")).toBe(true);
    expect(readsAs("Preis je Aktie: 1,235 EUR", 1235, "EUR")).toBe(true);
    expect(readsAs("Umsatz: 1,235 EUR", 1.235, "EUR")).toBe(false);
    expect(readsAs("Price per share: 1,235 USD", 1.235, "USD")).toBe(false);
  });
  it("reads groups after a comma and a space as one more figure over the parts, which stay", () => {
    const figures = capFigureReadingsIn("Post money $19, 850, 000");
    expect(figures.map((f) => [f.at, f.end])).toEqual([[11, 14], [11, 24], [16, 19], [21, 24]]);
    expect(readsAs("Post money $19, 850, 000", 19_850_000, "$")).toBe(true);
    expect(readsAs("Rounds: 12, 34, 560", 1_234_560, null)).toBe(false);
  });
  it("never reads a multiple after number words, and keeps a big grouped number before x at the end of a cell", () => {
    for (const t of ["Revenue grew twenty-five times.", "a twelve-fold return"]) expect(capFigureReadingsIn(t), t).toEqual([]);
    expect(capFiguresIn("Fully diluted | 10,240,000 x", TODAY).map((f) => f.meaning)).toEqual(["capFullyDiluted"]);
    expect(capFiguresIn("Grew 10,240,000 x faster", TODAY)).toEqual([]);
  });
});

describe("ranges", () => {
  it("read a lower bound with the upper bound's scale only across a bare dash, a tilde or a spaced range word", () => {
    for (const t of ["We reach 10-12 million patients", "10\u201312 million", "1.5\u301c2M", "1.5\u304b\u30892M", "1,5 bis 2 Millionen", "1.5 to 2 million"]) {
      const lower = t.startsWith("1") && !t.startsWith("10") ? 1_500_000 : 10_000_000;
      expect(readsAs(t, lower, null), t).toBe(true);
    }
    for (const t of ["Chapter 10 \u2014 15 million reasons to care.", "Step 12 - 20M rows migrated.", "Step 12 \u2013 20M rows"]) {
      expect(capFigureReadingsIn(t).flatMap((f) => f.readings).filter((r) => r.value >= 10_000_000 && r.value < 15_000_000), t).toEqual([]);
    }
  });
});

describe("one dot group", () => {
  it("reads both ways, as a decimal and as a group of thousands, in its currency", () => {
    for (const [text, values, currency] of [
      ["410.000 Optionen", [410, 410_000], null],
      ["750.000 \u20ac", [750, 750_000], "EUR"],
      ["1.250 EUR", [1.25, 1250], "EUR"],
    ] as const) for (const v of values) expect(readsAs(text, v, currency), `${text} ${v}`).toBe(true);
    // Two or more dot groups are one grouped number only.
    expect(readsAs("10.240.000", 10_240_000, null)).toBe(true);
    expect(readsAs("10.240.000", 10.24, null)).toBe(false);
    // More dotted parts after it are an address or a version, never thousands.
    for (const t of ["IP 192.168.1.1 port 8080", "Version 1.234.5"]) expect(capCouldMatch([{ where: "answer", text: t }]), t).toBe(false);
    // Before a Chinese, Japanese or Korean scale the dot is a decimal point.
    expect(readsAs("USD 1.985\u4e07", 19_850, "USD")).toBe(true);
    expect(readsAs("USD 1.985\u4e07", 19_850_000, "USD")).toBe(false);
  });
});

describe("currency words that are ordinary words too (round 13 I-1)", () => {
  it("read as a plain number only beside weak money, never beside money a scale, a group or two decimals say", () => {
    const read = (t: string) => readingsOf(t).map((r) => [r.value, r.currency]);
    expect(read("O\u015bmiu milion\u00f3w z\u0142otych")).toEqual([[8e6, "PLN"]]);
    expect(read("1 840 000 z\u0142otych")).toEqual([[1_840_000, "PLN"]]);
    expect(read("3,25 miljoonaa kruunua")).toEqual([[3_250_000, "kr"]]);
    expect(read("12 z\u0142otymi medalami")).toEqual([[12, "PLN"], [12, null]]);
    expect(read("120 kruunua")).toEqual([[120, "kr"], [120, null]]);
    expect(read("925 sterling silver")).toEqual([[925, null]]);
  });
});

describe("a decimal comma after groups (round 14 I-A and I-B)", () => {
  it("reads space groups and one dot group with a decimal comma as one amount, and a comma then three digits after space groups as no decimal", () => {
    const read = (t: string) => readingsOf(t).map((r) => [r.value, r.currency, r.decimals]);
    expect(read("24 600 000,00 \u20ac")).toEqual([[24_600_000, "EUR", 2]]);
    expect(read("24\u202f600\u202f000,5\u00a0z\u0142")).toEqual([[24_600_000.5, "PLN", 1]]);
    expect(read("500.000,00 \u20ac")).toEqual([[500_000, "EUR", 2]]);
    expect(read("R$ 1.250,5")).toEqual([[1_250.5, "BRL", 1]]);
    // "12 410,000%" may be 12 and 410,000, so the comma there is no decimal comma, as before round 14.
    const spans = (t: string) => capFigureReadingsIn(t).map((f) => t.slice(f.at, f.end));
    expect(spans("12 410,000%")).toEqual(["12 410"]);
    // More after one dot group and a comma is a list, not one amount.
    expect(spans("1.200,1.300")[0]).toBe("1.200");
  });
});

describe("phone numbers are never figures", () => {
  it("has phone nouns and call verbs for each language in LANGUAGES, so a language added there fails until it has them", () => {
    for (const lang of Object.keys(LANGUAGES)) {
      expect(PHONE_WORDS[lang]?.nouns.length, `${lang} nouns`).toBeGreaterThan(0);
      expect(PHONE_WORDS[lang]?.verbs.length, `${lang} verbs`).toBeGreaterThan(0);
    }
  });
  it("never reads a run of groups or long digits right after a phone noun, or a run that isn't one clean number after a call verb", () => {
    const could = (t: string) => capCouldMatch([{ where: "answer", text: t }]);
    expect(could("612 345 678")).toBe(true);
    expect(could("0612345678")).toBe(false);
    expect(could("612345678")).toBe(true);
    expect(could("12 345 67")).toBe(true);
    for (const [lang, { nouns, verbs }] of Object.entries(PHONE_WORDS)) {
      for (const w of nouns) for (const t of [`${w}: 612 345 678`, `${w}. 612345678`, `${w} 612-345-678`]) expect(could(t), `${lang} ${t}`).toBe(false);
      for (const w of verbs) {
        expect(could(`${w} 12 345 67`), `${lang} ${w}`).toBe(false);
        expect(could(`${w} 6123456789`), `${lang} ${w}`).toBe(false);
      }
    }
  });
  it("knows a phone number by its shape: after a plus sign, starting with a 0, or with two short groups on their own", () => {
    for (const t of ["Questions? Call me on +34 91 123 45 67.", "Ll\u00e1menos al 91 123 45 67.", "Tel. +41 44 123 45 67", "Tel. 044 123 45 67", "tel. +48 22 123 45 67", "Ring oss p\u00e5 08-123 456 78.", "Tel.: +49 30 123 456 78", "Kontakt: hej@acme.example, +46 8 123 456 78", "91 123 45 67", "044 123 45 67"]) {
      expect(capCouldMatch([{ where: "answer", text: t }]), t).toBe(false);
    }
    // Space groups that are numbers stay figures, a short group alone or a short group that starts thousands groups.
    const all = (t: string) => capFiguresIn(t, TODAY).map((f) => f.meaning);
    expect(all("10 240 000 2 classes")).toEqual(["capFullyDiluted"]);
    expect(all("Fully diluted 10 240 000 12 200 000 authorized")).toEqual(["capFullyDiluted", "capAuthorizedShares"]);
    for (const v of [10_000_000, 2_200_000, 1_500_000]) expect(readsAs("Class A 10 000 000 2 200 000 1 500 000", v, null), String(v)).toBe(true);
    expect(all("Mobile: 1 500 000 options")).toEqual(["capPoolReserved"]);
    // A run never starts inside a word, so a quarter or a year before a figure leaves it a figure.
    for (const [t, v] of [["Q3 77 million users", 77_000_000], ["FY24 12 million options", 12_000_000], ["H1 12 million", 12_000_000]] as const) {
      expect(readsAs(t, v, null), t).toBe(true);
      expect(capCouldMatch([{ where: "answer", text: t }]), t).toBe(true);
    }
    expect(capCouldMatch([{ where: "answer", text: "\u96fb\u8a7103 1234 5678" }])).toBe(false);
    // A short number before a figure with its own scale or currency, or before a million in groups, leaves it a figure.
    for (const [t, v, c] of [["Slide 12 10M shares", 10_000_000, null], ["1 10 million users", 10_000_000, null], ["Fig. 1 21 cents", 0.21, "*"], ["Class 1 10 000 000 3 votes", 10_000_000, null]] as const) {
      expect(readsAs(t, v, c), t).toBe(true);
    }
  });
});

describe("a price per share in every language a brand writes in", () => {
  it("has per share words for each language in LANGUAGES, so a language added there fails until it has them", () => {
    for (const lang of Object.keys(LANGUAGES)) expect(PER_SHARE_WORDS[lang]?.length, lang).toBeGreaterThan(0);
  });
  it("makes money from a code that is a word too a figure that could match for someone who can't read the cap table, only near one", () => {
    for (const [lang, words] of Object.entries(PER_SHARE_WORDS)) {
      for (const w of words) {
        expect(capCouldMatch([{ where: "answer", text: `${w} PHP 45` }]), `${lang} ${w}`).toBe(true);
        expect(capCouldMatch([{ where: "answer", text: `SAR 19.9 ${w}` }]), `${lang} ${w}`).toBe(true);
      }
    }
    for (const t of ["PHP 8.1", "COP 28", "UN SDG 10", "Strike\nPHP 45", "Surprise PHP 45", "SDG 10 is a shared goal.", "J'ai pris le TOP 10 des clients.", "Striker PHP 45"]) {
      expect(capCouldMatch([{ where: "answer", text: t }]), t).toBe(false);
      // For someone who can read the cap table every reading could match, so the exact check decides.
      expect(capCouldMatch([{ where: "answer", text: t }], [], { reader: true }), t).toBe(true);
    }
  });
});

describe("never a figure: a percent, a multiple or an ordinal", () => {
  it("has percent and multiple words for each language in LANGUAGES", () => {
    for (const lang of Object.keys(LANGUAGES)) {
      expect(NOT_A_FIGURE.percent[lang]?.length, `${lang} percent`).toBeGreaterThan(0);
      expect(NOT_A_FIGURE.multiple[lang]?.length, `${lang} multiple`).toBeGreaterThan(0);
    }
  });
  it("never reads a number with one of them after or before it as a figure, where the same number alone matches", () => {
    expect(capFiguresIn("10,240,000", TODAY).map((f) => f.meaning)).toEqual(["capFullyDiluted"]);
    const texts: string[] = [];
    for (const [kind, langs] of Object.entries(NOT_A_FIGURE)) {
      for (const w of Object.values(langs).flat()) {
        // "pc" after a grouped count is pieces (round 11 X6), tested with number words, pieces and multiples.
        if (w === "pc") continue;
        texts.push(`10,240,000${w}`);
        if (kind === "percent" || (kind === "multiple" && /^\p{L}{3,}$/u.test(w))) texts.push(`10,240,000 ${w}`);
        if (kind === "multiple" && /^\p{L}{3,}$/u.test(w)) texts.push(`10,240,000-${w}`);
      }
    }
    for (const w of NOT_A_FIGURE_BEFORE) texts.push(`${w}10,240,000`);
    for (const t of texts) {
      expect(capFiguresIn(t, TODAY), t).toEqual([]);
      expect(capCouldMatch([{ where: "answer", text: t }]), t).toBe(false);
    }
  });
});
