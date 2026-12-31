import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailMessage, EmailResult } from "@/lib/email";
import { forTenant } from "@/lib/tenant";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";

const store = vi.hoisted(() => ({ db: null as unknown, sent: [] as string[] }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendEmail: async (m: EmailMessage): Promise<EmailResult> => (store.sent.push(`${m.to} ${m.subject}`), { sent: true, provider: "mandrill", id: "m" }),
}));

import { holdBackOverdue } from "@/lib/brands/startAgain";
import { OWED_JOB_TYPES, processEmailJobs } from "@/lib/email/delivery";
import { switchEngine } from "@/lib/lifecycle/waitlist/engineSwitch";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { CAMPAIGN_ID, ctx, seedLaunch, seedSignup, system, T0, TENANT_ID } from "@/lib/lifecycle/waitlist/testing/fixtures";
import { runWaitlistTick } from "@/lib/lifecycle/waitlist/tick";
import type { JourneyGraph } from "@/lib/types/journey";
import { enrolSignupInWaitlistJourney } from "./router";
import { setJourneyState } from "./service";

/**
 * Nobody waits for good in welcome emails that say they are on (Work task 81). Turning them on lets go of
 * everyone who waits, but a run of the worker that is under way goes on holding people, and a press that
 * fails half way leaves some of them. Starting a stopped brand again holds everyone in it at once.
 */

const H = 3600_000;
const DAY = 24 * H;
const PEOPLE = 12;

const at = { x: 0, y: 0 };
const GRAPH = {
  nodes: [
    { id: "trigger", type: "trigger", position: at, data: {} },
    { id: "welcome", type: "email", position: at, data: { subject: "Welcome", body: "Hi {{first_name}}" } },
    { id: "wait", type: "wait", position: at, data: { waitHours: 24 } },
    { id: "second", type: "email", position: at, data: { subject: "Second", body: "More" } },
  ],
  edges: [
    { id: "a", source: "trigger", target: "welcome", sourceHandle: null },
    { id: "b", source: "welcome", target: "wait", sourceHandle: null },
    { id: "c", source: "wait", target: "second", sourceHandle: null },
  ],
} as unknown as JourneyGraph;

beforeEach(() => {
  vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
  vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", TENANT_ID);
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://mk.test");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  store.sent.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Where the launch's people are part way: on the original engine or the newer one, and which one new sign-ups get. */
const LAUNCHES = [
  ["on the original engine", { people: "original", now: "original" }],
  ["moved, with people finishing on the original engine", { people: "original", now: "newer" }],
  ["moved to the newer engine", { people: "newer", now: "newer" }],
  ["switched back, with people finishing on the newer engine", { people: "newer", now: "original" }],
] as const;
type Launch = (typeof LAUNCHES)[number][1];

/** Twelve people have had the first of two emails, and the brand has been stopped and started again: all of them wait. */
async function world({ people, now }: Launch) {
  const db = new FakeFirestore();
  store.db = db;
  seedLaunch(db);
  const then = new Date(T0 - 2 * DAY).toISOString();
  db.seed("journeys", `journey_${CAMPAIGN_ID}`, { tenantId: TENANT_ID, campaignId: CAMPAIGN_ID, status: "active", graph: GRAPH, createdAt: then, updatedAt: then });
  const newerRun = (deadlineAt = Date.now() + 90_000, on: FirestoreLike = db) =>
    runWaitlistTick(system, { db: on, now: () => Date.now(), send: async (m) => (store.sent.push(`${m.to} ${m.subject}`), { sent: true, provider: "mandrill", id: "lc" }) }, deadlineAt);
  const originalRun = (deadlineAt = Date.now() + 90_000, on: FirestoreLike = db) => processEmailJobs(system, 100, on, { deadlineAt });
  const run = async () => void (await originalRun(), await newerRun());

  if (people === "newer") await switchEngine(ctx, CAMPAIGN_ID, "switch", { db, nowMs: T0 });
  const ids = Array.from({ length: PEOPLE }, (_, i) => `p${String(i).padStart(2, "0")}`);
  for (const id of ids) await enrolSignupInWaitlistJourney(system, CAMPAIGN_ID, seedSignup(db, id), db);
  await run();
  if (people !== now) await switchEngine(ctx, CAMPAIGN_ID, people === "newer" ? "rollback" : "switch", { db, nowMs: T0 + H });
  vi.setSystemTime(T0 + 2 * H);
  await holdBackOverdue(system); // What Start again does before the brand opens.
  vi.setSystemTime(T0 + 30 * H); // Everyone's second email has come due.

  const held = () => db.dump("email_jobs").filter((j) => j.status === "held").length + db.dump("waitlist_enrolments").filter((e) => e.heldReason).length;
  const days = async (n: number) => {
    for (let i = 0; i < n * 12; i += 1) {
      vi.setSystemTime(Date.now() + 2 * H);
      await run();
    }
  };
  const press = () => setJourneyState(ctx, CAMPAIGN_ID, "activate", db);
  /** The press that fails as it lets the second person go. */
  const failedPress = async () => {
    const before = held();
    let freed = 0;
    db.writeFails = () => held() < before && (freed += 1) === 1;
    await expect(press()).rejects.toThrow("turned down");
    db.writeFails = undefined;
  };
  return { db, run, newerRun, originalRun, days, press, failedPress, held, journeys: () => ({ original: db.raw("journeys", `journey_${CAMPAIGN_ID}`)!.status, newer: db.raw("lifecycle_journeys", waitlistJourneyId(CAMPAIGN_ID))?.status }) };
}

const second = () => store.sent.filter((s) => s.endsWith(" Second")).sort();
/** Everyone's second email, once each. */
const EVERYONE = Array.from({ length: PEOPLE }, (_, i) => `p${String(i).padStart(2, "0")}@example.test Second`);

describe.each(LAUNCHES)("a launch %s", (_name, launch) => {
  it("lets everyone go when its emails are turned on", async () => {
    const w = await world(launch);
    await w.run();
    expect([w.held(), second()]).toEqual([PEOPLE, []]);
    await w.press();
    await w.days(2);
    expect([w.held(), second()]).toEqual([0, EVERYONE]);
    // Nobody was left behind, so no run says that it found somebody.
    expect(vi.mocked(console.warn).mock.calls.filter(([said]) => String(said).includes("people were still"))).toEqual([]);
  });

  it.each([
    ["and nobody presses again", false],
    ["and they press again, as the page asks", true],
  ])("lets everyone go though the press failed part way, %s", async (_how, again) => {
    const w = await world(launch);
    await w.run();
    await w.failedPress();
    // What the page says: on. The button is gone after a reload.
    expect(Object.values(w.journeys())).toContain("active");
    expect(w.held()).toBeGreaterThan(0);
    if (again) await expect(w.press()).resolves.toMatchObject({ ok: true, status: "active" });
    await w.days(2);
    if (!again && launch.people === "newer" && launch.now === "original") {
      // The original half never came on, so the launch still says its emails are off. Those on the newer one go on.
      expect(w.journeys()).toEqual({ original: "paused", newer: "active" });
    }
    expect([w.held(), second()]).toEqual([0, EVERYONE]);
  });

  it.each([1, 5, 20])("lets everyone go when they are turned on during a run of the worker, at its write number %i", async (nth) => {
    const w = await world(launch);
    let writes = 0;
    let pressed: ReturnType<typeof w.press> | undefined;
    w.db.writeFails = () => {
      writes += 1;
      if (writes === nth) pressed = w.press();
      return false;
    };
    await w.run();
    w.db.writeFails = undefined;
    // The original engine's people are held as the brand starts, so its run has nothing to write.
    await (pressed ?? w.press());
    await w.days(2);
    expect([w.held(), second()]).toEqual([0, EVERYONE]);
  });

  it("keeps everyone waiting while its emails are off, or the launch is archived", async () => {
    const w = await world(launch);
    await w.days(1);
    expect([w.held(), second()]).toEqual([PEOPLE, []]);
    // On, and archived: only somebody's own change to the records does this, and it still sends nothing.
    const repos = forTenant(system, w.db);
    await repos.campaigns.update(CAMPAIGN_ID, { archivedAt: new Date().toISOString() });
    if (launch.people === "original") await repos.journeys.update(`journey_${CAMPAIGN_ID}`, { status: "active" });
    else await repos.lifecycleJourneys.update(waitlistJourneyId(CAMPAIGN_ID), { status: "active" });
    await w.days(1);
    expect([w.held(), second()]).toEqual([PEOPLE, []]);
    await repos.campaigns.update(CAMPAIGN_ID, { archivedAt: null });
    await w.days(2);
    expect([w.held(), second()]).toEqual([0, EVERYONE]);
  });

  it("lets nobody go who has waited over 90 days: they leave", async () => {
    const w = await world(launch);
    await w.run();
    await w.failedPress();
    const left = w.held();
    vi.setSystemTime(Date.now() + 91 * DAY);
    await w.days(2);
    expect([w.held(), second().length]).toEqual([0, PEOPLE - left]);
  });

  it("stops when a run's time is up, and the next one carries on", async () => {
    const w = await world(launch);
    await w.run();
    await w.failedPress();
    expect(w.held()).toBe(PEOPLE - 1);
    // Each person let go takes a second, and the run has three.
    let seen = w.held();
    w.db.writeFails = () => {
      vi.setSystemTime(Date.now() + 1_000 * (seen - w.held()));
      seen = w.held();
      return false;
    };
    await (launch.people === "original" ? w.originalRun : w.newerRun)(Date.now() + 3_000);
    w.db.writeFails = undefined;
    expect(w.held()).toBeGreaterThan(0);
    expect(w.held()).toBeLessThan(PEOPLE - 1);
    await w.run();
    expect(w.held()).toBe(0);
  });

  it("sends what is due though it can't tell who is left, and the next run lets them go", async () => {
    const w = await world(launch);
    await w.run();
    await w.failedPress();
    const left = w.held();
    const noCounts = failingFirestore(w.db, { counts: true });
    await w.originalRun(undefined, noCounts);
    await w.newerRun(undefined, noCounts);
    expect([w.held(), second().length]).toEqual([left, PEOPLE - left]);
    await w.run();
    expect(w.held()).toBe(0);
  });
});

it("a stopped brand's run, which does only what is owed, lets nobody go", async () => {
  const w = await world({ people: "original", now: "original" });
  await w.run();
  await w.failedPress();
  const left = w.held();
  await processEmailJobs(system, 100, w.db, { deadlineAt: Date.now() + 90_000, only: OWED_JOB_TYPES });
  expect([w.held(), second()]).toEqual([left, []]);
});
