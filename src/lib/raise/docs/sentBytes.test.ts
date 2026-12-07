import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRaiseDoc, markVersionSent, readRaiseDoc, saveRaiseVersion, trimChanges, trimVersions } from "./store";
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

/** The same deck at another talk track length, 12 slides, no AI originals (the verify pass's sizes). */
function sized(v: number, notes: number): Slide[] {
  return Array.from({ length: 12 }, (_, i) =>
    slide({
      id: `sl_${String(i).padStart(8, "0")}`,
      headline: words(140, `v${v}h${i}`),
      points: [0, 1, 2, 3].map((p) => words(150, `v${v}p${i}${p}`)),
      notes: words(notes, `v${v}n${i}`),
    }),
  );
}

describe("a deck sent until it is full keeps taking saves", () => {
  for (const notes of [880, 900, 905, 910, 920, 940, 960, 980, 1000, 1050, 1100, 1150, 1200]) {
    it(`with ${notes} character talk tracks, 300 same size saves with typed notes after sent_full all work`, { timeout: 120_000 }, async () => {
      const db = new FakeFirestore();
      const deps = { db, now: () => NOW };
      const first = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: sized(1, notes), sources: [], outline: "investor_seed", by: "usr_admin", note: "First.", look: "clean" }, deps);
      if (!first.ok) throw new Error(first.error);
      const id = first.value.id;
      let stop = "";
      for (let v = 2; v <= 60 && !stop; v += 1) {
        const doc = (await readRaiseDoc(ACME, id, deps))!;
        const s = await saveRaiseVersion(ACME, id, { baseVersion: doc.version, slides: sized(v, notes), by: "usr_admin", keepAi: false }, deps);
        if (!s.ok) throw new Error(`save ${s.error} at ${v}`);
        const m = await markVersionSent(ACME, id, v, deps);
        if (!m.ok) stop = m.error;
      }
      expect(stop).toBe("sent_full");
      for (let k = 0; k < 300; k += 1) {
        const doc = (await readRaiseDoc(ACME, id, deps))!;
        const s = await saveRaiseVersion(ACME, id, { baseVersion: doc.version, slides: sized(1000 + k, notes), note: `Tightened the market slide after the call with fund number ${k}.`, by: "usr_admin", keepAi: false }, deps);
        expect(s.ok, `save ${k}: ${s.ok ? "" : s.error}`).toBe(true);
      }
      const last = (await readRaiseDoc(ACME, id, deps))!;
      expect(bytes(last)).toBeLessThanOrEqual(L.bytes);
      // Every kept version still has its line, so the Versions list can open it.
      const lines = new Set(last.changes.map((c) => c.n));
      for (const v of last.versions) expect(lines.has(v.n), `line for v${v.n}`).toBe(true);
    });
  }

  it("drops the oldest lines of versions no longer kept when a save would pass the budget, never a kept version's", () => {
    const base = { n: 1, note: "x".repeat(150), by: "usr_admin", at: NOW.toISOString() };
    const versions = [{ n: 1, note: "a", by: "u", at: NOW.toISOString(), title: "t", slides: bigSlides(1) }];
    const doc = { id: "rd_abcdefghijkl", tenantId: "ten_acme", kind: "deck", version: 400, versions, changes: Array.from({ length: 200 }, (_, i) => ({ ...base, n: 400 - i })).concat([{ ...base, n: 1 }]), filler: "f".repeat(L.bytes - bytes(versions) - 30_000) } as never;
    // 201 lines of about 230 bytes: over the budget by about 16 KB until the oldest unkept lines go.
    expect(bytes(doc)).toBeGreaterThan(L.bytes);
    const out = trimChanges(doc) as unknown as { changes: Array<{ n: number }> };
    expect(bytes(out)).toBeLessThanOrEqual(L.bytes);
    expect(out.changes.at(-1)!.n).toBe(1);
    expect(out.changes[0]!.n).toBe(400);
  });
});
