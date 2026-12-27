import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { block, slide } from "@/lib/raise/docs/testing/fixtures";
import type { MetricBlock } from "@/lib/raise/docs/types";
import { roomPageHtml } from "../pageHtml";
import { roomPageView } from "../pageView";
import { ROOM_KITS } from "../types";
import { storyFromDeck, storyNumberWords, storyNumbers, storySourceWords } from "./fill";
import { LAUNCH_WEEKS, MRR, TYPED, investorSlides, lenderSlides } from "./testing/deck";
import { RoomStorySchema, STORY_LIMITS, STORY_NUMBERS_BEFORE, STORY_PARTS, STORY_PART_KEYS, cleanStoryPart, cleanStoryParts, storyHasWords, storyShown, type RoomStory } from "./types";
import { storyPageView } from "./view";
import { ALL_STORY_STRINGS, STORY_PAGE_HEADS, STORY_PART_WORDS } from "./words";

/** Your story (RAISE_ROOM_STORY_ENABLED): its model, how a deck starts it, and the page it makes. Made-up brands. */

const NOW = new Date("2026-12-20T10:00:00.000Z");
const ACME = { brand: "Acme", statement: "Acme runs bookings for small clinics." };
const deck = (slides = investorSlides(), over: { title?: string; language?: string } = {}) => ({ title: "Acme seed", slides, ...over });
const story = (over: Partial<RoomStory> = {}): RoomStory => ({ on: true, kit: "investor", parts: { what: "Acme fills empty slots at small clinics" }, numbers: [], at: NOW.toISOString(), ...over });

describe("the story's model", () => {
  it("has the room's own lists, and each list's parts, numbers' place and words", () => {
    expect(RoomStorySchema.shape.kit.options).toEqual([...ROOM_KITS]);
    expect(Object.keys(STORY_PARTS).sort()).toEqual([...ROOM_KITS].sort());
    expect(new Set(Object.values(STORY_PARTS).flat())).toEqual(new Set(STORY_PART_KEYS));
    for (const kit of ROOM_KITS) expect(STORY_PARTS[kit]).toContain(STORY_NUMBERS_BEFORE[kit]);
    for (const k of STORY_PART_KEYS) expect(STORY_PART_WORDS[k]).toBeTruthy();
    // Only the opening line has no heading on the page.
    expect(STORY_PART_KEYS.filter((k) => !STORY_PAGE_HEADS[k])).toEqual(["what"]);
  });

  it("keeps a part as one line with no email address or link, cut to length", () => {
    expect(cleanStoryPart("  Bookings that\nfill themselves  ")).toBe("Bookings that fill themselves");
    const cleaned = cleanStoryPart("Ask alex@acme.example.test or see https://acme.example.test/deck today");
    expect(cleaned).not.toContain("@");
    expect(cleaned).not.toContain("http");
    expect(cleanStoryPart("x".repeat(400))).toHaveLength(STORY_LIMITS.part);
    // Only this list's parts are kept, and an empty one is left out.
    expect(cleanStoryParts("investor", { what: "Acme fills slots", problem: "  ", repays: "Out of sales" })).toEqual({ what: "Acme fills slots" });
    expect(cleanStoryParts("funding", { what: "A plant shop", repays: "Out of sales", ask: "£400,000" })).toEqual({ what: "A plant shop", repays: "Out of sales" });
  });

  it("shows only while it is on, for the room's own list, with something to show", () => {
    expect(storyShown({ kit: "investor", story: story() })).toMatchObject({ on: true });
    expect(storyShown({ kit: "investor", story: story({ on: false }) })).toBeNull();
    expect(storyShown({ kit: "funding", story: story() })).toBeNull();
    expect(storyShown({ kit: "investor", story: story({ parts: {} }) })).toBeNull();
    // Words for the other list's parts are nothing to show on this one.
    expect(storyShown({ kit: "investor", story: story({ parts: { repays: "Out of sales" } }) })).toBeNull();
    expect(storyShown({ kit: "investor" })).toBeNull();
    expect(storyShown(null)).toBeNull();
    expect(storyHasWords(story({ parts: {}, numbers: storyNumbers(investorSlides(), "investor").slice(0, 1) }))).toBe(true);
  });

  it("is worded in house style", () => {
    for (const s of ALL_STORY_STRINGS) {
      expect(s, s).toBeTruthy();
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });
});

describe("what a deck starts it with", () => {
  it("takes each section's headline, or its first point when the headline only names the section", () => {
    const f = storyFromDeck(deck(), "investor", ACME);
    expect(f.parts).toEqual({
      what: "Acme fills empty slots at small clinics",
      problem: "Small clinics lose a day a week to missed bookings",
      solution: "Acme texts the next patient the moment a slot opens",
      ask: "We're raising £400,000 to reach 500 clinics",
    });
    expect(f.missing).toEqual([]);
    // Never the speaker's notes.
    expect(JSON.stringify(f)).not.toContain("valuation");
  });

  it("takes a lender pack's own sections for a loan or a grant", () => {
    const f = storyFromDeck(deck(lenderSlides(), { title: "Fernhill loan" }), "funding", { brand: "Fernhill", statement: "" });
    expect(f.parts).toEqual({ what: "A plant shop and nursery in Leeds since 2019", money_for: "£40,000 pays for a second greenhouse", repays: "Spring sales cover each month's payment twice over" });
    expect(f.offered.map((n) => n.name)).toEqual(["Sales last year"]);
  });

  it("never uses a line that names a number the deck couldn't fill, and says which parts are missing", () => {
    const slides = investorSlides()
      .filter((s) => s.section !== "solution")
      .map((s) => (s.section === "problem" ? { ...s, headline: "{{mb_holeaaaa}} clinics wait", points: [], blocks: [block({ id: "mb_holeaaaa", value: null, display: "" })] } : s));
    const f = storyFromDeck(deck(slides), "investor", ACME);
    expect(f.missing).toEqual(["problem", "solution"]);
    expect(f.parts).not.toHaveProperty("problem");
    // One that names a number the deck has reads with the figure in it.
    const filled = investorSlides().map((s) => (s.section === "problem" ? { ...s, headline: "{{mb_typedaaa}} clinics told us bookings slip" } : s));
    expect(storyFromDeck(deck(filled), "investor", ACME).parts.problem).toBe("61 clinics told us bookings slip");
  });

  it("never uses a line that names a number's dates when the number has none", () => {
    const problem = (text: string, over: Partial<MetricBlock> = {}) =>
      storyFromDeck(deck([slide({ section: "problem", headline: text, blocks: [{ ...TYPED, ...over }] })]), "investor", { brand: "Acme", statement: "" }).parts.problem;
    const line = "{{mb_typedaaa}} clinics signed up in {{mb_typedaaa:period}} without a sales team";
    expect(problem(line)).toBeUndefined();
    expect(problem(line, { periodWords: "Nov 2026" })).toBe("61 clinics signed up in Nov 2026 without a sales team");
  });

  it("opens with the cover's fullest line, whichever place it is in, never its stage or date", () => {
    const cover = (headline: string, points: string[]) => storyFromDeck(deck([slide({ section: "cover", headline, points })]), "investor", ACME).parts.what;
    expect(cover("Acme fills empty slots at small clinics", ["Seed round, December 2026"])).toBe("Acme fills empty slots at small clinics");
    expect(cover("Acme seed round", ["Acme fills empty slots at small clinics"])).toBe("Acme fills empty slots at small clinics");
    expect(cover("Acme", ["Acme fills empty slots at small clinics", "Seed round, December 2026"])).toBe("Acme fills empty slots at small clinics");
  });

  it("falls back to the brand map for what you do, in an English deck only", () => {
    const bare = investorSlides().map((s) => (s.section === "cover" ? { ...s, headline: "Acme seed", points: ["Acme"] } : s));
    expect(storyFromDeck(deck(bare), "investor", ACME).parts.what).toBe("Acme runs bookings for small clinics.");
    const french = storyFromDeck(deck(bare, { language: "fr" }), "investor", ACME);
    expect(french.parts.what).toBeUndefined();
    expect(french.missing).toContain("what");
  });

  it("cuts a long line to whole sentences, and leaves out one with none short enough", () => {
    const first = "Clinics lose a day a week to missed bookings.";
    const long = `${first} ${"They also ring every patient by hand ".repeat(8).trim()}.`;
    const slides = [slide({ section: "problem", headline: long }), slide({ section: "ask", headline: "We are raising to grow ".repeat(20).trim() })];
    const f = storyFromDeck(deck(slides), "investor", { brand: "Acme", statement: "" });
    expect(f.parts.problem).toBe(first);
    expect(f.parts.ask).toBeUndefined();
  });

  it("offers the traction slide's numbers first, each once, six at most, never one with no figure", () => {
    const numbers = storyNumbers(investorSlides(), "investor");
    expect(numbers.map((n) => n.id)).toEqual([LAUNCH_WEEKS.id, MRR.id, TYPED.id]);
    const many: MetricBlock[] = Array.from({ length: 9 }, (_, i) => ({ ...TYPED, id: `mb_many000${i}`, name: `Count ${i}`, display: String(i + 1) }));
    expect(storyNumbers([slide({ section: "traction", blocks: many })], "investor")).toHaveLength(STORY_LIMITS.offered);
    // The same number on two slides is offered once.
    expect(storyNumbers([slide({ section: "traction", blocks: [TYPED] }), slide({ section: "ask", blocks: [{ ...TYPED, id: "mb_typedbbb" }] })], "investor")).toHaveLength(1);
  });

  it("names a number as the page says it: a chart's total by the total's name, and never 'your'", () => {
    const [weeks, mrr, typed] = storyNumbers(investorSlides(), "investor");
    expect(weeks).toMatchObject({ name: "Sign-ups to our launches", display: "1,240", period: "12 weeks to 26 Nov", source: { kind: "insights" } });
    expect(mrr).toMatchObject({ name: "Monthly recurring revenue", display: "£31,400", period: "Nov 2026", source: { kind: "connected", connector: "Stripe" } });
    expect(typed).toMatchObject({ name: "Clinics on a yearly plan", display: "61" });
    // A chart's name in another language was written for its weeks, so its total isn't offered under it.
    expect(storyNumbers(investorSlides(), "investor", "fr").map((n) => n.id)).toEqual([MRR.id, TYPED.id]);
  });
});

describe("a number's words", () => {
  it("has no email address or link in the name a person typed", () => {
    const named = (name: string) => storyNumbers([slide({ section: "traction", blocks: [{ ...TYPED, name }] })], "investor").map((n) => n.name);
    const [name] = named("Clinics, ask jo@acme.example.test");
    expect(name).toContain("Clinics");
    expect(name).not.toContain("@");
    // Nothing left to call it: not offered.
    expect(named("jo@acme.example.test")).toEqual([]);
  });

  it("says what it is, when it is for and where it came from", () => {
    const [weeks, mrr, typed] = storyNumbers(investorSlides(), "investor");
    expect(storyNumberWords(mrr!)).toBe("Monthly recurring revenue, Nov 2026");
    expect(storySourceWords(mrr!, "Acme", NOW)).toBe("From Stripe, 2 Dec");
    expect(storySourceWords(weeks!, "Acme", NOW)).toBe("Seen by YouGrow, 26 Nov");
    expect(storySourceWords(typed!, "Acme", NOW)).toBe("Acme's own figure, 1 Dec");
    // A day from another year says its year, as the page is read later.
    expect(storySourceWords(typed!, "Acme", new Date("2027-03-01T10:00:00.000Z"))).toBe("Acme's own figure, 1 Dec 2026");
  });

  it("leaves out a period that only repeats the day it was read", () => {
    const [n] = storyNumbers([slide({ section: "traction", blocks: [{ ...TYPED, periodWords: "as of 1 Dec" }] })], "investor");
    expect(n).not.toHaveProperty("period");
  });

  it("has no English words beside another language's", () => {
    const n = storyNumbers(investorSlides(), "investor", "fr").find((x) => x.id === TYPED.id)!;
    const from = storySourceWords(n, "Acme", NOW, "fr");
    expect(from).toContain("Acme");
    expect(from).not.toContain("own figure");
  });
});

describe("the page", () => {
  const who = { brand: "Acme", logo: null, name: "Jo Example", firm: "Meadow Seed Fund" };
  const room = roomPageView(null, who, { files: false });
  const full = story({
    parts: { what: "Acme fills empty slots", problem: "Bookings slip", solution: "We text the next patient", ask: "We're raising £400,000" },
    numbers: storyNumbers(investorSlides(), "investor").slice(1, 3),
  });

  it("puts the opening line first, then each part under its heading, with the numbers before the ask", () => {
    const v = storyPageView(full, "Acme", NOW);
    expect(v).toMatchObject({ title: "About Acme", what: "Acme fills empty slots" });
    expect(v.blocks.map((b) => b.head)).toEqual(["The problem", "What we do", "Where we are", "The ask"]);
    const funding = storyPageView(story({ kit: "funding", parts: { what: "A plant shop", money_for: "A greenhouse", repays: "Out of sales" }, numbers: full.numbers }), "Fernhill", NOW);
    expect(funding.blocks.map((b) => b.head)).toEqual(["Where we are", "What the money is for", "How it repays"]);
    // Numbers show even with no ask written.
    expect(storyPageView(story({ parts: {}, numbers: full.numbers }), "Acme", NOW).blocks.map((b) => b.head)).toEqual(["Where we are"]);
  });

  it("sits above the files, escaped, with no script and no outside address", () => {
    const html = roomPageHtml({ ...room, story: storyPageView({ ...full, parts: { ...full.parts, problem: `<script>alert("x")</script> & <img src=x onerror=alert(1)>` } }, "Acme & Co <b>", NOW) });
    expect(html.indexOf('class="story"')).toBeGreaterThan(0);
    expect(html.indexOf('class="story"')).toBeLessThan(html.indexOf('class="progress"'));
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("About Acme &amp; Co &lt;b&gt;");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain("<b>£31,400</b>");
    expect(html).toContain("Monthly recurring revenue, Nov 2026");
    expect(html).toContain("From Stripe, 2 Dec");
    expect(html).toContain("Acme &amp; Co &lt;b&gt;&#39;s own figure, 1 Dec");
  });

  it("is the same page as before, byte for byte, with no story", () => {
    const plain = roomPageHtml(room);
    expect(roomPageHtml({ ...room, story: null })).toBe(plain);
    expect(plain).not.toContain(".story");
    expect(plain).not.toContain("About Acme");
  });

  it("marks words in another language with it, and its direction", () => {
    const html = roomPageHtml({ ...room, story: storyPageView(story({ language: "ar", parts: { what: "نملأ المواعيد" } }), "Acme", NOW) });
    expect(html).toContain('<p class="what" lang="ar" dir="rtl">');
    expect(roomPageHtml({ ...room, story: storyPageView(story(), "Acme", NOW) })).toContain('<p class="what" dir="auto">');
  });
});
