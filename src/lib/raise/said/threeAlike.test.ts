import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getAgentAction, listOpenAgentActions } from "@/lib/ontology/agentActions";
import { createRaiseDoc, readRaiseDoc } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import type { AgentActionId } from "@/lib/types/agentAction";
import { deckSentValue } from "./deckSent";
import { THREE_ALIKE_ACTION, decideThreeAlike, fixOps, threeAlikeGroups, threeAlikeReviewItems } from "./threeAlike";
import { reasonsOn } from "./testing/env";

/** Three alike (decision 7): three passes, one fixable reason, one deck version, one card. */

const NOW = new Date("2026-12-07T10:00:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  reasonsOn();
});
afterEach(() => vi.unstubAllEnvs());

const REASONS = [
  { optionId: "o_crowded", label: "Crowded market", key: "crowded", area: "market" as const, archived: false },
  { optionId: "o_none", label: "No reason given", key: "no_reason", area: "other" as const, archived: false },
  { optionId: "o_terms", label: "Price or terms", key: "price_terms", area: "deal" as const, archived: false },
];
const sent = (n: number, id = "rd_abcdefghijkl") => deckSentValue({ title: "Acme seed deck", n, lookLabel: "Clean", docId: id });

describe("threeAlikeGroups", () => {
  it("counts three passes for one fixable reason on one version, and nothing else", () => {
    const people = [
      { reasonOptionId: "o_crowded", deckSent: sent(2) },
      { reasonOptionId: "o_crowded", deckSent: sent(2) },
      { reasonOptionId: "o_crowded", deckSent: sent(2) },
      { reasonOptionId: "o_crowded", deckSent: sent(1) },
      { reasonOptionId: "o_none", deckSent: sent(1) },
      { reasonOptionId: "o_none", deckSent: sent(1) },
      { reasonOptionId: "o_none", deckSent: sent(1) },
      { reasonOptionId: "o_terms", deckSent: sent(3) },
      { reasonOptionId: "o_terms", deckSent: sent(3) },
      { reasonOptionId: "o_terms", deckSent: sent(3) },
      { reasonOptionId: "o_crowded", deckSent: "the seed deck" },
    ];
    expect(threeAlikeGroups(people, REASONS)).toEqual([{ docId: "rd_abcdefghijkl", n: 2, reason: "crowded", count: 3 }]);
  });

  it("puts the fix on the reason's slide, or adds that slide in its place", () => {
    const slides = preSeedSlides();
    const on = fixOps({ current: { title: "Acme", slides } }, "crowded")!;
    expect(on.ops.map((o) => o.change)).toEqual(["rewrite", "notes"]);
    expect(on.ops[0]).toMatchObject({ slide: slides.findIndex((s) => s.section === "competition") + 1 });
    const without = slides.filter((s) => s.section !== "competition");
    const add = fixOps({ current: { title: "Acme", slides: without } }, "crowded")!;
    expect(add.ops).toEqual([expect.objectContaining({ change: "add", section: "competition", after: without.findIndex((s) => s.section === "market") + 1 })]);
    expect(fixOps({ current: { title: "Acme", slides } }, "price_terms")).toBeNull();
  });
});

async function world() {
  const w = await boardWorld(db);
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy.", look: "clean" }, { db });
  if (!made.ok) throw new Error(made.error);
  const docId = made.value.id;
  const value = deckSentValue({ title: "Acme seed deck", n: 1, lookLabel: "Clean", docId });
  for (const name of ["ana", "ben", "cy"]) await w.add({ email: `${name}@example.com`, stage: "passed", reason: "crowded", deckSent: value });
  await w.add({ email: "dee@example.com", stage: "passed", reason: "no_reason", deckSent: value });
  return { w, docId };
}

describe("the Review card", () => {
  it("is raised once when Review opens, holds no name, and is shown with the fix and the next version", async () => {
    const { w, docId } = await world();
    const items = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "raise_three_alike", title: "Three funds passed on version 1 for the same reason: Crowded market", threeAlike: { next: 2 } });
    expect(JSON.stringify(items[0])).not.toMatch(/ana|ben|example\.com/);
    // Opening Review again makes no second card.
    await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    const open = await listOpenAgentActions(w.ctx, { action: THREE_ALIKE_ACTION, db });
    expect(open).toHaveLength(1);
    expect(open[0]!.proposal).toMatchObject({ docId, n: 1, reason: "crowded", count: 3, rule: "three_alike" });
    expect(open[0]!.personId).toBeNull();
  });

  it("makes the next version with the fix, and Not now declines it; both name the rev shown", async () => {
    const { w, docId } = await world();
    const [item] = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    const id = item!.threeAlike!.id;
    const revise = { generate: vi.fn(async () => JSON.stringify({ slides: [] })) };
    const deps = { db, granted: async () => true, limited: async () => false, forget: () => undefined, revise: revise as never };
    expect((await decideThreeAlike(w.ctx, id, { op: "make", rev: 99 }, deps)).status).toBe(409);
    expect((await decideThreeAlike({ ...w.ctx, tenantId: "ten_other" }, id, { op: "dismiss", rev: item!.threeAlike!.rev }, deps)).status).toBe(404);
    expect((await decideThreeAlike(w.ctx, id, { op: "make", rev: item!.threeAlike!.rev }, { ...deps, granted: async () => false })).status).toBe(403);
    const dismissed = await decideThreeAlike(w.ctx, id, { op: "dismiss", rev: item!.threeAlike!.rev }, deps);
    expect(dismissed.status).toBe(200);
    expect((await getAgentAction(w.ctx, id as AgentActionId, { db }))!.state).toBe("declined");
    // Dismissed for good: the same version and reason raise no new card.
    expect(await threeAlikeReviewItems(w.ctx, db, { now: () => NOW })).toEqual([]);
    expect((await readRaiseDoc(w.ctx, docId, { db }))!.version).toBe(1);
  });
});
