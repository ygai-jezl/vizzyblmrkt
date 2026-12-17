import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRaiseDoc, readRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import { ACME, ACME_MEMBER, NOW, preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import type { TenantContext } from "@/lib/tenant/types";
import { authorRaiseDeck, type RaiseDeckDeps } from "./raiseDeck";
import { CAP_MATCH_WORDS, capTable } from "@/lib/raise/testing/capTable";

// Vizzy's deck for one fund and a deck's look (RAISE_REASONS_ENABLED with VIZZY_RAISE_ENABLED).
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  reasonsOn(["VIZZY_RAISE_ENABLED"]);
});
afterEach(() => vi.unstubAllEnvs());

const deps = (): RaiseDeckDeps => ({ db, now: () => NOW, granted: async () => true, limited: async () => false });
const author = (input: Record<string, unknown>, ctx: TenantContext = ACME) => authorRaiseDeck({ ctx, input: { kind: "raise_deck", action: "save_draft", ...input }, brief: "", made: { unstamped: "loops_off" } }, deps());

async function main() {
  const r = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy." }, { db });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("raise_deck copy and look", () => {
  it("makes a deck for one fund from chat, admins only, gone with the switch off", async () => {
    const doc = await main();
    const out = await author({ mode: "copy", fund: "Meadow Seed Fund", scope: { kind: "raise_deck", docId: doc.id } });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const copy = (await readRaiseDoc(ACME, out.id, { db }))!;
    expect(copy).toMatchObject({ title: "Acme seed deck for Meadow Seed Fund", look: "clean", fund: { name: "Meadow Seed Fund" }, copyOf: { docId: doc.id, n: 1 } });
    expect((await author({ mode: "copy", fund: "Meadow", scope: { docId: doc.id } }, ACME_MEMBER)).ok).toBe(false);
    // A fund's name holding one of the brand's own cap table figures is refused.
    const capped = await authorRaiseDeck({ ctx: ACME, input: { kind: "raise_deck", action: "save_draft", mode: "copy", fund: "Fund at $20M post", scope: { docId: doc.id } }, brief: "", made: { unstamped: "loops_off" } }, { ...deps(), capTable: capTable() });
    expect(capped).toMatchObject({ ok: false, status: 422, error: "invalid_input", issues: [`fund: ${CAP_MATCH_WORDS}`] });
    // Unless the deck's own title already held it.
    const titled = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme at $20M post", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy." }, { db });
    if (!titled.ok) throw new Error(titled.error);
    const kept = await authorRaiseDeck({ ctx: ACME, input: { kind: "raise_deck", action: "save_draft", mode: "copy", fund: "Fund at $20M post", scope: { docId: titled.value.id } }, brief: "", made: { unstamped: "loops_off" } }, { ...deps(), capTable: capTable() });
    expect(kept.ok).toBe(true);
    expect(await author({ mode: "copy", scope: { docId: doc.id } })).toMatchObject({ ok: false, status: 400 });
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    expect(await author({ mode: "copy", fund: "Meadow", scope: { docId: doc.id } })).toMatchObject({ ok: false, status: 503 });
  });

  it("tells Vizzy which version of the main deck the copy came from", async () => {
    const doc = await main();
    for (const base of [1, 2]) {
      const s = await saveRaiseVersion(ACME, doc.id, { baseVersion: base, title: `Acme seed deck ${base}`, slides: doc.current.slides, by: "u" }, { db });
      if (!s.ok) throw new Error(s.error);
    }
    const out = await author({ mode: "copy", fund: "Meadow Seed Fund", companyId: "co_0123456789abcdef", scope: { docId: doc.id } });
    expect(JSON.stringify(out)).toContain("from the main deck, version 3,");
  });

  it("changes a deck's look in code, refusing a look this build doesn't have", async () => {
    const doc = await main();
    expect(await author({ mode: "revise", baseVersion: 1, scope: { docId: doc.id }, ops: [{ change: "look", look: "neon" }] })).toMatchObject({ ok: false, status: 422 });
    const same = await author({ mode: "revise", baseVersion: 1, scope: { docId: doc.id }, ops: [{ change: "look", look: "clean" }] });
    // Already drawn in Clean: no new version.
    expect(same.ok).toBe(true);
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.version).toBe(1);
  });

  it("puts a deck in Paper as a new version only while RAISE_DECK_LOOKS_ENABLED is on", async () => {
    const doc = await main();
    expect(await author({ mode: "revise", baseVersion: 1, scope: { docId: doc.id }, ops: [{ change: "look", look: "paper" }] })).toMatchObject({ ok: false, status: 422 });
    reasonsOn(["VIZZY_RAISE_ENABLED", "RAISE_DECK_LOOKS_ENABLED"]);
    const out = await author({ mode: "revise", baseVersion: 1, scope: { docId: doc.id }, ops: [{ change: "look", look: "paper" }] });
    expect(out.ok).toBe(true);
    const after = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(after.version).toBe(2);
    expect(after.look).toBe("paper");
  });
});
