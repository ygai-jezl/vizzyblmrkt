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

  it("never call a level over months a total", () => {
    const mrr = block({ id: "mb_mrrmrr01", meaning: "mrr", grain: "total", weeks: undefined, months: 12, value: 610, unit: "money", currency: "GBP", display: "£610", name: "Monthly recurring revenue" });
    const said = claimsIn(slide({ headline: "{{mb_mrrmrr01}} of recurring revenue, growing weekly", blocks: [mrr] })).find((c) => c.rule === "grain");
    expect(said?.message).toBe("This slide says weekly, but its number is a count as of now.");
    // Read by month, it is each month's figure at that month's end.
    const run = block({ ...mrr, id: "mb_mrrmrr02", grain: "month", series: [{ label: "Sep", value: 600 }, { label: "Oct", value: 610 }] });
    const byMonth = claimsIn(slide({ headline: "{{mb_mrrmrr02}} of recurring revenue, growing weekly", blocks: [run] })).find((c) => c.rule === "grain");
    expect(byMonth?.message).toBe("This slide says weekly, but its number is each month's figure at that month's end, over 12 months.");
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
    expect(claimsIn(slide({ headline: "{{mb_launch01}} paying customers on the beta", blocks: [launch()] }))[0]).toMatchObject({
      rule: "noun",
      said: "paying customers",
      message: "This slide says paying customers, but the number counts people on one launch. Say people.",
    });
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
    // A typed amount for one month (its period) is a month's too.
    const forMonth = { ...perMonth, id: "mb_typed004", per: null, period: "2026-10", periodWords: "Oct 2026", display: "£14,200" };
    expect(rules({ headline: "Monthly sales of {{mb_typed004}} in {{mb_typed004:period}}", blocks: [forMonth] })).toEqual([]);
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

  it("never let a word like active or paying pass over people who aren't counted as that", () => {
    const product = (meaning: "productUsers" | "activeProductUsers") =>
      block({ id: "mb_product1", meaning, grain: "total", weeks: undefined, productId: "pc_acme", name: "People on Acme app", value: 312, display: "312", noun: "people", periodWords: "all time", source: { kind: "product" } });
    // Everyone ever signed up to a product: people, never users, active or paying.
    for (const [headline, said] of [
      ["{{mb_product1}} users on Acme app", "users"],
      ["{{mb_product1}} active users on Acme app", "active users"],
      ["{{mb_product1}} paying users on Acme app", "paying users"],
      ["{{mb_product1}} active people on Acme app", "active people"],
    ] as const) {
      expect(claimsIn(slide({ headline, blocks: [product("productUsers")] }))[0], headline).toMatchObject({ rule: "noun", said });
    }
    expect(claimsIn(slide({ headline: "{{mb_product1}} users on Acme app", blocks: [product("productUsers")] }))[0]!.message).toBe(
      "This slide says users, but the number counts people signed up to one product. Say people.",
    );
    // Over one launch, a word that claims more fires; one that claims nothing doesn't.
    expect(rules({ headline: "{{mb_launch01}} engaged people on the beta", blocks: [launch()] })).toEqual(["noun"]);
    expect(rules({ headline: "{{mb_launch01}} new people on the beta", blocks: [launch()] })).toEqual([]);
    expect(rules({ headline: "{{mb_launch01}} different people on the beta", blocks: [launch()] })).toEqual([]);
    // Active over active people is what it counts.
    expect(rules({ headline: "{{mb_product1}} active users in {{mb_product1:period}}", blocks: [product("activeProductUsers")] })).toEqual([]);
    expect(rules({ headline: "{{mb_product1}} active people in {{mb_product1:period}}", blocks: [product("activeProductUsers")] })).toEqual([]);
  });

  it("find who the people are anywhere on a slide with a count, and a few words past a figure", () => {
    // The fix pass could keep the headline's teams with an honest point: the slide still fires.
    const rewrite = claimsIn(slide({ headline: "Early demand from marketing teams", points: ["{{mb_launch01}} people have joined the Acme beta list"], blocks: [launch()] }));
    expect(rewrite).toEqual([{ rule: "noun", said: "teams", message: "This slide says teams, but the number counts people on one launch. Say people." }]);
    expect(claimsIn(slide({ headline: "{{mb_launch01}} marketing teams on the beta", blocks: [launch()] }))[0]).toMatchObject({ rule: "noun", said: "teams" });
    for (const who of ["companies", "customers", "clients", "businesses"]) expect(rules({ headline: `Sign-ups from ${who}: {{mb_launch01}} people`, blocks: [launch()] })).toEqual(["noun"]);
    // A number that counts them, typed or not, makes the word honest.
    const paying = block({ id: "mb_paying01", meaning: "payingCustomers", grain: "total", weeks: undefined, name: "Paying customers", value: 41, display: "41", noun: "customers", source: { kind: "connected", connector: "Acme Pay" } });
    expect(rules({ headline: "{{mb_paying01}} paying customers, and more customers each day", blocks: [paying] })).toEqual([]);
    const typed = block({ id: "mb_typed005", meaning: "typed", name: "Companies on a trial", value: 12, unit: "count", display: "12", source: { kind: "typed" } });
    expect(rules({ headline: "Companies trying Acme: {{mb_typed005}}, and {{mb_launch01}} people", blocks: [typed, launch()] })).toEqual([]);
    // No count on the slide: nothing to check the word against.
    expect(rules({ section: "problem", headline: "Small teams lose a day a week to stock counts", blocks: [] })).toEqual([]);
  });

  it("know the common ways to say growth, a week or a month, and strength", () => {
    for (const headline of ["Demand grows on the beta", "Sign-ups to the beta keep increasing", "Sign-ups surging on the beta", "Early growth on the beta"]) {
      expect(rules({ headline: `${headline}: {{mb_launch01}} people`, blocks: [launch()] }), headline).toEqual(["growth"]);
    }
    for (const headline of ["People join week on week", "People join every week", "People join week over week"]) {
      expect(rules({ headline: `${headline}: {{mb_launch01}} people`, blocks: [launch()] }), headline).toEqual(["grain"]);
    }
    for (const headline of ["People join month on month", "People join every month"]) {
      expect(rules({ headline: `${headline}: {{mb_launch01}} people`, blocks: [launch()] }), headline).toEqual(["grain"]);
    }
    for (const word of ["Solid", "Remarkable", "Exceptional", "Booming", "Incredible", "Phenomenal"]) {
      expect(rules({ headline: `${word} demand: {{mb_launch01}} people`, blocks: [launch()] }), word).toEqual(["strength"]);
    }
    // A plan to grow is no claim, nor is growth beside an amount someone typed or a change, whose name it is.
    expect(rules({ headline: "{{mb_launch01}} people, and raising to grow the list", blocks: [launch()] })).toEqual([]);
    const raise = block({ id: "mb_raise001", meaning: "typed", name: "Raising", value: 500000, unit: "money", currency: "GBP", display: "£500,000", source: { kind: "typed" } });
    expect(rules({ section: "ask", headline: "Raising {{mb_raise001}} for growth", blocks: [raise] })).toEqual([]);
    const down = block({ id: "mb_growth01", meaning: "signupGrowth", value: -5, unit: "percent", display: "-5%" });
    expect(rules({ headline: "Sign-up growth: {{mb_growth01}} on the weeks before", blocks: [down] })).toEqual([]);
  });

  it("keep at most one message a rule, in the rule order", () => {
    const s = slide({ headline: "{{mb_launch01}} teams and {{mb_launch01}} companies, weekly and monthly", blocks: [launch()] });
    const claims = claimsIn(s);
    expect(claims.map((c) => c.rule)).toEqual(["noun", "grain"]);
    expect(CLAIM_RULES).toEqual(["noun", "grain", "scope", "strength", "growth", "scale"]);
  });
});

describe("a month's churn and net revenue retention", () => {
  const from = { grain: "total" as const, weeks: undefined, unit: "share" as const, source: { kind: "connected" as const, connector: "ChartMogul" } };
  const churn = (over: Partial<MetricBlock> = {}) => block({ id: "mb_churn001", meaning: "customerChurn", name: "Monthly customer churn", value: 3.1, display: "3.1%", noun: "customers", periodWords: "of 72 customers, Oct 2026", ...from, ...over });
  const kept = (value: number, over: Partial<MetricBlock> = {}) => block({ id: "mb_kept0001", meaning: "netRevenueRetention", name: "Net revenue retention", value, display: `${Math.round(value)}%`, periodWords: "12 months to Oct 2026", ...from, ...over });

  it("call churn monthly, since it is one month's, and never weekly", () => {
    expect(rules({ headline: "Monthly customer churn is {{mb_churn001}}", points: ["{{mb_churn001:period}}"], blocks: [churn()] })).toEqual([]);
    expect(claimsIn(slide({ headline: "Weekly churn is {{mb_churn001}}", blocks: [churn()] }))).toEqual([{ rule: "grain", said: "weekly", message: "This slide says weekly, but its number is one month's figure." }]);
  });

  it("call net revenue retention a year's, never a month's or a week's", () => {
    expect(rules({ headline: "Net revenue retention is {{mb_kept0001}}", points: ["{{mb_kept0001:period}}"], blocks: [kept(108.4)] })).toEqual([]);
    expect(claimsIn(slide({ headline: "Monthly retention is {{mb_kept0001}}", blocks: [kept(108.4)] }))).toEqual([{ rule: "grain", said: "monthly", message: "This slide says monthly, but its number is one figure for 12 months." }]);
  });

  it("let net revenue retention name the customers it is about, and nobody else", () => {
    // Beside a count of a launch's people, where the words are checked against what is counted.
    const beside = (who: string) => rules({ headline: `${who} from a year ago now pay {{mb_kept0001}} of what they did`, points: ["{{mb_launch01}} people joined the Acme beta list"], blocks: [kept(108.4), launch()] });
    expect(beside("Customers")).toEqual([]);
    expect(beside("Companies")).toEqual(["noun"]);
  });

  it("allow growth over net revenue retention above 100 only, and never over churn", () => {
    expect(rules({ headline: "Revenue from last year's customers is growing: {{mb_kept0001}}", blocks: [kept(108.4)] })).not.toContain("growth");
    for (const v of [100, 94.2]) expect(rules({ headline: "Revenue from last year's customers is growing: {{mb_kept0001}}", blocks: [kept(v)] }), String(v)).toContain("growth");
    expect(rules({ headline: "Our customer base is growing, with churn of {{mb_churn001}}", blocks: [churn({ value: 0, display: "0%" })] })).toContain("growth");
  });
});
