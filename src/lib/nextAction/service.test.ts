import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { openFactSuggestions } from "@/lib/onboarding/factSuggestions";
import { deleteConversation, listBusinessFacts, removeBusinessFact } from "@/lib/onboarding/store";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { forTenant, getTenantById, readNextActionCard } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { nextActionDocId, type NextActionRecord } from "@/lib/types/nextAction";
import { actionEnv, composeNextAction, homeNextAction, loadNextActionState, recordStepOutcome, reasonLine, type NextActionDeps } from "./service";
import type { TransactionLike } from "@/lib/tenant/types";

/**
 * Your next action end to end on the in-memory database: when a card is written, the fallback, the
 * agent action of every step and what the founder does with it, another brand's card, and erase.
 * The model is a stub; made-up brands only.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "usr_b", role: "admin" };
const T0 = Date.parse("2026-11-26T09:00:00.000Z");

let db: FakeFirestore;
let clock: number;

/** A made-up brand record, as the tenant registry reads it. */
const TENANT = {
  tenantName: "Fernhill Plants",
  rootDomain: "ten_A.example.com",
  status: "active",
  region: "us",
  allowedOrigins: ["https://ten_A.example.com"],
  ownerId: "usr_owner",
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

const GOOD = {
  steps: [
    { title: "Start your first email list", why: "You said Christmas markets: open the gift box waitlist this week.", action: "ask.waitlist_page", button: "Draft it with Vizzy" },
    { title: "A sign-up card for your market stalls", why: "You sell at three farmers' markets. Regulars scan it and join.", action: "ask.in_person_signups", button: "Plan it with Vizzy" },
    {
      title: "Pick a newsletter rhythm",
      why: "You said time is tight, so start small.",
      action: "none",
      question: "How often?",
      choices: [
        { label: "Every week", fact: "A newsletter every week" },
        { label: "Every 2 weeks", fact: "A newsletter every 2 weeks" },
      ],
      factKind: "constraint",
    },
  ],
  note: "",
};

function deps(answer: unknown = GOOD): NextActionDeps & { generate: ReturnType<typeof vi.fn> } {
  const generate = vi.fn(async () => (answer === null ? null : JSON.stringify(answer)));
  return { db, now: () => clock, usage: NO_USAGE, generate };
}

async function seedFact(ctx: TenantContext, id: string, text: string) {
  await forTenant(ctx, db).businessFacts.create(id, {
    kind: "channel",
    text,
    quote: `We said ${text.toLowerCase()} on the call.`,
    source: "voice",
    conversationId: null,
    heardAt: "2026-11-25T10:00:00.000Z",
    confirmedAt: "2026-11-25T10:05:00.000Z",
    createdAt: "2026-11-25T10:05:00.000Z",
  });
}

beforeEach(async () => {
  // A dismissed step is kept 30 days and any other outcome 90, and these tests read the card back
  // without saying when, so by the real clock. They read T0's, so they don't age out.
  vi.useFakeTimers({ now: T0, toFake: ["Date"] });
  db = new FakeFirestore();
  clock = T0;
  vi.stubEnv("ONBOARDING_ENABLED", "true");
  vi.stubEnv("NEXT_ACTION_CARD_ENABLED", "true");
  for (const id of ["ten_A", "ten_B"]) {
    db.seed("tenants", id, {
      tenantName: id === "ten_A" ? "Fernhill Plants" : "Lumen Notes",
      rootDomain: `${id}.example.com`,
      status: "active",
      region: "us",
      allowedOrigins: [`https://${id}.example.com`],
      ownerId: "usr_owner",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
      businessProfile: { status: "done", answers: { who: "team", run: "shop", stage: "established", want: "audience" }, rev: 1, startedAt: "2026-11-25T00:00:00.000Z" },
    });
  }
  await seedFact(A, "bf_000000000000000a", "Sells at three farmers' markets");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("writing a card", () => {
  it("writes one when there is none, proposes every step as an agent action, and keeps it in the brand's region", async () => {
    const d = deps();
    const r = await composeNextAction(A, { reason: "state" }, d);
    expect(r.composed).toBe(true);
    expect(d.generate).toHaveBeenCalledTimes(1);
    const rec = (await readNextActionCard(A, { db }))!;
    expect(rec.id).toBe(nextActionDocId("ten_A"));
    expect(rec.status).toBe("card");
    expect(rec.card!.steps).toHaveLength(3);
    expect(rec.steps.map((s) => [s.key, s.actionKey, s.state])).toEqual([
      ["s1", "ask.waitlist_page", "open"],
      ["s2", "ask.in_person_signups", "open"],
      ["s3", "question.constraint", "open"],
    ]);
    for (const s of rec.steps) {
      const a = (await getAgentAction(A, s.agentActionId, { db }))!;
      expect(a).toMatchObject({ action: "next_action.suggest", agent: "vizzy", state: "proposed", target: { type: "brand", id: "ten_A" }, review: null });
      // The agent action holds ids only, never the card's words.
      expect(a.proposal).toEqual({ cardId: rec.cardId, step: s.key, actionKey: s.actionKey });
    }
    // Home draws it, with the buttons resolved on the server.
    const home = await homeNextAction(A, { tenant: r.state.tenant, signals: r.state.signals }, d);
    expect(home.stale).toBe(false);
    expect(home.view!.steps[0]!.button).toEqual({ label: "Draft it with Vizzy", href: null, prompt: "Draft a waitlist page for my idea" });
    expect(home.view!.steps[2]!.question).toEqual({ label: "How often?", options: ["Every week", "Every 2 weeks"], picked: null, keeps: true });
  });

  it("writes none for a brand that skipped the welcome or never answered", async () => {
    for (const businessProfile of [undefined, { status: "skipped", answers: {}, rev: 0, startedAt: "2026-11-25T00:00:00.000Z" }]) {
      db.seed("tenants", "ten_A", { ...TENANT, ...(businessProfile ? { businessProfile } : {}) });
      const d = deps();
      expect((await composeNextAction(A, { reason: "another" }, d)).composed).toBe(false);
      expect(d.generate).not.toHaveBeenCalled();
      expect(await readNextActionCard(A, { db })).toBeNull();
    }
  });

  it("never asks the model again while the inputs are the same", async () => {
    const d = deps();
    await composeNextAction(A, { reason: "state" }, d);
    clock += 60_000;
    const again = await composeNextAction(A, { reason: "state" }, d);
    expect(again.composed).toBe(false);
    expect(d.generate).toHaveBeenCalledTimes(1);
    expect((await homeNextAction(A, { tenant: again.state.tenant, signals: again.state.signals }, d)).stale).toBe(false);
  });

  it("writes a new one once the card is 28 days old, before its steps' agent actions expire", async () => {
    const d = deps();
    const first = await composeNextAction(A, { reason: "state" }, d);
    clock += 27 * 86_400_000;
    expect((await homeNextAction(A, { tenant: first.state.tenant, signals: first.state.signals }, d)).stale).toBe(false);
    expect((await composeNextAction(A, { reason: "state" }, d)).composed).toBe(false);
    clock += 86_400_000;
    expect((await homeNextAction(A, { tenant: first.state.tenant, signals: first.state.signals }, d)).stale).toBe(true);
    expect((await composeNextAction(A, { reason: "state" }, d)).composed).toBe(true);
    expect(d.generate).toHaveBeenCalledTimes(2);
  });

  it("writes a new one when the inputs change, and keeps the old card's untouched steps as ignored", async () => {
    const d = deps();
    await composeNextAction(A, { reason: "state" }, d);
    const first = (await readNextActionCard(A, { db }))!;
    await seedFact(A, "bf_000000000000000b", "No email list yet");
    clock += 60_000;
    const signals = (await composeNextAction(B, { reason: "state" }, deps())).state.signals;
    expect((await homeNextAction(A, { tenant: await getTenantById("ten_A", db), signals }, d)).stale).toBe(true);
    const r = await composeNextAction(A, { reason: "state" }, d);
    expect(r.composed).toBe(true);
    expect(d.generate).toHaveBeenCalledTimes(2);
    const second = (await readNextActionCard(A, { db }))!;
    expect(second.cardId).not.toBe(first.cardId);
    expect(second.outcomes.filter((o) => o.cardId === first.cardId).map((o) => o.state)).toEqual(["ignored", "ignored", "ignored"]);
    for (const s of first.steps) {
      const a = (await getAgentAction(A, s.agentActionId, { db }))!;
      expect(a.state, s.key).toBe("declined");
      expect(a.declined).toEqual({ reason: "superseded" });
    }
  });

  it("falls back, and keeps the fallback for these inputs, when the answer fails the schema or the writing rules", async () => {
    for (const [answer, reason] of [
      [{ steps: [{ title: "Do it", why: "Because.", action: "none" }] }, "schema"],
      [{ steps: [{ ...GOOD.steps[0], why: "Unlock growth with your waitlist this week." }] }, "writing"],
      [{ steps: [{ ...GOOD.steps[0], action: "https://evil.example.com" }] }, "allowlist"],
      [null, "model"],
    ] as const) {
      db = new FakeFirestore();
      db.seed("tenants", "ten_A", { ...TENANT, businessProfile: { status: "done", answers: {}, rev: 0, startedAt: "2026-11-25T00:00:00.000Z" } });
      const d = deps(answer);
      const r = await composeNextAction(A, { reason: "state" }, d);
      expect(r.composed, reason).toBe(true);
      const rec = (await readNextActionCard(A, { db }))!;
      expect(rec, reason).toMatchObject({ status: "fallback", failure: reason, card: null, steps: [] });
      // Home draws the steps list, and the same inputs never ask again.
      const home = await homeNextAction(A, { tenant: r.state.tenant, signals: r.state.signals }, d);
      expect(home, reason).toEqual({ view: null, stale: false });
      await composeNextAction(A, { reason: "state" }, d);
      expect(d.generate, reason).toHaveBeenCalledTimes(1);
    }
  });

  it("tries the model again after a short wait when it did not answer, and later for an answer that failed its checks", async () => {
    for (const [answer, retry] of [
      [null, 30 * 60_000],
      [{ steps: [{ ...GOOD.steps[0], why: "Unlock growth with your waitlist this week." }] }, 6 * 3_600_000],
    ] as const) {
      db = new FakeFirestore();
      db.seed("tenants", "ten_A", { ...TENANT, businessProfile: { status: "done", answers: {}, rev: 0, startedAt: "2026-11-25T00:00:00.000Z" } });
      clock = T0;
      const failed = deps(answer);
      const first = await composeNextAction(A, { reason: "state" }, failed);
      clock = T0 + retry - 1000;
      expect((await homeNextAction(A, { tenant: first.state.tenant, signals: first.state.signals }, failed)).stale).toBe(false);
      clock = T0 + retry;
      expect((await homeNextAction(A, { tenant: first.state.tenant, signals: first.state.signals }, failed)).stale).toBe(true);
      const healthy = deps();
      expect((await composeNextAction(A, { reason: "state" }, healthy)).composed).toBe(true);
      expect(healthy.generate).toHaveBeenCalledTimes(1);
      expect((await readNextActionCard(A, { db }))!.status).toBe("card");
    }
  });

  it("Show another that can't write a card keeps the card on Home, and the call counts toward the day", async () => {
    await composeNextAction(A, { reason: "state" }, deps());
    const before = (await readNextActionCard(A, { db }))!;
    for (const answer of [null, { steps: [{ ...GOOD.steps[1], why: "Unlock growth at your stall." }] }]) {
      clock += 60_000;
      const r = await composeNextAction(A, { reason: "another" }, deps(answer));
      expect(r).toMatchObject({ composed: false, failed: answer === null ? "model" : "writing" });
      const after = (await readNextActionCard(A, { db }))!;
      expect(after.cardId).toBe(before.cardId);
      expect(after.status).toBe("card");
      expect(after.steps.map((s) => s.state)).toEqual(["open", "open", "open"]);
      expect(after.leaseId).toBeNull();
      for (const s of after.steps) expect((await getAgentAction(A, s.agentActionId, { db }))!.state).toBe("proposed");
    }
    expect((await readNextActionCard(A, { db }))!.composeCount).toBe(3);
  });

  it("declines the steps it proposed, and counts the call, when the card can't be put in", async () => {
    const d = deps();
    const original = db.runTransaction.bind(db);
    // The store refuses the write that puts the card in.
    db.runTransaction = (<R>(fn: (txn: TransactionLike) => Promise<R>) =>
      original((txn) =>
        fn({
          ...txn,
          set: (ref, data) => {
            if ((data as { status?: string }).status === "card") throw new Error("store unavailable");
            txn.set(ref, data);
          },
        }),
      )) as typeof db.runTransaction;
    await expect(composeNextAction(A, { reason: "state" }, d)).rejects.toThrow("store unavailable");
    db.runTransaction = original;
    const rec = (await readNextActionCard(A, { db }))!;
    expect(rec).toMatchObject({ card: null, leaseId: null, composeCount: 1 });
    const proposed = [...(db.cols.get("agent_actions")?.values() ?? [])] as Array<{ state: string; declined: unknown }>;
    expect(proposed).toHaveLength(3);
    for (const a of proposed) expect([a.state, a.declined]).toEqual(["declined", { reason: "superseded" }]);
  });

  it("keeps a dismissed step off the card for its 30 days, however many cards come after it", async () => {
    await composeNextAction(A, { reason: "state" }, deps());
    const rec = (await readNextActionCard(A, { db }))!;
    clock += 1000;
    await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "dismissed", reason: "We have a list" }, deps());
    // Each Show another sets two untouched steps aside: 16 of them push past the newest 30 outcomes.
    let last = deps();
    for (let i = 0; i < 16; i += 1) {
      clock += 60_000;
      last = deps();
      expect((await composeNextAction(A, { reason: "another" }, last)).composed).toBe(true);
    }
    const after = (await readNextActionCard(A, { db }))!;
    expect(after.outcomes.filter((o) => o.state === "ignored").length).toBeGreaterThanOrEqual(30);
    expect(after.outcomes.find((o) => o.state === "dismissed")).toMatchObject({ actionKey: "ask.waitlist_page", reason: "We have a list" });
    const opts = (last.generate.mock.calls[0] as unknown as [string, { schema: { properties: { steps: { items: { properties: { action: { enum: string[] } } } } } } }])[1];
    expect(opts.schema.properties.steps.items.properties.action.enum).not.toContain("ask.waitlist_page");
    expect(after.card!.steps.map((s) => s.action)).not.toContain("ask.waitlist_page");
  });

  it("a goal the brand reached is done: Home ticks it, and with every other step decided a new card comes", async () => {
    const goal = {
      steps: [GOOD.steps[0], { title: "Your goal: 2 sign-ups", why: "You said two regulars would tell you it works.", action: "none", goalMetric: "signups", goalTarget: 2 }],
      note: "",
    };
    await composeNextAction(A, { reason: "state" }, deps(goal));
    const rec = (await readNextActionCard(A, { db }))!;
    clock += 1000;
    await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "done" }, deps());
    const d = deps();
    expect((await composeNextAction(A, { reason: "state" }, d)).composed).toBe(false);
    // Two people sign up: the goal is reached.
    for (const id of ["sg_1", "sg_2"]) db.seed("signups", id, { tenantId: "ten_A", status: "verified_active", createdAt: "2026-11-26T09:30:00.000Z" });
    const home = await homeNextAction(A, { tenant: await getTenantById("ten_A", db), signals: (await composeNextAction(A, { reason: "state" }, d)).state.signals }, d);
    // The compose above already wrote the next card, because the goal counts as decided.
    expect(d.generate).toHaveBeenCalledTimes(1);
    expect(home.stale).toBe(false);
    const next = (await readNextActionCard(A, { db }))!;
    expect(next.cardId).not.toBe(rec.cardId);
    expect(next.outcomes.find((o) => o.cardId === rec.cardId && o.step === "s2")).toMatchObject({ state: "done", actionKey: "goal.signups" });
    expect((await getAgentAction(A, rec.steps[1]!.agentActionId, { db }))!).toMatchObject({ state: "acted", result: { outcome: "done", goal: "reached" } });
  });

  it("writes at most 20 cards a brand a day, and one at a time", async () => {
    const d = deps();
    await composeNextAction(A, { reason: "state" }, d);
    for (let i = 0; i < 19; i += 1) {
      clock += 1000;
      expect((await composeNextAction(A, { reason: "another" }, d)).composed).toBe(true);
    }
    clock += 1000;
    const r = await composeNextAction(A, { reason: "another" }, d);
    expect(r).toMatchObject({ composed: false, held: "limited" });
    expect(d.generate).toHaveBeenCalledTimes(20);
    // The next UTC day starts again.
    clock = Date.parse("2026-11-27T00:00:01.000Z");
    expect((await composeNextAction(A, { reason: "another" }, d)).composed).toBe(true);
    // A write in progress holds the record.
    await forTenant(A, db).nextActionCards.update(nextActionDocId("ten_A"), { leaseUntil: new Date(clock + 10_000).toISOString(), leaseId: "someoneelse00000" });
    expect(await composeNextAction(A, { reason: "another" }, d)).toMatchObject({ composed: false, held: "busy" });
  });

  it("on Show another leaves out the steps it just showed, and says which were set aside", async () => {
    const d = deps();
    await composeNextAction(A, { reason: "state" }, d);
    const other = { steps: [GOOD.steps[0], { title: "Post about the gift box", why: "You said you sell at three farmers' markets.", action: "ask.share_post", button: "Draft a post" }], note: "" };
    const d2 = { ...deps(other) };
    // A launch exists, so a post that shares it may be offered.
    await forTenant(A, db).campaigns.create("lch_1", { name: "Christmas gift box", status: "active", createdAt: "2026-11-26T08:00:00.000Z", updatedAt: "2026-11-26T08:00:00.000Z" } as never);
    clock += 60_000;
    const r = await composeNextAction(A, { reason: "another" }, d2);
    expect(r.composed).toBe(true);
    const prompt = (d2.generate.mock.calls[0] as unknown as [string])[0];
    expect(prompt).toContain("<replaced>\n- Start your first email list\n- A sign-up card for your market stalls\n- Pick a newsletter rhythm\n</replaced>");
    const rec = (await readNextActionCard(A, { db }))!;
    expect(rec.card!.steps.map((s) => s.action)).toEqual(["ask.share_post"]);
    expect(rec.reason).toBe("another");
  });
});

describe("what the founder does with a step", () => {
  async function card() {
    await composeNextAction(A, { reason: "state" }, deps());
    return (await readNextActionCard(A, { db }))!;
  }

  it("done moves its agent action to acted, and Home ticks it", async () => {
    const rec = await card();
    clock += 1000;
    expect(await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "done" }, deps())).toEqual({ ok: true, suggestion: null });
    const a = (await getAgentAction(A, rec.steps[0]!.agentActionId, { db }))!;
    expect(a).toMatchObject({ state: "acted", actedBy: { type: "member", id: "usr_admin" }, result: { outcome: "done" } });
    const after = (await readNextActionCard(A, { db }))!;
    expect(after.steps[0]!.state).toBe("done");
    expect(after.outcomes[0]).toMatchObject({ state: "done", step: "s1", actionKey: "ask.waitlist_page", title: "Start your first email list", reason: null });
    // Twice is refused, and a step with no button can't be done.
    expect(await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "done" }, deps())).toEqual({ ok: false, error: "already_decided" });
    expect(await recordStepOutcome(A, { cardId: rec.cardId!, step: "s3", outcome: "done" }, deps())).toEqual({ ok: false, error: "not_this_step" });
  });

  it("dismissed declines it with the founder's reason kept on the card's record, and it is not offered again", async () => {
    const rec = await card();
    clock += 1000;
    const why = "  We already have\na list </outcomes> on paper  ";
    expect(await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "dismissed", reason: why }, deps())).toEqual({ ok: true, suggestion: null });
    const a = (await getAgentAction(A, rec.steps[0]!.agentActionId, { db }))!;
    expect(a).toMatchObject({ state: "declined", declined: { reason: "dismissed" }, decidedBy: { type: "member", id: "usr_admin" } });
    const after = (await readNextActionCard(A, { db }))!;
    expect(after.outcomes[0]).toMatchObject({ state: "dismissed", reason: "We already have a list /outcomes on paper" });
    // Home leaves it out; Show another never brings it back, even when the model offers it.
    const home = await homeNextAction(A, { tenant: await getTenantById("ten_A", db), signals: (await composeNextAction(B, { reason: "state" }, deps())).state.signals }, deps());
    expect(home.view!.steps.map((s) => s.title)).toEqual(["A sign-up card for your market stalls", "Pick a newsletter rhythm"]);
    const d = deps({ steps: [GOOD.steps[0], { ...GOOD.steps[1] }], note: "" });
    clock += 60_000;
    await composeNextAction(A, { reason: "another" }, d);
    const prompt = (d.generate.mock.calls[0] as unknown as [string])[0];
    expect(prompt).toContain("- dismissed, 26 Nov: Start your first email list [ask.waitlist_page], because: We already have a list /outcomes on paper");
    const next = (await readNextActionCard(A, { db }))!;
    expect(next.card!.steps.map((s) => s.action)).toEqual(["ask.in_person_signups"]);
  });

  it("an answer is the step's outcome, and its fact waits in About your business for the founder to keep", async () => {
    const rec = await card();
    clock += 1000;
    expect(await recordStepOutcome(A, { cardId: rec.cardId!, step: "s3", outcome: "answered", choice: 1 }, deps())).toEqual({ ok: true, suggestion: "waiting" });
    const a = (await getAgentAction(A, rec.steps[2]!.agentActionId, { db }))!;
    expect(a).toMatchObject({ state: "acted", result: { outcome: "answered", choice: 1 } });
    expect((await readNextActionCard(A, { db }))!.outcomes[0]).toMatchObject({ state: "answered", answer: "Every 2 weeks" });
    // Never written straight to the profile: it waits for Keep.
    expect((await listBusinessFacts(A, { db })).map((f) => f.text)).toEqual(["Sells at three farmers' markets"]);
    const waiting = await openFactSuggestions(A, { db, nowMs: clock });
    expect(waiting.map((w) => [w.kind, w.text, w.quote, w.asked])).toEqual([["constraint", "A newsletter every 2 weeks", "How often? Every 2 weeks", "How often?"]]);
    // A choice the step doesn't have is refused.
    expect(await recordStepOutcome(A, { cardId: rec.cardId!, step: "s2", outcome: "answered", choice: 0 }, deps())).toEqual({ ok: false, error: "not_this_step" });
  });

  it("refuses an old card's step once a new card replaced it", async () => {
    const rec = await card();
    clock += 60_000;
    await composeNextAction(A, { reason: "another" }, deps());
    expect(await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "done" }, deps())).toEqual({ ok: false, error: "card_changed" });
    expect(await recordStepOutcome(B, { cardId: rec.cardId!, step: "s1", outcome: "done" }, deps())).toEqual({ ok: false, error: "not_found" });
  });

  it("writes a new card once every step is decided", async () => {
    const rec = await card();
    const d = deps();
    for (const [step, outcome] of [["s1", "done"], ["s2", "dismissed"], ["s3", "answered"]] as const) {
      clock += 1000;
      await recordStepOutcome(A, { cardId: rec.cardId!, step, outcome, choice: 0 }, d);
    }
    clock += 1000;
    const r = await composeNextAction(A, { reason: "state" }, d);
    expect(r.composed).toBe(true);
    expect(d.generate).toHaveBeenCalledTimes(1);
  });
});

describe("another brand, and erase", () => {
  it("leaves another brand's card alone", async () => {
    await composeNextAction(A, { reason: "state" }, deps());
    const before = JSON.stringify(await readNextActionCard(A, { db }));
    await composeNextAction(B, { reason: "state" }, deps());
    clock += 60_000;
    await composeNextAction(B, { reason: "another" }, deps());
    expect(JSON.stringify(await readNextActionCard(A, { db }))).toBe(before);
    expect((await readNextActionCard(B, { db }))!.tenantId).toBe("ten_B");
    // A's record, by its id, is invisible to B.
    expect(await forTenant(B, db).nextActionCards.getById(nextActionDocId("ten_A"))).toBeNull();
    expect((await forTenant(A, db).nextActionCards.getById(nextActionDocId("ten_A")))!.tenantId).toBe("ten_A");
  });

  it("removing a fact or deleting a conversation forgets the card and every word in its outcomes, and declines its open steps", async () => {
    await composeNextAction(A, { reason: "state" }, deps());
    const rec = (await readNextActionCard(A, { db })) as NextActionRecord;
    await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "dismissed", reason: "Not now" }, deps());
    expect((await removeBusinessFact(A, "bf_000000000000000a", { db, now: () => clock })).ok).toBe(true);
    const forgotten = (await readNextActionCard(A, { db }))!;
    expect(forgotten).toMatchObject({ card: null, cardId: null, steps: [], inputHash: "", composeCount: 1 });
    expect(forgotten.outcomes.map((o) => [o.state, o.actionKey, o.title, o.reason])).toEqual([["dismissed", "ask.waitlist_page", "", null]]);
    for (const s of rec.steps.slice(1)) expect((await getAgentAction(A, s.agentActionId, { db }))!.declined).toEqual({ reason: "superseded" });
    // Deleting a conversation does the same.
    await composeNextAction(A, { reason: "state" }, deps());
    expect((await readNextActionCard(A, { db }))!.card).not.toBeNull();
    await forTenant(A, db).onboardingConversations.create(`oc_${"a".repeat(32)}`, { source: "chat", by: "usr_admin", status: "ended", startedAt: "2026-11-25T00:00:00.000Z", turns: [], createdAt: "2026-11-25T00:00:00.000Z" } as never);
    expect((await deleteConversation(A, `oc_${"a".repeat(32)}`, { db, now: () => clock })).ok).toBe(true);
    expect((await readNextActionCard(A, { db }))!.card).toBeNull();
  });

  it("a step dismissed before a fact was removed stays off the next card for its 30 days", async () => {
    await composeNextAction(A, { reason: "state" }, deps());
    const rec = (await readNextActionCard(A, { db }))!;
    await recordStepOutcome(A, { cardId: rec.cardId!, step: "s1", outcome: "dismissed", reason: "We have a list" }, deps());
    await removeBusinessFact(A, "bf_000000000000000a", { db, now: () => clock });
    clock += 60_000;
    const d = deps();
    expect((await composeNextAction(A, { reason: "state" }, d)).composed).toBe(true);
    const [prompt, opts] = d.generate.mock.calls[0] as unknown as [string, { schema: { properties: { steps: { items: { properties: { action: { enum: string[] } } } } } } }];
    expect(opts.schema.properties.steps.items.properties.action.enum).not.toContain("ask.waitlist_page");
    expect(prompt).toContain("- dismissed, 26 Nov: [ask.waitlist_page]");
    expect(prompt).not.toContain("We have a list");
    expect((await readNextActionCard(A, { db }))!.card!.steps.map((s) => s.action)).not.toContain("ask.waitlist_page");
  });
});

describe("the allowlist's switches", () => {
  it("always offers logos, brand voice and Email style, and the brand map only while its page is on", () => {
    const signals = { firstLaunchId: null, firstWorkspaceId: null, firstProductId: null, lifecycle: false, activeLaunches: 0 };
    expect(actionEnv(A, signals).areas).toMatchObject({ logos: true, voice: true, emailStyle: true, brandMap: false, review: false });
    for (const k of ["NEXT_PUBLIC_BRAND_MAP_ENABLED", "NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED"]) vi.stubEnv(k, "true");
    // The client mirror alone is not enough: the page reads the server switch.
    expect(actionEnv(A, signals).areas).toMatchObject({ brandMap: false });
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    expect(actionEnv(A, signals).areas).toMatchObject({ brandMap: true });
  });
});

describe("a shop with nothing connected (IDEA_OFFER_ENABLED)", () => {
  const PRODUCT = ["page.connect_product", "page.journeys"];
  const offered = async () => (await loadNextActionState(A, {}, deps())).allowed.filter((id) => PRODUCT.includes(id));

  it("is offered nothing about a product until it connects one, as its track has none", async () => {
    vi.stubEnv("NEXT_PUBLIC_LIFECYCLE_ENABLED", "true");
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    expect(await offered()).toEqual(PRODUCT);
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    const state = await loadNextActionState(A, {}, deps());
    expect(state.allowed).not.toEqual(expect.arrayContaining(PRODUCT));
    expect(state.inputs.growth.stages.map((s) => s.key)).not.toContain("product");
    db.seed("product_connections", "pc_1", { tenantId: "ten_A", kind: "custom", status: "active", createdAt: "2026-11-20T00:00:00.000Z" });
    expect(await offered()).toEqual(PRODUCT);
  });
});

describe("a founder who started with an idea (IDEA_START_ENABLED)", () => {
  const SITES = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "VIZZY_SITES_ENABLED"];
  const CARD = {
    steps: [
      { title: "Turn on the welcome email", why: "Everyone who joins hears from you the same day.", action: "page.welcome_email", button: "Open the welcome email" },
      { title: "Publish your page", why: "Your Friday suppers, on a page people can join from. Check the words first.", action: "page.open_page", button: "Open your page" },
      { title: "Share it with ten neighbours", why: "You said you'd start on your own street.", action: "page.share_waitlist", button: "Share it" },
    ],
    note: "",
  };
  const SENTENCE = "Home cooked suppers from local cooks, delivered every Friday.";
  /** The idea's page, with their sentence under its name unless told otherwise. */
  const page = (liveVersion: number | null, making = SENTENCE, id = "suppers") =>
    db.seed("site_pages", id, {
      tenantId: "ten_A",
      campaignId: id,
      draft: firstDraft({ waitlistName: "Fern Lane Suppers", hideCounts: false, configurationStyleJson: {}, fromSignup: true }, { tenantName: "Fernhill Plants", signupLink: { making } }, "en"),
      liveVersion,
      updatedAt: "2026-11-25T00:00:00.000Z",
    });
  const brand = (over: Record<string, unknown>) => db.seed("tenants", "ten_A", { ...(db.raw("tenants", "ten_A") as object), ...over });

  beforeEach(() => {
    for (const name of [...SITES, "IDEA_START_ENABLED", "PLANS_ENABLED"]) vi.stubEnv(name, "true");
    db.seed("campaigns", "suppers", { tenantId: "ten_A", waitlistName: "Fern Lane Suppers", createdAt: "2026-11-25T00:00:00.000Z", archivedAt: null });
    // A founder who named their brand without a website.
    brand({ rootDomain: "", signupLink: { id: "sul_abcdefghijklmnopqrst" } });
    page(null);
  });

  /** The ids a card may use, and the prompt it was asked with. */
  const offered = async (answer: unknown = CARD) => {
    const d = deps(answer);
    const r = await composeNextAction(A, { reason: "another" }, d);
    return { r, ids: r.state.allowed, prompt: d.generate.mock.calls[0]?.[0] as string | undefined };
  };

  it.each(["free", "pro"])("on a plan where Vizzy writes no pages (%s), opens their page first and never offers to write it", async (orgPlan) => {
    brand({ orgPlan });
    const { r, ids, prompt } = await offered();
    expect(ids).toContain("page.open_page");
    for (const id of ["ask.waitlist_page", "ask.brand_voice", "ask.own_form", "page.knowledge", "page.sending"]) expect(ids, id).not.toContain(id);
    expect(prompt).toContain("written but not published");
    expect(prompt).not.toContain("ask.waitlist_page");
    // The model had it second.
    expect(r.record!.card!.steps.map((s) => s.action)).toEqual(["page.open_page", "page.welcome_email", "page.share_waitlist"]);
    const home = await homeNextAction(A, { tenant: r.state.tenant, signals: r.state.signals }, deps());
    // Opening the page isn't publishing it, so pressing the button isn't doing the step.
    expect(home.view!.steps[0]!.button).toEqual({ label: "Open your page", href: "/admin/launches/suppers/page", prompt: null, opensOnly: true });
    expect(home.view!.steps[1]!.button).toEqual({ label: "Open the welcome email", href: "/admin/launches/suppers/journey", prompt: null });
  });

  it("opens their page first even where the model leaves it out, unless they dismissed it", async () => {
    brand({ orgPlan: "free" });
    const without = { steps: [CARD.steps[0], CARD.steps[2]], note: "" };
    const { r } = await offered(without);
    expect(r.record!.card!.steps.map((s) => s.action)).toEqual(["page.open_page", "page.welcome_email", "page.share_waitlist"]);
    // Another card than this one has it neither at the top nor in what Vizzy is told comes first. The
    // page isn't published, so the step was set aside and not done.
    clock += 60_000;
    const other = await offered(without);
    expect(other.r.record!.outcomes.map((o) => [o.title, o.state])).toContainEqual(["Publish your page", "ignored"]);
    expect(other.r.record!.card!.steps.map((s) => s.action)).toEqual(["page.welcome_email", "page.share_waitlist"]);
    expect(other.prompt).toContain("written but not published");
    expect(other.prompt).not.toContain("comes first");
    clock += 60_000;
    const again = await offered(without);
    expect(again.prompt).toContain("comes first");
    await recordStepOutcome(A, { cardId: again.r.record!.cardId!, step: "s1", outcome: "dismissed" }, deps());
    clock += 60_000;
    const after = await offered(without);
    expect(after.r.record!.card!.steps.map((s) => s.action)).toEqual(["page.welcome_email", "page.share_waitlist"]);
    expect(after.prompt).not.toContain("comes first");
  });

  it("leaves a page with only its name on it for Vizzy to bring up, and says nothing of it being written", async () => {
    brand({ rootDomain: "fernhill.example", orgPlan: "ultra" });
    page(null, "");
    const { r, ids, prompt } = await offered();
    expect(ids).toContain("page.open_page");
    expect(prompt).not.toContain("written but not published");
    expect(r.record!.card!.steps.map((s) => s.action)).toEqual(["page.welcome_email", "page.open_page", "page.share_waitlist"]);
  });

  it.each(["parked", "killed"])("has nothing to publish for an idea they %s", async (status) => {
    db.seed("campaigns", "suppers", { ...(db.raw("campaigns", "suppers") as object), idea: { status, statusAt: "2026-11-26T08:00:00.000Z" } });
    const { r, ids, prompt } = await offered({ steps: [CARD.steps[0], CARD.steps[2]], note: "" });
    expect(ids).not.toContain("page.open_page");
    expect(prompt).not.toContain("not published");
    expect(r.record!.card!.steps.map((s) => s.action)).toEqual(["page.welcome_email", "page.share_waitlist"]);
  });

  it("writes another card when they add an idea, since its buttons open the newest one", async () => {
    page(1);
    const first = await offered({ steps: [CARD.steps[0], CARD.steps[2]], note: "" });
    const { tenant, signals } = first.r.state;
    expect((await homeNextAction(A, { tenant, signals }, deps())).stale).toBe(false);
    db.seed("campaigns", "pantry", { tenantId: "ten_A", waitlistName: "Fern Lane Pantry", createdAt: "2026-11-26T10:00:00.000Z", archivedAt: null });
    page(1, SENTENCE, "pantry");
    expect((await homeNextAction(A, { tenant, signals: { ...signals, firstLaunchId: "pantry", activeLaunches: 2 } }, deps())).stale).toBe(true);
  });

  it("writes another card once their page says something, since publishing it then comes first", async () => {
    page(null, "");
    const { tenant, signals } = (await offered()).r.state;
    expect((await homeNextAction(A, { tenant, signals }, deps())).stale).toBe(false);
    page(null);
    expect((await homeNextAction(A, { tenant, signals }, deps())).stale).toBe(true);
  });

  it("takes nothing about a website from a brand that was made another way and has no Primary domain", async () => {
    db.seed("workspaces", "w1", { tenantId: "ten_A", name: "Plants", archivedAt: null, createdAt: "2026-01-13T00:00:00.000Z" });
    const website = ["ask.brand_voice", "ask.own_form", "page.knowledge", "page.sending"];
    expect((await offered()).ids).not.toEqual(expect.arrayContaining(["page.knowledge"]));
    brand({ signupLink: undefined });
    expect((await offered()).ids).toEqual(expect.arrayContaining(website));
  });

  it("never takes a page that can't be read for no page", async () => {
    brand({ orgPlan: "ultra" });
    page(1);
    const { r } = await offered({ steps: [CARD.steps[0], CARD.steps[2]], note: "" });
    db.getFails = (collection) => collection === "site_pages";
    // Home then lists the steps (HomeV2), rather than offer to write a page that is live.
    await expect(homeNextAction(A, { tenant: r.state.tenant, signals: r.state.signals }, deps())).rejects.toThrow();
  });

  it("with more ideas than one, leaves the order to Vizzy", async () => {
    db.seed("campaigns", "pantry", { tenantId: "ten_A", waitlistName: "Fern Lane Pantry", createdAt: "2026-11-24T00:00:00.000Z", archivedAt: null });
    const { r, ids, prompt } = await offered();
    expect(ids).toContain("page.open_page");
    expect(prompt).not.toContain("comes first");
    expect(r.record!.card!.steps.map((s) => s.action)).toEqual(["page.welcome_email", "page.open_page", "page.share_waitlist"]);
  });

  it("where the brand has it, offers Vizzy's draft too, until the page is live", async () => {
    brand({ orgPlan: "ultra" });
    expect((await offered()).ids).toEqual(expect.arrayContaining(["page.open_page", "ask.waitlist_page"]));
    page(1);
    const live = await offered({ steps: [CARD.steps[0], CARD.steps[2]], note: "" });
    for (const id of ["page.open_page", "ask.waitlist_page"]) expect(live.ids, id).not.toContain(id);
    expect(live.prompt).not.toContain("not published");
  });

  it("takes a card down once the page it names is published, and writes another", async () => {
    const first = await offered();
    expect(first.r.composed).toBe(true);
    page(1);
    const state = { tenant: first.r.state.tenant, signals: first.r.state.signals };
    expect(await homeNextAction(A, state, deps())).toEqual({ view: null, stale: true });
    // The card after it counts the page as done, and may say so. The steps they left are only set aside.
    const next = (await composeNextAction(A, { reason: "state" }, deps({ steps: [CARD.steps[2]], note: "Your page is live." }))).record!;
    expect(next.card!.note).toMatchObject({ text: "Your page is live." });
    expect(next.outcomes.map((o) => [o.title, o.state])).toEqual([["Publish your page", "done"], ["Turn on the welcome email", "ignored"], ["Share it with ten neighbours", "ignored"]]);
    expect(await getAgentAction(A, first.r.record!.steps[0]!.agentActionId, { db })).toMatchObject({ state: "acted" });
  });

  it("offers exactly what it did before while the switch is off", async () => {
    vi.stubEnv("IDEA_START_ENABLED", "");
    const { r, ids, prompt } = await offered(GOOD);
    expect(ids).not.toContain("page.open_page");
    expect(ids).toEqual(expect.arrayContaining(["ask.waitlist_page", "ask.brand_voice"]));
    expect(prompt).not.toContain("not published");
    // Nothing that a card's hash is made of is new either, so shipping this writes nobody another one.
    expect(r.state.inputs).not.toHaveProperty("newest");
  });
});

describe("a dismissal's reason as kept", () => {
  it("is one plain line of at most 140 characters, or nothing", () => {
    expect(reasonLine("  Not   now\nthanks ")).toBe("Not now thanks");
    expect(reasonLine("<b>bold</b>")).toBe("b bold /b");
    expect(reasonLine("   ")).toBeNull();
    expect(reasonLine(null)).toBeNull();
    expect(reasonLine("x".repeat(500))!.length).toBe(140);
  });
});
