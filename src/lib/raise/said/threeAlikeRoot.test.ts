import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { listOpenAgentActions } from "@/lib/ontology/agentActions";
import { copyRaiseDoc, createRaiseDoc, deleteRaiseDoc, readRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { deckSentValue } from "./deckSent";
import { THREE_ALIKE_ACTION, threeAlikeReviewItems } from "./threeAlike";
import { reasonsOn } from "./testing/env";

/** Three alike on fund copies: passes pool on the main deck version each copy came from (the verify pass's cases). */

const NOW = new Date("2026-12-07T10:00:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  reasonsOn(["VIZZY_RAISE_ENABLED"]);
});
afterEach(() => vi.unstubAllEnvs());
const granted = async () => true;

async function main(w: Awaited<ReturnType<typeof boardWorld>>) {
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First.", look: "clean" }, { db });
  if (!made.ok) throw new Error(made.error);
  return made.value.id;
}
const sentOf = (docId: string, n: number) => deckSentValue({ title: "X", n, lookLabel: "Clean", docId });

describe("Three alike on fund copies", () => {
  it("pool a copy of a copy, a copy and the main deck sent directly into one card on main version 1", async () => {
    const w = await boardWorld(db);
    const m = await main(w);
    await w.add({ email: "a@example.com", stage: "passed", reason: "crowded", deckSent: sentOf(m, 1) });
    const c1 = await copyRaiseDoc(w.ctx, m, { fund: "Meadow", look: "clean", by: "u" }, { db });
    if (!c1.ok) throw new Error(c1.error);
    // the copy is tuned to v2, then copied again
    const d = (await readRaiseDoc(w.ctx, c1.value.id, { db }))!;
    const s = await saveRaiseVersion(w.ctx, d.id, { baseVersion: 1, title: "t2", slides: d.current.slides, by: "u" }, { db });
    expect(s.ok).toBe(true);
    const c2 = await copyRaiseDoc(w.ctx, c1.value.id, { fund: "Harbour", look: "clean", by: "u" }, { db });
    if (!c2.ok) throw new Error(c2.error);
    await w.add({ email: "b@example.com", stage: "passed", reason: "crowded", deckSent: sentOf(c1.value.id, 2) });
    await w.add({ email: "c@example.com", stage: "passed", reason: "crowded", deckSent: sentOf(c2.value.id, 1) });
    const items = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW, granted });
    expect(items).toHaveLength(1);
    const open = await listOpenAgentActions(w.ctx, { action: THREE_ALIKE_ACTION, now: NOW.toISOString(), db });
    expect(open[0]!.proposal).toMatchObject({ docId: m, n: 1, count: 3 });
  });

  it("main deck deleted: passes on its copies count nowhere", async () => {
    const w = await boardWorld(db);
    const m = await main(w);
    const ids: string[] = [];
    for (const f of ["A", "B", "C"]) {
      const c = await copyRaiseDoc(w.ctx, m, { fund: f, look: "clean", by: "u" }, { db });
      if (!c.ok) throw new Error(c.error);
      ids.push(c.value.id);
    }
    await deleteRaiseDoc(w.ctx, m, { db });
    for (const [i, id] of ids.entries()) await w.add({ email: `p${i}@example.com`, stage: "passed", reason: "crowded", deckSent: sentOf(id, 1) });
    expect(await threeAlikeReviewItems(w.ctx, db, { now: () => NOW, granted })).toEqual([]);
  });

  it("still raise a card when the main deck moved on and that version was trimmed", async () => {
    const w = await boardWorld(db);
    const m = await main(w);
    const c = await copyRaiseDoc(w.ctx, m, { fund: "A", look: "clean", by: "u" }, { db });
    if (!c.ok) throw new Error(c.error);
    // main v1 is version 1 (never trimmed); use v2 from which copies are made
    let doc = (await readRaiseDoc(w.ctx, m, { db }))!;
    await saveRaiseVersion(w.ctx, m, { baseVersion: doc.version, title: "v2", slides: doc.current.slides, by: "u" }, { db });
    const c2 = await copyRaiseDoc(w.ctx, m, { fund: "B", look: "clean", by: "u" }, { db });
    if (!c2.ok) throw new Error(c2.error);
    for (let v = 3; v <= 16; v += 1) {
      doc = (await readRaiseDoc(w.ctx, m, { db }))!;
      await saveRaiseVersion(w.ctx, m, { baseVersion: doc.version, title: `v${v}`, slides: doc.current.slides, by: "u" }, { db });
    }
    doc = (await readRaiseDoc(w.ctx, m, { db }))!;
    // Version 2, the one the copy came from, is no longer kept.
    expect(doc.versions.some((v) => v.n === 2)).toBe(false);
    for (const [i, id] of [c2.value.id, c2.value.id, c2.value.id].entries()) await w.add({ email: `q${i}@example.com`, stage: "passed", reason: "crowded", deckSent: sentOf(id, 1) });
    const items = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW, granted });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Three funds passed on version 2 for the same reason: Crowded market", threeAlike: { next: 17 } });
  });
});
