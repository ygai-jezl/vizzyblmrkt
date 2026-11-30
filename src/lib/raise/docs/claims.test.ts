import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { CLAIMS_SHOWN, CLAIM_RULES, bandOf, claimsIn, trendOf } from "./claims";
import { CHECK_CODES, deckChecks } from "./checks";
import { block, preSeedSlides, slide } from "./testing/fixtures";
import type { MetricBlock, Slide } from "./types";

/** One launch's people: 6 on the Acme beta list, as of 26 Nov. */
const launch = (over: Partial<MetricBlock> = {}) =>
  block({ id: "mb_launch01", meaning: "launchSignups", grain: "total", weeks: undefined, launchId: "cmp_beta", name: "People on Acme beta", value: 6, display: "6", periodWords: "as of 26 Nov", source: { kind: "audience" }, ...over });

/** The first dev deck's traction slide: 6 people on one launch, worded as weekly demand from teams. */
const firstDevSlide = (): Slide =>
  slide({
    section: "traction",
    layout: "big_number",
    headline: "Weekly sign-ups show strong early demand from marketing teams",
    points: ["Total sign-ups reached {{mb_launch01}} teams"],
    blocks: [launch()],
  });

const weekSeries = (values: number[]) => values.map((value, i) => ({ label: `W${i + 1}`, value }));
const rules = (s: Partial<Slide>) => claimsIn(slide(s)).map((c) => c.rule);

describe("sizes and trends for the model", () => {
  it("say how big a figure is in bands, never the figure", () => {
    expect([null, 0, 6, 9, 10, 99, 100, 312, 999, 1000, 1180, 2_000_000, -40].map(bandOf)).toEqual([
      null,
      "under_10",
      "under_10",
      "under_10",
      "tens",
      "tens",
      "hundreds",
      "hundreds",
      "hundreds",
      "thousands",
      "thousands",
      "thousands",
      "tens",
    ]);
  });

  it("say rising or falling only past 10% between halves, and too few on a first half under 10", () => {
    expect(trendOf([5, 5, 5, 6, 6, 6])).toBe("rising");
    expect(trendOf([6, 6, 6, 5, 5, 5])).toBe("falling");
    expect(trendOf([10, 10, 10, 11])).toBe("flat");
    expect(trendOf([2, 2, 2, 10, 10, 10])).toBe("too_few");
    expect(trendOf([4])).toBe("too_few");
    // With an odd count the middle point sits in neither half.
    expect(trendOf([10, 1000, 12])).toBe("rising");
  });
});

describe("words that say more than the number", () => {
  it("catch the first dev deck's slide on noun, grain, scope and strength, in that order, with their words", () => {
    const claims = claimsIn(firstDevSlide());
    expect(claims.map((c) => [c.rule, c.said])).toEqual([
      ["noun", "teams"],
      ["grain", "weekly"],
      ["scope", "total sign-ups"],
      ["strength", "strong"],
    ]);
    expect(claims.map((c) => c.message)).toEqual([
      "This slide says teams, but the number counts people on one launch. Say people.",
      "This slide says weekly, but its number is a count as of now.",
      "This slide says total sign-ups, but the number is one launch's people.",
      "This slide says strong. Give the number plainly instead.",
    ]);
    for (const c of claims) {
      expect(dashesIn(c.message)).toEqual([]);
      expect(aiTellsIn(c.message)).toEqual([]);
    }
  });

  it("show the Checks tab the first two only, noun and grain", () => {
    expect(CLAIMS_SHOWN).toBe(2);
    expect(CHECK_CODES).toContain("claim_beyond_number");
    const s = firstDevSlide();
    const shown = deckChecks({ audience: "investor", slides: [...preSeedSlides().filter((x) => x.section !== "traction"), s] }).filter((c) => c.code === "claim_beyond_number");
    expect(shown.map((c) => [c.slideId, c.message])).toEqual([
      [s.id, "This slide says teams, but the number counts people on one launch. Say people."],
      [s.id, "This slide says weekly, but its number is a count as of now."],
    ]);
  });

  it("fire nothing on honest copy", () => {
    expect(rules({ headline: "{{mb_launch01}} people have joined the Acme beta list", points: ["{{mb_launch01:period}}, from one launch"], blocks: [launch()] })).toEqual([]);
    const weekly = block({ id: "mb_weekly01", grain: "week", value: 492, display: "492", series: weekSeries([30, 35, 38, 40, 41, 41, 42, 44, 44, 45, 46, 46]) });
    expect(rules({ headline: "{{mb_weekly01}} sign-ups a week, rising since spring", blocks: [weekly] })).toEqual([]);
    // A word like "new" or "more" may sit between the figure and its noun.
    expect(rules({ headline: "{{mb_weekly01}} new sign-ups in {{mb_weekly01:period}}", blocks: [weekly] })).toEqual([]);
    // A slide with no number makes no claim over one, and the clean deck stays quiet.
    expect(rules({ headline: "Raising to reach our next milestone fast", blocks: [] })).toEqual([]);
    expect(deckChecks({ audience: "investor", slides: preSeedSlides() }).filter((c) => c.code === "claim_beyond_number")).toEqual([]);
  });

  it("find a noun the block doesn't count, past a word like paying", () => {
    expect(claimsIn(slide({ headline: "{{mb_launch01}} paying customers on the beta", blocks: [launch()] }))[0]).toMatchObject({ rule: "noun", said: "customers" });
    expect(claimsIn(slide({ headline: "{{mb_launch01}} sign ups on the beta", blocks: [launch()] }))[0]).toMatchObject({
      rule: "noun",
      said: "sign-ups",
      message: "This slide says sign-ups, but the number counts people on one launch. Say people.",
    });
    const total = block({ id: "mb_total001" });
    expect(claimsIn(slide({ headline: "{{mb_total001}} people joined our launches", blocks: [total] }))[0]).toMatchObject({
      rule: "noun",
      message: "This slide says people, but the number counts sign-ups to all your launches. Say sign-ups.",
    });
    // A percent has no noun after it.
    const growth = block({ id: "mb_growth01", meaning: "signupGrowth", value: 20, unit: "percent", display: "+20%" });
    expect(rules({ headline: "{{mb_growth01}} more sign-ups than the weeks before", blocks: [growth] })).toEqual([]);
  });

  it("let a typed amount a month or a series by month satisfy monthly, and nothing else", () => {
    const perMonth = block({ id: "mb_typed001", meaning: "typed", name: "Monthly sales", value: 14200, unit: "money", currency: "GBP", per: "month", display: "£14,200 a month", periodWords: undefined, source: { kind: "typed", from: "your till" } });
    expect(rules({ headline: "Monthly sales of {{mb_typed001}} all year round", blocks: [perMonth] })).toEqual([]);
    const series = { ...perMonth, id: "mb_typed002", per: null, grain: "month" as const, series: weekSeries([12, 14, 13, 15]) };
    expect(rules({ headline: "Sales each month, from {{mb_typed002}}", blocks: [series] })).toEqual([]);
    const once = { ...perMonth, id: "mb_typed003", per: null };
    expect(claimsIn(slide({ headline: "Monthly sales of {{mb_typed003}}", blocks: [once] }))).toEqual([
      { rule: "grain", said: "monthly", message: "This slide says monthly, but its number is one figure, not one a week or a month." },
    ]);
    // A typed number keeps "total" to itself: no launch or product block on the slide.
    expect(rules({ headline: "Total sign-ups of {{mb_typed003}}", blocks: [once] })).toEqual([]);
  });

  it("allow growth words only over a growth figure above 0 or a series that rises", () => {
    expect(rules({ headline: "Sign-ups to the beta keep growing", blocks: [launch()] })).toEqual(["growth"]);
    const up = block({ id: "mb_growth01", meaning: "signupGrowth", value: 20, unit: "percent", display: "+20%" });
    expect(rules({ headline: "Sign-ups growing {{mb_growth01}} on the weeks before", blocks: [up] })).toEqual([]);
    const down = { ...up, value: -5, display: "-5%" };
    expect(rules({ headline: "Sign-ups growing {{mb_growth01}} on the weeks before", blocks: [down] })).toEqual(["growth"]);
    const rising = block({ id: "mb_weekly01", grain: "week", series: weekSeries([10, 12, 11, 20, 22, 25]) });
    expect(rules({ headline: "Sign-ups climbing week on week", blocks: [rising] })).toEqual([]);
  });

  it("allow a scale word only when a figure on the slide reaches it, on any slide", () => {
    const hundreds = block({ id: "mb_total001", value: 312, display: "312" });
    expect(claimsIn(slide({ headline: "Thousands of sign-ups, {{mb_total001}} so far", blocks: [hundreds] }))).toEqual([
      { rule: "scale", said: "thousands", message: "This slide says thousands, but no number on it shows that. Insert a number instead." },
    ]);
    expect(rules({ headline: "Hundreds of sign-ups: {{mb_total001}} so far", blocks: [hundreds] })).toEqual([]);
    expect(rules({ headline: "Thousands of sign-ups: {{mb_total001}} so far", blocks: [{ ...hundreds, value: 1180, display: "1,180" }] })).toEqual([]);
    expect(rules({ section: "market", headline: "Millions of small shops count stock by hand", blocks: [] })).toEqual(["scale"]);
  });

  it("keep at most one message a rule, in the rule order", () => {
    const s = slide({ headline: "{{mb_launch01}} teams and {{mb_launch01}} companies, weekly and monthly", blocks: [launch()] });
    const claims = claimsIn(s);
    expect(claims.map((c) => c.rule)).toEqual(["noun", "grain"]);
    expect(CLAIM_RULES).toEqual(["noun", "grain", "scope", "strength", "growth", "scale"]);
  });
});
