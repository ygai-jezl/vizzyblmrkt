import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRaiseDoc, markVersionSent, readRaiseDoc, saveRaiseVersion, trimVersions } from "./store";
import { ACME, NOW, slide } from "./testing/fixtures";
import { RAISE_DOC_LIMITS as L, type Slide } from "./types";

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
const words = (n: number, tag: string) => {
  let s = "";
  let i = 0;
  while (s.length < n) s += `${tag}w${i++} `;
  return s.slice(0, n).trim();
};

/** A full deck: 16 slides with long talk tracks and their AI originals, about 68 KB a version. */
function bigSlides(v: number): Slide[] {
  return Array.from({ length: L.slides }, (_, i) =>
    slide({
      id: `sl_${String(i).padStart(8, "0")}`,
      headline: words(L.headline, `v${v}h${i}`),
      points: [0, 1, 2, 3].map((p) => words(L.point, `v${v}p${i}${p}`)),
      notes: words(L.notes, `v${v}n${i}`),
      ai: { headline: words(L.headline, `a${v}h${i}`), points: [0, 1, 2, 3].map((p) => words(L.point, `a${v}p${i}${p}`)), notes: words(L.notes, `a${v}n${i}`), at: NOW.toISOString(), prompt: "raise.deck_revise@1" },
    }),
  );
}

async function made(db: FakeFirestore) {
  const r = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: bigSlides(1), sources: [], outline: "investor_seed", by: "usr_admin", note: "First.", look: "clean" }, { db, now: () => NOW });
  if (!r.ok) throw new Error(r.error);
  return r.value.id;
}

describe("sent versions and the byte budget", () => {
  it("a deck sent after every save never grows past its budget: I sent it says sent_full first", async () => {
    const db = new FakeFirestore();
    const deps = { db, now: () => NOW };
    const id = await made(db);
    let refused: string | null = null;
    for (let v = 2; v <= 40 && !refused; v += 1) {
      const doc = (await readRaiseDoc(ACME, id, deps))!;
      const s = await saveRaiseVersion(ACME, id, { baseVersion: doc.version, slides: bigSlides(v), by: "usr_admin", keepAi: false }, deps);
      if (!s.ok) {
        refused = s.error;
        break;
      }
      const m = await markVersionSent(ACME, id, v, deps);
      if (!m.ok) refused = m.error;
      expect(bytes(await readRaiseDoc(ACME, id, deps))).toBeLessThanOrEqual(L.bytes);
    }
    expect(refused).toBe("sent_full");
    // After sent_full the deck still saves: the unsent versions make room.
    const doc = (await readRaiseDoc(ACME, id, deps))!;
    const again = await saveRaiseVersion(ACME, id, { baseVersion: doc.version, slides: bigSlides(99), by: "usr_admin", keepAi: false }, deps);
    expect(again.ok).toBe(true);
    expect(bytes(await readRaiseDoc(ACME, id, deps))).toBeLessThanOrEqual(L.bytes);
  });

  it("a save that would still be over the budget after trimming is refused as deck_full, and nothing is written", async () => {
    const db = new FakeFirestore();
    const deps = { db, now: () => NOW };
    const id = await made(db);
    // Pin versions straight into the stored doc, past what I sent it would now allow.
    for (let v = 2; v <= 11; v += 1) {
      const doc = (await readRaiseDoc(ACME, id, deps))!;
      const s = await saveRaiseVersion(ACME, id, { baseVersion: doc.version, slides: bigSlides(v), by: "usr_admin", keepAi: false }, deps);
      if (!s.ok) throw new Error(s.error);
    }
    const raw = db.raw("raise_docs", id)!;
    db.seed("raise_docs", id, { ...raw, sent: (raw.versions as Array<{ n: number }>).map((x) => x.n) });
    const stored = (await readRaiseDoc(ACME, id, deps))!;
    // The budget already trimmed the oldest unsent versions; every kept one is now sent.
    expect(stored.sent?.length).toBe(stored.versions.length);
    const r = await saveRaiseVersion(ACME, id, { baseVersion: stored.version, slides: bigSlides(50), by: "usr_admin", keepAi: false }, deps);
    expect(r).toMatchObject({ ok: false, status: 409, error: "deck_full" });
    expect((await readRaiseDoc(ACME, id, deps))!.version).toBe(stored.version);
  });

  it("trimVersions keeps what it must even when that is over the budget; the store refuses it", () => {
    const vs = [1, 2, 3].map((n) => ({ n, note: "x", by: "u", at: NOW.toISOString(), title: "t", slides: bigSlides(n) }));
    const kept = trimVersions(vs, {}, [2]);
    expect(kept.map((v) => v.n)).toEqual([1, 2, 3]);
  });
});
