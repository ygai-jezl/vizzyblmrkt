import { describe, expect, it, vi } from "vitest";
import { metricReader } from "./metrics";
import { outlineFor } from "./outlines";
import type { RaisePack } from "./pack";
import { answerOf, fixClaims, revisePrompt, reviseSchema, settledNeeds, type TextCtx } from "./rewrite";
import { ACME, NOW, block, preSeedSlides, weeksOf } from "./testing/fixtures";
import type { Slide } from "./types";

// The shared rewrite core works from a deck's kind, its slides and the pack alone: no saved deck.

const pack: RaisePack = {
  brandName: "Acme",
  parts: { identity: [], customers: [], problem: [], site: [], product: [], edge: [], competition: [], team: [], goal: [] },
  lines: [{ id: "P1", text: "Acme counts stock for small shops.", label: "website" }],
  voice: null,
  numbers: { waitlist: { weeks: 12, hasData: true, band: "tens", trend: "rising" }, growth: { hasData: false }, launches: null },
  kind: null,
  menu: null,
  authors: [],
  missing: [],
};

function ctx(): TextCtx & { audience: "investor" } {
  const reader = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(5)), launches: async () => null });
  return { outline: outlineFor("investor", "pre_seed"), pack, reader, now: NOW, stage: "pre_seed", audience: "investor" };
}

function slides(): Slide[] {
  const s = preSeedSlides();
  s[3] = { ...s[3]!, layout: "chart", headline: "{{mb_aaaaaaaa}} teams signed up, strong demand", blocks: [block()] };
  return s;
}

describe("the rewrite core", () => {
  it("writes the revise prompt for a deck's kind and slides, with no saved deck", () => {
    const deck = slides();
    const prompt = revisePrompt({ audience: "lender", stage: "loan" }, deck, [{ ref: "T1", kind: "rewrite", id: deck[1]!.id, ask: "Say it plainly" }], pack, NOW);
    expect(prompt).toContain("a bank or other lender, for a business loan");
    expect(prompt).toContain('T1: rewrite slide 2. Asked: "Say it plainly"');
    expect(prompt).toContain('Number {{mb_aaaaaaaa}}: 4,310 (Sign-ups to your launches, 12 weeks to 26 Nov, Seen by YouGrow, 26 Nov).');
    expect(prompt).toContain("N1 waitlistSignups");
    expect(JSON.stringify(reviseSchema())).toContain('"month"');
    // No menu: nothing adds the Needs for numbers, so the model still writes them, as in S1.
    expect(prompt).not.toContain("Needs for numbers are added by YouGrow");
    expect(prompt).toContain('- When something the slide needs is not in the deck, the pack or the numbers, leave it out and add a short "needs" line saying what is missing. Never guess.');
    const withMenu = revisePrompt({ audience: "investor", stage: "seed" }, deck, [], { ...pack, menu: { evidence: { version: 1, outline: "investor_seed", kind: "app", rows: [], missing: [], alsoHeld: [] }, lines: [], measures: [] } }, NOW);
    expect(withMenu).toContain("- Needs for numbers are added by YouGrow: write a need only for words that are missing.");
    expect(withMenu).not.toContain("When something the slide needs");
    expect(withMenu).not.toContain("[[");
  });

  it("tells the model the noun after a count, \"of\" a share's noun, and none after a change", () => {
    const deck = slides();
    const share = block({ id: "mb_share001", meaning: "activationRate", unit: "share", value: 41, display: "41%", noun: "people", name: "People who finished getting started on Acme app", weeks: undefined, periodWords: "as of 26 Nov" });
    const change = block({ id: "mb_change01", meaning: "signupGrowth", unit: "percent", value: 20, display: "+20%", noun: "sign-ups", name: "Sign-up growth" });
    const count = block({ id: "mb_count001", noun: "sign-ups" });
    deck[2] = { ...deck[2]!, blocks: [count, share, change] };
    const prompt = revisePrompt({ audience: "investor", stage: "pre_seed" }, deck, [{ ref: "T1", kind: "rewrite", id: deck[2]!.id, ask: "" }], pack, NOW);
    const line = (id: string) => prompt.split("\n").find((l) => l.startsWith(`Number {{${id}}}`))!;
    expect(line("mb_count001")).toContain('Write "sign-ups" after it.');
    expect(line("mb_share001")).toContain('Write "of people" after it.');
    expect(line("mb_change01")).not.toContain("Write");
  });

  it("reads the model's slides by task, past T9 too, and nothing from an answer it can't read", () => {
    const answer = answerOf({ slides: [{ task: "T12", headline: "Twelfth", notes: "" }, { task: "T12", headline: "Again", notes: "" }, { task: "slide 3", headline: "No", notes: "" }] });
    expect([...answer!.keys()]).toEqual(["T12"]);
    expect(answer!.get("T12")!.headline).toBe("Twelfth");
    expect(answerOf("not an answer")).toBeNull();
  });

  it("clears a Need for evidence when a number of that evidence lands, typed or filled", () => {
    const needs = [
      { id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "recurring_revenue" },
      { id: "nd_bbbbbbbb", text: "burn and runway", evidence: "burn_runway" },
      { id: "nd_cccccccc", text: "team bios" },
    ];
    const mrr = block({ id: "mb_mrrmrr01", meaning: "typed", about: "mrr", unit: "money", currency: "GBP", value: 6200, display: "£6,200", source: { kind: "typed" } });
    expect(settledNeeds("traction", [mrr], needs, "investor_seed").map((n) => n.text)).toEqual(["burn and runway", "team bios"]);
    // An amount that doesn't say what it is clears no evidence.
    expect(settledNeeds("ask", [block({ id: "mb_burnburn", meaning: "typed", unit: "money", source: { kind: "typed" } })], needs, "investor_seed")).toHaveLength(3);
    expect(settledNeeds("traction", [], needs, "investor_seed")).toEqual(needs);
  });
});

describe("the fix pass", () => {
  const usage = {} as never;

  it("rewrites every slide that claims more than its number, in one call, with every message", async () => {
    const generate = vi.fn(async () => JSON.stringify({ slides: [{ task: "T1", headline: "{{mb_aaaaaaaa}} sign-ups in {{mb_aaaaaaaa:period}}", points: [], notes: "We count each sign-up." }] }));
    const out = await fixClaims(slides(), ctx(), { generate: generate as never, usage });
    expect(generate).toHaveBeenCalledTimes(1);
    const calls = generate.mock.calls as unknown as Array<[string, { timeoutMs: number }]>;
    const [prompt, opts] = calls[0]!;
    expect(prompt).toContain("T1: rewrite slide 4.");
    // All of them, not only the two the Checks tab shows.
    for (const said of ["says teams", "says strong"]) expect(prompt).toContain(said);
    expect(opts.timeoutMs).toBe(30_000);
    expect(out.fixed).toEqual([4]);
    expect(out.slides[3]).toMatchObject({ headline: "{{mb_aaaaaaaa}} sign-ups in {{mb_aaaaaaaa:period}}", blocks: [block()], ai: { prompt: "raise.deck_revise@3" } });
  });

  it("makes no call when nothing overclaims, and keeps the slides when the call fails", async () => {
    const generate = vi.fn(async () => null);
    const honest = preSeedSlides();
    expect(await fixClaims(honest, ctx(), { generate: generate as never, usage })).toEqual({ slides: honest, fixed: [] });
    expect(generate).not.toHaveBeenCalled();
    // A slide with no number keeps its words: the scale check stays a hint there.
    const market = preSeedSlides().map((s) => (s.section === "market" ? { ...s, headline: "Millions of small shops count stock by hand" } : s));
    expect(await fixClaims(market, ctx(), { generate: generate as never, usage })).toEqual({ slides: market, fixed: [] });
    expect(generate).not.toHaveBeenCalled();
    const failing = vi.fn(async () => Promise.reject(new Error("down")));
    const deck = slides();
    const kept = await fixClaims(deck, ctx(), { generate: failing as never, usage });
    expect(kept).toEqual({ slides: deck, fixed: [] });
  });
});
