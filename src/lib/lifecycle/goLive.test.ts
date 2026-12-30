import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { DeliveryMode, LifecycleSettings } from "@/lib/types/lifecycle";
import { personIdForProductUser } from "@/lib/ontology/personRef";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import { counterDocId, enrolmentDocId, enrolOnEvents, enrolOnSignup, enrolUser } from "./enrol";
import { patchConnection } from "@/lib/connect/adminApi";
import { getJourneyDetail } from "./adminApi";
import { sweepGoLive, type OnResume } from "./goLive";
import { publishLifecycleJourney, saveLifecycleDraft, setLifecycleJourneyStatus, updateLifecycleDelivery } from "./service";
import { CONNECTION_ID, T0, TENANT_ID, ctx, publishOnboarding, seedUser, seedWorld, system } from "./testing/fixtures";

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

    // A sweep cut short resumes where it stopped: only people seen at or before the cursor. This one began in an earlier version.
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

  it.each([500, 2])("joins it over as many days as it takes, when it takes so many people a day: %s to a page", async (pageSize) => {
    const w = await running(undefined, 3);
    const sweep = (nowMs: number) => w.sweep(nowMs, pageSize);
    await w.turn("paused", T0 + 2 * HOUR);
    const late = [1, 2, 3, 4, 5, 6].map((i) => signUp(w.db, `u${i}`, T0 + 24 * HOUR + i * 60_000));
    const joined = async () => (await Promise.all(late.map(w.enrolled))).map(Number).join("");
    await w.turn("active", T0 + 25 * HOUR);
    expect(await sweep(T0 + 25 * HOUR)).toEqual({ journeys: 1, enrolled: 3 });
    expect([await joined(), (await w.marker())?.status]).toEqual(["000111", "running"]);
    // The rest of that day it looks at nobody.
    const reads = w.db.collectionCalls("product_users");
    expect(await sweep(T0 + 26 * HOUR)).toEqual(NOBODY);
    expect(w.db.collectionCalls("product_users")).toBe(reads);

    // The next day the rest join, and whoever has signed up since: over the line they were left out too.
    const mia = signUp(w.db, "mia", T0 + 47 * HOUR);
    expect(await sweep(T0 + 49 * HOUR)).toEqual({ journeys: 1, enrolled: 3 });
    expect([await joined(), await w.enrolled(mia)]).toEqual(["011111", true]);
    expect(await sweep(T0 + 73 * HOUR)).toEqual({ journeys: 1, enrolled: 1 });
    expect([await joined(), await w.marker()]).toEqual(["111111", expect.objectContaining({ status: "done", cursor: null, enrolled: 7 })]);
    expect(await sweep(T0 + 97 * HOUR)).toEqual(NOBODY);
  });

  /** Their product tells YouGrow about them as they sign up, as it does in production. */
  const signUpNow = async (w: { db: FakeFirestore; repo: ReturnType<typeof forTenant> }, id: string, atMs: number) => {
    const user = seedUser(w.db, id, { signedUpAt: iso(atMs), lastSeenAt: iso(atMs) });
    await enrolOnSignup(system, (await w.repo.productConnections.getById(CONNECTION_ID)) as ProductConnection, [user], { db: w.db, nowMs: atMs });
    return user;
  };
  const everyHour = async (w: { sweep: (nowMs: number) => Promise<unknown> }, from: number, to: number) => {
    for (let t = from; t <= to; t += HOUR) await w.sweep(t);
  };

  it("joins it however many days it takes to get to them: nobody drops out of reach while they wait", async () => {
    const w = await running(undefined, 3);
    await w.turn("paused", T0 + 2 * HOUR);
    const people = [2, 6, 10, 40, 50, 60].map((h) => signUp(w.db, `u${h}`, T0 + h * HOUR));
    const tooLongAgo = signUp(w.db, "too_long_ago", T0 - 3 * HOUR);
    await w.turn("active", T0 + 70 * HOUR);
    await everyHour(w, T0 + 70 * HOUR, T0 + 75 * HOUR);
    expect(await Promise.all(people.map(w.enrolled))).toEqual([false, false, false, true, true, true]);
    await everyHour(w, T0 + 76 * HOUR, T0 + 6 * DAY);
    expect(await Promise.all(people.map(w.enrolled))).toEqual(Array(6).fill(true));
    expect([await w.enrolled(tooLongAgo), (await w.marker())?.status]).toEqual([false, "done"]);
  });

  it("the look reaches as far back as when it was turned on, even where that day is full already", async () => {
    const w = await running(undefined, 1);
    await w.turn("paused", T0 + 26 * HOUR);
    const mia = signUp(w.db, "mia", T0 + 27 * HOUR);
    const today = counterDocId(w.journey.id, T0 + 98 * HOUR);
    await w.repo.lifecycleCounters.upsert(today, () => ({ journeyId: w.journey.id, day: today.split("_").pop()!, sends: 0, enrolments: 1, ttlAt: new Date(T0 + 30 * DAY) }), () => ({ enrolments: 1 }));
    await w.turn("active", T0 + 98 * HOUR);
    expect(await w.sweep(T0 + 98 * HOUR)).toEqual(NOBODY);
    expect(await w.enrolled(mia)).toBe(false);
    await everyHour(w, T0 + 99 * HOUR, T0 + 5 * DAY);
    expect(await w.enrolled(mia)).toBe(true);
  });

  it.each([
    ["not seen since", false],
    ["still using the product", true],
  ])("is left out once they have waited past the last day they'd have in it: %s", async (_who, isSeen) => {
    const w = await running({ trigger: { event: "user.signed_up", maxEventAgeHours: 720 } }, 1);
    await w.turn("paused", T0 + 2 * HOUR);
    const people = [0, 1, 2].map((i) => signUp(w.db, `u${i}`, T0 + 3 * HOUR + i * HOUR));
    await w.turn("active", T0 + 11 * DAY);
    await everyHour(w, T0 + 11 * DAY, T0 + 12 * DAY);
    if (isSeen) await w.repo.productUsers.update(people[0]!.id, { lastSeenAt: iso(T0 + 12 * DAY) });
    await everyHour(w, T0 + 12 * DAY + HOUR, T0 + 15 * DAY);
    // A day each, the latest first: the third would have joined on day 13, and left at once.
    expect(await Promise.all(people.map(w.enrolled))).toEqual([false, true, true]);
    expect((await w.marker())?.status).toBe("done");
  });

  it("somebody who signs up on a full day joins the next, with nothing sent again, and one the look filled is no different", async () => {
    const w = await running(undefined, 2);
    const day = async (from: number, names: string[]) => {
      const people = [];
      for (const [i, name] of names.entries()) people.push(await signUpNow(w, name, from + i * HOUR));
      return Promise.all(people.map(w.enrolled));
    };
    expect((await w.marker())?.status).toBe("done");
    expect(await day(T0 + 25 * HOUR, ["ann", "ben", "cat", "dan", "eve"])).toEqual([true, true, false, false, false]);
    expect(await w.marker()).toMatchObject({ status: "running", cursor: null, from: iso(T0 + 27 * HOUR - 72 * HOUR) });
    await everyHour(w, T0 + 30 * HOUR, T0 + 50 * HOUR);
    // Its look has the first two places of the next day, so whoever signs up then waits in turn.
    expect(await day(T0 + 50 * HOUR, ["fay"])).toEqual([false]);
    await everyHour(w, T0 + 51 * HOUR, T0 + 6 * DAY);
    const all = w.db.dump("lifecycle_enrolments").map((e) => e.externalUserId).sort();
    expect(all).toEqual(["ann", "ben", "cat", "dan", "eve", "fay", "recent"]);
    expect((await w.marker())?.status).toBe("done");
  });

  it("somebody who signs up just as a look's last people fill the day joins the next", async () => {
    const w = await running(undefined, 2);
    await w.turn("paused", T0 + 2 * HOUR);
    signUp(w.db, "ann", T0 + 24 * HOUR);
    signUp(w.db, "ben", T0 + 25 * HOUR);
    await w.turn("active", T0 + 26 * HOUR);
    let mia: Awaited<ReturnType<typeof signUpNow>> | null = null;
    const oncePlacesAreGone = async () => {
      const today = await w.repo.lifecycleCounters.getById(counterDocId(w.journey.id, T0 + 26 * HOUR));
      if (today?.enrolments !== 2) return void (w.db.onBeforeCommit = oncePlacesAreGone);
      mia = await signUpNow(w, "mia", T0 + 26 * HOUR);
    };
    w.db.onBeforeCommit = oncePlacesAreGone;
    expect(await w.sweep(T0 + 26 * HOUR)).toEqual({ journeys: 1, enrolled: 2 });
    expect(await w.enrolled(mia!)).toBe(false);
    await everyHour(w, T0 + 27 * HOUR, T0 + 3 * DAY);
    expect([await w.enrolled(mia!), (await w.marker())?.status]).toEqual([true, "done"]);
  });

  it("nobody goes in where Pause is pressed just as a look begins", async () => {
    const w = await running();
    await w.turn("paused", T0 + 2 * HOUR);
    const mia = signUp(w.db, "mia", T0 + 3 * HOUR);
    await w.turn("active", T0 + 4 * HOUR);
    w.db.onBeforeCommit = () => w.turn("paused", T0 + 4 * HOUR);
    expect(await w.sweep(T0 + 4 * HOUR)).toEqual(NOBODY);
    expect([await w.enrolled(mia), await w.marker()]).toEqual([false, null]);
  });

  it("a full day turns nobody else's look on: not a journey for something else, nor for somebody put in by hand, nor where this copy doesn't look", async () => {
    const other = await running({ trigger: { event: "report.exported", maxEventAgeHours: 72 } }, 1);
    const exported = async (id: string) => {
      const user = seedUser(other.db, id, { signedUpAt: iso(T0) });
      return enrolUser(system, { journey: (await other.repo.lifecycleJourneys.getById(other.journey.id))!, version: other.version, user, source: "trigger", anchorAt: iso(T0) }, { db: other.db, nowMs: T0 + 2 * HOUR });
    };
    expect([(await exported("ann")).outcome, (await exported("ben")).outcome]).toEqual(["enrolled", "skipped"]);
    expect((await other.marker())?.status).toBe("done");

    const w = await running(undefined, 2);
    const ann = await signUpNow(w, "ann", T0 + 2 * HOUR);
    const byHand = { journey: (await w.repo.lifecycleJourneys.getById(w.journey.id))!, version: w.version, user: signUp(w.db, "cat"), source: "manual" as const, anchorAt: iso(T0) };
    expect(await enrolUser(system, byHand, { db: w.db, nowMs: T0 + 3 * HOUR })).toEqual({ outcome: "skipped", reason: "enrolment_cap" });
    expect((await w.marker())?.status).toBe("done");

    process.env.LIFECYCLE_GO_LIVE_SWEEP = "false";
    const people = [ann, await signUpNow(w, "ben", T0 + 3 * HOUR)];
    expect(await Promise.all(people.map(w.enrolled))).toEqual([true, false]);
    expect((await w.marker())?.status).toBe("done");
  });

  it("one paused and turned on again while a look is under way is looked at again from the top", async () => {
    const w = await running();
    await w.turn("paused", T0 + 2 * HOUR);
    for (let i = 0; i < 6; i += 1) signUp(w.db, `u${i}`, T0 + 3 * HOUR + i * 60_000);
    await w.turn("active", T0 + 4 * HOUR);
    // Somebody presses both between its first page and its second, and mia signs up in between.
    let isPressed = false;
    const press = async () => {
      if (!(await w.marker())?.cursor) return void (w.db.onBeforeCommit = press);
      isPressed = true;
      await w.turn("paused", T0 + 5 * HOUR);
      signUp(w.db, "mia", T0 + 5 * HOUR);
      await w.turn("active", T0 + 5 * HOUR + 60_000);
    };
    w.db.onBeforeCommit = press;
    // It stops with the page it was on: the next look has the rest.
    expect(await w.sweep(T0 + 4 * HOUR, 2)).toEqual({ journeys: 1, enrolled: 3 });
    expect([isPressed, await w.marker()]).toEqual([true, null]);
    await w.sweep(T0 + 6 * HOUR);
    expect(w.db.dump("lifecycle_enrolments").map((e) => e.externalUserId)).toContain("mia");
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

  it("its page says what resuming it does, while it is paused and live", async () => {
    const says = async (w: Awaited<ReturnType<typeof running>>) => ((await getJourneyDetail(ctx, w.journey.id, w.db)).body as { resume?: OnResume }).resume;
    const w = await running({ trigger: { event: "user.signed_up", maxEventAgeHours: 48 } }, 40);
    expect(await says(w)).toBeUndefined();
    await w.turn("paused", T0 + 2 * HOUR);
    expect(await says(w)).toEqual({ start: "signup", hours: 48, perDay: 40 });

    await w.setMode("shadow", T0 + 3 * HOUR);
    await w.setMode("test", T0 + 3 * HOUR);
    expect(await says(w)).toBeUndefined();
    await w.setMode("live", T0 + 3 * HOUR);
    await w.turnProduct("paused");
    expect(await says(w)).toBeUndefined();
    await w.turnProduct("active");
    // Where this copy doesn't look for them, it says so.
    process.env.LIFECYCLE_GO_LIVE_SWEEP = "false";
    expect(await says(w)).toEqual({ start: "signup", hours: null, perDay: 40 });
    process.env.LIFECYCLE_GO_LIVE_SWEEP = "true";
    process.env.LIFECYCLE_MODE_CEILING = "test";
    expect(await says(w)).toBeUndefined();

    process.env.LIFECYCLE_MODE_CEILING = "live";
    const long = await running({ trigger: { event: "user.signed_up", maxEventAgeHours: 720 } });
    await long.turn("paused", T0 + 2 * HOUR);
    expect(await says(long)).toMatchObject({ hours: 12 * 24 });
  });
});

describe("somebody does what starts a journey while it is paused", () => {
  it("isn't taken in when it is turned on again, and its page says so", async () => {
    const w = await setup("live", { trigger: { event: "report.exported", maxEventAgeHours: 72 } });
    const turn = (status: "active" | "paused") => setLifecycleJourneyStatus(ctx, w.journey.id, status, { db: w.db, nowMs: T0 });
    const exported = async (user: ProductUser) => {
      const connection = (await w.repo.productConnections.getById(CONNECTION_ID))!;
      await enrolOnEvents(system, connection, [{ user, event: "report.exported", timestamp: iso(T0) }], { db: w.db, nowMs: T0 });
    };
    await turn("paused");
    expect((await getJourneyDetail(ctx, w.journey.id, w.db)).body).toMatchObject({ resume: { start: "event" } satisfies OnResume });
    await exported(w.recent);
    await turn("active");
    await w.sweep(T0 + HOUR);
    expect(await w.enrolled(w.recent)).toBe(false);
    // Whoever does it from now on joins, as before.
    await exported(w.old);
    expect(await w.enrolled(w.old)).toBe(true);
  });
});

describe("a product with two journeys for its new users", () => {
  /** Both live, and neither has looked for anybody yet. */
  async function both() {
    const w = await setup("live");
    const ids = [w.journey.id, (await publishOnboarding(w.db, { mode: "live", testUserIds: [] })).journey.id];
    const joined = (u: { id: string }) => Promise.all(ids.map(async (id) => Boolean(await w.repo.lifecycleEnrolments.getById(enrolmentDocId(id, u.id)))));
    return { ...w, ids, joined };
  }

  it.each([0, 1])("one whose day is full holds up no other: number %i is", async (full) => {
    const w = await both();
    const nowMs = T0 + HOUR;
    w.db.seed("lifecycle_counters", counterDocId(w.ids[full]!, nowMs), { tenantId: TENANT_ID, journeyId: w.ids[full], day: iso(nowMs).slice(0, 10), sends: 0, enrolments: 500, ttlAt: new Date(nowMs + 9 * DAY) });
    await w.sweep(nowMs);
    expect(await w.joined(w.recent)).toEqual([full !== 0, full !== 1]);
  });

  it.each([
    ["have looked already", { status: "done", cursor: null }],
    ["are part way through a look", { status: "running", cursor: iso(T0) }],
  ] as const)("both take in who signed up while it was paused, once it is on again: they %s", async (_how, look) => {
    const w = await both();
    for (const id of w.ids) await w.repo.lifecycleJourneys.update(id, { goLiveSweep: { ...look, enrolled: 0, updatedAt: iso(T0) } });
    await patchConnection(ctx, CONNECTION_ID, { status: "paused" }, w.db);
    const mia = signUp(w.db, "mia", T0 + 2 * HOUR);
    await patchConnection(ctx, CONNECTION_ID, { status: "active" }, w.db);
    await w.sweep(T0 + 3 * HOUR);
    expect(await w.joined(mia)).toEqual([true, true]);
  });

  it("both take in everybody last seen at the same moment, wherever a page ends", async () => {
    const w = await both();
    const people = [signUp(w.db, "first", T0 + 5000), ...["a", "b", "c"].map((id) => signUp(w.db, id, T0 + 1000)), signUp(w.db, "last", T0 - HOUR)];
    await w.sweep(T0 + HOUR, 3);
    expect(await Promise.all(people.map(w.joined))).toEqual(people.map(() => [true, true]));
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
