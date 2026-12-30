import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { EmailMessage, EmailResult } from "@/lib/email";

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
// The original engine's worker sends through the email module; capture it.
const outbox: Array<{ engine: string; msg: EmailMessage }> = [];
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  return {
    ...actual,
    sendEmail: vi.fn(async (msg: EmailMessage): Promise<EmailResult> => {
      outbox.push({ engine: "original", msg });
      return { sent: true, provider: "mandrill", id: `m_${outbox.length}` };
    }),
  };
});

import { holdBackOverdue } from "@/lib/brands/startAgain";
import { processEmailJobs } from "@/lib/email/delivery";
import { loadWelcomeJourney } from "@/lib/journey/launchJourneyLoad";
import { enrolSignupInWaitlistJourney } from "@/lib/journey/router";
import { countWaitingForLaunch, setJourneyState } from "@/lib/journey/service";
import { setLaunchArchived } from "@/lib/tenant/launchArchive";
import type { Journey } from "@/lib/types/journey";
import { publishLifecycleJourney, saveLifecycleDraft, setLifecycleJourneyStatus, updateLifecycleDelivery } from "../service";
import { convertLegacyJourney } from "./convert";
import { countDoubleSends, engineStatus, reconcileWaitlistDrains, switchEngine } from "./engineSwitch";
import { waitlistJourneyId } from "./ids";
import { runWaitlistTick } from "./tick";
import { CAMPAIGN_ID, ctx, seedLaunch, seedSignup, system, T0, TENANT_ID } from "./testing/fixtures";

/**
 * Engine move D5: switching a launch — rehearse, switch, drain, roll back — and
 * the router that sends each new person to exactly one engine. The exit gate:
 * someone part-way through finishes on the original engine, new signups get only
 * the new engine, rollback works, and nobody gets emails from both.
 */

const H = 3600_000;

beforeEach(() => {
  vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
  vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", TENANT_ID);
  vi.stubEnv("WAITLIST_JOURNEY_HOLD_ON_PAUSE", "true");
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://mk.test");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  outbox.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// trigger → Welcome → wait 24 h → Second
const GRAPH = {
  nodes: [
    { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} },
    { id: "welcome", type: "email", position: { x: 0, y: 0 }, data: { subject: "Welcome", body: "Hi {{first_name}}" } },
    { id: "wait", type: "wait", position: { x: 0, y: 0 }, data: { waitHours: 24 } },
    { id: "second", type: "email", position: { x: 0, y: 0 }, data: { subject: "Second", body: "More" } },
  ],
  edges: [
    { id: "a", source: "trigger", target: "welcome", sourceHandle: null },
    { id: "b", source: "welcome", target: "wait", sourceHandle: null },
    { id: "c", source: "wait", target: "second", sourceHandle: null },
  ],
};

function world(opts: { original?: "active" | "paused" | "draft" | "none" } = {}) {
  const db = new FakeFirestore();
  store.db = db;
  seedLaunch(db);
  if (opts.original !== "none") {
    db.seed("journeys", `journey_${CAMPAIGN_ID}`, {
      tenantId: TENANT_ID,
      campaignId: CAMPAIGN_ID,
      status: opts.original ?? "active",
      graph: GRAPH,
      createdAt: new Date(T0 - 48 * H).toISOString(),
      updatedAt: new Date(T0 - 48 * H).toISOString(),
    });
  }
  const join = async (id: string) => {
    const s = seedSignup(db, id);
    return enrolSignupInWaitlistJourney(system, CAMPAIGN_ID, s, db);
  };
  const lifecycleSends: EmailMessage[] = [];
  const tick = () =>
    runWaitlistTick(system, {
      db,
      now: () => Date.now(),
      send: async (m) => (lifecycleSends.push(m), { sent: true, provider: "mandrill", id: "lc" }),
    });
  const worker = () => processEmailJobs(system, 100, db);
  const signup = async (id: string) => (await forTenant(system, db).signups.getById(id))!;
  const original = () => outbox.map((o) => `${o.msg.to} ${o.msg.subject}`);
  const lifecycle = () => lifecycleSends.map((m) => `${m.to} ${m.subject}`);
  return { db, join, tick, worker, signup, original, lifecycle };
}

describe("switching a launch to the lifecycle engine", () => {
  it("lets someone part-way through finish on the original, gives new signups only the new engine, and nobody gets both", async () => {
    const w = world();
    expect(await w.join("ada")).toBe("enqueued");
    await w.worker();
    expect(w.original()).toEqual(["ada@example.test Welcome"]);
    expect((await w.signup("ada")).journeyEngine).toBe("legacy");

    const r = await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 + H });
    expect(r).toMatchObject({ ok: true, value: { engine: "lifecycle" } });
    const moved = (await forTenant(system, w.db).lifecycleJourneys.getById(waitlistJourneyId(CAMPAIGN_ID)))!;
    expect(moved).toMatchObject({ status: "active", deliveryMode: "live", publishedVersion: 1 });
    // No backfill: nobody already on the list is enrolled on the new engine.
    expect(await forTenant(system, w.db).waitlistEnrolments.find({})).toHaveLength(0);

    expect(await w.join("grace")).toBe("enqueued");
    expect((await w.signup("grace")).journeyEngine).toBe("lifecycle");
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome"]);

    // A day later: ada gets her second email from the original engine; grace hers from the new one.
    vi.setSystemTime(T0 + 25 * H);
    await w.worker();
    // …and with nobody left on the original journey, the same tick retires it.
    const drained = await w.tick();
    expect(w.original()).toEqual(["ada@example.test Welcome", "ada@example.test Second"]);
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome", "grace@example.test Second"]);
    expect(await countDoubleSends(system, CAMPAIGN_ID, w.db)).toBe(0);
    expect(drained.retired).toBe(1);
    const original = (await forTenant(system, w.db).journeys.getById(`journey_${CAMPAIGN_ID}`))!;
    expect(original).toMatchObject({ status: "paused" });
    expect(original.retiredAt).toBeTruthy();
    expect((await engineStatus(ctx, CAMPAIGN_ID, w.db))!).toMatchObject({ engine: "lifecycle", doubleSends: 0, originalRetired: true });
  });

  it("switches back: new signups return to the original engine and those on the new one finish there", async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    await w.join("grace");
    await w.tick();
    // Retire the drained original, then roll back: it comes back to life.
    await reconcileWaitlistDrains(system, { db: w.db, nowMs: T0 });
    expect(await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H })).toMatchObject({ ok: true, value: { engine: "legacy" } });
    expect((await forTenant(system, w.db).journeys.getById(`journey_${CAMPAIGN_ID}`))!).toMatchObject({ status: "active", retiredAt: null });

    expect(await w.join("lin")).toBe("enqueued");
    expect((await w.signup("lin")).journeyEngine).toBe("legacy");
    await w.worker();
    expect(w.original()).toEqual(["lin@example.test Welcome"]);
    vi.setSystemTime(T0 + 25 * H);
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome", "grace@example.test Second"]);
    const history = (await engineStatus(ctx, CAMPAIGN_ID, w.db))!.history.map((h) => h.engine);
    expect(history).toEqual(["lifecycle", "legacy"]);
  });

  it("rehearses in shadow: the original engine emails people as normal; only the operator gets the new engine's mail", async () => {
    const w = world();
    expect(await switchEngine(ctx, CAMPAIGN_ID, "rehearse", { db: w.db, nowMs: T0 })).toMatchObject({ ok: true, value: { engine: "rehearsal" } });
    expect(await w.join("ada")).toBe("enqueued");
    expect((await w.signup("ada")).journeyEngine).toBe("legacy");
    await w.worker();
    await w.tick();
    expect(w.original()).toEqual(["ada@example.test Welcome"]);
    expect(w.lifecycle()).toEqual(["jez@sandbox.test Welcome"]);

    // Switching clears the rehearsal and goes live without anyone from it.
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 + H });
    expect(await forTenant(system, w.db).waitlistEnrolments.find({})).toHaveLength(0);
    expect((await engineStatus(ctx, CAMPAIGN_ID, w.db))!.doubleSends).toBe(0);
  });

  it("switching after a rehearsal keeps the journey's own email style, and makes it live", async () => {
    const NAVY = { headerColor: "#0b1f3a", accentColor: "#ff6b35" };
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "rehearse", { db: w.db, nowMs: T0 });
    const id = waitlistJourneyId(CAMPAIGN_ID);
    const doc = structuredClone(w.db.raw("lifecycle_journeys", id)) as { draft: { settings: Record<string, unknown> } };
    doc.draft.settings.emailStyle = NAVY;
    w.db.seed("lifecycle_journeys", id, doc);

    // The switch converts the original again and saves it over the rehearsal's draft.
    expect(await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 + H })).toMatchObject({ ok: true, value: { engine: "lifecycle" } });
    const after = w.db.raw("lifecycle_journeys", id) as { draft: { settings: Record<string, unknown> }; emailStyle?: unknown; publishedVersion: number };
    expect(after.publishedVersion).toBe(2);
    expect(after.draft.settings.emailStyle).toStrictEqual(NAVY);
    expect(after.emailStyle).toStrictEqual(NAVY);
  });

  it("ends a rehearsal without touching anyone", async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "rehearse", { db: w.db, nowMs: T0 });
    await w.join("ada");
    expect(await switchEngine(ctx, CAMPAIGN_ID, "end_rehearsal", { db: w.db, nowMs: T0 + H })).toMatchObject({ ok: true, value: { engine: "legacy", purged: 1 } });
    expect((await forTenant(system, w.db).lifecycleJourneys.getById(waitlistJourneyId(CAMPAIGN_ID)))!.status).toBe("paused");
  });

  it("refuses to switch while the engine is off, outside the pilot, or with welcome emails paused or blocked", async () => {
    const w = world();
    vi.stubEnv("WAITLIST_ENGINE_ENABLED", "false");
    expect(await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db })).toMatchObject({ ok: false, status: 409, error: "engine_off" });
    vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
    vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", "ten_other");
    expect(await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db })).toMatchObject({ ok: false, status: 403, error: "not_in_pilot" });
    vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", "*");
    await setJourneyState(system, CAMPAIGN_ID, "pause", w.db);
    expect(await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db })).toMatchObject({ ok: false, status: 409, error: "journey_paused" });
    const empty = world();
    await forTenant(system, empty.db).journeys.update(`journey_${CAMPAIGN_ID}`, {
      graph: { ...GRAPH, nodes: GRAPH.nodes.map((n) => (n.id === "second" ? { ...n, data: { subject: "", body: "" } } : n)) } as never,
    });
    expect(await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: empty.db })).toMatchObject({ ok: false, status: 422, error: "cannot_convert" });
    expect((await forTenant(system, empty.db).campaigns.getById(CAMPAIGN_ID))!.waitlistEngine).toBeUndefined();
  });

  it("moves a launch whose journey never ran as a draft; its first publish enrols everyone already verified", async () => {
    const w = world({ original: "draft" });
    seedSignup(w.db, "ada");
    seedSignup(w.db, "grace");
    expect(await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 })).toMatchObject({ ok: true, value: { engine: "lifecycle" } });
    const id = waitlistJourneyId(CAMPAIGN_ID);
    expect((await forTenant(system, w.db).lifecycleJourneys.getById(id))!.status).toBe("draft");
    // However many scheduled runs come by before somebody publishes it.
    await w.tick();
    // Joining before it's published: nothing yet (the first publish enrols them).
    expect(await w.join("lin")).toBe("skipped");
    const published = await publishLifecycleJourney(ctx, id, { db: w.db, nowMs: T0 + H });
    expect(published.ok).toBe(true);
    expect((await forTenant(system, w.db).waitlistEnrolments.find({})).map((e) => e.signupId).sort()).toEqual(["ada", "grace", "lin"]);
    expect((await forTenant(system, w.db).lifecycleJourneys.getById(id))!.backfill).toMatchObject({ status: "done", enrolled: 3 });
    await w.tick();
    expect(w.lifecycle().sort()).toEqual(["ada@example.test Welcome", "grace@example.test Welcome", "lin@example.test Welcome"]);
  });
});

describe.each<[string, (db: FakeFirestore) => Promise<unknown>]>([
  ["its emails are paused", (db) => setJourneyState(ctx, CAMPAIGN_ID, "pause", db)],
  ["its stopped brand is started again", () => holdBackOverdue(system)],
  [
    "it is archived and restored",
    async (db) => {
      const sink = { put: async () => undefined };
      await setLaunchArchived(ctx, CAMPAIGN_ID, "archive", {}, db, sink);
      await setLaunchArchived(ctx, CAMPAIGN_ID, "restore", {}, db, sink);
    },
  ],
])("a launch with a journey on each engine, once %s", (_when, pauseBoth) => {
  const statuses = async (db: FakeFirestore) => {
    const repo = forTenant(system, db);
    return [(await repo.journeys.getById(`journey_${CAMPAIGN_ID}`))!.status, (await repo.lifecycleJourneys.getById(waitlistJourneyId(CAMPAIGN_ID)))!.status];
  };
  const turnOn = (db: FakeFirestore) => setJourneyState(ctx, CAMPAIGN_ID, "activate", db);
  const waiting = async (db: FakeFirestore) => countWaitingForLaunch(ctx, (await forTenant(system, db).campaigns.getById(CAMPAIGN_ID))!, db);
  /** Grace is part way through on the newer engine, and the launch is back on the original. */
  const switchedBack = async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    await w.join("grace");
    await w.tick();
    await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H });
    return w;
  };
  /** What somebody does on the newer journey's own page. */
  const onItsOwnPage = (db: FakeFirestore, status: "active" | "paused") => setLifecycleJourneyStatus(ctx, waitlistJourneyId(CAMPAIGN_ID), status, { db });

  it("switched back: turning its emails on again, those on the new engine finish there", async () => {
    const w = await switchedBack();
    vi.setSystemTime(T0 + 2 * H);
    await pauseBoth(w.db);
    expect(await statuses(w.db)).toEqual(["paused", "paused"]);
    // Her second email comes due while both are paused: she waits.
    vi.setSystemTime(T0 + 30 * H);
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome"]);

    // Settings says so before anyone turns them on.
    expect(await waiting(w.db)).toBe(1);
    expect(await turnOn(w.db)).toMatchObject({ ok: true, moved: { released: 1, expired: 0 } });
    expect(await statuses(w.db)).toEqual(["active", "active"]);
    await w.worker();
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome", "grace@example.test Second"]);
    expect(w.original()).toEqual([]);
  });

  it("switched back, the newer journey paused on its own page first: turning the launch's emails on leaves it paused", async () => {
    const w = await switchedBack();
    await onItsOwnPage(w.db, "paused");
    vi.setSystemTime(T0 + 2 * H);
    await pauseBoth(w.db);
    vi.setSystemTime(T0 + 30 * H);
    await w.tick();
    expect(await waiting(w.db)).toBe(0);
    expect(await turnOn(w.db)).not.toHaveProperty("moved");
    expect(await statuses(w.db)).toEqual(["active", "paused"]);
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome"]);
    // Whoever paused it turns it on there, and she carries on.
    await onItsOwnPage(w.db, "active");
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome", "grace@example.test Second"]);
  });

  it("switched back: once both are on again, the newer journey is its own page's to pause", async () => {
    const w = await switchedBack();
    await pauseBoth(w.db);
    await turnOn(w.db);
    expect(await statuses(w.db)).toEqual(["active", "active"]);
    await onItsOwnPage(w.db, "paused");
    await setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db);
    await turnOn(w.db);
    expect(await statuses(w.db)).toEqual(["active", "paused"]);
    // The same when it was turned on there, rather than with the launch.
    await onItsOwnPage(w.db, "active");
    await pauseBoth(w.db);
    await onItsOwnPage(w.db, "active");
    await onItsOwnPage(w.db, "paused");
    await turnOn(w.db);
    expect(await statuses(w.db)).toEqual(["active", "paused"]);
  });

  it("moved: turning its emails on again, those on the original engine finish there, and the next pause is an ordinary one", async () => {
    const w = world();
    await w.join("ada");
    await w.worker();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 + H });
    await pauseBoth(w.db);
    expect(await statuses(w.db)).toEqual(["paused", "paused"]);
    vi.setSystemTime(T0 + 30 * H);
    await w.worker();
    expect(w.original()).toEqual(["ada@example.test Welcome"]);
    expect(await waiting(w.db)).toBe(1);
    expect(await turnOn(w.db)).toMatchObject({ ok: true, held: { released: 1, expired: 0 } });
    expect(w.original()).toEqual(["ada@example.test Welcome", "ada@example.test Second"]);
    expect(w.db.raw("journeys", `journey_${CAMPAIGN_ID}`)!.keepsPlaces ?? null).toBeNull();
  });

  it("rehearsing: the rehearsal goes on with it, and nobody is told that people waited there", async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "rehearse", { db: w.db, nowMs: T0 });
    await w.join("ada");
    await pauseBoth(w.db);
    expect(await statuses(w.db)).toEqual(["paused", "paused"]);
    await w.tick();
    expect(w.lifecycle()).toEqual([]);
    // Ada waits on the original engine only: her rehearsal is nobody's email.
    const hers = w.db.dump("email_jobs").filter((j) => j.status === "held").length;
    expect([await waiting(w.db), w.db.dump("waitlist_enrolments").filter((e) => e.heldReason).length]).toEqual([hers, 1]);

    const on = await turnOn(w.db);
    expect(on).toMatchObject({ ok: true });
    expect(on).not.toHaveProperty("moved");
    expect(await statuses(w.db)).toEqual(["active", "active"]);
    await w.worker();
    await w.tick();
    expect(w.original()).toEqual(["ada@example.test Welcome"]);
    expect(w.lifecycle()).toEqual(["jez@sandbox.test Welcome"]);
  });

  it("a rehearsal that has ended stays off", async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "rehearse", { db: w.db, nowMs: T0 });
    await switchEngine(ctx, CAMPAIGN_ID, "end_rehearsal", { db: w.db, nowMs: T0 + H });
    await pauseBoth(w.db);
    await turnOn(w.db);
    expect(await statuses(w.db)).toEqual(["active", "paused"]);
  });

  it("wherever turning them on fails, the launch says they are on only when both are", async () => {
    const seen = new Set<string>();
    for (let n = 1; ; n += 1) {
      const w = world();
      await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
      await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H });
      await pauseBoth(w.db);
      let writes = 0;
      w.db.writeFails = () => (writes += 1) === n;
      await turnOn(w.db).catch(() => undefined);
      w.db.writeFails = undefined;
      const after = await statuses(w.db);
      seen.add(after.join(" "));
      if (writes < n) break;
      // Off: whoever pressed it can press it again.
      if (after[1] === "paused") expect(after[0], `failed at write ${n}`).toBe("paused");
    }
    expect([...seen].sort()).toEqual(["active active", "paused active", "paused paused"]);
  });
});

it("wherever pausing a launch's emails fails, it says they're paused only when nobody is sent any", async () => {
  for (const engine of ["legacy", "lifecycle"] as const) {
    const seen = new Set<string>();
    for (let n = 1; ; n += 1) {
      const w = world();
      await w.join("ada");
      await w.worker();
      await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
      if (engine === "legacy") await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H });
      let writes = 0;
      w.db.writeFails = () => (writes += 1) === n;
      await setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db).catch(() => undefined);
      w.db.writeFails = undefined;
      const repo = forTenant(system, w.db);
      const original = (await repo.journeys.getById(`journey_${CAMPAIGN_ID}`))!.status;
      const moved = (await repo.lifecycleJourneys.getById(waitlistJourneyId(CAMPAIGN_ID)))!.status;
      const [own, other] = engine === "legacy" ? [original, moved] : [moved, original];
      seen.add(`${own} ${other}`);
      if (writes < n) break;
      if (own === "paused") expect(other, `${engine}, failed at write ${n}`).toBe("paused");
    }
    expect([...seen].sort()).toEqual(["active active", "active paused", "paused paused"]);
  }
});

it("wherever turning a moved launch's emails on fails, it says they are on only when nobody on the original is left waiting", async () => {
  const seen = new Set<string>();
  for (let n = 1; ; n += 1) {
    const w = world();
    await w.join("ada");
    await w.worker();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    await setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db);
    let writes = 0;
    w.db.writeFails = () => (writes += 1) === n;
    await setJourneyState(ctx, CAMPAIGN_ID, "activate", w.db).catch(() => undefined);
    w.db.writeFails = undefined;
    const repo = forTenant(system, w.db);
    const original = (await repo.journeys.getById(`journey_${CAMPAIGN_ID}`))!.status;
    const says = (await repo.lifecycleJourneys.getById(waitlistJourneyId(CAMPAIGN_ID)))!.status;
    seen.add(`${says} ${original}`);
    if (writes < n) break;
    if (says === "active") expect(original, `failed at write ${n}`).toBe("active");
  }
  expect([...seen].sort()).toEqual(["active active", "paused active", "paused paused"]);
});

describe("switching back never turns emails on", () => {
  const originalOf = async (db: FakeFirestore) => (await forTenant(system, db).journeys.getById(`journey_${CAMPAIGN_ID}`))!;
  /** Nobody is part way through on the original, so it has retired by the time the launch goes back. */
  const goBack = async (w: ReturnType<typeof world>) => {
    await reconcileWaitlistDrains(system, { db: w.db, nowMs: T0 });
    expect(await originalOf(w.db)).toMatchObject({ status: "paused", retiredAt: expect.any(String) });
    expect(await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H })).toMatchObject({ ok: true });
  };

  it("paused ones stay paused, for new signups too, until a person turns them on", async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    await w.join("grace");
    await w.tick();
    await setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db);
    await goBack(w);
    expect(await originalOf(w.db)).toMatchObject({ status: "paused", retiredAt: null });
    await w.join("lin");
    vi.setSystemTime(T0 + 30 * H);
    await w.worker();
    await w.tick();
    expect([w.original(), w.lifecycle()]).toEqual([[], ["grace@example.test Welcome"]]);

    expect(await setJourneyState(ctx, CAMPAIGN_ID, "activate", w.db)).toMatchObject({ ok: true, moved: { released: 1 } });
    await w.worker();
    await w.tick();
    expect([w.original(), w.lifecycle()]).toEqual([["lin@example.test Welcome"], ["grace@example.test Welcome", "grace@example.test Second"]]);
  });

  /** A launch whose original journey nobody ever published moves, and its emails are published on the new engine, for new people only. */
  const movedAsADraft = async () => {
    const w = world({ original: "draft" });
    seedSignup(w.db, "ada");
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    vi.setSystemTime(T0 + H);
    const published = await publishLifecycleJourney(ctx, waitlistJourneyId(CAMPAIGN_ID), { db: w.db, nowMs: T0 + H, existingSignups: "skip" });
    expect(published.ok).toBe(true);
    return w;
  };

  it.each([
    ["never published on the new engine either", false, false],
    ["published there", true, false],
    ["published there, then paused", true, true],
  ])("a draft nobody has published stays one, and nobody gets its words: %s", async (_when, published, paused) => {
    const w = published ? await movedAsADraft() : world({ original: "draft" });
    if (!published) await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    // The scheduled run comes by. Nobody is on the original, and there is nothing to retire.
    await w.tick();
    if (paused) await setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db);
    expect((await engineStatus(ctx, CAMPAIGN_ID, w.db))!.comesBackAs).toBe("draft");
    expect(await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + 2 * H })).toMatchObject({ ok: true });
    const original = await originalOf(w.db);
    expect(original.status).toBe("draft");
    expect(original.retiredAt ?? null).toBeNull();
    // On the launch's own pages it is a draft too, so nothing offers to turn it on in one press.
    expect((await loadWelcomeJourney(ctx, (await forTenant(system, w.db).campaigns.getById(CAMPAIGN_ID))!, w.db)).view.status).toBe("draft");
    expect(await w.join("lin")).toBe("skipped");
    await w.worker();
    await w.tick();
    expect([w.original(), w.lifecycle()]).toEqual([[], []]);
    // It can move again, as the draft it is.
    expect(await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 + 3 * H })).toMatchObject({ ok: true, value: { engine: "lifecycle" } });
  });

  it("one that an earlier version retired is a draft again too", async () => {
    const w = await movedAsADraft();
    Object.assign(w.db.raw("journeys", `journey_${CAMPAIGN_ID}`)!, { status: "paused", retiredAt: new Date(T0 + H).toISOString() });
    expect((await engineStatus(ctx, CAMPAIGN_ID, w.db))!.comesBackAs).toBe("draft");
    await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + 2 * H });
    expect(await originalOf(w.db)).toMatchObject({ status: "draft", retiredAt: null });
  });

  it.each(["test", "shadow"] as const)("they come back paused where the new engine's reach nobody real: in %s", async (deliveryMode) => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    const delivery = { deliveryMode, shadowInbox: ctx.email, testRecipients: { userIds: [], emails: ["me@example.test"] } };
    expect((await updateLifecycleDelivery(ctx, waitlistJourneyId(CAMPAIGN_ID), delivery, { db: w.db, nowMs: T0 })).ok).toBe(true);
    await goBack(w);
    expect(await originalOf(w.db)).toMatchObject({ status: "paused", retiredAt: null });
    await w.join("lin");
    await w.worker();
    expect(w.original()).toEqual([]);
  });

  it("the page can say how they come back before it is done, and what they are after", async () => {
    const now = async (w: ReturnType<typeof world>) => {
      const s = (await engineStatus(ctx, CAMPAIGN_ID, w.db))!;
      return [s.comesBackAs, s.preview.original.status];
    };
    const w = world();
    expect(await now(w)).toEqual([null, "active"]);
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    expect(await now(w)).toEqual(["active", "active"]);
    await reconcileWaitlistDrains(system, { db: w.db, nowMs: T0 });
    expect(await now(w)).toEqual(["active", "paused"]);
    await setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db);
    expect(await now(w)).toEqual(["paused", "paused"]);
    const none = world({ original: "none" });
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: none.db, nowMs: T0 });
    expect(await now(none)).toEqual([null, null]);
  });

  it("a pause that failed half way: they are off on the original, and the page says so", async () => {
    const w = world();
    await w.join("ada");
    await w.worker();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    let writes = 0;
    w.db.writeFails = () => (writes += 1) === 2;
    await expect(setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db)).rejects.toThrow();
    w.db.writeFails = undefined;
    const s = (await engineStatus(ctx, CAMPAIGN_ID, w.db))!;
    expect([s.preview.lifecycle.status, s.comesBackAs]).toEqual(["active", "paused"]);
  });

  it("with no newer journey left to go by, they come back paused", async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    await reconcileWaitlistDrains(system, { db: w.db, nowMs: T0 });
    await forTenant(system, w.db).lifecycleJourneys.delete(waitlistJourneyId(CAMPAIGN_ID));
    await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H });
    expect(await originalOf(w.db)).toMatchObject({ status: "paused", retiredAt: null });
  });
});

it("a moved launch whose emails are paused, then switched back: turning them on lets everyone go, on both engines", async () => {
  const w = world();
  await w.join("ada");
  await w.worker();
  await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
  await w.join("grace");
  await w.tick();
  await setJourneyState(ctx, CAMPAIGN_ID, "pause", w.db);
  await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H });
  vi.setSystemTime(T0 + 30 * H);
  await w.worker();
  await w.tick();
  expect(await countWaitingForLaunch(ctx, (await forTenant(system, w.db).campaigns.getById(CAMPAIGN_ID))!, w.db)).toBe(2);
  expect(await setJourneyState(ctx, CAMPAIGN_ID, "activate", w.db)).toMatchObject({ ok: true, held: { released: 1 }, moved: { released: 1 } });
  await w.worker();
  await w.tick();
  expect([w.original(), w.lifecycle()]).toEqual([
    ["ada@example.test Welcome", "ada@example.test Second"],
    ["grace@example.test Welcome", "grace@example.test Second"],
  ]);
});

describe("once a launch has switched back, the people still on the new engine", () => {
  const stillThere = async (db: FakeFirestore) => (await engineStatus(ctx, CAMPAIGN_ID, db))!.stillThere;
  const onItsOwnPage = (db: FakeFirestore, status: "active" | "paused") => setLifecycleJourneyStatus(ctx, waitlistJourneyId(CAMPAIGN_ID), status, { db });

  it.each([
    ["which has no original journey", "none" as const],
    ["whose original nobody published", "draft" as const],
    ["whose original is live", "active" as const],
  ])("are shown on the page, and can be paused and let go from their own journey: a launch %s", async (_which, original) => {
    const w = world({ original });
    expect(await stillThere(w.db)).toBeNull();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    if (original !== "active") {
      const { draft } = convertLegacyJourney({ id: "written there", tenantId: TENANT_ID, campaignId: CAMPAIGN_ID, status: "active", graph: GRAPH, createdAt: "", updatedAt: "" } as unknown as Journey);
      expect((await saveLifecycleDraft(ctx, waitlistJourneyId(CAMPAIGN_ID), draft!, { db: w.db, nowMs: T0, authoredBy: "human" })).ok).toBe(true);
      expect((await publishLifecycleJourney(ctx, waitlistJourneyId(CAMPAIGN_ID), { db: w.db, nowMs: T0 })).ok).toBe(true);
    }
    await w.join("grace");
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome"]);
    // While the launch is there, they are its own.
    expect(await stillThere(w.db)).toBeNull();
    await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H });
    expect(await stillThere(w.db)).toEqual({ people: 1, paused: false });

    await onItsOwnPage(w.db, "paused");
    vi.setSystemTime(T0 + 30 * H);
    await w.tick();
    expect(w.lifecycle()).toHaveLength(1);
    expect(await stillThere(w.db)).toEqual({ people: 1, paused: true });
    await onItsOwnPage(w.db, "active");
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome", "grace@example.test Second"]);
    expect(await stillThere(w.db)).toBeNull();
  });

  it("keep their emails: the launch isn't rehearsed there until they are through", async () => {
    const w = world();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    await w.join("grace");
    await w.tick();
    await switchEngine(ctx, CAMPAIGN_ID, "rollback", { db: w.db, nowMs: T0 + H });
    expect(await switchEngine(ctx, CAMPAIGN_ID, "rehearse", { db: w.db, nowMs: T0 + H })).toMatchObject({ ok: false, status: 409, error: "people_still_there" });
    vi.setSystemTime(T0 + 30 * H);
    await w.tick();
    expect(w.lifecycle()).toEqual(["grace@example.test Welcome", "grace@example.test Second"]);
    expect(await switchEngine(ctx, CAMPAIGN_ID, "rehearse", { db: w.db, nowMs: T0 + 30 * H })).toMatchObject({ ok: true });
  });
});

it("moving a draft again keeps what was written in the new editor, unless the original has been changed since", async () => {
  const w = world({ original: "draft" });
  const id = waitlistJourneyId(CAMPAIGN_ID);
  const subject = async () => (await forTenant(system, w.db).lifecycleJourneys.getById(id))!.draft.pools[0]!.items[0]!.subject;
  const move = async (action: "switch" | "rollback", nowMs: number) => expect((await switchEngine(ctx, CAMPAIGN_ID, action, { db: w.db, nowMs })).ok).toBe(true);
  await move("switch", T0);
  expect(await subject()).toBe("Welcome");
  const draft = structuredClone((await forTenant(system, w.db).lifecycleJourneys.getById(id))!.draft);
  draft.pools[0]!.items[0]!.subject = "Written in the new editor";
  expect((await saveLifecycleDraft(ctx, id, draft, { db: w.db, nowMs: T0 + H, authoredBy: "human" })).ok).toBe(true);

  await move("rollback", T0 + 2 * H);
  await move("switch", T0 + 3 * H);
  expect(await subject()).toBe("Written in the new editor");

  await move("rollback", T0 + 4 * H);
  await forTenant(system, w.db).journeys.update(`journey_${CAMPAIGN_ID}`, { updatedAt: new Date(T0 + 5 * H).toISOString() });
  await move("switch", T0 + 6 * H);
  expect(await subject()).toBe("Welcome");
});

describe("a moved launch paused before its brand was stopped", () => {
  it.each([
    [89, ["ada@example.test Welcome", "ada@example.test Second"]],
    [91, ["ada@example.test Welcome"]],
  ])("nobody on its original half gets an email months late: %i days", async (days, emails) => {
    const w = world();
    await w.join("ada");
    await w.worker();
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 + H });
    await setJourneyState(system, CAMPAIGN_ID, "pause", w.db);
    // Her second email came due a day after the first, and no worker has run since.
    vi.setSystemTime(T0 + (days * 24 + 24) * H);
    expect(await setJourneyState(ctx, CAMPAIGN_ID, "activate", w.db)).toMatchObject({ ok: true, held: { expired: 2 - emails.length } });
    expect(w.original()).toEqual(emails);
  });
});

describe("the order guard on a welcome email's first publish", () => {
  const moved = async () => {
    const w = world({ original: "draft" });
    seedSignup(w.db, "ada");
    seedSignup(w.db, "grace");
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    return { w, id: waitlistJourneyId(CAMPAIGN_ID) };
  };

  it("asks first when people are already on the list, and publishes nothing until answered", async () => {
    const { w, id } = await moved();
    const asked = await publishLifecycleJourney(ctx, id, { db: w.db, nowMs: T0 + H, existingSignups: "ask" });
    expect(asked).toMatchObject({ ok: false, status: 409, error: "confirm_existing_signups", detail: { existing: 2 } });
    expect((await forTenant(system, w.db).lifecycleJourneys.getById(id))!.publishedVersion).toBeNull();
    expect(await forTenant(system, w.db).waitlistEnrolments.find({})).toEqual([]);
  });

  it("\"Only people who join from now\" publishes without sending to the list", async () => {
    const { w, id } = await moved();
    const published = await publishLifecycleJourney(ctx, id, { db: w.db, nowMs: T0 + H, existingSignups: "skip" });
    expect(published.ok).toBe(true);
    expect(await forTenant(system, w.db).waitlistEnrolments.find({})).toEqual([]);
    expect((await forTenant(system, w.db).lifecycleJourneys.getById(id))!.backfill).toBeUndefined();
    expect(await w.join("lin")).not.toBe("skipped");
  });

  it("\"Send to them too\" enrols everyone already verified", async () => {
    const { w, id } = await moved();
    expect((await publishLifecycleJourney(ctx, id, { db: w.db, nowMs: T0 + H, existingSignups: "include" })).ok).toBe(true);
    expect((await forTenant(system, w.db).waitlistEnrolments.find({})).map((e) => e.signupId).sort()).toEqual(["ada", "grace"]);
  });

  it("doesn't ask when nobody is on the list yet", async () => {
    const w = world({ original: "draft" });
    await switchEngine(ctx, CAMPAIGN_ID, "switch", { db: w.db, nowMs: T0 });
    expect((await publishLifecycleJourney(ctx, waitlistJourneyId(CAMPAIGN_ID), { db: w.db, nowMs: T0 + H, existingSignups: "ask" })).ok).toBe(true);
  });
});

describe("countDoubleSends", () => {
  it("counts signups with a send from both engines' journeys", async () => {
    const db = new FakeFirestore();
    const ev = (id: string, journeyId: string, signupId: string) =>
      db.seed("email_events", id, { tenantId: TENANT_ID, campaignId: CAMPAIGN_ID, journeyId, nodeId: "welcome", signupId, variantId: "control", type: "send" });
    ev("1", `journey_${CAMPAIGN_ID}`, "ada");
    ev("2", waitlistJourneyId(CAMPAIGN_ID), "grace");
    expect(await countDoubleSends(system, CAMPAIGN_ID, db)).toBe(0);
    ev("3", waitlistJourneyId(CAMPAIGN_ID), "ada");
    expect(await countDoubleSends(system, CAMPAIGN_ID, db)).toBe(1);
  });
});
