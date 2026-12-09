import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { CLEAN_LOOK, DECK_LOOKS, defaultLookOf, isLookKey, lookChoices, lookKeyOf, lookOf, lookTheme, type DeckLook } from "./looks";
import { copyRaiseDoc, createRaiseDoc, markVersionSent, readRaiseDoc, restoreRaiseVersion, saveRaiseVersion, trimVersions, withVersion, type NewDeck } from "./store";
import { ACME, FERNHILL, NOW, preSeedSlides } from "./testing/fixtures";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { boldThemeFor, deckThemeFor, type ThemeInput } from "./theme";
import { RAISE_DOC_LIMITS, type DeckVersion, type RaiseDoc } from "./types";

/** Deck looks (RAISE_REASONS_ENABLED, decision 9): a registry, a look on each deck and version, sent versions kept. */

const INPUT: ThemeInput = { tenantId: "ten_acme", brandName: "Acme", brandKit: { palette: [{ hex: "#0055AA", role: "primary" }] } };

/** A look for tests only: a later look still plugs in as one entry like this. */
const NEON: DeckLook = { key: "neon", label: "Neon", line: "Test only.", theme: (i) => ({ ...deckThemeFor(i), ground: "#000000", ink: "#FFFFFF" }) };
const FIVE = [...DECK_LOOKS, NEON];

describe("the looks registry", () => {
  it("draws Clean first, exactly as the starter look, and every shipped look whatever the switches", () => {
    expect(DECK_LOOKS.map((l) => l.key)).toEqual([CLEAN_LOOK, "bold", "dark", "paper"]);
    expect(lookTheme(CLEAN_LOOK, INPUT)).toEqual(deckThemeFor(INPUT));
    expect(lookTheme(undefined, INPUT)).toEqual(deckThemeFor(INPUT));
    // Off, a deck or version already in Bold still draws in Bold.
    expect(lookTheme("bold", INPUT)).toEqual(boldThemeFor(INPUT));
    expect(lookKeyOf("paper")).toBe("paper");
  });

  it("offers only Clean with RAISE_DECK_LOOKS_ENABLED off: the panel, the brand's default and a change", () => {
    reasonsOn();
    expect(lookChoices()).toEqual([{ key: "clean", label: "Clean", line: expect.any(String) }]);
    expect(isLookKey("bold")).toBe(false);
    expect(defaultLookOf({ raiseDeckLook: "dark" })).toBe(CLEAN_LOOK);
  });

  it("offers all four with RAISE_DECK_LOOKS_ENABLED on", () => {
    reasonsOn(["RAISE_DECK_LOOKS_ENABLED"]);
    expect(lookChoices().map((c) => c.key)).toEqual(["clean", "bold", "dark", "paper"]);
    expect(isLookKey("dark")).toBe(true);
    expect(defaultLookOf({ raiseDeckLook: "paper" })).toBe("paper");
  });

  it("draws a key it doesn't know, or none, as Clean", () => {
    expect(lookOf("neon").key).toBe(CLEAN_LOOK);
    expect(lookKeyOf(undefined)).toBe(CLEAN_LOOK);
    expect(isLookKey("neon")).toBe(false);
    expect(defaultLookOf({ raiseDeckLook: "neon" })).toBe(CLEAN_LOOK);
    expect(defaultLookOf(null)).toBe(CLEAN_LOOK);
  });

  it("takes a later look as one more entry: its theme, its choice and the brand's default", () => {
    expect(lookTheme("neon", INPUT, FIVE).ground).toBe("#000000");
    expect(lookTheme("neon", INPUT, FIVE).accent).toBe(deckThemeFor(INPUT).accent);
    expect(lookChoices(FIVE).map((c) => c.key)).toEqual(["clean", "bold", "dark", "paper", "neon"]);
    expect(isLookKey("neon", FIVE)).toBe(true);
    expect(defaultLookOf({ raiseDeckLook: "neon" }, FIVE)).toBe("neon");
    // This build without the entry: Clean.
    expect(lookTheme("neon", INPUT)).toEqual(deckThemeFor(INPUT));
  });
});

const at = (min: number) => () => new Date(NOW.getTime() + min * 60_000);
const newDeck = (over: Partial<NewDeck> = {}): NewDeck => ({
  audience: "investor",
  stage: "seed",
  title: "Acme seed deck",
  slides: preSeedSlides(),
  sources: [],
  outline: "investor_seed",
  by: "usr_admin",
  note: "First draft by Vizzy.",
  ...over,
});

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});
afterEach(() => vi.unstubAllEnvs());

describe("a look on each deck and version", () => {
  it("stores none on a deck made without one, so decks made with the switch off stay as before", async () => {
    const r = await createRaiseDoc(ACME, newDeck(), { db, now: at(0) });
    expect(r.ok && r.value.look).toBeUndefined();
    expect(r.ok && r.value.versions[0]!.look).toBeUndefined();
    expect(db.raw("raise_docs", r.ok ? r.value.id : "")).not.toHaveProperty("look");
  });

  it("freezes the look on each version, and a change of look alone is a new version", async () => {
    const r = await createRaiseDoc(ACME, newDeck({ look: "clean" }), { db, now: at(0) });
    if (!r.ok) throw new Error("not made");
    const changed = await saveRaiseVersion(ACME, r.value.id, { baseVersion: 1, slides: r.value.current.slides, by: "usr_admin", keepAi: false, look: "bold", note: "Look changed to Bold." }, { db, now: at(1) });
    expect(changed.ok && changed.value.saved).toBe(true);
    const doc = (await readRaiseDoc(ACME, r.value.id, { db }))!;
    expect(doc.look).toBe("bold");
    expect(doc.versions.map((v) => v.look)).toEqual(["clean", "bold"]);
    // The same slides in the same look save nothing.
    const again = await saveRaiseVersion(ACME, doc.id, { baseVersion: 2, slides: doc.current.slides, by: "usr_admin", keepAi: false }, { db, now: at(2) });
    expect(again.ok && again.value.saved).toBe(false);
    // Putting version 1 back brings its look back.
    const back = await restoreRaiseVersion(ACME, doc.id, { n: 1, baseVersion: 2, by: "usr_admin" }, { db, now: at(3) });
    expect(back.ok && back.value.doc.look).toBe("clean");
  });

  it("puts a version from before looks back as Clean on a deck that stores one", async () => {
    const r = await createRaiseDoc(ACME, newDeck(), { db, now: at(0) });
    if (!r.ok) throw new Error("not made");
    await saveRaiseVersion(ACME, r.value.id, { baseVersion: 1, slides: r.value.current.slides, by: "usr_admin", keepAi: false, look: "bold" }, { db, now: at(1) });
    const back = await restoreRaiseVersion(ACME, r.value.id, { n: 1, baseVersion: 2, by: "usr_admin" }, { db, now: at(2) });
    expect(back.ok && back.value.doc.look).toBe("clean");
  });
});

const version = (n: number, size = 0): DeckVersion => ({ n, note: `v${n}`, by: "vizzy", at: NOW.toISOString(), title: "Acme", slides: size ? [{ ...preSeedSlides()[0]!, notes: "x".repeat(size) }] : [] });

describe("sent versions are kept (decision 8)", () => {
  it("keeps version 1, the newest 11 and every sent version", () => {
    const all = Array.from({ length: 30 }, (_, i) => version(i + 1));
    const kept = trimVersions(all, {}, [3, 7]).map((v) => v.n);
    expect(kept).toEqual([1, 3, 7, ...Array.from({ length: 11 }, (_, i) => 20 + i)]);
    expect(trimVersions(all).map((v) => v.n)).toEqual([1, ...Array.from({ length: 11 }, (_, i) => 20 + i)]);
  });

  it("drops an unsent version first when the deck is over its byte budget, never a sent one or the newest", () => {
    const big = Math.floor(RAISE_DOC_LIMITS.notes);
    const all = Array.from({ length: 12 }, (_, i) => version(i + 1, big));
    const tiny = trimVersions(all, { pad: "y".repeat(RAISE_DOC_LIMITS.bytes - 4 * 1500) }, [2]).map((v) => v.n);
    expect(tiny).toContain(1);
    expect(tiny).toContain(2);
    expect(tiny).toContain(12);
    expect(tiny).not.toContain(3);
  });

  it("marks a kept version sent once, refuses one no longer kept, and a later save never trims it", async () => {
    const r = await createRaiseDoc(ACME, newDeck({ look: "clean" }), { db, now: at(0) });
    if (!r.ok) throw new Error("not made");
    let doc: RaiseDoc = r.value;
    // Version 2 is sent.
    const s2 = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides: doc.current.slides.slice(0, 9), by: "usr_admin" }, { db, now: at(1) });
    if (!s2.ok) throw new Error("not saved");
    expect((await markVersionSent(ACME, doc.id, 2, { db })).ok).toBe(true);
    expect((await markVersionSent(ACME, doc.id, 2, { db })).ok).toBe(true);
    for (let i = 0; i < 14; i += 1) {
      doc = (await readRaiseDoc(ACME, doc.id, { db }))!;
      const slides = doc.current.slides.map((x, j) => (j === 0 ? { ...x, headline: `Acme ${i}` } : x));
      const saved = await saveRaiseVersion(ACME, doc.id, { baseVersion: doc.version, slides, by: "usr_admin" }, { db, now: at(2 + i) });
      if (!saved.ok) throw new Error("not saved");
    }
    doc = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(doc.sent).toEqual([2]);
    expect(doc.versions.map((v) => v.n)).toContain(2);
    expect(doc.versions.map((v) => v.n)).not.toContain(3);
    const gone = await markVersionSent(ACME, doc.id, 3, { db });
    expect(!gone.ok && gone.error).toBe("version_not_kept");
    // Another brand can't mark it.
    expect((await markVersionSent(FERNHILL, doc.id, 2, { db })).ok).toBe(false);
  });

  it("carries the deck's look onto each new version", () => {
    const doc = { look: "bold", version: 1, versions: [version(1)], changes: [], sent: [] } as unknown as RaiseDoc;
    const next = withVersion({ ...doc, current: { title: "Acme", slides: [] } } as RaiseDoc, { title: "Acme", slides: [], note: "x", by: "vizzy", at: NOW.toISOString() });
    expect(next.versions.at(-1)!.look).toBe("bold");
  });
});

describe("a deck for one fund (decision 1)", () => {
  it("copies the newest version as a linked deck in the given look, named for the fund", async () => {
    const r = await createRaiseDoc(ACME, newDeck(), { db, now: at(0) });
    if (!r.ok) throw new Error("not made");
    const copy = await copyRaiseDoc(ACME, r.value.id, { fund: "Meadow Seed Fund", companyId: "co_meadow", look: "clean", by: "usr_admin" }, { db, now: at(1) });
    if (!copy.ok) throw new Error("not copied");
    expect(copy.value.title).toBe("Acme seed deck for Meadow Seed Fund");
    expect(copy.value.copyOf).toEqual({ docId: r.value.id, n: 1 });
    expect(copy.value.fund).toEqual({ name: "Meadow Seed Fund", companyId: "co_meadow" });
    expect(copy.value.look).toBe("clean");
    expect(copy.value.current.slides).toEqual(r.value.current.slides);
    expect(copy.value.versions[0]!.note).toBe("Made from Acme seed deck version 1, for Meadow Seed Fund.");
    // Another brand's deck is not found.
    expect((await copyRaiseDoc(FERNHILL, r.value.id, { fund: "Meadow", look: "clean", by: "usr_fern" }, { db })).ok).toBe(false);
  });

  it("counts toward the 20 decks", async () => {
    const r = await createRaiseDoc(ACME, newDeck(), { db, now: at(0) });
    if (!r.ok) throw new Error("not made");
    for (let i = 1; i < RAISE_DOC_LIMITS.decks; i += 1) await createRaiseDoc(ACME, newDeck({ title: `Deck ${i}` }), { db, now: at(i) });
    const copy = await copyRaiseDoc(ACME, r.value.id, { fund: "Meadow", look: "clean", by: "usr_admin" }, { db });
    expect(!copy.ok && copy.error).toBe("deck_limit");
  });
});
