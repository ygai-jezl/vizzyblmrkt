import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { authorRaiseDeck, type RaiseDeckDeps } from "@/lib/canvas/kinds/raiseDeck";
import { copyFromRequest, createFromRequest, deleteFromRequest, lookFromRequest, refreshFromRequest, restoreFromRequest, saveFromRequest } from "@/lib/raise/docs/adminApi";
import { saveBody } from "@/lib/raise/docs/edit";
import { createRaiseDoc, deleteRaiseDoc, markVersionSent, readRaiseDoc } from "@/lib/raise/docs/store";
import { ACME, FERNHILL, NOW, block, preSeedSlides, weeksOf } from "@/lib/raise/docs/testing/fixtures";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import type { AgentAction } from "@/lib/types/agentAction";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { agentDrafts } from "./agentDrafts";
import { catchUpBrand } from "./catchUp";
import { closeDeckDraft, recordDeckDraft } from "./deckDrafts";
import { deckPrint } from "./fingerprints";

// Made-up brands (ACME, FERNHILL) and their made-up admins.

// The first test to run loads the deck studio, the canvas and the record: slow on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

let db: FakeFirestore;
let generate: ReturnType<typeof vi.fn>;

const sections = ["cover", "problem", "solution", "traction", "why_now", "market", "competition", "business_model", "team", "ask"];
const answer = () => ({
  title: "Acme pre-seed",
  slides: sections.map((section) => ({
    section,
    layout: "statement",
    headline: section === "cover" ? "Acme" : `Acme helps small shops with ${section.replace(/_/g, " ")} every week`,
    points: [],
    notes: "Shop owners told us stock day takes a whole Sunday.",
    blocks: [],
    needs: [],
    sources: [],
  })),
});
const metrics = { weekly: async () => weeksOf([300, 310, 320, 330, 340, 350, 360, 370, 380, 390, 400, 660]), launches: async () => null };
const pack = { brandMap: async () => null, situations: async () => [], strategy: async () => null, competitors: async () => [], site: async () => [], repo: async () => [], authors: async () => [], facts: async () => [] };
const canvasDeps = (): RaiseDeckDeps => ({
  db,
  now: () => NOW,
  granted: async () => true,
  limited: async () => false,
  draft: { generate: generate as never, loadTenant: async () => null, metrics, pack },
  revise: { generate: generate as never, loadTenant: async () => null, metrics, pack },
});
const apiDeps = () => ({ db, now: () => NOW, granted: async () => true, limited: async () => false, loadTenant: async () => null, metrics: { now: () => NOW, ...metrics }, draft: { generate: generate as never, loadTenant: async () => null, metrics, pack } });
const author = (input: Record<string, unknown>, ctx: TenantContext = { ...ACME, source: "agent" }) =>
  authorRaiseDeck({ ctx, input: { kind: "raise_deck", action: "save_draft", ...input }, brief: "", made: { unstamped: "loops_off" } }, canvasDeps());

/** The brand's deck records, newest first: the fake answers in the order they were made. */
async function records(ctx: TenantContext = ACME): Promise<AgentAction[]> {
  const rows = (await forTenant(ctx, db).agentActions.find({ where: [["action", "==", "raise_deck.draft"]], limit: 50 })) as AgentAction[];
  return rows.reverse();
}
const open = async (ctx: TenantContext = ACME) => (await records(ctx)).filter((a) => a.state === "proposed");

/** A deck Vizzy drafted from the chat. */
async function vizzyDeck(): Promise<RaiseDoc> {
  const r = await author({ mode: "draft", audience: "investor", stage: "pre_seed" });
  if (!r.ok) throw new Error(r.error);
  return (await readRaiseDoc(ACME, r.id, { db }))!;
}

beforeEach(() => {
  // Every record is made in the same millisecond, as two of them sometimes are on a real clock.
  vi.spyOn(Date, "now").mockReturnValue(NOW.getTime());
  db = new FakeFirestore();
  generate = vi.fn(async () => JSON.stringify(answer()));
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
  vi.stubEnv("AGENT_RECORD_ENABLED", "true");
  vi.stubEnv("AGENT_RECORD_DECKS_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("deck versions in the agent record", () => {
  it("records a deck Vizzy drafts from the chat, with its id, title, version and fingerprint only", async () => {
    const doc = await vizzyDeck();
    const [a] = await records();
    expect(a).toMatchObject({
      action: "raise_deck.draft",
      agent: "vizzy",
      state: "proposed",
      target: { type: "brand", id: ACME.tenantId },
      draft: { kind: "raise_deck", ref: doc.id },
      review: { kind: "agent_draft", href: `/admin/raise/${doc.id}` },
      requestedBy: { type: "member", id: ACME.userId },
      proposal: { label: doc.title, fingerprint: deckPrint(doc.current), version: 1 },
    });
    // Never a slide's words.
    expect(JSON.stringify(a)).not.toContain("stock day");
  });

  it("leaves New deck on the page out: the person made it, not Vizzy", async () => {
    const res = await createFromRequest(ACME, { audience: "investor", stage: "pre_seed" }, apiDeps());
    expect(res.status).toBe(201);
    expect(await records()).toEqual([]);
  });

  it("keeps one open record per deck: Vizzy's next version replaces the one waiting", async () => {
    const doc = await vizzyDeck();
    const r = await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, note: "Moved why now up.", ops: [{ change: "move", slide: 5, to: 2 }] });
    expect(r.ok).toBe(true);
    const all = await records();
    expect(all.map((a) => [a.state, a.declined?.reason ?? null, a.proposal?.version ?? null])).toEqual([
      ["proposed", null, 2],
      ["declined", "superseded", null],
    ]);
  });

  it("opens no record for a chat change that leaves the words as they were, and leaves the one waiting alone", async () => {
    // New deck, the person's own words as version 2, then Vizzy changes only a layout: nothing to record.
    const res = await createFromRequest(ACME, { audience: "investor", stage: "pre_seed" }, apiDeps());
    const made = (await res.json()) as { doc: { id: string } };
    const own = (await readRaiseDoc(ACME, made.doc.id, { db }))!;
    const slides = own.current.slides.map((s, i) => (i === 1 ? { ...s, notes: "Our own talk track for slide two." } : s));
    expect((await saveFromRequest(ACME, own.id, { ...saveBody(1, "Our pre-seed deck", slides), note: "Ours." }, apiDeps())).status).toBe(200);
    const layout = await author({ mode: "revise", scope: { docId: own.id }, baseVersion: 2, ops: [{ change: "layout", slide: 2, layout: "three_points" }] });
    expect(layout.ok).toBe(true);
    expect((await readRaiseDoc(ACME, own.id, { db }))!.version).toBe(3);
    expect(await records()).toEqual([]);

    // Vizzy's version 1 waits; its layout change (version 2) leaves that record as it is, and sending
    // version 2 keeps it, as a later version than Vizzy's.
    const doc = await vizzyDeck();
    expect((await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, ops: [{ change: "layout", slide: 2, layout: "three_points" }] })).ok).toBe(true);
    const waiting = await open();
    expect(waiting.map((a) => [a.draft?.ref, a.proposal?.version])).toEqual([[doc.id, 1]]);
    const v2 = (await readRaiseDoc(ACME, doc.id, { db }))!.versions.find((v) => v.n === 2)!;
    expect(await closeDeckDraft(ACME, doc.id, { kind: "sent", n: 2, version: v2 }, { db })).toBe(1);
    expect((await records()).find((a) => a.draft?.ref === doc.id)).toMatchObject({ state: "acted", result: { edited: false } });
  });

  it("with the switch off, declines the record waiting on a deck as superseded when Vizzy saves new words", async () => {
    const doc = await vizzyDeck();
    vi.stubEnv("AGENT_RECORD_DECKS_ENABLED", "false");
    expect((await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, ops: [{ change: "move", slide: 5, to: 2 }] })).ok).toBe(true);
    expect((await records()).map((a) => [a.state, a.declined?.reason])).toEqual([["declined", "superseded"]]);
    // So a person's later save keeps nothing.
    const now = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(await closeDeckDraft(ACME, doc.id, { kind: "saved", version: now.current }, { db })).toBe(0);
  });

  it("leaves the record waiting when a person refreshes the numbers or changes the look in the studio", async () => {
    reasonsOn(["RAISE_DECK_LOOKS_ENABLED"]);
    const slides = preSeedSlides();
    slides[3] = { ...slides[3]!, layout: "chart", headline: "{{mb_aaaaaaaa}} sign-ups", blocks: [block()] };
    const made = await createRaiseDoc(ACME, { audience: "investor", stage: "pre_seed", title: "Acme pre-seed", slides, sources: [], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => NOW });
    if (!made.ok) throw new Error(made.error);
    await recordDeckDraft(ACME, made.value, { db });
    const refreshed = await refreshFromRequest(ACME, made.value.id, { baseVersion: 1 }, apiDeps());
    expect([refreshed.status, refreshed.status === 200 ? null : await refreshed.json()]).toEqual([200, null]);
    expect((await readRaiseDoc(ACME, made.value.id, { db }))!.version).toBe(2);
    const looked = await lookFromRequest(ACME, made.value.id, { look: "bold", baseVersion: 2 }, { ...apiDeps(), setDefault: async (_id: string, look: string) => look });
    expect([looked.status, looked.status === 200 ? null : await looked.json()]).toEqual([200, null]);
    expect((await readRaiseDoc(ACME, made.value.id, { db }))!.version).toBe(3);
    expect((await open()).map((a) => a.proposal?.version)).toEqual([1]);
  });

  it("records nothing with the switch off, or with the agent record off", async () => {
    vi.stubEnv("AGENT_RECORD_DECKS_ENABLED", "false");
    await vizzyDeck();
    vi.stubEnv("AGENT_RECORD_DECKS_ENABLED", "true");
    vi.stubEnv("AGENT_RECORD_ENABLED", "false");
    await vizzyDeck();
    expect(await records()).toEqual([]);
  });

  it("keeps Vizzy's version when a person saves over it, edited", async () => {
    const doc = await vizzyDeck();
    const slides = doc.current.slides.map((s, i) => (i === 1 ? { ...s, notes: "Most shop owners we met lose a Sunday to stock day." } : s));
    const res = await saveFromRequest(ACME, doc.id, { ...saveBody(1, doc.title, slides), note: "My words." }, apiDeps());
    expect(res.status).toBe(200);
    const [a] = await records();
    expect(a).toMatchObject({ state: "acted", actedBy: { type: "member", id: ACME.userId }, result: { label: doc.title, edited: true } });
    expect(a!.proposal).toBeNull();
  });

  it("keeps it when that version or a later one is marked sent, but not an older one", async () => {
    const doc = await vizzyDeck();
    // An older version sent first (a deck Vizzy revised to version 3) leaves it waiting.
    await recordDeckDraft(ACME, { ...doc, version: 3 }, { db });
    expect(await closeDeckDraft(ACME, doc.id, { kind: "sent", n: 2, version: doc.current }, { db })).toBe(0);
    expect(await open()).toHaveLength(1);
    expect(await closeDeckDraft(ACME, doc.id, { kind: "sent", n: 3, version: doc.current }, { db })).toBe(1);
    expect((await records())[0]).toMatchObject({ state: "acted", result: { edited: false } });
  });

  it("keeps it when a person copies the deck for a fund, and records the copy Vizzy makes from the chat", async () => {
    reasonsOn();
    const doc = await vizzyDeck();
    const res = await copyFromRequest(ACME, doc.id, { fund: "Meadow Seed Fund" }, apiDeps());
    expect(res.status).toBe(201);
    expect((await records())[0]).toMatchObject({ state: "acted", draft: { ref: doc.id }, result: { edited: false } });
    // From the chat: the deck copied is kept again only if it waits, and the copy waits as Vizzy's.
    const r = await author({ mode: "copy", scope: { docId: doc.id }, fund: "Oak Ventures" });
    expect(r.ok).toBe(true);
    const waiting = await open();
    expect(waiting.map((a) => a.draft?.ref)).toEqual([r.ok ? r.id : ""]);
  });

  it("dismisses it when a person puts an older version back, by them", async () => {
    const doc = await vizzyDeck();
    expect((await author({ mode: "revise", scope: { docId: doc.id }, baseVersion: 1, note: "Moved why now up.", ops: [{ change: "move", slide: 5, to: 2 }] })).ok).toBe(true);
    const res = await restoreFromRequest(ACME, doc.id, "1", { baseVersion: 2 }, apiDeps());
    expect(res.status).toBe(200);
    expect((await records())[0]).toMatchObject({ state: "declined", declined: { reason: "dismissed" }, decidedBy: { type: "member", id: ACME.userId } });
  });

  it("dismisses it when a person deletes the deck", async () => {
    const doc = await vizzyDeck();
    expect((await deleteFromRequest(ACME, doc.id, apiDeps())).status).toBe(200);
    expect((await records())[0]).toMatchObject({ state: "declined", declined: { reason: "dismissed" } });
  });

  it("never touches another brand's records", async () => {
    const doc = await vizzyDeck();
    const made = await createRaiseDoc(FERNHILL, { audience: "investor", stage: "pre_seed", title: "Fernhill deck", slides: preSeedSlides(), sources: [], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => NOW });
    if (!made.ok) throw new Error(made.error);
    expect(await closeDeckDraft(FERNHILL, doc.id, { kind: "deleted" }, { db })).toBe(0);
    expect(await closeDeckDraft(FERNHILL, doc.id, { kind: "saved", version: doc.current }, { db })).toBe(0);
    expect(await open()).toHaveLength(1);
    expect(await records(FERNHILL)).toEqual([]);
  });
});

describe("the daily catch-up for decks", () => {
  const T = NOW.getTime() + 86_400_000;
  const run = () => catchUpBrand({ ...ACME, source: "system" }, { deadlineMs: T + 60_000, db, now: () => T });

  it("closes a deck deleted another way as stale, and one whose version was marked sent as kept", async () => {
    const gone = await vizzyDeck();
    const sent = await vizzyDeck();
    await deleteRaiseDoc(ACME, gone.id, { db });
    const marked = await markVersionSent(ACME, sent.id, 1, { db });
    expect(marked.ok).toBe(true);
    const r = await run();
    expect(r.closed).toBe(2);
    const byRef = new Map((await records()).map((a) => [a.draft?.ref, a]));
    expect(byRef.get(gone.id)).toMatchObject({ state: "declined", declined: { reason: "stale" } });
    expect(byRef.get(sent.id)).toMatchObject({ state: "acted" });
  });

  it("leaves a deck nobody decided waiting", async () => {
    await vizzyDeck();
    expect((await run()).closed).toBe(0);
    expect(await open()).toHaveLength(1);
  });
});

describe("Vizzy's get_drafts and decks", () => {
  it("counts deck versions with the switch on, and leaves decks out with it off", async () => {
    const doc = await vizzyDeck();
    await saveFromRequest(ACME, doc.id, { ...saveBody(1, "Acme pre-seed, my edit", doc.current.slides), note: "Retitled." }, apiDeps());
    await vizzyDeck();
    const on = await agentDrafts({ ...ACME, source: "agent" }, {}, { db });
    expect(on.status).toBe(200);
    const kinds = (on.body as { kinds: Array<{ kind: string; made: number; kept: number; keptAfterEdits: number; waiting: number }> }).kinds;
    expect(kinds.find((k) => k.kind === "raise_deck")).toMatchObject({ made: 2, kept: 1, keptAfterEdits: 1, waiting: 1 });

    expect((on.body as { note: string }).note).toContain("A deck made with New deck isn't counted until Vizzy changes its words");
    vi.stubEnv("AGENT_RECORD_DECKS_ENABLED", "false");
    const off = await agentDrafts({ ...ACME, source: "agent" }, {}, { db });
    expect((off.body as { kinds: Array<{ kind: string }> }).kinds.map((k) => k.kind)).not.toContain("raise_deck");
    expect(await agentDrafts({ ...ACME, source: "agent" }, { kind: "raise_deck" }, { db })).toEqual({ status: 503, body: { error: "decks_not_recorded" } });
  });
});
