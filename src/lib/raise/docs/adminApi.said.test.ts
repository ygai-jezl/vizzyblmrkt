import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { deckView, versionFromRequest } from "./adminApi";
import { copyRaiseDoc, createRaiseDoc, deleteRaiseDoc, readRaiseDoc } from "./store";
import { ACME, NOW, preSeedSlides, weeksOf } from "./testing/fixtures";

// The deck APIs with What investors said (RAISE_REASONS_ENABLED) off and on.
let db: FakeFirestore;
let reads: number;
const theme = () => ({
  loadTenant: async () => {
    reads += 1;
    return null;
  },
  logos: async () => [],
  fonts: async () => [],
});
const metrics = { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(2)), launches: async () => null };
beforeEach(() => {
  db = new FakeFirestore();
  reads = 0;
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

async function deck() {
  const r = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First." }, { db });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("one kept version", () => {
  it("reads nothing from Brand with the switch off, as before", async () => {
    const doc = await deck();
    const body = (await (await versionFromRequest(ACME, doc.id, "1", { db, theme: theme() })).json()) as { version: Record<string, unknown> };
    expect(body.version).not.toHaveProperty("theme");
    expect(body.version).not.toHaveProperty("look");
    expect(reads).toBe(0);
  });

  it("comes with its own look and theme with the switch on", async () => {
    reasonsOn();
    const doc = await deck();
    const body = (await (await versionFromRequest(ACME, doc.id, "1", { db, theme: theme() })).json()) as { version: Record<string, unknown> };
    expect(body.version).toMatchObject({ look: "clean", theme: expect.objectContaining({ ground: "#FFFFFF" }) });
  });
});

describe("a fund's deck", () => {
  it("says which deck and version it was made from, and that the deck is gone once it is deleted", async () => {
    reasonsOn();
    const main = await deck();
    const c = await copyRaiseDoc(ACME, main.id, { fund: "Meadow Seed Fund", look: "clean", by: "usr_admin" }, { db });
    if (!c.ok) throw new Error(c.error);
    const deps = { db, theme: theme(), metrics, granted: async () => true };
    expect((await deckView(ACME, c.value, deps)).fund).toEqual({ name: "Meadow Seed Fund", copyOf: { docId: main.id, n: 1 }, sourceTitle: main.title, sourceGone: false });
    await deleteRaiseDoc(ACME, main.id, { db });
    const copy = (await readRaiseDoc(ACME, c.value.id, { db }))!;
    expect((await deckView(ACME, copy, deps)).fund).toEqual({ name: "Meadow Seed Fund", copyOf: { docId: main.id, n: 1 }, sourceTitle: null, sourceGone: true });
  });
});
