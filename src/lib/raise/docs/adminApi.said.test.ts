import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { deckView, versionFromRequest } from "./adminApi";
import { copyRaiseDoc, createRaiseDoc, deleteRaiseDoc, readRaiseDoc, saveRaiseVersion } from "./store";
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
  it("comes with its own look's theme with the switch off too, so an old version never draws in the deck's newer look", async () => {
    const doc = await deck();
    const body = (await (await versionFromRequest(ACME, doc.id, "1", { db, theme: theme() })).json()) as { version: Record<string, unknown> };
    expect(body.version).toMatchObject({ theme: expect.objectContaining({ ground: "#FFFFFF" }) });
    expect(body.version).not.toHaveProperty("look");
    // Brand is read once, to draw it in its own look.
    expect(reads).toBe(1);
  });

  it("draws a version kept in Clean as Clean after the deck moved to Dark and the switches went off", async () => {
    reasonsOn(["RAISE_DECK_LOOKS_ENABLED"]);
    const doc = await deck();
    const moved = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides: doc.current.slides, by: "usr_admin", keepAi: false, look: "dark", note: "Look changed to Dark." }, { db });
    expect(moved.ok).toBe(true);
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    const one = (await (await versionFromRequest(ACME, doc.id, "1", { db, theme: theme() })).json()) as { version: { theme: { ground: string } } };
    const two = (await (await versionFromRequest(ACME, doc.id, "2", { db, theme: theme() })).json()) as { version: { theme: { ground: string } } };
    expect(one.version.theme.ground).toBe("#FFFFFF");
    expect(two.version.theme.ground).toBe("#111318");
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
