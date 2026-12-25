import { describe, expect, it } from "vitest";
import { MEASURES } from "@/lib/metrics/measures";
import { block, NOW } from "./testing/fixtures";
import {
  agreeWithOne,
  asOfWords,
  clock,
  countWords,
  dayWords,
  formatValue,
  keepTokens,
  daysWordsFor,
  labelWords,
  monthLabel,
  monthWords,
  monthsWordsFor,
  ONE_OF,
  periodWordsFor,
  renderText,
  segmentsOf,
  slideWordsOf,
  talkSeconds,
  talkTime,
  textOf,
  tokenIdsIn,
  typedPeriodWords,
  wordsOf,
} from "./text";

const B = block({ id: "mb_aaaaaaaa", display: "4,310", periodWords: "12 weeks to 26 Nov" });

describe("number tokens", () => {
  it("split text into runs and tokens, and back again unchanged", () => {
    const text = "{{mb_aaaaaaaa}} people joined in {{mb_aaaaaaaa:period}}.";
    const segs = segmentsOf(text);
    expect(segs).toEqual([
      { kind: "block", id: "mb_aaaaaaaa", part: "display" },
      { kind: "text", text: " people joined in " },
      { kind: "block", id: "mb_aaaaaaaa", part: "period" },
      { kind: "text", text: "." },
    ]);
    expect(textOf(segs)).toBe(text);
    expect(segmentsOf("No numbers here")).toEqual([{ kind: "text", text: "No numbers here" }]);
    expect(tokenIdsIn(text)).toEqual(["mb_aaaaaaaa"]);
  });

  it("render with the block's display and period words", () => {
    expect(renderText("{{mb_aaaaaaaa}} joined the waitlist in {{mb_aaaaaaaa:period}}", [B])).toBe("4,310 joined the waitlist in 12 weeks to 26 Nov");
  });

  it("render a token for a removed block as nothing, and drop it on save", () => {
    expect(renderText("Up {{mb_zzzzzzzz}} this year", [B])).toBe("Up this year");
    expect(keepTokens("{{mb_aaaaaaaa}} and {{mb_zzzzzzzz}}", new Set(["mb_aaaaaaaa"]))).toBe("{{mb_aaaaaaaa}} and ");
    // Not a token: the wrong shape is plain text.
    expect(renderText("{{b1}} stays", [B])).toBe("{{b1}} stays");
  });
});

describe("words and talk time", () => {
  it("count words in the notes, and on the slide without its notes", () => {
    expect(countWords("One idea a slide.  The headline says the point.")).toBe(9);
    const s = { headline: "{{mb_aaaaaaaa}} joined", points: ["A real problem"], blocks: [B], notes: "Say it in four words." };
    expect(wordsOf(s)).toBe(5);
    expect(slideWordsOf({ ...s, compare: undefined, people: [{ name: "Sam Lee", role: "Founder", line: "Ran shops" }] })).toBe(2 + 3 + 2 + 1 + 2);
  });

  it("works talk time out at 150 words a minute, rounded", () => {
    expect(talkSeconds(150)).toBe(60);
    expect(talkSeconds(75)).toBe(30);
    expect(talkSeconds(1)).toBe(0);
    expect(talkSeconds(3)).toBe(1);
    expect(talkTime(40)).toBe("40 seconds");
    expect(talkTime(60)).toBe("1 minute");
    expect(talkTime(200)).toBe("3 minutes");
    expect(clock(75)).toBe("1:15");
  });
});

describe("formatting", () => {
  it("formats counts, money, percents, shares and 'a month'", () => {
    expect(formatValue({ value: 4310, unit: "count" })).toBe("4,310");
    expect(formatValue({ value: 14200, unit: "money", currency: "GBP", per: "month" })).toBe("£14,200 a month");
    expect(formatValue({ value: 6200, unit: "money", currency: "USD", per: null })).toBe("$6,200");
    expect(formatValue({ value: 2.5, unit: "money", currency: "EUR", per: "year" })).toBe("€2.5 a year");
    expect(formatValue({ value: 18.4, unit: "percent" })).toBe("+18%");
    expect(formatValue({ value: -5, unit: "percent" })).toBe("-5%");
    // A share is a part of a whole, never a rise: no sign.
    expect(formatValue({ value: 41.2, unit: "share" })).toBe("41%");
    expect(formatValue({ value: 108.4, unit: "share" })).toBe("108%");
    // Under 10% a whole one would say something else, so it keeps one decimal.
    for (const [value, shown] of [[3.1, "3.1%"], [3.0952, "3.1%"], [7.5, "7.5%"], [0.4, "0.4%"], [0, "0%"], [3, "3%"], [9.94, "9.9%"], [9.96, "10%"], [10.2, "10%"]] as const) expect(formatValue({ value, unit: "share" }), String(value)).toBe(shown);
    // A change stays whole.
    expect(formatValue({ value: 3.1, unit: "percent" })).toBe("+3%");
    expect(formatValue({ value: null, unit: "count" })).toBe("");
  });

  it("labels a number with where it came from and its date, with the year only outside this one", () => {
    expect(labelWords(block({ asOf: NOW.toISOString() }), NOW)).toBe("Seen by YouGrow, 26 Nov");
    expect(labelWords(block({ source: { kind: "typed" }, asOf: NOW.toISOString() }), NOW)).toBe("Typed by you, 26 Nov");
    expect(labelWords(block({ source: { kind: "typed", from: "your till" }, asOf: "2025-03-02T00:00:00.000Z" }), NOW)).toBe("Typed by you, from your till, 2 Mar 2025");
    expect(dayWords("2026-01-09T00:00:00.000Z", NOW)).toBe("9 Jan");
    expect(periodWordsFor(12, NOW.toISOString(), NOW)).toBe("12 weeks to 26 Nov");
    expect(asOfWords(NOW.toISOString(), NOW)).toBe("as of 26 Nov");
  });
});

describe("period words for real numbers", () => {
  it("say months, days, a typed month and none plainly", () => {
    expect(monthWords("2026-10")).toBe("Oct 2026");
    expect(monthWords("2026-10-31")).toBe("Oct 2026");
    expect(monthWords("nonsense")).toBe("");
    expect(monthLabel("2026-08-01", NOW)).toBe("Aug");
    expect(monthLabel("2025-12-01", NOW)).toBe("Dec 2025");
    expect(monthsWordsFor(3, "2026-10-31")).toBe("3 months to Oct 2026");
    expect(daysWordsFor(28, "2026-11-24", NOW)).toBe("28 days to 24 Nov");
    expect(typedPeriodWords("2026-10", false)).toBe("Oct 2026");
    expect(typedPeriodWords("2026-09", true)).toBe("12 months to Sep 2026");
    expect(formatValue({ value: 0, unit: "money", none: true })).toBe("None");
    expect(labelWords(block({ source: { kind: "connected", connector: "Search Console" } }), NOW)).toBe("Seen by YouGrow, from Search Console, 26 Nov");
    expect(labelWords(block({ source: { kind: "product" } }), NOW)).toBe("Seen by YouGrow, 26 Nov");
  });
});

describe("a figure of exactly 1", () => {
  const one = block({ id: "mb_oneoneon", display: "1", periodWords: undefined });
  const said = (text: string, b = one) => renderText(text, [b]);

  it("gets the singular of what it counts, and are, were or have to match", () => {
    expect(said("{{mb_oneoneon}} people joined the waitlist.")).toBe("1 person joined the waitlist.");
    expect(said("{{mb_oneoneon}} people have joined")).toBe("1 person has joined");
    expect(said("{{mb_oneoneon}} people are on the waitlist")).toBe("1 person is on the waitlist");
    expect(said("{{mb_oneoneon}} active people were invited")).toBe("1 active person was invited");
    expect(said("We have {{mb_oneoneon}} sign-ups, {{mb_oneoneon}} customers and {{mb_oneoneon}} key actions.")).toBe("We have 1 sign-up, 1 customer and 1 key action.");
    expect(said("{{mb_oneoneon}} People joined")).toBe("1 Person joined");
  });

  it("leaves every other figure, other words and a removed number alone", () => {
    for (const display of ["0", "2", "1,240", "£1", "1%", "+1%", "11"]) expect(said("{{mb_oneoneon}} people are here", { ...one, display })).toBe(`${display} people are here`);
    expect(said("{{mb_oneoneon}} people-first teams")).toBe("1 people-first teams");
    expect(said("{{mb_oneoneon}}, people say")).toBe("1, people say");
    expect(said("1 people typed by hand")).toBe("1 people typed by hand");
    expect(said("{{mb_gonegone}} people")).toBe(" people");
  });

  it("keeps the token, so a script's chip still shows its number", () => {
    expect(agreeWithOne("{{mb_oneoneon}} people joined", [one])).toBe("{{mb_oneoneon}} person joined");
  });

  it("knows the singular of every noun a counted number has", () => {
    const nouns = [...new Set(MEASURES.filter((m) => m.unit === "count" && m.noun).map((m) => m.noun!))];
    expect(nouns.length).toBeGreaterThan(3);
    expect(nouns.filter((n) => !Object.hasOwn(ONE_OF, n))).toEqual([]);
  });
});
