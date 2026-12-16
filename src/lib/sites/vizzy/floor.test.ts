import { describe, expect, it, vi } from "vitest";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { firstDraft } from "../blocks/firstDraft";
import { blockOf } from "../blocks/schema";
import { applyFloor, foundWordForWord, numbersIn, stripLinks, undash, type ModelPage, type Rewrite } from "./floor";
import { findQuotes } from "./plan";
import type { PageSources } from "./sources";

// The floor on Vizzy's words: quotes only word for word, numbers only from the sources, no dashes
// as punctuation, AI tells written again once, and links only from settings.

const campaign = { id: "box", waitlistName: "Rare plant box", productName: "", hideCounts: false, configurationStyleJson: { joinButtonLabel: "Join the list" } } as unknown as Campaign;
const tenant = { id: "ten_fern", tenantName: "Fernhill Plants", look: { key: "paper" } } as unknown as Tenant;

const sources: PageSources = {
  campaign,
  tenant,
  locale: "en",
  idea: { name: "Rare plant box", product: "", hypothesis: "One rare plant a month, delivered with care notes.", joinWords: "Join the list", hideCounts: false },
  brand: { name: "Fernhill Plants", category: "Plant shop", statement: "", isNot: [], avoid: [], questions: ["How do you deliver plants safely?", "What if a plant arrives damaged?"] },
  voice: null,
  knowledge: [
    { id: "K1", text: 'A tester said: "The care notes meant my calathea finally stopped dying." Sam, Leeds', title: "Tester calls, March" },
    { id: "K2", text: "Damaged plants are replaced free within 14 days. Over 1,200 plants sent last year.", title: "Delivery" },
  ],
  contact: "hello@fernhill.example.com",
};
const quotes = findQuotes(sources.knowledge);
const fallback = firstDraft(campaign, tenant, "en");

const model = (over: Partial<ModelPage> = {}): ModelPage => ({
  hero: { eyebrow: "Fernhill Plants", heading: "One rare plant a month", lede: "Each plant comes with care notes, so it lives.", button: "Join the list" },
  waitlist: { heading: "Get the first box", line: "Join and we'll write when boxes open." },
  count: { line: "{count} plant lovers have joined" },
  proof: ["Q1"],
  faq: [{ q: 2, answer: "We replace it free within 14 days." }],
  ...over,
});

const input = (page: ModelPage) => ({ page, sources, quotes, questions: sources.brand.questions, look: "paper" as const, fallback });

describe("the small rules", () => {
  it("turns dashes used as punctuation into commas, and keeps ranges", () => {
    expect(undash("One plant — every month")).toBe("One plant, every month");
    expect(undash("Care notes – written by us")).toBe("Care notes, written by us");
    expect(undash("Rare - and fussy")).toBe("Rare, and fussy");
    expect(undash("Open 9–5 daily")).toBe("Open 9–5 daily");
    expect(undash("plant-based")).toBe("plant-based");
  });

  it("takes out any address the model wrote", () => {
    expect(stripLinks("Read more at https://evil.example.com/x today")).toBe("Read more at today");
    expect(stripLinks("Write to sam@example.com or www.example.com.")).toBe("Write to or");
  });

  it("reads numbers as written, without thousands commas", () => {
    expect(numbersIn("Over 1,200 plants, 14 days, 20% off")).toEqual(["1200", "14", "20%"]);
  });

  it("finds a quote word for word, spacing aside, and not with one word changed", () => {
    expect(foundWordForWord("The care notes meant my calathea   finally stopped dying.", sources)).toBe(true);
    expect(foundWordForWord("The care notes meant my calathea never stopped dying.", sources)).toBe(false);
  });
});

describe("applyFloor", () => {
  it("keeps clean words, puts the quote in from knowledge and the contact from settings", async () => {
    const rewrite = vi.fn<Rewrite>();
    const r = await applyFloor(input(model()), rewrite);
    expect(rewrite).not.toHaveBeenCalled();
    expect(blockOf(r.draft, "hero")).toMatchObject({ heading: "One rare plant a month", button: "Join the list" });
    expect(blockOf(r.draft, "proof").quotes).toEqual([{ quote: "The care notes meant my calathea finally stopped dying.", name: "Sam, Leeds", from: "Tester calls, March" }]);
    expect(blockOf(r.draft, "faq").items).toEqual([{ question: "What if a plant arrives damaged?", answer: "We replace it free within 14 days." }]);
    expect(blockOf(r.draft, "footer")).toMatchObject({ line: "Fernhill Plants", contact: "hello@fernhill.example.com" });
    expect(r.draft.look).toBe("paper");
    expect(r.draft.blocks.map((b) => b.id)).toEqual(["hero", "waitlist", "count", "proof", "faq", "footer"]);
  });

  it("drops a quote id it didn't offer and one whose words aren't in the passages", async () => {
    const forged = [...quotes, { id: "Q9", quote: "Best plant shop in the world, truly.", name: "Anon", from: "Reviews", passageId: "K1" }];
    const r = await applyFloor({ ...input(model({ proof: ["Q9", "Q7", "Q1"] })), quotes: forged }, null);
    expect(blockOf(r.draft, "proof").quotes.map((q) => q.quote)).toEqual(["The care notes meant my calathea finally stopped dying."]);
    expect(r.droppedQuotes).toEqual(["Q9", "Q7"]);
  });

  it("writes a field with an unsourced number again once, and keeps the new words", async () => {
    const rewrite = vi.fn<Rewrite>(async () => ({ "hero.lede": "Each plant comes with care notes from our team." }));
    const r = await applyFloor(input(model({ hero: { ...model().hero, lede: "Join 5,000 happy plant parents." } })), rewrite);
    expect(rewrite).toHaveBeenCalledWith([{ key: "hero.lede", text: "Join 5,000 happy plant parents.", max: 240, problem: "number" }]);
    expect(blockOf(r.draft, "hero").lede).toBe("Each plant comes with care notes from our team.");
    expect(r.rewritten).toEqual(["hero.lede"]);
  });

  it("keeps a number the sources have", async () => {
    const r = await applyFloor(input(model({ waitlist: { heading: "Over 1,200 plants sent", line: "Join for the next box." } })), null);
    expect(blockOf(r.draft, "waitlist").heading).toBe("Over 1,200 plants sent");
  });

  it("falls back to Make a page's words when the rewrite fails too, and drops an FAQ answer", async () => {
    const rewrite = vi.fn<Rewrite>(async () => ({ "hero.heading": "Our 99% loved plant box", "faq.1": "Seamless delivery every time." }));
    const page = model({ hero: { ...model().hero, heading: "The 3 rarest plants" }, faq: [{ q: 1, answer: "We deliver in 2 days." }, { q: 2, answer: "Replaced free within 14 days." }] });
    const r = await applyFloor(input(page), rewrite);
    expect(blockOf(r.draft, "hero").heading).toBe("Rare plant box");
    expect(blockOf(r.draft, "faq").items).toEqual([{ question: "What if a plant arrives damaged?", answer: "Replaced free within 14 days." }]);
    expect(r.fellBack.sort()).toEqual(["faq.1", "hero.heading"]);
  });

  it("writes an AI tell again once, in the same call as the numbers", async () => {
    const rewrite = vi.fn<Rewrite>(async () => null);
    const page = model({ waitlist: { heading: "Elevate your windowsill", line: "Join for 12 boxes." } });
    const r = await applyFloor(input(page), rewrite);
    expect(rewrite).toHaveBeenCalledTimes(1);
    expect(rewrite.mock.calls[0]![0].map((a) => [a.key, a.problem])).toEqual([["waitlist.heading", "ai_tell"], ["waitlist.line", "number"]]);
    expect(blockOf(r.draft, "waitlist")).toMatchObject({ heading: blockOf(fallback, "waitlist").heading, line: blockOf(fallback, "waitlist").line });
  });

  it("takes dashes and links out of every field, and keeps {count} in the count line", async () => {
    const page = model({ hero: { ...model().hero, lede: "Rare plants — sent with care. See https://evil.example.com" }, count: { line: "Lots of people joined" } });
    const r = await applyFloor(input(page), null);
    expect(blockOf(r.draft, "hero").lede).toBe("Rare plants, sent with care. See");
    expect(blockOf(r.draft, "count").line).toBe(blockOf(fallback, "count").line);
  });

  it("never leaves the heading or the button empty, and keeps the page's own block ids", async () => {
    const ids = ["h1", "w1", "c1", "p1", "f1", "ft1"];
    const r = await applyFloor({ ...input(model({ hero: { eyebrow: "", heading: "", lede: "", button: "" } })), ids }, null);
    expect(blockOf(r.draft, "hero")).toMatchObject({ heading: "Rare plant box", button: "Join the list" });
    expect(r.draft.blocks.map((b) => b.id)).toEqual(ids);
  });

  it("ignores questions it wasn't offered and repeats", async () => {
    const r = await applyFloor(input(model({ faq: [{ q: 0, answer: "x" }, { q: 3, answer: "y" }, { q: 1, answer: "In a box." }, { q: 1, answer: "Again." }] })), null);
    expect(blockOf(r.draft, "faq").items).toEqual([{ question: "How do you deliver plants safely?", answer: "In a box." }]);
  });
});
