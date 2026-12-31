import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetConnectionCaches } from "@/lib/connect/connectionAuth";
import { createConnection } from "@/lib/connect/keys";
import { handlePatchUser } from "@/lib/connect/v2/http";
import { runLifecycleTick } from "@/lib/lifecycle/runner";
import { publishLifecycleJourney, saveLifecycleDraft, setLifecycleJourneyStatus } from "@/lib/lifecycle/service";
import { ctx, publishOnboarding, seedWorld, sendStub, STEPS, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { setBrandStopped } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Tenant } from "@/lib/types/tenant";
import { startBrand } from "./stop";

/**
 * What people do in the brand's own app while the brand is stopped (Work task 81), from the app's call
 * to the journey's next email. Made up brand and people; nothing is sent.
 */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const SECOND = 1_000;
const HOUR = 3_600 * SECOND;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const env = { API_V2_ENABLED: "true", LIFECYCLE_ENABLED: "true", LIFECYCLE_MODE_CEILING: "live", EMAIL_LINK_ORIGIN: "https://mk.test", CONNECT_SECRET_ENC_KEY: "unit-test-connect-root-key-rotate-me", ADMIN_BOOTSTRAP_TENANT_ID: "ten_main" };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const signedUp = (who: string, atMs: number) => ({ email: `${who}@customer.test`, firstName: who, signedUpAt: new Date(atMs).toISOString(), consent: "consent" });
const ALEX = signedUp("alex", T0);

/** A brand with an app and a live journey for its new users. */
async function shop() {
  const db = new FakeFirestore();
  store.db = db;
  __resetConnectionCaches();
  __resetRateLimitState();
  seedWorld(db);
  db.seed("tenants", "ten_main", { ...db.raw("tenants", TENANT_ID), tenantName: "Mainstay Tools" });
  let now = T0;
  const goTo = (ms: number) => vi.setSystemTime((now = ms));
  goTo(T0);
  const { connection, secret } = await createConnection(ctx, { name: "Acme", kind: "custom" }, db);
  db.seed("product_connections", connection.id, { ...db.raw("product_connections", connection.id), catalog: { events: [], traits: [], onboardingSteps: STEPS, glossary: [] }, linkDomains: ["example.com"] });
  const { journey } = await publishOnboarding(db, { mode: "live", connectionId: connection.id });
  const authorization = `Basic ${Buffer.from(`${connection.keyId}:${secret}`).toString("base64")}`;
  const mail = sendStub();
  return {
    db,
    mail,
    now: () => now,
    goTo,
    /** The app sends what it knows of somebody. */
    app: async (who: string, body: unknown) =>
      (await handlePatchUser(new Request(`https://yougrow.test/api/v2/users/${who}`, { method: "PATCH", headers: { "content-type": "application/json", authorization }, body: JSON.stringify(body) }), who, { db, nowMs: () => now })).status,
    tick: () =>
      runLifecycleTick({ db, now: () => now, listTenants: async () => [{ ...(db.raw("tenants", TENANT_ID) as object), id: TENANT_ID } as Tenant], send: mail.send }, { product: true, waitlist: true }),
    stop: () => setBrandStopped(TENANT_ID, { stopped: true, actor: "script:sam" }),
    start: async () => expect(await startBrand(TENANT_ID, { actor: "script:sam" })).toMatchObject({ ok: true, held: { journeys: 1 } }),
    turnOn: async () => expect((await setLifecycleJourneyStatus(ctx, journey.id, "active", { db, nowMs: now })).ok).toBe(true),
    /** "Ignore events older than (hours)" on its Settings tab, published. */
    ignoreOlderThan: async (hours: number) => {
      const { draft } = journey;
      const saved = await saveLifecycleDraft(ctx, journey.id, { ...draft, settings: { ...draft.settings, trigger: { ...draft.settings.trigger, maxEventAgeHours: hours } } }, { db, nowMs: now });
      expect([saved.ok, (await publishLifecycleJourney(ctx, journey.id, { db, nowMs: now })).ok]).toEqual([true, true]);
    },
    /** How many times somebody is in the journey. */
    timesIn: (who: string) => db.dump("lifecycle_enrolments").filter((e) => e.externalUserId === who).length,
  };
}

describe("somebody who says no to email", () => {
  /** What Alex is sent in the ten days after the brand is started again and its journey turned on, having said `no` in the app meanwhile. */
  async function emailsAfter(no: Record<string, unknown> | null): Promise<number> {
    const w = await shop();
    expect(await w.app("alex", ALEX)).toBe(200);
    for (let h = 1; h <= 3; h += 1) {
      w.goTo(T0 + h * HOUR);
      await w.tick();
    }
    const before = w.mail.sent.length;
    w.goTo(T0 + 4 * HOUR);
    await w.stop();
    w.goTo(T0 + 5 * HOUR);
    if (no) expect(await w.app("alex", no)).toBe(403);
    w.goTo(T0 + 2 * DAY);
    await w.start();
    await w.turnOn();
    // Each time the journey is due for Alex: the hour and minute are Alex's own, so a fixed step would miss them.
    for (;;) {
      const due = w.db.dump("lifecycle_enrolments")[0]?.nextRunAt;
      if (typeof due !== "string" || Date.parse(due) > T0 + 12 * DAY) break;
      w.goTo(Math.max(w.now() + 60 * SECOND, Date.parse(due)));
      await w.tick();
    }
    return w.mail.sent.length - before;
  }

  it("isn't emailed once it is started again", async () => {
    expect(await emailsAfter(null)).toBeGreaterThan(0);
    expect(await emailsAfter({ subscribed: false })).toBe(0);
    expect(await emailsAfter({ excluded: { reason: "asked us not to" } })).toBe(0);
  });
});

describe.each([true, false])("somebody who signs up, where going live looks for new users by itself: %s", (looks) => {
  it("is taken in once the app has done what we ask, and nobody is taken in twice", async () => {
    vi.stubEnv("LIFECYCLE_GO_LIVE_SWEEP", String(looks));
    const w = await shop();
    const bea = signedUp("bea", T0 + 5 * HOUR);
    const cal = signedUp("cal", T0 + 5 * HOUR);
    const sendsEveryone = async () => [await w.app("alex", ALEX), await w.app("bea", bea), await w.app("cal", cal)];
    expect(await w.app("alex", ALEX)).toBe(200);
    await w.tick();
    expect(w.timesIn("alex")).toBe(1);

    w.goTo(T0 + 4 * HOUR);
    await w.stop();
    w.goTo(T0 + 5 * HOUR);
    expect(await w.app("bea", bea)).toBe(403);
    w.goTo(T0 + DAY - 10 * SECOND);
    expect(await w.app("cal", cal)).toBe(403);
    w.goTo(T0 + DAY);
    await w.start();
    // The app is let in within the minute it is asked to wait, and not at once.
    w.goTo(T0 + DAY + 5 * SECOND);
    expect(await sendsEveryone()).toEqual([403, 403, 403]);
    w.goTo(T0 + DAY + 60 * SECOND);
    expect(await sendsEveryone()).toEqual([200, 200, 200]);
    await w.tick();
    expect([w.timesIn("bea"), w.timesIn("cal")]).toEqual([0, 0]);

    await w.turnOn();
    await w.tick();
    expect([w.timesIn("bea"), w.timesIn("cal")]).toEqual(looks ? [1, 1] : [0, 0]);
    expect(await sendsEveryone()).toEqual([200, 200, 200]);
    await w.tick();
    expect([w.timesIn("alex"), w.timesIn("bea"), w.timesIn("cal")]).toEqual([1, 1, 1]);
  });

  it.each([
    ["not when it is longer ago than the journey's settings say", null, [0, 1]],
    ["also then, once those are raised and published", 720, [1, 1]],
  ])("in a stop of ten days, is taken in: %s", async (_how, hours, taken) => {
    vi.stubEnv("LIFECYCLE_GO_LIVE_SWEEP", String(looks));
    const w = await shop();
    const [bea, cal] = [signedUp("bea", T0 + DAY), signedUp("cal", T0 + 9 * DAY)];
    const sendsEveryone = async () => [await w.app("bea", bea), await w.app("cal", cal)];
    w.goTo(T0 + HOUR);
    await w.stop();
    w.goTo(T0 + 10 * DAY);
    await w.start();
    w.goTo(w.now() + 60 * SECOND);
    expect(await sendsEveryone()).toEqual([200, 200]);
    if (hours) await w.ignoreOlderThan(hours);
    await w.turnOn();
    await w.tick();
    expect(await sendsEveryone()).toEqual([200, 200]);
    await w.tick();
    expect([w.timesIn("bea"), w.timesIn("cal")]).toEqual(taken);
  });
});
