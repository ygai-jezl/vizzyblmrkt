import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { bytesAfterNextSave, copyRaiseDoc, createRaiseDoc, deleteRaiseDoc, exportRaiseDoc, readRaiseDoc, saveRaiseVersion, saveScript, type NewDeck } from "./store";
import { ACME, FERNHILL, NOW, block, preSeedSlides, slide } from "./testing/fixtures";
import { CLEAN_LOOK } from "./looks";
import { RAISE_DOC_LIMITS, parseRaiseDoc, type PitchScript, type RaiseDoc } from "./types";

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** Pitch scripts kept on their deck (RAISE_SCRIPTS_ENABLED): saveScript and what a deck's other paths do with them. */

const later = (min: number) => () => new Date(NOW.getTime() + min * 60_000);
const newDeck = (over: Partial<NewDeck> = {}): NewDeck => ({
  audience: "investor",
  stage: "pre_seed",
  title: "Acme pre-seed",
  slides: preSeedSlides(),
  sources: [],
  outline: "investor_pre_seed",
  by: "vizzy",
  note: "First draft by Vizzy.",
  ...over,
});

const script = (over: Partial<PitchScript> = {}): PitchScript => ({
  minutes: 1,
  fromVersion: 1,
  parts: [
    { key: "hook", text: "Small shops lose a day a week to counting stock.", slideIds: [] },
    { key: "proof", text: "{{mb_aaaaaaaa}} people joined the waitlist.", slideIds: [] },
    { key: "ask", text: "We are raising to reach our first thousand shops.", slideIds: [] },
  ],
  blocks: [block()],
  words: 25,
  at: NOW.toISOString(),
  by: "usr_admin",
  ...over,
});

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});

async function made(): Promise<RaiseDoc> {
  const r = await createRaiseDoc(ACME, newDeck(), { db, now: later(0) });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("saveScript", () => {
  it("keeps the script on the deck and changes nothing else about it", async () => {
    const doc = await made();
    const r = await saveScript(ACME, doc.id, script(), { db, now: later(5) });
    expect(r.ok).toBe(true);
    const stored = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(stored.scripts).toEqual([script()]);
    expect({ ...stored, scripts: undefined }).toEqual({ ...doc, scripts: undefined });
    expect(stored.version).toBe(1);
    expect(stored.updatedAt).toBe(doc.updatedAt);
    expect(stored.changes).toEqual(doc.changes);
  });

  it("replaces the script of the same length and keeps the other, shortest first", async () => {
    const doc = await made();
    await saveScript(ACME, doc.id, script({ minutes: 3, words: 430 }), { db });
    await saveScript(ACME, doc.id, script(), { db });
    await saveScript(ACME, doc.id, script({ words: 150, fromVersion: 1 }), { db });
    const stored = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(stored.scripts!.map((s) => [s.minutes, s.words])).toEqual([
      [1, 150],
      [3, 430],
    ]);
  });

  it("refuses a script that isn't one, and another brand's deck", async () => {
    const doc = await made();
    expect(await saveScript(ACME, doc.id, script({ parts: [] }), { db })).toMatchObject({ ok: false, status: 400, error: "invalid_script" });
    expect(await saveScript(ACME, doc.id, { ...script(), minutes: 2 } as unknown as PitchScript, { db })).toMatchObject({ ok: false, status: 400 });
    expect(await saveScript(FERNHILL, doc.id, script(), { db })).toMatchObject({ ok: false, status: 404 });
    expect(await saveScript(ACME, "rd_nothere00000", script(), { db })).toMatchObject({ ok: false, status: 404 });
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.scripts).toBeUndefined();
  });

  it("refuses a script that would take the deck past its byte budget", async () => {
    const doc = await made();
    // Versions with full speaker notes on every slide, up to just under the budget.
    const full = Array.from({ length: RAISE_DOC_LIMITS.slides }, () => slide({ notes: "x".repeat(RAISE_DOC_LIMITS.notes) }));
    const v = (n: number) => ({ n, note: "A change.", by: "usr_admin", at: NOW.toISOString(), title: "Acme pre-seed", slides: full });
    let versions = [v(1)];
    while (JSON.stringify({ ...doc, versions: [...versions, v(versions.length + 1)] }).length < RAISE_DOC_LIMITS.bytes - 2_000) versions = [...versions, v(versions.length + 1)];
    // Then change lines until less room is left than a script takes.
    let changes = [...doc.changes];
    while (changes.length < RAISE_DOC_LIMITS.changes && JSON.stringify({ ...doc, versions, changes }).length < RAISE_DOC_LIMITS.bytes - 400) changes = [{ n: changes.length + 1, note: "y".repeat(RAISE_DOC_LIMITS.note), by: "usr_admin", at: NOW.toISOString() }, ...changes];
    db.seed("raise_docs", doc.id, { ...db.raw("raise_docs", doc.id)!, versions, changes, sent: versions.map((x) => x.n).slice(0, RAISE_DOC_LIMITS.sent) });
    expect(parseRaiseDoc({ ...db.raw("raise_docs", doc.id), id: doc.id })).not.toBeNull();
    expect(await saveScript(ACME, doc.id, script(), { db })).toMatchObject({ ok: false, status: 409, error: "deck_full" });
  });

  it("refuses a script that would leave no room for the deck's next save, as sending a version does", async () => {
    const doc = await made();
    const notes = "x".repeat(RAISE_DOC_LIMITS.notes);
    const v = (n: number, count: number = RAISE_DOC_LIMITS.slides) => ({ n, note: "A change.", by: "usr_admin", at: NOW.toISOString(), title: "Acme pre-seed", slides: Array.from({ length: count }, () => slide({ notes })) });
    const current = (chars: number) => ({ title: "Acme pre-seed", slides: Array.from({ length: RAISE_DOC_LIMITS.slides }, (_, i) => slide({ notes: "x".repeat(Math.max(0, Math.min(RAISE_DOC_LIMITS.notes, chars - i * RAISE_DOC_LIMITS.notes))) })) });
    type Versions = Array<ReturnType<typeof v>>;
    // Every version sent, so each is kept for good and counts toward the room the next save needs.
    const deckOf = (vs: Versions, chars = 0) => ({ ...doc, current: current(chars), versions: vs, version: vs.length, sent: vs.map((x) => x.n) });
    const room = (vs: Versions, chars = 0) => RAISE_DOC_LIMITS.bytes - bytesAfterNextSave(deckOf(vs, chars), vs.map((x) => x.n));
    let versions: Versions = [v(1)];
    // Whole versions, each as big as still leaves 2 KB, then the newest slides' notes to land just above that.
    for (let more = true; more && versions.length < RAISE_DOC_LIMITS.sent; ) {
      more = false;
      for (let count = RAISE_DOC_LIMITS.slides; count >= 3; count -= 1) {
        if (room([...versions, v(versions.length + 1, count)]) >= 2_000) {
          versions = [...versions, v(versions.length + 1, count)];
          more = true;
          break;
        }
      }
    }
    let [lo, hi] = [0, RAISE_DOC_LIMITS.slides * RAISE_DOC_LIMITS.notes];
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (room(versions, mid) >= 1_500) lo = mid;
      else hi = mid - 1;
    }
    const deck = deckOf(versions, lo);
    expect(room(versions, lo)).toBeGreaterThanOrEqual(1_500);
    expect(room(versions, lo)).toBeLessThan(4_000);
    db.seed("raise_docs", doc.id, { ...db.raw("raise_docs", doc.id)!, current: deck.current, versions, version: deck.version, sent: deck.sent });
    const big = script({ parts: Array.from({ length: 6 }, () => ({ key: "proof" as const, text: "z".repeat(700), slideIds: [] })) });
    // The deck itself has room: only the next save wouldn't fit.
    expect(bytesOf({ ...deck, scripts: [big] })).toBeLessThan(RAISE_DOC_LIMITS.bytes);
    expect(await saveScript(ACME, doc.id, big, { db })).toMatchObject({ ok: false, status: 409, error: "deck_full" });
    expect(await saveScript(ACME, doc.id, script(), { db })).toMatchObject({ ok: true });
  });
});

describe("a deck's other paths and its scripts", () => {
  it("keeps them through a new version", async () => {
    const doc = await made();
    await saveScript(ACME, doc.id, script(), { db });
    const slides = doc.current.slides.map((s, i) => (i === 0 ? { ...s, headline: "Acme counts stock for you" } : s));
    const r = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides, by: "usr_admin" }, { db, now: later(10) });
    expect(r.ok && r.value.saved).toBe(true);
    const stored = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(stored.version).toBe(2);
    expect(stored.scripts).toEqual([script()]);
  });

  it("leaves them out of a fund's copy", async () => {
    const doc = await made();
    await saveScript(ACME, doc.id, script(), { db });
    const r = await copyRaiseDoc(ACME, doc.id, { fund: "Meadow Seed Fund", look: CLEAN_LOOK, by: "usr_admin" }, { db });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.scripts).toBeUndefined();
  });

  it("puts them in the deck's download, and the delete takes them with the deck", async () => {
    const doc = await made();
    await saveScript(ACME, doc.id, script(), { db });
    expect((await exportRaiseDoc(ACME, doc.id, { db }))!.deck.scripts).toEqual([script()]);
    expect(await deleteRaiseDoc(ACME, doc.id, { db })).toBe(true);
    expect(db.raw("raise_docs", doc.id)).toBeUndefined();
  });

  it("reads a deck whose script can't be read without that one, keeping the other", async () => {
    const doc = await made();
    db.seed("raise_docs", doc.id, { ...db.raw("raise_docs", doc.id)!, scripts: [script(), { minutes: 9 }] });
    const stored = await readRaiseDoc(ACME, doc.id, { db });
    expect(stored).not.toBeNull();
    expect(stored!.scripts).toEqual([script()]);
    db.seed("raise_docs", doc.id, { ...db.raw("raise_docs", doc.id)!, scripts: "not a list" });
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.scripts).toBeUndefined();
  });
});
