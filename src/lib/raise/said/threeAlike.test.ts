import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getAgentAction, listOpenAgentActions } from "@/lib/ontology/agentActions";
import { copyRaiseDoc, createRaiseDoc, readRaiseDoc } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import type { AgentActionId } from "@/lib/types/agentAction";
import { deckSentValue } from "./deckSent";
import { THREE_ALIKE_ACTION, decideThreeAlike, fixOps, rootOf, threeAlikeGroups, threeAlikeReviewItems } from "./threeAlike";
import type { CapMatchDeps } from "@/lib/raise/capTableMatch";
import { CAP_ADMINS_ONLY, CAP_NOTICE, CAP_READ, CAP_TOOL_FAILED, capTable } from "@/lib/raise/testing/capTable";
import { saidMessage } from "./words";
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

  it("counts passes on fund copies against the main deck's version each copy was made from", () => {
    const links = new Map([
      ["rd_mainmainmain", {}],
      ["rd_copy1xxxxxxx", { copyOf: { docId: "rd_mainmainmain", n: 2 } }],
      ["rd_copy2xxxxxxx", { copyOf: { docId: "rd_mainmainmain", n: 2 } }],
      // A copy of a copy: back to the main deck's version the first copy came from.
      ["rd_copy3xxxxxxx", { copyOf: { docId: "rd_copy1xxxxxxx", n: 4 } }],
      ["rd_orphanorphan", { copyOf: { docId: "rd_gonegonegone", n: 1 } }],
    ]);
    expect(rootOf({ docId: "rd_copy3xxxxxxx", n: 1 }, links)).toEqual({ docId: "rd_mainmainmain", n: 2 });
    expect(rootOf({ docId: "rd_mainmainmain", n: 3 }, links)).toEqual({ docId: "rd_mainmainmain", n: 3 });
    expect(rootOf({ docId: "rd_orphanorphan", n: 1 }, links)).toBeNull();
    expect(rootOf({ docId: "rd_notlistedxxx", n: 1 }, links)).toBeNull();
    const people = [
      { reasonOptionId: "o_crowded", deckSent: sent(1, "rd_copy1xxxxxxx") },
      { reasonOptionId: "o_crowded", deckSent: sent(3, "rd_copy2xxxxxxx") },
      { reasonOptionId: "o_crowded", deckSent: sent(1, "rd_copy3xxxxxxx") },
      { reasonOptionId: "o_crowded", deckSent: sent(1, "rd_orphanorphan") },
    ];
    expect(threeAlikeGroups(people, REASONS, links)).toEqual([{ docId: "rd_mainmainmain", n: 2, reason: "crowded", count: 3 }]);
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
    const open = await listOpenAgentActions(w.ctx, { action: THREE_ALIKE_ACTION, now: NOW.toISOString(), db });
    expect(open).toHaveLength(1);
    expect(open[0]!.proposal).toMatchObject({ docId, n: 1, reason: "crowded", count: 3, rule: "three_alike" });
    expect(open[0]!.personId).toBeNull();
  });

  it("refuses a stale rev, another brand and a brand without the Raise kit, and Not now declines it", async () => {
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

const REVISE_DEPS = { loadTenant: async () => null, metrics: { weekly: async () => [], launches: async () => [] }, pack: { brandMap: async () => null, situations: async () => [], strategy: async () => null, competitors: async () => [], site: async () => [], repo: async () => [], authors: async () => [], facts: async () => [] } };
const fixSlide = (task: string) => ({ task, section: "competition", layout: "points", headline: "Why clinics switch", points: ["They switch in a week"], people: [], notes: "We answer the crowded market question here.", blocks: [], needs: [], sources: [] });

describe("deciding a card", () => {
  it("makes the next version with the fix, and counts it like a deck draft", async () => {
    const { w, docId } = await world();
    const [item] = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    const generate = vi.fn(async () => JSON.stringify({ slides: [fixSlide("T1"), fixSlide("T2")] }));
    const counted: string[] = [];
    const deps = { db, granted: async () => true, limited: async () => false, forget: () => undefined, count: async (_c: unknown, action: string) => void counted.push(action), revise: { generate, ...REVISE_DEPS } as never };
    const r = await decideThreeAlike(w.ctx, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, deps);
    expect(r).toMatchObject({ status: 200, body: { version: 2 } });
    expect((await readRaiseDoc(w.ctx, docId, { db }))!.version).toBe(2);
    expect((await getAgentAction(w.ctx, item!.threeAlike!.id as AgentActionId, { db }))!.state).toBe("acted");
    expect(counted).toEqual(["deck_draft"]);
  });

  it("records the fix as Vizzy's deck version, waiting, with deck versions in the agent record", async () => {
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    vi.stubEnv("AGENT_RECORD_DECKS_ENABLED", "true");
    const { w, docId } = await world();
    const [item] = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    const generate = vi.fn(async () => JSON.stringify({ slides: [fixSlide("T1"), fixSlide("T2")] }));
    const deps = { db, granted: async () => true, limited: async () => false, forget: () => undefined, count: async () => undefined, revise: { generate, ...REVISE_DEPS } as never };
    expect((await decideThreeAlike(w.ctx, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, deps)).status).toBe(200);
    const open = await listOpenAgentActions(w.ctx, { action: "raise_deck.draft", db });
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ draft: { kind: "raise_deck", ref: docId }, proposal: { version: 2 } });
  });

  it("keeps the card open, in its own words, when the fix would put a cap table figure on the deck or it couldn't be checked", async () => {
    const { w, docId } = await world();
    const [item] = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    const capped = { ...fixSlide("T1"), headline: "Valued at nineteen point nine million dollars", points: ["Valued at nineteen point nine million dollars"] };
    const generate = vi.fn(async () => JSON.stringify({ slides: [capped, fixSlide("T2")] }));
    const deps = (capTable: CapMatchDeps) => ({ db, granted: async () => true, limited: async () => false, forget: () => undefined, count: async () => undefined, revise: { generate, ...REVISE_DEPS, capTable } as never });
    const r = await decideThreeAlike(w.ctx, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, deps(capTable()));
    expect(r).toEqual({ status: 422, body: { error: "cap_table" } });
    expect(saidMessage("cap_table", "card")).toBe("Vizzy's fix had a number that matches a figure in your cap table, so it wasn't saved. Try again, or choose Not now and change the deck yourself.");
    const busy = capTable({ read: async () => ({ reads: [], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "busy" }] }) });
    expect(await decideThreeAlike(w.ctx, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, deps(busy))).toEqual({ status: 422, body: { error: "cap_unchecked" } });
    expect(saidMessage("cap_unchecked", "card")).toBe("Vizzy's fix couldn't be checked against your cap table, so it wasn't saved. Try again later, or choose Not now and change the deck yourself.");
    // A member who can't read the cap table: nothing is read, and the card says who can check.
    const read = vi.fn(async () => CAP_READ);
    expect(await decideThreeAlike({ ...w.ctx, role: "member" }, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, deps(capTable({ ...CAP_ADMINS_ONLY, read })))).toEqual({ status: 422, body: { error: "cap_readers_only" } });
    expect(read).not.toHaveBeenCalled();
    expect(saidMessage("cap_readers_only", "card")).toBe("Vizzy's fix had a number only someone who can read your cap table can check, so it wasn't saved. Ask an admin, or choose Not now and change the deck yourself.");
    expect((await readRaiseDoc(w.ctx, docId, { db }))!.version).toBe(1);
    expect((await getAgentAction(w.ctx, item!.threeAlike!.id as AgentActionId, { db }))!.state).toBe("proposed");
  });

  it("saves the fix and says its numbers went unchecked when Carta couldn't be read in part", async () => {
    const { w } = await world();
    const [item] = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    // Carta failed the stream with the fully diluted shares, so a count of them goes through unchecked.
    const counted = { ...fixSlide("T1"), points: ["We have 10,000,000 shares fully diluted"] };
    const generate = vi.fn(async () => JSON.stringify({ slides: [counted, fixSlide("T2")] }));
    const deps = (capTable: CapMatchDeps) => ({ db, granted: async () => true, limited: async () => false, forget: () => undefined, count: async () => undefined, revise: { generate, ...REVISE_DEPS, capTable } as never });
    const told = await decideThreeAlike(w.ctx, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, deps(capTable({ read: async () => CAP_TOOL_FAILED })));
    expect(told).toMatchObject({ status: 200, body: { version: 2, capNotice: CAP_NOTICE } });
  });

  it("says nothing of the kind when Carta was read whole", async () => {
    const { w } = await world();
    const [item] = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    const counted = { ...fixSlide("T1"), points: ["We have 10,000,000 shares fully diluted"] };
    const generate = vi.fn(async () => JSON.stringify({ slides: [counted, fixSlide("T2")] }));
    const capTableDeps = capTable({ read: async () => ({ reads: [CAP_TOOL_FAILED.reads[0]!], failed: [] }) });
    const whole = await decideThreeAlike(w.ctx, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, { db, granted: async () => true, limited: async () => false, forget: () => undefined, count: async () => undefined, revise: { generate, ...REVISE_DEPS, capTable: capTableDeps } as never });
    expect(whole).toMatchObject({ status: 200, body: { version: 2 } });
    expect(whole.body).not.toHaveProperty("capNotice");
  });

  it("keeps the card open when the answer saves nothing", async () => {
    const { w, docId } = await world();
    const [item] = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    const generate = vi.fn(async () => JSON.stringify({ slides: [] }));
    const counted: string[] = [];
    const deps = { db, granted: async () => true, limited: async () => false, forget: () => undefined, count: async (_c: unknown, action: string) => void counted.push(action), revise: { generate, ...REVISE_DEPS } as never };
    const r = await decideThreeAlike(w.ctx, item!.threeAlike!.id, { op: "make", rev: item!.threeAlike!.rev }, deps);
    expect(r).toMatchObject({ status: 502, body: { error: "revise_failed" } });
    expect((await readRaiseDoc(w.ctx, docId, { db }))!.version).toBe(1);
    expect((await getAgentAction(w.ctx, item!.threeAlike!.id as AgentActionId, { db }))!.state).toBe("proposed");
    expect(counted).toEqual([]);
  });
});

describe("at most one card a week for a deck", () => {
  it("raises no other card for the deck within 7 days of the last, whatever became of it", async () => {
    const { w, docId } = await world();
    const value = deckSentValue({ title: "Acme seed deck", n: 1, lookLabel: "Clean", docId });
    for (const name of ["eve", "fay", "gus"]) await w.add({ email: `${name}@example.com`, stage: "passed", reason: "timing", deckSent: value });
    const first = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    expect(first).toHaveLength(1);
    const deps = { db, granted: async () => true, limited: async () => false, forget: () => undefined };
    expect((await decideThreeAlike(w.ctx, first[0]!.threeAlike!.id, { op: "dismiss", rev: first[0]!.threeAlike!.rev }, deps)).status).toBe(200);
    const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
    expect(await threeAlikeReviewItems(w.ctx, db, { now: () => later(6) })).toEqual([]);
    // After the week, the other reason's card; the dismissed one never comes back.
    const next = await threeAlikeReviewItems(w.ctx, db, { now: () => later(8) });
    expect(next).toHaveLength(1);
    expect([first[0]!.title, next[0]!.title].sort()).toEqual([
      "Three funds passed on version 1 for the same reason: Crowded market",
      "Three funds passed on version 1 for the same reason: Why now is unclear",
    ]);
  });
});

describe("passes on fund copies", () => {
  it("raise one card on the main deck, and Make changes the main deck only", async () => {
    const w = await boardWorld(db);
    const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First.", look: "clean" }, { db });
    if (!made.ok) throw new Error(made.error);
    const main = made.value.id;
    const copies: string[] = [];
    for (const fund of ["Meadow Seed Fund", "Harbour Ventures", "Northfield Capital"]) {
      const c = await copyRaiseDoc(w.ctx, main, { fund, look: "clean", by: "u_admin" }, { db });
      if (!c.ok) throw new Error(c.error);
      copies.push(c.value.id);
    }
    for (const [i, id] of copies.entries()) await w.add({ email: `p${i}@example.com`, stage: "passed", reason: "crowded", deckSent: deckSentValue({ title: "Acme seed deck", n: 1, lookLabel: "Clean", docId: id }) });
    const items = await threeAlikeReviewItems(w.ctx, db, { now: () => NOW });
    expect(items).toHaveLength(1);
    expect(items[0]!.detail).toBe("3 passes on Acme seed deck version 1, or on fund copies made from it, gave this reason.");
    const open = await listOpenAgentActions(w.ctx, { action: THREE_ALIKE_ACTION, now: NOW.toISOString(), db });
    expect(open[0]!.proposal).toMatchObject({ docId: main, n: 1, count: 3 });
    const generate = vi.fn(async () => JSON.stringify({ slides: [fixSlide("T1"), fixSlide("T2")] }));
    const deps = { db, granted: async () => true, limited: async () => false, forget: () => undefined, count: async () => undefined, revise: { generate, ...REVISE_DEPS } as never };
    expect((await decideThreeAlike(w.ctx, items[0]!.threeAlike!.id, { op: "make", rev: items[0]!.threeAlike!.rev }, deps)).status).toBe(200);
    expect((await readRaiseDoc(w.ctx, main, { db }))!.version).toBe(2);
    for (const id of copies) expect((await readRaiseDoc(w.ctx, id, { db }))!.version).toBe(1);
  });

  it("show nothing for a brand without the Raise kit", async () => {
    const { w } = await world();
    expect(await threeAlikeReviewItems(w.ctx, db, { now: () => NOW, granted: async () => false })).toEqual([]);
    expect(await listOpenAgentActions(w.ctx, { action: THREE_ALIKE_ACTION, now: NOW.toISOString(), db })).toEqual([]);
  });
});
