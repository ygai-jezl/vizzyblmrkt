import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Publishing drains the queue inline; these tests stop before any send.
vi.mock("@/lib/email/delivery", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/delivery")>();
  return { ...actual, processEmailJobs: vi.fn(async () => ({ processed: 0, done: 0, failed: 0 })) };
});

import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Journey, JourneyGraph } from "@/lib/types/journey";
import { countHeldJourneySteps, pauseAndHoldEveryone, releaseHeldJourneySteps, RELEASE_PER_TICK } from "./hold";
import { setJourneyState } from "./service";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const NOW = Date.parse("2026-09-24T12:00:00.000Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const GRAPH = {
  nodes: [
    { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} },
    { id: "email1", type: "email", position: { x: 0, y: 0 }, data: { subject: "Welcome", body: "Hi" } },
    { id: "wait1", type: "wait", position: { x: 0, y: 0 }, data: { waitHours: 24 } },
    { id: "email2", type: "email", position: { x: 0, y: 0 }, data: { subject: "Next", body: "More" } },
  ],
  edges: [
    { id: "e0", source: "trigger", target: "email1", sourceHandle: null },
    { id: "e1", source: "email1", target: "wait1", sourceHandle: null },
    { id: "e2", source: "wait1", target: "email2", sourceHandle: null },
  ],
} as unknown as JourneyGraph;

function world(status: "active" | "paused" = "paused", archived = false) {
  const db = new FakeFirestore();
  db.seed("journeys", "journey_camp1", {
    tenantId: "ten_A",
    campaignId: "camp1",
    status,
    graph: GRAPH,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
  });
  db.seed("campaigns", "camp1", { id: "camp1", tenantId: "ten_A", waitlistName: "Fernlight", archivedAt: archived ? daysAgo(3) : null });
  return db;
}

function step(
  db: FakeFirestore,
  signupId: string,
  over: { nodeId?: string; status?: string; heldAt?: string; scheduledAt?: string; journeyId?: string } = {},
) {
  const nodeId = over.nodeId ?? "email2";
  const journeyId = over.journeyId ?? "journey_camp1";
  const id = `journey:${journeyId}:${nodeId}:${signupId}`;
  db.seed("email_jobs", id, {
    tenantId: "ten_A",
    campaignId: "camp1",
    type: "journey_step",
    status: over.status ?? "held",
    heldReason: "journey_paused",
    heldAt: over.heldAt ?? daysAgo(2),
    dedupeKey: id,
    scheduledAt: over.scheduledAt ?? daysAgo(2),
    attempts: 0,
    claimedAt: null,
    payload: { journeyId, nodeId, signupId },
    createdAt: daysAgo(10),
  });
  return id;
}

const journeyOf = (db: FakeFirestore) => ({ id: "journey_camp1", ...db.raw("journeys", "journey_camp1") }) as unknown as Journey;

describe("releasing held steps (engine move D1)", () => {
  it("releases waiting people, lets long-held and removed-step people leave, and touches nothing else", async () => {
    const db = world("active");
    const waiting = step(db, "s1");
    const longHeld = step(db, "s2", { heldAt: daysAgo(91) });
    const removed = step(db, "s3", { nodeId: "email_removed" });
    const otherJourney = step(db, "s4", { journeyId: "journey_other" });
    const queued = step(db, "s5", { status: "pending" });

    const summary = await releaseHeldJourneySteps(ctx, journeyOf(db), { now: NOW, db });
    expect(summary).toEqual({ released: 1, expired: 1, stepRemoved: 1 });
    expect(db.raw("email_jobs", waiting)).toMatchObject({ status: "pending", heldReason: null, heldAt: null, scheduledAt: new Date(NOW).toISOString() });
    expect(db.raw("email_jobs", longHeld)).toMatchObject({ status: "done", endedReason: "hold_expired" });
    expect(db.raw("email_jobs", removed)).toMatchObject({ status: "done", endedReason: "step_removed" });
    expect(db.raw("email_jobs", otherJourney)).toMatchObject({ status: "held" });
    expect(db.raw("email_jobs", queued)).toMatchObject({ status: "pending", scheduledAt: daysAgo(2) });
    // Idempotent: nothing is left to release.
    expect(await releaseHeldJourneySteps(ctx, journeyOf(db), { now: NOW, db })).toEqual({ released: 0, expired: 0, stepRemoved: 0 });
  });

  it("never puts back a step somebody else let go of meanwhile, and that has gone out since", async () => {
    const db = world("active");
    const steps = [step(db, "s1"), step(db, "s2", { heldAt: daysAgo(91) }), step(db, "s3", { nodeId: "email_removed" })];
    const sentAt = new Date(NOW).toISOString();
    // They are read as held, and change before the first is written.
    db.onBeforeCommit = async () => {
      for (const id of steps) await forTenant(ctx, db).emailJobs.update(id, { status: "done", emailSentAt: sentAt, heldReason: null, heldAt: null });
    };
    expect(await releaseHeldJourneySteps(ctx, journeyOf(db), { now: NOW, db })).toEqual({ released: 0, expired: 0, stepRemoved: 0 });
    for (const id of steps) expect(db.raw("email_jobs", id)).toMatchObject({ status: "done", emailSentAt: sentAt });
    expect(steps.map((id) => db.raw("email_jobs", id)!.endedReason)).toEqual([undefined, undefined, undefined]);
  });

  it("paces a big resume at one worker tick's worth at a time, oldest first", async () => {
    const db = world("active");
    for (let i = 0; i <= RELEASE_PER_TICK; i += 1) {
      step(db, `s${String(i).padStart(3, "0")}`, { scheduledAt: new Date(NOW - 3_600_000 + i * 1000).toISOString() });
    }
    expect(await countHeldJourneySteps(ctx, "camp1", db)).toBe(RELEASE_PER_TICK + 1);
    const summary = await releaseHeldJourneySteps(ctx, journeyOf(db), { now: NOW, db });
    expect(summary.released).toBe(RELEASE_PER_TICK + 1);
    const times = db.dump("email_jobs").map((j) => j.scheduledAt as string);
    expect(times.filter((t) => t === new Date(NOW).toISOString())).toHaveLength(RELEASE_PER_TICK);
    expect(times.filter((t) => t === new Date(NOW + 2 * 60_000).toISOString())).toHaveLength(1);
    // The newest-due step is the one pushed to the next tick.
    expect(db.raw("email_jobs", `journey:journey_camp1:email2:s${String(RELEASE_PER_TICK).padStart(3, "0")}`)!.scheduledAt).toBe(
      new Date(NOW + 2 * 60_000).toISOString(),
    );
  });
});

describe("pausing a journey with everyone's step held (a stopped brand started again)", () => {
  const inDays = (d: number) => daysAgo(-d);
  const pause = (db: FakeFirestore) => pauseAndHoldEveryone(ctx, { id: "journey_camp1", campaignId: "camp1" }, { now: NOW, db });
  const running = (db: FakeFirestore, id: string, over: Record<string, unknown>) => db.seed("email_jobs", id, { ...db.raw("email_jobs", id), heldReason: null, heldAt: null, ...over });

  it("holds steps due, due later and left by a worker that stopped, and nobody else's", async () => {
    const db = world("active");
    const due = step(db, "s1", { status: "pending" });
    const later = step(db, "s2", { status: "pending", scheduledAt: inDays(3) });
    const left = step(db, "s3", { status: "processing" });
    running(db, left, { claimedAt: new Date(NOW - 6 * 60_000).toISOString() });
    const onIt = step(db, "s4", { status: "processing" });
    running(db, onIt, { claimedAt: new Date(NOW - 60_000).toISOString() });
    const other = step(db, "s5", { status: "pending", journeyId: "journey_other" });
    const done = step(db, "s6", { status: "done" });
    for (const id of [due, later, other]) running(db, id, {});

    expect(await pause(db)).toBe(3);
    // Held since each came due, as the worker holds them.
    expect(db.raw("email_jobs", due)).toMatchObject({ status: "held", heldReason: "journey_paused", heldAt: daysAgo(2), scheduledAt: daysAgo(2) });
    expect(db.raw("email_jobs", later)).toMatchObject({ status: "held", heldAt: inDays(3), scheduledAt: inDays(3) });
    expect(db.raw("email_jobs", left)).toMatchObject({ status: "held", claimedAt: null });
    expect(db.raw("email_jobs", onIt)).toMatchObject({ status: "processing" });
    expect(db.raw("email_jobs", other)).toMatchObject({ status: "pending" });
    expect(db.raw("email_jobs", done)).toMatchObject({ status: "done" });
    // The step a worker is on waits too, once it or the one after it comes due.
    expect(db.raw("journeys", "journey_camp1")).toMatchObject({ status: "paused", keepsPlaces: true, updatedAt: new Date(NOW).toISOString() });
    // Asked again, there is nobody left to hold.
    expect(await pause(db)).toBe(0);
  });

  it("turned back on, carries on from there: nobody gets an email that came due over 90 days ago", async () => {
    const db = world("active");
    const old = step(db, "s1", { status: "pending", scheduledAt: daysAgo(100) });
    const due = step(db, "s2", { status: "pending", scheduledAt: daysAgo(20) });
    const later = step(db, "s3", { status: "pending", scheduledAt: inDays(3) });
    for (const id of [old, due, later]) running(db, id, {});
    await pause(db);
    expect(await releaseHeldJourneySteps(ctx, journeyOf(db), { now: NOW, db })).toEqual({ released: 2, expired: 1, stepRemoved: 0 });
    expect(db.raw("email_jobs", old)).toMatchObject({ status: "done", endedReason: "hold_expired" });
    expect(db.raw("email_jobs", due)).toMatchObject({ status: "pending", scheduledAt: new Date(NOW).toISOString() });
    expect(db.raw("email_jobs", later)).toMatchObject({ status: "pending", scheduledAt: inDays(3) });
  });

  it("leaves a journey somebody paused or archived meanwhile as it is", async () => {
    const db = world("paused");
    await pause(db);
    expect(db.raw("journeys", "journey_camp1")).toMatchObject({ status: "paused", updatedAt: "2026-09-01T00:00:00Z" });
    expect(db.raw("journeys", "journey_camp1")).not.toHaveProperty("keepsPlaces");
  });
});

describe("publishing a journey (engine move D1)", () => {
  // Publishing reads the clock itself, and a step held past 90 days leaves: it reads NOW's clock,
  // so the steps held 2 days before NOW stay waiting as the calendar moves on.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => void vi.useRealTimers());

  it("refuses an archived launch: restore it first", async () => {
    const db = world("paused", true);
    expect(await setJourneyState(ctx, "camp1", "activate", db)).toEqual({ ok: false, error: "launch_archived" });
    expect(db.raw("journeys", "journey_camp1")).toMatchObject({ status: "paused" });
  });

  it("turning a paused journey back on releases the people waiting and enrols newcomers", async () => {
    const db = world("paused");
    db.seed("signups", "s1", { id: "s1", tenantId: "ten_A", campaignId: "camp1", status: "verified_active", email: "ada@example.test" });
    db.seed("signups", "s2", { id: "s2", tenantId: "ten_A", campaignId: "camp1", status: "verified_active", email: "bo@example.test" });
    // s1 was part-way through (held at email1, so publishing doesn't enrol them again); s2 is new.
    const held = step(db, "s1", { nodeId: "email1" });

    const r = await setJourneyState(ctx, "camp1", "activate", db);
    expect(r).toMatchObject({ ok: true, status: "active", enqueued: 1, held: { released: 1, expired: 0, stepRemoved: 0 } });
    expect(db.raw("email_jobs", held)).toMatchObject({ status: "pending" });
    expect(db.raw("email_jobs", "journey:journey_camp1:email1:s2")).toMatchObject({ status: "pending" });
  });

  it("nobody gets an email that came due over 90 days ago, though no worker ever held it: the brand was stopped all that time", async () => {
    const db = world("paused");
    const waiting = (signupId: string, over: Record<string, unknown>) => {
      const id = step(db, signupId, { status: "pending" });
      db.seed("email_jobs", id, { ...db.raw("email_jobs", id), heldReason: null, heldAt: null, ...over });
      return id;
    };
    const old = waiting("s1", { scheduledAt: daysAgo(91) });
    const cut = waiting("s2", { scheduledAt: daysAgo(120), status: "processing", claimedAt: daysAgo(120) });
    const recent = waiting("s3", { scheduledAt: daysAgo(89) });
    const onIt = waiting("s4", { scheduledAt: daysAgo(91), status: "processing", claimedAt: new Date(NOW - 60_000).toISOString() });
    const other = step(db, "s5", { status: "pending", journeyId: "journey_other", scheduledAt: daysAgo(120) });
    // By the time it is on, and a worker could run, they have left.
    let asItTurnedOn: unknown;
    const update = db.collection.bind(db);
    db.collection = (name: string) => {
      if (name === "journeys" && db.raw("journeys", "journey_camp1")?.status === "paused") asItTurnedOn = db.raw("email_jobs", old)?.status;
      return update(name);
    };
    expect(await setJourneyState(ctx, "camp1", "activate", db)).toMatchObject({ ok: true, held: { released: 0, expired: 2, stepRemoved: 0 } });
    expect(asItTurnedOn).toBe("done");
    for (const id of [old, cut]) expect(db.raw("email_jobs", id)).toMatchObject({ status: "done", endedReason: "hold_expired", claimedAt: null });
    expect(db.raw("email_jobs", recent)).toMatchObject({ status: "pending", scheduledAt: daysAgo(89) });
    expect(db.raw("email_jobs", onIt)).toMatchObject({ status: "processing" });
    expect(db.raw("email_jobs", other)).toMatchObject({ status: "pending" });
  });
});
