import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRaiseDoc, readRaiseDoc } from "@/lib/raise/docs/store";
import { ACME, ACME_MEMBER, FERNHILL, NOW, block, preSeedSlides, weeksOf } from "@/lib/raise/docs/testing/fixtures";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import type { TenantContext } from "@/lib/tenant/types";
import { authorRaiseDeck, statusLine, type RaiseDeckDeps } from "./raiseDeck";
import { resolveEvidence } from "@/lib/raise/docs/evidence";
import type { AvailableMeasure } from "@/lib/metrics/measureReader";
import { getCanvasKind } from "../registry";
import { CAP_NOTICE, CAP_TOOL_FAILED, capTable } from "@/lib/raise/testing/capTable";

let db: FakeFirestore;
let generate: ReturnType<typeof vi.fn>;
let granted: boolean;
let limited: Array<string>;
let over: string | null;

const sections = ["cover", "problem", "solution", "traction", "why_now", "market", "competition", "business_model", "team", "ask"];
const answer = () => ({
  title: "Acme pre-seed",
  slides: sections.map((section) => ({
    section,
    layout: section === "traction" ? "chart" : "statement",
    headline: section === "cover" ? "Acme" : `Acme helps small shops with ${section.replace(/_/g, " ")} every week`,
    points: [],
    notes: "Shop owners told us stock day takes a whole Sunday.",
    blocks: [],
    needs: [],
    sources: [],
  })),
});

const metrics = { weekly: async () => weeksOf([300, 310, 320, 330, 340, 350, 360, 370, 380, 390, 400, 660]), launches: async () => null };
const pack = {
  brandMap: async () => null,
  situations: async () => [],
  strategy: async () => null,
  competitors: async () => [],
  site: async () => [],
  repo: async () => [],
  authors: async () => [],
  facts: async () => [],
};
function deps(): RaiseDeckDeps {
  return {
    db,
    now: () => NOW,
    granted: async () => granted,
    limited: async (_ctx, limit) => (limited.push(limit.prefix), limit.prefix === over),
    draft: { generate: generate as never, loadTenant: async () => null, metrics, pack },
    revise: { generate: generate as never, loadTenant: async () => null, metrics, pack },
  };
}
const LOOPS_OFF = { unstamped: "loops_off" } as const;
const author = (input: Record<string, unknown>, ctx: TenantContext = ACME, brief = "") =>
  authorRaiseDeck({ ctx, input: { kind: "raise_deck", action: "save_draft", ...input }, brief, made: LOOPS_OFF }, deps());

/** A saved deck whose traction slide shows 4,310 sign-ups, frozen. */
async function deck(ctx: TenantContext = ACME): Promise<RaiseDoc> {
  const slides = preSeedSlides();
  slides[3] = { ...slides[3]!, layout: "chart", headline: "{{mb_aaaaaaaa}} sign-ups", blocks: [block()] };
  const r = await createRaiseDoc(ctx, { audience: "investor", stage: "pre_seed", title: "Acme pre-seed", slides, sources: [], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => NOW });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

beforeEach(() => {
  db = new FakeFirestore();
  granted = true;
  limited = [];
  over = null;
  generate = vi.fn(async () => JSON.stringify(answer()));
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the raise_deck kind", () => {
  it("is registered", () => {
    expect(getCanvasKind("raise_deck")?.label).toBe("Deck or lender pack");
  });

  it("answers unavailable while off, and is for admins only", async () => {
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await author({ mode: "draft", audience: "investor" })).toMatchObject({ ok: false, status: 503, error: "unavailable" });
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect(await author({ mode: "draft", audience: "investor" })).toMatchObject({ ok: false, status: 503 });
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    expect(await author({ mode: "draft", audience: "investor" }, ACME_MEMBER)).toMatchObject({ ok: false, status: 403, error: "forbidden" });
    expect(await author({ mode: "draft", audience: "investor" }, { ...ACME, role: undefined })).toMatchObject({ ok: false, status: 403 });
    expect(generate).not.toHaveBeenCalled();
  });

  it("checks the request, then the plan, then the limits", async () => {
    expect(await author({ mode: "pitch" })).toMatchObject({ ok: false, status: 400, error: "invalid_input" });
    expect(await author({ mode: "draft" })).toMatchObject({ ok: false, status: 400, issues: ["audience: investor or lender"] });
    expect(await author({ mode: "revise" })).toMatchObject({ ok: false, status: 400 });
    granted = false;
    expect(await author({ mode: "draft", audience: "investor" })).toMatchObject({ ok: false, status: 403, error: "not_included" });
    expect(limited).toEqual([]);
    granted = true;
    over = "raise_draft";
    expect(await author({ mode: "draft", audience: "investor" })).toMatchObject({ ok: false, status: 429, error: "rate_limited" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("drafts a deck as version 1 by Vizzy and returns its card", async () => {
    const r = await author({ mode: "draft", audience: "investor", stage: "pre_seed" }, ACME, "For a pre-seed round of £250,000");
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ status: "draft", url: `/admin/raise/${r.id}` });
    expect(r.card).toEqual({
      kind: "raise_deck",
      id: r.id,
      title: "Acme pre-seed",
      subtitle: "Investor deck, pre-seed",
      url: `/admin/raise/${r.id}`,
      stats: [
        { label: "slides", value: 10 },
        { label: "version", value: 1, labelFirst: true },
        { label: "needs", value: 5 },
      ],
      warnings: expect.any(Number),
      note: "A draft. Nothing is sent or shared.",
      cta: "Open deck",
    });
    // With nothing in the pack, each slide says what it still needs.
    expect(r.summary).toMatch(
      /^Saved a first draft of 10 slides as version 1 \(Investor deck, pre-seed\)\. 5 slides still need something: what your website says you do, how many could buy, who you compete with, team bios, how much you're raising\./,
    );
    expect(r.summary).toMatch(/It's a draft: nothing is sent or shared\.$/);
    // The person's words go to the model fenced as the brief.
    expect(generate.mock.calls[0]![0]).toContain("For a pre-seed round of £250,000");
    const doc = await readRaiseDoc(ACME, r.id, { db });
    expect(doc?.versions[0]).toMatchObject({ n: 1, by: "vizzy" });
    expect(limited).toEqual(["raise_draft"]);
  });

  it("makes a lender pack for a shop, with no stage of its own", async () => {
    generate.mockResolvedValue(null);
    const r = await author({ mode: "draft", audience: "lender", stage: "seed", title: "Fernhill stock loan" }, FERNHILL);
    if (!r.ok) throw new Error(r.error);
    expect(r.card).toMatchObject({ title: "Fernhill stock loan", subtitle: "Lender pack", stats: [{ label: "slides", value: 5 }, { label: "version", value: 1, labelFirst: true }, { label: "needs", value: 5 }] });
    expect(r.summary).toContain("I couldn't write the words just now");
  });

  it("stops at 20 decks", async () => {
    for (let i = 0; i < 20; i += 1) await deck();
    expect(await author({ mode: "draft", audience: "investor" })).toMatchObject({ ok: false, status: 409, error: "deck_limit" });
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("a deck in the brand's language (RAISE_DECK_LANGUAGES_ENABLED)", () => {
  const withLanguages = (): RaiseDeckDeps => {
    const d = deps();
    return { ...d, draft: { ...d.draft!, loadTenant: async () => ({ defaultLocale: "fr", supportedLocales: ["fr", "ja"] }) as never } };
  };
  const draftWith = (input: Record<string, unknown>) =>
    authorRaiseDeck({ ctx: ACME, input: { kind: "raise_deck", action: "save_draft", mode: "draft", audience: "investor", ...input }, brief: "", made: LOOPS_OFF }, withLanguages());

  it("refuses a language the brand doesn't offer with the ones it does, before Vizzy drafts", async () => {
    vi.stubEnv("CONTENT_LANGUAGE_ENABLED", "true");
    vi.stubEnv("RAISE_DECK_LANGUAGES_ENABLED", "true");
    const out = await draftWith({ language: "de" });
    expect(out).toMatchObject({ ok: false, status: 400, error: "language_not_offered" });
    expect((out as { issues: string[] }).issues).toEqual([expect.stringContaining("language: decks here can be in French, Japanese or English.")]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("drafts in the brand's default with none named, and in English while the switch is off", async () => {
    vi.stubEnv("CONTENT_LANGUAGE_ENABLED", "true");
    vi.stubEnv("RAISE_DECK_LANGUAGES_ENABLED", "true");
    const fr = await draftWith({});
    if (!fr.ok) throw new Error(fr.error);
    expect(db.dump("raise_docs").map((r) => r.language)).toEqual(["fr"]);
    vi.stubEnv("RAISE_DECK_LANGUAGES_ENABLED", "false");
    await draftWith({ language: "de" });
    const all = db.dump("raise_docs").map((r) => r.language ?? "en").sort();
    expect(all).toEqual(["en", "fr"]);
  });
});

describe("Vizzy's card and summary for a deck in another language", () => {
  it("count the checks the way the deck's language writes, as the Checks tab does", async () => {
    const slides = preSeedSlides().map((s, i) => (i === 0 ? s : { ...s, headline: "店主は毎週まる一日を在庫の数えに使っています", points: [], notes: "" }));
    const r = await createRaiseDoc(ACME, { audience: "investor", stage: "pre_seed", title: "Acme シード前", slides, sources: [], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy.", language: "ja" }, { db, now: () => NOW });
    if (!r.ok) throw new Error(r.error);
    const asJapanese = statusLine(r.value);
    const asEnglish = statusLine({ ...r.value, language: undefined });
    expect(asJapanese).not.toBe(asEnglish);
  });
});

describe("revising a deck from chat", () => {
  it("changes the deck in view by slide number, one new version per call, and says what changed", async () => {
    const doc = await deck();
    const ids = doc.current.slides.map((s) => s.id);
    const r = await author({ mode: "revise", scope: { kind: "raise_deck", docId: doc.id }, baseVersion: 1, note: "Moved why now up.", ops: [{ change: "move", slide: 5, to: 2 }] });
    if (!r.ok) throw new Error(r.error);
    expect(r.card).toMatchObject({ id: doc.id, stats: [{ label: "slides", value: 10 }, { label: "version", value: 2, labelFirst: true }, { label: "needs", value: 0 }] });
    expect(r.summary).toMatch(/^Saved version 2\. Moved why now up\. No slide is waiting on anything\./);
    const saved = await readRaiseDoc(ACME, doc.id, { db });
    expect(saved?.current.slides.map((s) => s.id).slice(0, 3)).toEqual([ids[0], ids[4], ids[1]]);
    expect(saved?.changes.map((c) => [c.n, c.by])).toEqual([
      [2, "vizzy"],
      [1, "vizzy"],
    ]);
    expect(limited).toEqual(["raise_revise"]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("uses the newest deck when none is named, and 404s when there is none or it is another brand's", async () => {
    expect(await author({ mode: "revise", baseVersion: 1, ops: [{ change: "remove", slide: 2 }] })).toMatchObject({ ok: false, status: 404, error: "doc_not_found" });
    const theirs = await deck(FERNHILL);
    expect(await author({ mode: "revise", scope: { docId: theirs.id }, baseVersion: 1, ops: [{ change: "remove", slide: 2 }] })).toMatchObject({ ok: false, status: 404 });
    const ours = await deck();
    const r = await author({ mode: "revise", baseVersion: 1, ops: [{ change: "remove", slide: 2 }] });
    expect(r).toMatchObject({ ok: true, id: ours.id });
  });

  it("needs the version Vizzy read for any change that names a slide, so a moved slide is never the one changed", async () => {
    const doc = await deck();
    const ids = doc.current.slides.map((s) => s.id);
    // Someone moves slides on the page: version 2.
    await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, ops: [{ change: "move", slide: 5, to: 2 }] });
    for (const op of [{ change: "remove", slide: 3 }, { change: "rewrite", slide: 3, ask: "Shorter" }, { change: "add", after: 2, section: "product" }]) {
      expect(await author({ mode: "revise", scope: { docId: doc.id }, ops: [op] })).toMatchObject({ ok: false, status: 400, error: "invalid_input", issues: ["baseVersion: read the deck first"] });
    }
    // Working from version 1 is stale, not applied to whatever slide 3 is now.
    expect(await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, ops: [{ change: "remove", slide: 3 }] })).toMatchObject({ ok: false, status: 409, error: "stale_version" });
    const after = await readRaiseDoc(ACME, doc.id, { db });
    expect(after?.version).toBe(2);
    expect(after?.current.slides.map((s) => s.id)).toEqual([ids[0], ids[4], ids[1], ids[2], ids[3], ...ids.slice(5)]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("refuses a stale base, a bad change and a number the person didn't say", async () => {
    const doc = await deck();
    await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, ops: [{ change: "remove", slide: 2 }] });
    expect(await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, ops: [{ change: "remove", slide: 2 }] })).toMatchObject({ ok: false, status: 409, error: "stale_version" });
    expect(await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 2, ops: [{ change: "layout", slide: 2, layout: "poster" }] })).toMatchObject({ ok: false, status: 422, error: "invalid_ops" });
    expect(await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 2, ops: [null, "remove"] })).toMatchObject({ ok: false, status: 422, error: "invalid_ops" });
    expect(await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 2, ops: [{ change: "remove", slide: 40 }] })).toMatchObject({ ok: false, status: 422, issues: ["ops.0: there is no slide 40, the deck has 9"] });
    const typed = { change: "typed_number", slide: 3, name: "Monthly sales", value: 6200, unit: "money", currency: "USD", per: "month" };
    expect(await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 2, ops: [{ ...typed, quote: "about six grand a month" }] })).toMatchObject({ ok: false, status: 422, error: "quote_mismatch" });
    const r = await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 2, ops: [{ ...typed, quote: "our MRR is $6,200" }] });
    if (!r.ok) throw new Error(r.error);
    const after = await readRaiseDoc(ACME, doc.id, { db });
    expect(after?.version).toBe(3);
    // Slide 3 of the version read is traction, which keeps its own number beside the new one.
    expect(after?.current.slides[2]!.blocks.map((b) => b.display)).toEqual(["4,310", "$6,200 a month"]);
    expect(after?.current.slides[2]!.blocks[1]).toMatchObject({ display: "$6,200 a month", source: { kind: "typed", saidInChat: true, quote: "our MRR is $6,200" } });
  });

  it("never changes a server block's value, except on a refresh", async () => {
    const doc = await deck();
    generate.mockResolvedValue(JSON.stringify({ slides: [{ task: "T1", headline: "{{mb_aaaaaaaa}} shops joined, and more each week", notes: "Shops keep joining." }] }));
    const r = await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, ops: [{ change: "rewrite", slide: 4, ask: "Lead with the growth" }, { change: "move", slide: 4, to: 2 }] });
    if (!r.ok) throw new Error(r.error);
    const moved = await readRaiseDoc(ACME, doc.id, { db });
    expect(moved?.version).toBe(2);
    expect(moved?.current.slides[1]!.blocks).toEqual([block()]);
    expect(generate).toHaveBeenCalledTimes(1);

    const refreshed = await author({ mode: "revise", scope: { docId: doc.id }, ops: [{ change: "refresh_numbers" }] });
    if (!refreshed.ok) throw new Error(refreshed.error);
    expect(refreshed.summary).toMatch(/^Saved version 3\. Numbers refreshed: slide 2 sign-ups 4,310 to 4,510\./);
    expect(limited.at(-1)).toBe("raise_numbers");
    const again = await author({ mode: "revise", scope: { docId: doc.id }, ops: [{ change: "refresh_numbers" }] });
    expect(again).toMatchObject({ ok: true, summary: "Every number is up to date, so no new version was saved." });
    expect((await readRaiseDoc(ACME, doc.id, { db }))?.version).toBe(3);
  });

  it("never says every number is up to date when one couldn't be, and gives Vizzy why", async () => {
    // A number from a tool that is gone, on a deck whose own counts haven't moved.
    const slides = preSeedSlides();
    const mrr = block({ id: "mb_mrrmrrmr", meaning: "mrr", weeks: undefined, name: "Monthly recurring revenue", value: 6200, unit: "money", currency: "GBP", display: "£6,200", periodWords: "as of 25 Nov", source: { kind: "connected", connector: "Stripe" }, connectionId: "dcn_gonegonegonegonegone" });
    slides[3] = { ...slides[3]!, headline: "Recurring revenue is {{mb_mrrmrrmr}}", blocks: [mrr] };
    const r = await createRaiseDoc(ACME, { audience: "investor", stage: "pre_seed", title: "Acme pre-seed", slides, sources: [], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => NOW });
    if (!r.ok) throw new Error(r.error);
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    const kept = await author({ mode: "revise", scope: { docId: r.value.id }, ops: [{ change: "refresh_numbers" }] });
    if (!kept.ok) throw new Error(kept.error);
    expect(kept.summary).toMatch(/^No number changed, so no new version was saved\./);
    expect(kept.summary).not.toContain("up to date");
    expect(kept.warnings).toEqual(["Stripe couldn't be read, so slide 4 keeps its 26 Nov figure."]);
    expect((await readRaiseDoc(ACME, r.value.id, { db }))?.version).toBe(1);
  });
});

describe("a deck saved with Carta partly unread", () => {
  const failing = () => capTable({ read: async () => CAP_TOOL_FAILED });
  const told = (r: Awaited<ReturnType<typeof author>>) => {
    if (!r.ok) throw new Error(r.error);
    expect(r.capNotice).toBe(CAP_NOTICE);
    expect(r.summary.endsWith(CAP_NOTICE)).toBe(true);
    expect(r.warnings).toContain(CAP_NOTICE);
    expect(r.card.unchecked).toBe(CAP_NOTICE);
  };

  it("says its numbers went unchecked on a draft and a revise, in the summary, the warnings and the card", async () => {
    // Carta failed the stream with the fully diluted shares, so a count of them goes through unchecked.
    generate.mockResolvedValue(JSON.stringify({ ...answer(), slides: answer().slides.map((s, i) => (i === 9 ? { ...s, notes: "We have 10,000,000 shares fully diluted." } : s)) }));
    const d = { ...deps(), draft: { ...deps().draft, capTable: failing() }, revise: { ...deps().revise, capTable: failing() } };
    const drafted = await authorRaiseDeck({ ctx: ACME, input: { kind: "raise_deck", action: "save_draft", mode: "draft", audience: "investor", stage: "pre_seed" }, brief: "", made: LOOPS_OFF }, d);
    told(drafted);
    const doc = await deck();
    const revised = await authorRaiseDeck({ ctx: ACME, input: { kind: "raise_deck", action: "save_draft", mode: "revise", scope: { docId: doc.id }, baseVersion: 1, note: "We have 10,000,000 shares fully diluted.", ops: [{ change: "move", slide: 5, to: 2 }] }, brief: "", made: LOOPS_OFF }, d);
    told(revised);
  });

  it("says nothing of the kind when Carta was read whole", async () => {
    generate.mockResolvedValue(JSON.stringify({ ...answer(), slides: answer().slides.map((s, i) => (i === 9 ? { ...s, notes: "We have 10,000,000 shares fully diluted." } : s)) }));
    const whole = capTable({ read: async () => ({ reads: [CAP_TOOL_FAILED.reads[0]!], failed: [] }) });
    const d = { ...deps(), draft: { ...deps().draft, capTable: whole }, revise: { ...deps().revise, capTable: whole } };
    const drafted = await authorRaiseDeck({ ctx: ACME, input: { kind: "raise_deck", action: "save_draft", mode: "draft", audience: "investor", stage: "pre_seed" }, brief: "", made: LOOPS_OFF }, d);
    const doc = await deck();
    const revised = await authorRaiseDeck({ ctx: ACME, input: { kind: "raise_deck", action: "save_draft", mode: "revise", scope: { docId: doc.id }, baseVersion: 1, note: "We have 10,000,000 shares fully diluted.", ops: [{ change: "move", slide: 5, to: 2 }] }, brief: "", made: LOOPS_OFF }, d);
    for (const r of [drafted, revised]) {
      if (!r.ok) throw new Error(r.error);
      expect(r.capNotice).toBeUndefined();
      expect(r.card.unchecked).toBeUndefined();
      expect(r.warnings).not.toContain(CAP_NOTICE);
      expect(r.summary).not.toContain("unchecked");
    }
  });
});

describe("what the deck canvas saved, for the canvas route's count (learning loops step 5)", () => {
  it("counts no made of its own: a draft saved none, a revise that saved a version rewritten, and one that saved nothing none", async () => {
    const drafted = await author({ mode: "draft", audience: "investor", stage: "pre_seed" });
    expect(drafted).toMatchObject({ ok: true, saved: "none" });
    if (!drafted.ok) throw new Error(drafted.error);
    const moved = await author({ mode: "revise", scope: { docId: drafted.id }, baseVersion: 1, ops: [{ change: "move", slide: 5, to: 2 }] });
    expect(moved).toMatchObject({ ok: true, saved: "rewritten" });
    const doc = await deck();
    await author({ mode: "revise", scope: { docId: doc.id }, ops: [{ change: "refresh_numbers" }] });
    expect(await author({ mode: "revise", scope: { docId: doc.id }, ops: [{ change: "refresh_numbers" }] })).toMatchObject({ ok: true, saved: "none" });
  });
});

describe("the summary after a draft (RAISE_NUMBERS_ENABLED)", () => {
  it("names each missing item the readers expect, what to do and its link, at most 4", async () => {
    const doc = await deck();
    const stripe = (key: "mrr" | "monthlyRevenue" | "payingCustomers"): AvailableMeasure => ({
      key,
      state: "not_connected",
      value: { key, value: null, grain: "total", band: null, period: null, source: { kind: "own" }, asOf: NOW.toISOString(), why: "not_connected" },
      coverage: { kind: key, state: "not_connected", could: [{ connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", siteOnly: false }] },
    });
    const measures = [stripe("mrr"), stripe("monthlyRevenue"), stripe("payingCustomers")];
    const evidence = resolveEvidence({ outline: "investor_seed", kind: "app", measures });
    const line = statusLine(doc, { evidence, lines: [], measures }, NOW);
    expect(line).toContain("Missing: Monthly recurring revenue. Connect Stripe to show monthly recurring revenue. (/admin/account/connections/stripe)");
    expect(line.match(/Missing: /g)!.length).toBeLessThanOrEqual(4);
    expect(line).toMatch(/It's a draft: nothing is sent or shared\.$/);
    // Without the menu, the summary is as before.
    expect(statusLine(doc)).not.toContain("Missing:");
  });
});

describe("writing a pitch script from chat (RAISE_SCRIPTS_ENABLED)", () => {
  const scriptAnswer = JSON.stringify({
    parts: [
      { key: "hook", text: "Small teams lose a day a week to busywork.", slides: [2] },
      { key: "proof", text: "{{N1}} sign-ups so far.", slides: [4] },
      { key: "ask", text: "We are raising a pre-seed round.", slides: [10] },
    ],
  });
  let scriptGen: ReturnType<typeof vi.fn>;
  const write = (input: Record<string, unknown>, ctx: TenantContext = ACME) =>
    authorRaiseDeck(
      { ctx, input: { kind: "raise_deck", action: "save_draft", mode: "script", ...input }, brief: "", made: LOOPS_OFF },
      { ...deps(), script: { generate: scriptGen as never, loadTenant: async () => null } },
    );

  beforeEach(() => {
    vi.stubEnv("RAISE_SCRIPTS_ENABLED", "true");
    scriptGen = vi.fn(async () => scriptAnswer);
  });

  it("is unavailable with its switch off, and for admins only", async () => {
    const d = await deck();
    vi.stubEnv("RAISE_SCRIPTS_ENABLED", "false");
    expect(await write({ minutes: 1, scope: { docId: d.id } })).toMatchObject({ ok: false, status: 503, error: "unavailable" });
    vi.stubEnv("RAISE_SCRIPTS_ENABLED", "true");
    expect(await write({ minutes: 1, scope: { docId: d.id } }, ACME_MEMBER)).toMatchObject({ ok: false, status: 403, error: "forbidden" });
    expect(scriptGen).not.toHaveBeenCalled();
  });

  it("needs a length, the brand's plan and room in the revise limit", async () => {
    const d = await deck();
    expect(await write({ scope: { docId: d.id } })).toMatchObject({ ok: false, status: 400 });
    expect(await write({ minutes: 2, scope: { docId: d.id } })).toMatchObject({ ok: false, status: 400 });
    granted = false;
    expect(await write({ minutes: 1, scope: { docId: d.id } })).toMatchObject({ ok: false, status: 403, error: "not_included" });
    granted = true;
    over = "raise_revise";
    expect(await write({ minutes: 1, scope: { docId: d.id } })).toMatchObject({ ok: false, status: 429 });
    expect(limited.at(-1)).toBe("raise_revise");
    expect(scriptGen).not.toHaveBeenCalled();
  });

  it("writes on the deck in view, keeps it on the deck, and says where to find it", async () => {
    const d = await deck();
    const r = await write({ minutes: 1, ask: "Lead with the busywork", scope: { docId: d.id } });
    expect(r).toMatchObject({ ok: true, id: d.id, saved: "none" });
    if (!r.ok) return;
    expect(r.summary).toMatch(/^Wrote the 1 minute pitch script, \d+ words, from version 1\. It is on the deck's Talk track tab/);
    const saved = (await readRaiseDoc(ACME, d.id, { db }))!;
    expect(saved.version).toBe(1);
    expect(saved.scripts?.[0]).toMatchObject({ minutes: 1, by: "vizzy", fromVersion: 1 });
    expect(saved.scripts?.[0]?.blocks.map((b) => b.id)).toEqual(["mb_aaaaaaaa"]);
    expect(scriptGen.mock.calls[0]![0]).toContain("Lead with the busywork");
  });

  it("works on the newest deck when none is in view, and never finds another brand's", async () => {
    const d = await deck();
    expect(await write({ minutes: 3 })).toMatchObject({ ok: true, id: d.id });
    expect(await write({ minutes: 1, scope: { docId: d.id } }, FERNHILL)).toMatchObject({ ok: false, status: 404, error: "doc_not_found" });
  });

  it("says so when it couldn't write one", async () => {
    const d = await deck();
    scriptGen.mockRejectedValueOnce(new Error("timeout"));
    expect(await write({ minutes: 1, scope: { docId: d.id } })).toMatchObject({ ok: false, status: 502, error: "not_written" });
  });
});
