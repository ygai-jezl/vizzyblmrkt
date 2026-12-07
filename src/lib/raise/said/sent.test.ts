import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRaiseDoc, readRaiseDoc } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { personValues } from "@/lib/raise/pipeline/followups";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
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
    // Another brand's deck is not found.
    expect((await sentRequest({ ...w.ctx, tenantId: "ten_b" }, { personId: jo, docId, n: 1 }, deps)).status).toBe(409);
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    const other = new FakeFirestore();
    const plain = await boardWorld(other, { ctx: { ...w.ctx, tenantId: "ten_c" } });
    const pat = await plain.add({ email: "pat@example.com", stage: "research" });
    expect((await sentRequest(plain.ctx, { personId: pat, docId, n: 1 }, { ...deps, db: other })).body).toEqual({ error: "setup_needed" });
  });
});
