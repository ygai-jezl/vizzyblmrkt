import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { generateJsonWithSchema } from "@/lib/agents/gemini";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { blockOf, findBlock, type PageDraft } from "../blocks/schema";
import { getSitePage, makeSitePage, saveSitePageDraft } from "../pages/service";
import { changeIdeaPage } from "./change";

// What Vizzy makes is counted under site_write once it is saved (learning loops), and nothing else is.
const counts = vi.hoisted(() => ({ countMade: vi.fn(async () => undefined) }));
vi.mock("@/lib/loops/count", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/loops/count")>()), ...counts }));

// Vizzy changes one block's words, or the look: the floor on its words, the other blocks exactly
// as they were, nothing saved over a person's typing, and a look change with no model call.

const A: TenantContext = { tenantId: "ten_fern", region: "us", source: "idtoken", userId: "usr_ana", role: "admin" };
const B: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_bo", role: "admin" };
const NOW = Date.parse("2026-12-16T10:00:00Z");
const tenant = { id: "ten_fern", tenantName: "Fernhill Plants", look: { key: "paper" } } as unknown as Tenant;
const knowledge = [
  { text: 'A tester said: "The care notes meant my calathea finally stopped dying." Sam, Leeds', title: "Tester calls, March" },
  { text: "Damaged plants are replaced free within 14 days.", title: "Delivery" },
];

async function world(): Promise<FirestoreLike> {
  const fake = new FakeFirestore();
  fake.seed("campaigns", "box", { tenantId: "ten_fern", waitlistName: "Rare plant box", hideCounts: false, configurationStyleJson: { joinButtonLabel: "Join the list" }, createdAt: "2026-12-01T00:00:00Z" });
  const db = fake as unknown as FirestoreLike;
  await makeSitePage(A, "box", { db, tenant, nowMs: NOW - 5000 });
  return db;
}

const gen = (out: unknown) => vi.fn<typeof generateJsonWithSchema>(async () => (out === null ? null : JSON.stringify(out)));
const deps = (db: FirestoreLike, generate: ReturnType<typeof gen>) => ({ db, loadTenant: async () => tenant, brandMap: async () => null, knowledge: async () => knowledge, check: async () => [], nowMs: NOW, generate });

describe("changeIdeaPage", () => {
  it("changes only the Hero, held to the floor, and leaves the other blocks exactly as they were", async () => {
    const db = await world();
    counts.countMade.mockClear();
    const before = (await getSitePage(A, "box", { db }))!;
    const generate = gen({ eyebrow: "", heading: "One rare plant a month — delivered", lede: "The pot goes back free. See www.example.com", button: "Join the list" });
    const r = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "shorter, and say the pot goes back free" }, deps(db, generate));
    expect(r).toMatchObject({ ok: true, value: { what: "block", block: "hero", changed: true } });
    expect(counts.countMade).toHaveBeenCalledTimes(1);
    expect(counts.countMade).toHaveBeenCalledWith(A, "site_write", expect.anything(), expect.objectContaining({ type: "site_page" }));
    const after = (await getSitePage(A, "box", { db }))!;
    expect(blockOf(after.draft, "hero")).toMatchObject({ heading: "One rare plant a month, delivered", lede: "The pot goes back free. See" });
    expect(after.draft.blocks.filter((b) => b.kind !== "hero")).toEqual(before.draft.blocks.filter((b) => b.kind !== "hero"));
    expect(after.draft.look).toBe(before.draft.look);
    // A change isn't a draft Vizzy wrote whole.
    expect(after.draftBy ?? null).toBeNull();
    expect(generate.mock.calls[0]![0]).toContain("shorter, and say the pot goes back free");
  });

  it("keeps the words before when Vizzy's number isn't in the sources and the rewrite fails", async () => {
    const db = await world();
    const generate = vi
      .fn<typeof generateJsonWithSchema>()
      .mockResolvedValueOnce(JSON.stringify({ heading: "Join 4,000 plant lovers", line: "We write when boxes open." }))
      .mockResolvedValueOnce(JSON.stringify({ heading: "Join 4,000 happy plant lovers" }));
    const r = await changeIdeaPage(A, { campaignId: "box", block: "waitlist", ask: "make it exciting" }, deps(db, generate));
    expect(r.ok).toBe(true);
    const w = blockOf((await getSitePage(A, "box", { db }))!.draft, "waitlist");
    expect(w.line).toBe("We write when boxes open.");
    expect(w.heading).not.toContain("4,000");
  });

  it("puts quotes in from knowledge by id, keeps ones already on the page, and drops unknown ids", async () => {
    const db = await world();
    await changeIdeaPage(A, { campaignId: "box", block: "proof", ask: "add the calathea quote" }, deps(db, gen({ proof: ["Q1", "Q9"] })));
    expect(findBlock((await getSitePage(A, "box", { db }))!.draft, "proof")!.quotes).toEqual([{ quote: "The care notes meant my calathea finally stopped dying.", name: "Sam, Leeds", from: "" }]);
    await changeIdeaPage(A, { campaignId: "box", block: "proof", ask: "keep it" }, deps(db, gen({ proof: ["C1"] })));
    expect(findBlock((await getSitePage(A, "box", { db }))!.draft, "proof")!.quotes).toHaveLength(1);
  });

  it("keeps a field the model left empty, and the person's line breaks when the words are the same", async () => {
    const db = await world();
    const before = (await getSitePage(A, "box", { db }))!;
    const typed = { ...before.draft, blocks: before.draft.blocks.map((b) => (b.kind === "hero" ? { ...b, lede: "Care notes with every plant.\nPots go back free." } : b)) };
    await saveSitePageDraft(A, "box", typed, { db, tenant, nowMs: NOW - 2000, expectUpdatedAt: before.updatedAt });
    const hero = blockOf(typed, "hero");
    // The same words on one line, and nothing else: nothing to save, nothing to charge.
    counts.countMade.mockClear();
    const same = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "tidy it" }, deps(db, gen({ eyebrow: hero.eyebrow, heading: hero.heading, lede: "Care notes with every plant. Pots go back free.", button: hero.button })));
    expect(same).toMatchObject({ ok: true, value: { changed: false } });
    expect(counts.countMade).not.toHaveBeenCalled();
    // A new heading with every other field left empty: only the heading changes.
    const r = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "a shorter heading" }, deps(db, gen({ eyebrow: "", heading: "Rare plants, monthly", lede: "", button: "" })));
    expect(r).toMatchObject({ ok: true, value: { changed: true } });
    expect(blockOf((await getSitePage(A, "box", { db }))!.draft, "hero")).toMatchObject({ heading: "Rare plants, monthly", lede: "Care notes with every plant.\nPots go back free.", button: hero.button, eyebrow: hero.eyebrow });
  });

  it("keeps an address the person typed in a field Vizzy didn't change", async () => {
    const db = await world();
    const before = (await getSitePage(A, "box", { db }))!;
    const typed = { ...before.draft, blocks: before.draft.blocks.map((b) => (b.kind === "hero" ? { ...b, lede: "Order at plantbox.shop today." } : b)) };
    await saveSitePageDraft(A, "box", typed, { db, tenant, nowMs: NOW - 2000, expectUpdatedAt: before.updatedAt });
    const hero = blockOf(typed, "hero");
    const r = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "a shorter heading" }, deps(db, gen({ eyebrow: hero.eyebrow, heading: "Rare plants, monthly", lede: "Order at plantbox.shop today.", button: hero.button })));
    expect(r).toMatchObject({ ok: true, value: { changed: true } });
    expect(blockOf((await getSitePage(A, "box", { db }))!.draft, "hero")).toMatchObject({ heading: "Rare plants, monthly", lede: "Order at plantbox.shop today." });
  });

  it("changes the look with no model call, and says when nothing changed", async () => {
    const db = await world();
    counts.countMade.mockClear();
    const generate = gen(null);
    expect(await changeIdeaPage(A, { campaignId: "box", look: "friendly" }, deps(db, generate))).toMatchObject({ ok: true, value: { what: "look", changed: true } });
    expect((await getSitePage(A, "box", { db }))!.draft.look).toBe("friendly");
    expect(await changeIdeaPage(A, { campaignId: "box", look: "friendly" }, deps(db, generate))).toMatchObject({ ok: true, value: { changed: false } });
    expect(generate).not.toHaveBeenCalled();
    expect(counts.countMade).not.toHaveBeenCalled();
  });

  it("saves nothing over a person who typed while Vizzy worked", async () => {
    const db = await world();
    const generate = vi.fn<typeof generateJsonWithSchema>(async () => {
      const p = await getSitePage(A, "box", { db });
      const mine = { ...p!.draft, blocks: p!.draft.blocks.map((b) => (b.kind === "hero" ? { ...b, lede: "My words." } : b)) };
      await saveSitePageDraft(A, "box", mine, { db, tenant, nowMs: NOW - 1000, expectUpdatedAt: p!.updatedAt });
      return JSON.stringify({ eyebrow: "", heading: "Vizzy's heading", lede: "Vizzy's line.", button: "Join" });
    });
    expect(await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "change it" }, deps(db, generate))).toMatchObject({ ok: false, status: 409, error: "draft_changed" });
    expect(blockOf((await getSitePage(A, "box", { db }))!.draft, "hero").lede).toBe("My words.");
  });

  it("refuses with nothing to change, no ask, no page, or another brand's page", async () => {
    const db = await world();
    const generate = gen({});
    expect(await changeIdeaPage(A, { campaignId: "box" }, deps(db, generate))).toMatchObject({ ok: false, status: 400, error: "nothing_to_change" });
    expect(await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "  " }, deps(db, generate))).toMatchObject({ ok: false, status: 400, error: "ask_missing" });
    expect(await changeIdeaPage(A, { campaignId: "none", block: "hero", ask: "x" }, deps(db, generate))).toMatchObject({ ok: false, status: 404 });
    expect(await changeIdeaPage(B, { campaignId: "box", block: "hero", ask: "x" }, deps(db, generate))).toMatchObject({ ok: false, status: 404 });
    expect(generate).not.toHaveBeenCalled();
  });

  it("saves nothing when the model fails, or its words change nothing", async () => {
    const db = await world();
    counts.countMade.mockClear();
    const before = (await getSitePage(A, "box", { db }))!;
    expect(await changeIdeaPage(A, { campaignId: "box", block: "count", ask: "x" }, deps(db, gen(null)))).toMatchObject({ ok: false, status: 502, error: "change_failed" });
    const same = findBlock(before.draft, "count")!.line;
    expect(await changeIdeaPage(A, { campaignId: "box", block: "count", ask: "x" }, deps(db, gen({ line: same })))).toMatchObject({ ok: true, value: { changed: false } });
    expect((await getSitePage(A, "box", { db }))!.updatedAt).toBe(before.updatedAt);
    expect(counts.countMade).not.toHaveBeenCalled();
  });
});

describe("asked for a claim nothing proves yet (IDEA_OFFER_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  /** An idea with "organic" unproven, its page made and, when given, a block the person typed. */
  async function claimed(typed?: (b: PageDraft["blocks"][number]) => PageDraft["blocks"][number], name = "Rare plant box"): Promise<FirestoreLike> {
    const fake = new FakeFirestore();
    const claims = [{ word: "organic", proof: null, by: "usr_ana", at: "2026-12-31T10:00:00.000Z" }];
    fake.seed("campaigns", "box", { tenantId: "ten_fern", waitlistName: name, hideCounts: false, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z", idea: { status: "testing", offer: { what: "One rare plant a month", claims } } });
    const db = fake as unknown as FirestoreLike;
    await makeSitePage(A, "box", { db, tenant, nowMs: NOW - 5000 });
    if (typed) {
      const page = (await getSitePage(A, "box", { db }))!;
      await saveSitePageDraft(A, "box", { ...page.draft, blocks: page.draft.blocks.map(typed) }, { db, tenant, nowMs: NOW - 2000, expectUpdatedAt: page.updatedAt });
    }
    return db;
  }
  const draftOf = async (db: FirestoreLike) => (await getSitePage(A, "box", { db }))!.draft;

  it("keeps the words before, and says which word it left out", async () => {
    const db = await claimed();
    const before = blockOf(await draftOf(db), "waitlist");
    const generate = gen({ heading: before.heading, line: "Our organic plants, first." });
    const r = await changeIdeaPage(A, { campaignId: "box", block: "waitlist", ask: "say they're organically grown" }, deps(db, generate));
    expect(r).toMatchObject({ ok: true, value: { changed: false, leftOut: ["organic"] } });
    expect(blockOf(await draftOf(db), "waitlist")).toEqual(before);
    expect(generate.mock.calls[0]![0]).toMatch(/they clear on the page\.\n9\. Never make these claims[^\n]*"organic"[^\n]*A field you aren't changing keeps its words as they are/);
    // Asked for something else, nothing was left out.
    expect(await changeIdeaPage(A, { campaignId: "box", block: "waitlist", ask: "shorter" }, deps(db, gen({ heading: "Be first", line: "We'll write." })))).toMatchObject({ ok: true, value: { changed: true, leftOut: [] } });
  });

  it("leaves a line the person typed as it is when it wasn't the one changed", async () => {
    const lede = "Organic pots, sent monthly.";
    const db = await claimed((b) => (b.kind === "hero" ? { ...b, lede } : b));
    const { button } = blockOf(await draftOf(db), "hero");
    const generate = gen({ eyebrow: "", heading: "Rare plants, monthly", lede, button });
    const r = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "a shorter heading" }, deps(db, generate));
    expect(r).toMatchObject({ ok: true, value: { changed: true, leftOut: [] } });
    expect(blockOf(await draftOf(db), "hero")).toMatchObject({ heading: "Rare plants, monthly", lede });
    // Nothing was asked to be written again over it.
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("says nothing was left out while the block still says it", async () => {
    const lede = "Organic pots, sent monthly.";
    const db = await claimed((b) => (b.kind === "hero" ? { ...b, lede } : b));
    const { heading, button } = blockOf(await draftOf(db), "hero");
    const r = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "keep saying they're organic" }, deps(db, gen({ eyebrow: "", heading, lede, button })));
    expect(r).toMatchObject({ ok: true, value: { changed: false, leftOut: [] } });
  });

  it("says so though the idea's own name, in the heading, has the word", async () => {
    const db = await claimed(undefined, "Organic plant box");
    const { button } = blockOf(await draftOf(db), "hero");
    const r = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "say they're organic" }, deps(db, gen({ eyebrow: "", heading: "Organic plant box", lede: "One rare plant a month.", button })));
    expect(r).toMatchObject({ ok: true, value: { leftOut: ["organic"] } });
    expect(blockOf(await draftOf(db), "hero").heading).toBe("Organic plant box");
  });

  it("says which word went when the line that held it was changed", async () => {
    const db = await claimed((b) => (b.kind === "hero" ? { ...b, lede: "Organic pots, sent monthly." } : b));
    const hero = blockOf(await draftOf(db), "hero");
    const r = await changeIdeaPage(A, { campaignId: "box", block: "hero", ask: "make the line warmer" }, deps(db, gen({ eyebrow: "", heading: hero.heading, lede: "Pots worth waiting for, sent monthly.", button: hero.button })));
    expect(r).toMatchObject({ ok: true, value: { changed: true, leftOut: ["organic"] } });
    expect(blockOf(await draftOf(db), "hero").lede).toBe("Pots worth waiting for, sent monthly.");
  });

  it("holds an answer to the same rule, and leaves one it didn't change", async () => {
    const items = [
      { question: "What soil do you use?", answer: "Organic compost." },
      { question: "When do you post?", answer: "On Mondays." },
    ];
    const db = await claimed((b) => (b.kind === "faq" ? { ...b, items } : b));
    const generate = vi
      .fn<typeof generateJsonWithSchema>()
      .mockResolvedValueOnce(JSON.stringify({ faq: [{ q: 1, answer: "Organic compost." }, { q: 2, answer: "On Mondays, in organic card." }] }))
      .mockResolvedValueOnce(JSON.stringify({ "faq.2": "On Mondays, in card." }));
    const r = await changeIdeaPage(A, { campaignId: "box", block: "faq", ask: "say what it comes in" }, deps(db, generate));
    expect(r).toMatchObject({ ok: true, value: { changed: true, leftOut: [] } });
    expect(findBlock(await draftOf(db), "faq")!.items).toEqual([items[0], { ...items[1], answer: "On Mondays, in card." }]);
    expect(generate.mock.calls[1]![0]).not.toContain("faq.1");
  });
});
