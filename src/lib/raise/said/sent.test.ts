import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { setFieldValues } from "@/lib/audience/fields";
import { createRaiseDoc, readRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { personValues } from "@/lib/raise/pipeline/followups";
import { applyRaiseSetup } from "@/lib/raise/pipeline/setup";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { recordDeckDraft } from "@/lib/agentRecord/deckDrafts";
import { forTenant } from "@/lib/tenant";
import { sentRequest } from "./sent";
import { reasonsOn } from "./testing/env";

/** I sent it (decision 5): Stage forward only from Research, Last touch today, Deck sent, the version kept. */

const NOW = new Date("2026-12-07T10:00:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  reasonsOn();
});
afterEach(() => vi.unstubAllEnvs());

async function setUp() {
  const w = await boardWorld(db);
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy.", look: "clean" }, { db });
  if (!made.ok) throw new Error(made.error);
  const deps = { db, now: () => NOW, loadTenant: async () => null };
  return { w, docId: made.value.id, deps };
}

describe("I sent it", () => {
  it("moves Research to Contacted, sets Last touch and Deck sent, and keeps the version", async () => {
    const { w, docId, deps } = await setUp();
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research" });
    const r = await sentRequest(w.ctx, { personId: jo, docId, n: 1 }, deps);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ stage: "Contacted", lastTouch: "2026-12-07", deckSent: `Acme seed deck, version 1, Clean look (${docId})` });
    const v = (await personValues(w.ctx, jo, db))!;
    expect(v[w.ids.stage]).toBe(w.stage("contacted"));
    expect(v[w.ids.lastTouch]).toBe("2026-12-07");
    expect((await readRaiseDoc(w.ctx, docId, { db }))!.sent).toEqual([1]);
  });

  it("keeps Vizzy's deck version waiting in the agent record when that version is sent", async () => {
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    vi.stubEnv("AGENT_RECORD_DECKS_ENABLED", "true");
    const { w, docId, deps } = await setUp();
    await recordDeckDraft(w.ctx, (await readRaiseDoc(w.ctx, docId, { db }))!, { db });
    const jo = await w.add({ email: "jo@example.com", stage: "research" });
    expect((await sentRequest(w.ctx, { personId: jo, docId, n: 1 }, deps)).status).toBe(200);
    const [a] = await forTenant(w.ctx, db).agentActions.find({ where: [["action", "==", "raise_deck.draft"]], limit: 5 });
    expect(a).toMatchObject({ state: "acted", result: { edited: false } });
  });

  it("never moves a later stage back, and moves someone with no stage forward", async () => {
    const { w, docId, deps } = await setUp();
    const sam = await w.add({ email: "sam@example.com", stage: "first_meeting" });
    expect((await sentRequest(w.ctx, { personId: sam, docId, n: 1 }, deps)).body).toMatchObject({ stage: null });
    expect((await personValues(w.ctx, sam, db))![w.ids.stage]).toBe(w.stage("first_meeting"));
    const ana = await w.add({ email: "ana@example.com", firm: "Meadow Seed Fund" });
    expect((await sentRequest(w.ctx, { personId: ana, docId, n: 1 }, deps)).body).toMatchObject({ stage: "Contacted" });
  });

  it("refuses bad input, someone or a deck version that isn't there, and asks for setup without Deck sent", async () => {
    const { w, docId, deps } = await setUp();
    const jo = await w.add({ email: "jo@example.com", stage: "research" });
    expect((await sentRequest(w.ctx, { personId: "jo", docId, n: 1 }, deps)).status).toBe(400);
    expect((await sentRequest(w.ctx, { personId: jo, docId, n: 9 }, deps)).body).toEqual({ error: "version_not_kept" });
    expect((await sentRequest(w.ctx, { personId: "ct_" + "0".repeat(40), docId, n: 1 }, deps)).status).toBe(404);
    // Another brand's deck is not found, with that brand set up and its own person.
    const b = await boardWorld(db, { ctx: { ...w.ctx, tenantId: "ten_b" } });
    const bo = await b.add({ email: "bo@example.com", stage: "research" });
    expect((await sentRequest(b.ctx, { personId: bo, docId, n: 1 }, deps)).body).toEqual({ error: "deck_not_found" });
    expect((await readRaiseDoc(w.ctx, docId, { db }))!.sent).toBeUndefined();
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    const other = new FakeFirestore();
    const plain = await boardWorld(other, { ctx: { ...w.ctx, tenantId: "ten_c" } });
    const pat = await plain.add({ email: "pat@example.com", stage: "research" });
    expect((await sentRequest(plain.ctx, { personId: pat, docId, n: 1 }, { ...deps, db: other })).body).toEqual({ error: "setup_needed" });
  });
});

describe("I sent it, more", () => {
  it("records the deck's newest version when no version is named, not one an open page held", async () => {
    const { w, docId, deps } = await setUp();
    const doc = (await readRaiseDoc(w.ctx, docId, { db }))!;
    // Vizzy tuned the deck after the page loaded: it is at version 3 now.
    for (const base of [1, 2]) {
      const r = await saveRaiseVersion(w.ctx, docId, { baseVersion: base, title: `${doc.title} ${base}`, slides: doc.current.slides, by: "vizzy" }, { db });
      expect(r.ok).toBe(true);
    }
    const jo = await w.add({ email: "jo@example.com", stage: "research" });
    const r = await sentRequest(w.ctx, { personId: jo, docId }, deps);
    expect(r.body).toMatchObject({ deckSent: `Acme seed deck 2, version 3, Clean look (${docId})` });
    expect((await readRaiseDoc(w.ctx, docId, { db }))!.sent).toEqual([3]);
  });

  it("moves Plan to Applied on a brand set up for raising and funding, and Research to Contacted", async () => {
    const { w, docId, deps } = await setUp();
    const set = await applyRaiseSetup(w.ctx, { kit: "funding", currency: "GBP", by: { type: "member", id: "u_admin" } }, db);
    expect(set.ok).toBe(true);
    const rf = await w.refresh();
    const option = (preset: string) => rf.stage!.options.find((o) => o.preset === preset)!;
    const bank = await w.add({ email: "bank@example.com" });
    expect((await setFieldValues(w.ctx, { object: "person", recordId: bank, changes: { [w.ids.stage]: option("plan").optionId }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db })).ok).toBe(true);
    expect((await sentRequest(w.ctx, { personId: bank, docId }, deps)).body).toMatchObject({ stage: option("applied").label });
    expect((await personValues(w.ctx, bank, db))![w.ids.stage]).toBe(option("applied").optionId);
    const jo = await w.add({ email: "jo@example.com", stage: "research" });
    expect((await sentRequest(w.ctx, { personId: jo, docId }, deps)).body).toMatchObject({ stage: option("contacted").label });
  });
});
