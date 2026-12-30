import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { DeliveryMode, LifecycleSettings } from "@/lib/types/lifecycle";
import { personIdForProductUser } from "@/lib/ontology/personRef";
import { enrolmentDocId, enrolUser } from "./enrol";
import { patchConnection } from "@/lib/connect/adminApi";
import { getJourneyDetail } from "./adminApi";
import { sweepGoLive, type OnResume } from "./goLive";
import { publishLifecycleJourney, saveLifecycleDraft, setLifecycleJourneyStatus, updateLifecycleDelivery } from "./service";
import { CONNECTION_ID, T0, ctx, publishOnboarding, seedUser, seedWorld, system } from "./testing/fixtures";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

beforeEach(() => {
  process.env.LIFECYCLE_MODE_CEILING = "live";
  process.env.LIFECYCLE_GO_LIVE_SWEEP = "true";
});
afterEach(() => {
  delete process.env.LIFECYCLE_MODE_CEILING;
  delete process.env.LIFECYCLE_GO_LIVE_SWEEP;
});

/** A sign-up an hour after T0, seen five minutes later. */
function signUp(db: FakeFirestore, id: string, atMs = T0, over: Parameters<typeof seedUser>[2] = {}) {
  return seedUser(db, id, { signedUpAt: iso(atMs), lastSeenAt: iso(atMs + 5 * 60_000), ...over });
}

async function setup(mode: DeliveryMode = "test", settings?: Partial<LifecycleSettings>, enrolmentsPerDay?: number) {
  const db = new FakeFirestore();
  seedWorld(db);
  const recent = signUp(db, "recent");
  const old = signUp(db, "old", T0 - 100 * HOUR); // outside the 72-hour window
  const caps = enrolmentsPerDay ? { sendsPerDay: 200, enrolmentsPerDay } : undefined;
  const { journey, version } = await publishOnboarding(db, { mode, testUserIds: [], ...(settings ? { settings } : {}), ...(caps ? { caps } : {}) });
  const repo = forTenant(system, db);
  const enrolled = async (u: { id: string }) => Boolean(await repo.lifecycleEnrolments.getById(enrolmentDocId(journey.id, u.id)));
  const sweep = (nowMs: number, pageSize?: number) => sweepGoLive(system, { db, now: () => nowMs, deadlineMs: nowMs + 60_000, pageSize });
  const setMode = (deliveryMode: DeliveryMode, nowMs: number) =>
    updateLifecycleDelivery(ctx, journey.id, { deliveryMode, testRecipients: { userIds: [], emails: [] } }, { db, nowMs });
  const marker = async () => (await repo.lifecycleJourneys.getById(journey.id))?.goLiveSweep ?? null;
  return { db, recent, old, journey, version, repo, enrolled, sweep, setMode, marker };
}

describe("the go-live sweep (LIFECYCLE_GO_LIVE_SWEEP)", () => {
  it("enrols the window's sign-ups once a test journey goes live, and only once", async () => {
    const w = await setup("test");
    expect(await w.sweep(T0 + HOUR)).toEqual({ journeys: 0, enrolled: 0 }); // test mode: nothing to do
    expect(await w.enrolled(w.recent)).toBe(false);
    expect((await w.setMode("live", T0 + 2 * HOUR)).ok).toBe(true);
    expect(await w.sweep(T0 + 3 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect(await w.enrolled(w.recent)).toBe(true);
    expect(await w.enrolled(w.old)).toBe(false);
    expect(await w.repo.lifecycleEnrolments.getById(enrolmentDocId(w.journey.id, w.recent.id))).toMatchObject({ anchorAt: iso(T0), source: "trigger" });
    expect(await w.marker()).toMatchObject({ status: "done", enrolled: 1 });
    expect(await w.sweep(T0 + 4 * HOUR)).toEqual({ journeys: 0, enrolled: 0 });
  });

  it("treats the environment's ceiling lifting as going live", async () => {
    process.env.LIFECYCLE_MODE_CEILING = "test";
    const w = await setup("live");
    expect(await w.sweep(T0 + HOUR)).toEqual({ journeys: 0, enrolled: 0 });
    process.env.LIFECYCLE_MODE_CEILING = "live";
    expect(await w.sweep(T0 + 2 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect(await w.enrolled(w.recent)).toBe(true);
  });

  it("skips excluded, unsubscribed and already-enrolled people", async () => {
    const w = await setup("test");
    const staff = signUp(w.db, "staff", T0, { excluded: { reason: "staff", at: iso(T0) } });
    const optedOut = signUp(w.db, "opted_out", T0, { subscribed: false });
    await w.setMode("live", T0 + HOUR);
    const journey = (await w.repo.lifecycleJourneys.getById(w.journey.id))!;
    expect((await enrolUser(system, { journey, version: w.version, user: w.recent, source: "manual", anchorAt: iso(T0) }, { db: w.db, nowMs: T0 + HOUR })).outcome).toBe("enrolled");
    expect(await w.sweep(T0 + 2 * HOUR)).toEqual({ journeys: 1, enrolled: 0 });
    expect(await w.enrolled(staff)).toBe(false);
    expect(await w.enrolled(optedOut)).toBe(false);
  });

  it("pages through the window, and resumes from its cursor", async () => {
    const w = await setup("test");
    const more = [1, 2, 3, 4].map((i) => signUp(w.db, `u${i}`, T0 + i * 60_000));
    await w.setMode("live", T0 + HOUR);
    expect(await w.sweep(T0 + 2 * HOUR, 2)).toEqual({ journeys: 1, enrolled: 5 });
    for (const u of more) expect(await w.enrolled(u)).toBe(true);

    // A sweep cut short resumes where it stopped: only people seen at or before the cursor.
    const late = signUp(w.db, "late", T0 + 30 * 60_000);
    await w.repo.lifecycleJourneys.update(w.journey.id, {
      goLiveSweep: { status: "running", cursor: iso(T0 + 20 * 60_000), enrolled: 5, updatedAt: iso(T0 + 2 * HOUR) },
    });
    expect(await w.sweep(T0 + 3 * HOUR, 2)).toEqual({ journeys: 1, enrolled: 0 });
    expect(await w.enrolled(late)).toBe(false); // seen after the cursor: a new write enrols them instead
  });

  it("clears the marker below live, and sweeps again on the next go-live", async () => {
    const w = await setup("live");
    expect(await w.sweep(T0 + HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    await w.setMode("test", T0 + 2 * HOUR);
    await w.sweep(T0 + 3 * HOUR);
    expect(await w.marker()).toBeNull();
    const next = signUp(w.db, "next", T0 + 4 * HOUR);
    await w.setMode("live", T0 + 5 * HOUR);
    expect(await w.sweep(T0 + 6 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect(await w.enrolled(next)).toBe(true);
  });

  it("leaves journeys started by other events alone", async () => {
    const w = await setup("live", { trigger: { event: "report.exported", maxEventAgeHours: 72 } });
    expect(await w.sweep(T0 + HOUR)).toEqual({ journeys: 0, enrolled: 0 });
    expect(await w.enrolled(w.recent)).toBe(false);
    expect(await w.marker()).toMatchObject({ status: "done" });
  });
});

describe("who signs up while a journey is paused", () => {
  const NOBODY = { journeys: 0, enrolled: 0 };
  /** A live journey that has looked for its first people already, as any that has run a while has. */
  async function running(settings?: Partial<LifecycleSettings>, enrolmentsPerDay?: number) {
    const w = await setup("live", settings, enrolmentsPerDay);
    await w.sweep(T0 + HOUR);
    const turn = async (status: "active" | "paused", nowMs: number) =>
      expect(await setLifecycleJourneyStatus(ctx, w.journey.id, status, { db: w.db, nowMs })).toMatchObject({ ok: true });
    const turnProduct = (status: "active" | "paused") => patchConnection(ctx, CONNECTION_ID, { status }, w.db);
    return { ...w, turn, turnProduct };
  }

  it("joins it once it is turned on again, unless that is longer ago than its settings say", async () => {
    const w = await running();
    await w.turn("paused", T0 + 2 * HOUR);
    const [longAgo, mia] = [signUp(w.db, "long_ago", T0 + 3 * HOUR), signUp(w.db, "mia", T0 + 10 * HOUR)];
    expect(await w.sweep(T0 + 11 * HOUR)).toEqual(NOBODY);

    await w.turn("active", T0 + 80 * HOUR);
    expect(await w.sweep(T0 + 80 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect([await w.enrolled(longAgo), await w.enrolled(mia)]).toEqual([false, true]);
    // Their clock starts at the sign-up, as if it had never been paused, and it looks once.
    expect(await w.repo.lifecycleEnrolments.getById(enrolmentDocId(w.journey.id, mia.id))).toMatchObject({ anchorAt: iso(T0 + 10 * HOUR) });
    expect(await w.sweep(T0 + 81 * HOUR)).toEqual(NOBODY);
  });

  it("is left out past the days it runs for, however far back its settings reach, and can join once those are raised", async () => {
    const trigger = { event: "user.signed_up", maxEventAgeHours: 720 };
    const w = await running({ trigger });
    await w.turn("paused", T0 + 2 * HOUR);
    const [longAgo, mia] = [signUp(w.db, "long_ago", T0 + 3 * HOUR), signUp(w.db, "mia", T0 + 5 * DAY)];
    await w.turn("active", T0 + 14 * DAY);
    expect(await w.sweep(T0 + 14 * DAY)).toEqual({ journeys: 1, enrolled: 1 });
    // She'd have left again at once with no email, and nobody enters twice.
    expect([await w.enrolled(longAgo), await w.enrolled(mia)]).toEqual([false, true]);

    await w.turn("paused", T0 + 14 * DAY + HOUR);
    const { draft } = (await w.repo.lifecycleJourneys.getById(w.journey.id))!;
    const longer = { ...draft, settings: { ...draft.settings, sendPolicy: { ...draft.settings.sendPolicy, hardStopDays: 30 } } };
    expect((await saveLifecycleDraft(ctx, w.journey.id, longer, { db: w.db })).ok).toBe(true);
    expect((await publishLifecycleJourney(ctx, w.journey.id, { db: w.db })).ok).toBe(true);
    await w.turn("active", T0 + 15 * DAY);
    await w.sweep(T0 + 15 * DAY);
    expect(await w.enrolled(longAgo)).toBe(true);
  });

  it("joins it over as many days as it takes, when it takes so many people a day", async () => {
    const w = await running(undefined, 3);
    await w.turn("paused", T0 + 2 * HOUR);
    const late = [1, 2, 3, 4, 5, 6].map((i) => signUp(w.db, `u${i}`, T0 + 24 * HOUR + i * 60_000));
    const joined = async () => (await Promise.all(late.map(w.enrolled))).map(Number).join("");
    await w.turn("active", T0 + 25 * HOUR);
    expect(await w.sweep(T0 + 25 * HOUR)).toEqual({ journeys: 1, enrolled: 3 });
    expect([await joined(), (await w.marker())?.status]).toEqual(["000111", "running"]);
    // The rest of that day it looks at nobody.
    const reads = w.db.collectionCalls("product_users");
    expect(await w.sweep(T0 + 26 * HOUR)).toEqual(NOBODY);
    expect(w.db.collectionCalls("product_users")).toBe(reads);

    // The next day the rest join, and whoever has signed up since: over the line they were left out too.
    const mia = signUp(w.db, "mia", T0 + 47 * HOUR);
    expect(await w.sweep(T0 + 49 * HOUR)).toEqual({ journeys: 1, enrolled: 3 });
    expect([await joined(), await w.enrolled(mia)]).toEqual(["011111", true]);
    expect(await w.sweep(T0 + 73 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect([await joined(), await w.marker()]).toEqual(["111111", expect.objectContaining({ status: "done", cursor: null, enrolled: 7 })]);
    expect(await w.sweep(T0 + 97 * HOUR)).toEqual(NOBODY);
  });

  it("waits for its own product alone: one that is paused holds up no other product's journeys", async () => {
    const w = await running();
    await w.turnProduct("paused");
    w.db.seed("product_connections", "pcn_other", { ...w.db.raw("product_connections", CONNECTION_ID), keyId: "ygk_other", status: "active" });
    const other = await publishOnboarding(w.db, { mode: "live", connectionId: "pcn_other" });
    // Both have to look, whichever comes first.
    await w.repo.lifecycleJourneys.update(w.journey.id, { goLiveSweep: null });
    seedUser(w.db, "bo", { connectionId: "pcn_other", signedUpAt: iso(T0), lastSeenAt: iso(T0) });
    expect(await w.sweep(T0 + 2 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect((await w.repo.lifecycleJourneys.getById(other.journey.id))?.goLiveSweep?.status).toBe("done");
  });

  it("joins it once a paused product is on again, and nobody joins before", async () => {
    const w = await running();
    expect((await w.turnProduct("paused")).status).toBe(200);
    const mia = signUp(w.db, "mia", T0 + 3 * HOUR);
    // Its journey goes live meanwhile, which has it look: not while the product is paused.
    await w.setMode("test", T0 + 4 * HOUR);
    await w.sweep(T0 + 4 * HOUR);
    await w.setMode("live", T0 + 5 * HOUR);
    expect(await w.sweep(T0 + 5 * HOUR)).toEqual(NOBODY);
    expect(await w.enrolled(mia)).toBe(false);

    expect((await w.turnProduct("active")).status).toBe(200);
    expect(await w.sweep(T0 + 6 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect(await w.enrolled(mia)).toBe(true);
  });

  it("joins it wherever turning the product on fails, once that is pressed again", async () => {
    const reached: number[] = [];
    for (let n = 1; ; n += 1) {
      const w = await running();
      await w.turnProduct("paused");
      const mia = signUp(w.db, "mia", T0 + 3 * HOUR);
      let writes = 0;
      w.db.writeFails = () => (writes += 1) === n;
      const on = () => w.turnProduct("active").then((r) => r.status === 200, () => false);
      const first = await on();
      w.db.writeFails = undefined;
      // The scheduled run comes between the two presses.
      await w.sweep(T0 + 4 * HOUR);
      if (first) break;
      reached.push(n);
      expect(await on()).toBe(true);
      await w.sweep(T0 + 5 * HOUR);
      expect(await w.enrolled(mia), `failed at write ${n}`).toBe(true);
    }
    expect(reached).toEqual([1, 2]);
  });

  it("only its own product's journeys look again, and changing anything else on the product has none look", async () => {
    const w = await running();
    const looked = await w.marker();
    await patchConnection(ctx, CONNECTION_ID, { name: "Tidewell app" }, w.db);
    await patchConnection(ctx, CONNECTION_ID, { status: "active" }, w.db);
    expect(await w.marker()).toEqual(looked);
    w.db.seed("product_connections", "pcn_other", { ...w.db.raw("product_connections", CONNECTION_ID), keyId: "ygk_other", status: "paused" });
    await patchConnection(ctx, "pcn_other", { status: "active" }, w.db);
    expect(await w.marker()).toEqual(looked);
  });

  it("its page says what resuming it does, while it is paused and live, and starts when somebody signs up", async () => {
    const says = async (w: Awaited<ReturnType<typeof running>>) => ((await getJourneyDetail(ctx, w.journey.id, w.db)).body as { resume?: OnResume }).resume;
    const w = await running({ trigger: { event: "user.signed_up", maxEventAgeHours: 48 } }, 40);
    expect(await says(w)).toBeUndefined();
    await w.turn("paused", T0 + 2 * HOUR);
    expect(await says(w)).toEqual({ hours: 48, perDay: 40, stopDays: 12 });

    await w.setMode("shadow", T0 + 3 * HOUR);
    await w.setMode("test", T0 + 3 * HOUR);
    expect(await says(w)).toBeUndefined();
    await w.setMode("live", T0 + 3 * HOUR);
    await w.turnProduct("paused");
    expect(await says(w)).toBeUndefined();
    await w.turnProduct("active");
    // Where this copy doesn't look for them, it says so.
    process.env.LIFECYCLE_GO_LIVE_SWEEP = "false";
    expect(await says(w)).toEqual({ hours: null, perDay: 40, stopDays: 12 });
    process.env.LIFECYCLE_GO_LIVE_SWEEP = "true";
    process.env.LIFECYCLE_MODE_CEILING = "test";
    expect(await says(w)).toBeUndefined();

    process.env.LIFECYCLE_MODE_CEILING = "live";
    const long = await running({ trigger: { event: "user.signed_up", maxEventAgeHours: 720 } });
    await long.turn("paused", T0 + 2 * HOUR);
    expect((await says(long))?.hours).toBe(12 * 24);
    const other = await running({ trigger: { event: "report.exported", maxEventAgeHours: 72 } });
    await other.turn("paused", T0 + 2 * HOUR);
    expect(await says(other)).toBeUndefined();
  });
});

describe("the person on a go-live enrolment (ONTOLOGY_PERSON_IDS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reads the connection once per journey swept, and writes the person on every enrolment", async () => {
    const w = await setup("test");
    const more = [signUp(w.db, "second", T0 + 60_000), signUp(w.db, "third", T0 + 120_000)];
    expect((await w.setMode("live", T0 + 2 * HOUR)).ok).toBe(true);
    const connection = await w.repo.productConnections.getById(w.journey.connectionId);
    const before = w.db.collectionCalls("product_connections");
    expect(await w.sweep(T0 + 3 * HOUR)).toEqual({ journeys: 1, enrolled: 3 });
    expect(w.db.collectionCalls("product_connections")).toBe(before + 1);
    for (const u of [w.recent, ...more]) {
      const e = await w.repo.lifecycleEnrolments.getById(enrolmentDocId(w.journey.id, u.id));
      expect(e?.personId).toBe(personIdForProductUser(system.tenantId, u, connection));
    }
  });

  it("writes no person while the switch is off", async () => {
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const w = await setup("test");
    expect((await w.setMode("live", T0 + 2 * HOUR)).ok).toBe(true);
    expect(await w.sweep(T0 + 3 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect(await w.repo.lifecycleEnrolments.getById(enrolmentDocId(w.journey.id, w.recent.id))).not.toHaveProperty("personId");
  });
});
