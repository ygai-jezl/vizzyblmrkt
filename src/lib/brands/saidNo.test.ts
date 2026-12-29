import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { __resetConnectionCaches } from "@/lib/connect/connectionAuth";
import { createConnection } from "@/lib/connect/keys";
import { handlePatchUser } from "@/lib/connect/v2/http";
import { runLifecycleTick } from "@/lib/lifecycle/runner";
import { setLifecycleJourneyStatus } from "@/lib/lifecycle/service";
import { ctx, publishOnboarding, seedWorld, sendStub, STEPS, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { setBrandStopped } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Tenant } from "@/lib/types/tenant";
import { startBrand } from "./stop";

/**
 * Somebody says no to email in the brand's own app while the brand is stopped (Work task 81), from
 * the app's call to the journey's next email. Made up brand and people; nothing is sent.
 */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const HOUR = 3_600_000;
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

/** What Alex is sent in the ten days after the brand is started again and its journey turned on, having said `no` in the app meanwhile. */
async function emailsAfter(no: Record<string, unknown> | null): Promise<number> {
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
  const app = async (body: unknown) =>
    (await handlePatchUser(new Request("https://yougrow.test/api/v2/users/alex", { method: "PATCH", headers: { "content-type": "application/json", authorization }, body: JSON.stringify(body) }), "alex", { db, nowMs: () => now })).status;
  const mail = sendStub();
  const tick = () =>
    runLifecycleTick({ db, now: () => now, listTenants: async () => [{ ...(db.raw("tenants", TENANT_ID) as object), id: TENANT_ID } as Tenant], send: mail.send }, { product: true, waitlist: true });

  expect(await app({ email: "alex@customer.test", firstName: "Alex", signedUpAt: new Date(T0).toISOString(), consent: "consent" })).toBe(200);
  for (let h = 1; h <= 3; h += 1) {
    goTo(T0 + h * HOUR);
    await tick();
  }
  const before = mail.sent.length;
  goTo(T0 + 4 * HOUR);
  await setBrandStopped(TENANT_ID, { stopped: true, actor: "script:sam" });
  goTo(T0 + 5 * HOUR);
  if (no) expect(await app(no)).toBe(403);
  goTo(T0 + 2 * DAY);
  expect(await startBrand(TENANT_ID, { actor: "script:sam" })).toMatchObject({ ok: true, held: { journeys: 1 } });
  expect((await setLifecycleJourneyStatus(ctx, journey.id, "active", { db, nowMs: now })).ok).toBe(true);
  // Each time the journey is due for Alex: the hour and minute are Alex's own, so a fixed step would miss them.
  for (;;) {
    const due = db.dump("lifecycle_enrolments")[0]?.nextRunAt;
    if (typeof due !== "string" || Date.parse(due) > T0 + 12 * DAY) break;
    goTo(Math.max(now + 60_000, Date.parse(due)));
    await tick();
  }
  return mail.sent.length - before;
}

it("isn't emailed once it is started again", async () => {
  expect(await emailsAfter(null)).toBeGreaterThan(0);
  expect(await emailsAfter({ subscribed: false })).toBe(0);
  expect(await emailsAfter({ excluded: { reason: "asked us not to" } })).toBe(0);
});
