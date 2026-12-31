import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enrolSignupInWaitlistJourney } from "@/lib/journey/router";
import { publishLifecycleJourney, saveLifecycleDraft } from "@/lib/lifecycle/service";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { CAMPAIGN_ID, ctx as admin, seedLaunch, seedSignup, system, T0, TENANT_ID, welcomeDraft } from "@/lib/lifecycle/waitlist/testing/fixtures";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// A launch's Email engine panel: where its welcome emails run, and moving them there or back. Made-up people.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const { GET, POST } = await import("./route");

const at = (campaignId: string) => ({ params: Promise.resolve({ campaignId }) });
const read = (campaignId = CAMPAIGN_ID, headers: Record<string, string> = {}) => GET(new Request("http://localhost/x", { headers }), at(campaignId));
const press = (body: unknown, headers: Record<string, string> = {}, campaignId = CAMPAIGN_ID) =>
  POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), at(campaignId));

let db: FakeFirestore;
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_WAITLIST_ENGINE_UI_ENABLED", "true");
  vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
  vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", TENANT_ID);
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
  db = new FakeFirestore();
  store.db = db;
  seedLaunch(db);
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** All that is stored, for "nothing changed". */
const everything = () => JSON.stringify([...db.cols].flatMap(([name, docs]) => (docs.size ? [[name, [...docs]]] : [])));

describe("a launch's email engine", () => {
  it("is moved only by an admin, on their own site, while the panel is on, and members see where it runs", async () => {
    const before = everything();
    const elsewhere = { origin: "https://evil.example.com" };
    expect([(await read(CAMPAIGN_ID, elsewhere)).status, (await press({ action: "switch" }, elsewhere)).status]).toEqual([403, 403]);
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect([(await read()).status, (await press({ action: "switch" })).status]).toEqual([200, 403]);
    session.getAdminContext.mockResolvedValue(null);
    expect([(await read()).status, (await press({ action: "switch" })).status]).toEqual([401, 401]);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_other" });
    vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", "*");
    expect([(await read()).status, (await press({ action: "switch" })).status]).toEqual([404, 404]);
    session.getAdminContext.mockResolvedValue(admin);
    vi.stubEnv("NEXT_PUBLIC_WAITLIST_ENGINE_UI_ENABLED", "false");
    expect([(await read()).status, (await press({ action: "switch" })).status]).toEqual([404, 404]);
    expect(everything()).toBe(before);
  });

  it.each([{}, { action: "delete" }, { action: "switch", existingSignups: "everyone" }, null])("refuses anything else: %j", async (body) => {
    const res = await press(body);
    expect([res.status, await res.json()]).toEqual([400, { error: "invalid_input" }]);
  });

  it("asks about whoever joined while nobody emailed them, and does what it is told", async () => {
    const id = waitlistJourneyId(CAMPAIGN_ID);
    expect((await press({ action: "switch" })).status).toBe(200);
    expect((await saveLifecycleDraft(admin, id, welcomeDraft(), { db, authoredBy: "human" })).ok).toBe(true);
    expect((await publishLifecycleJourney(admin, id, { db })).ok).toBe(true);
    expect((await press({ action: "rollback" })).status).toBe(200);
    vi.setSystemTime(T0 + 3600_000);
    await enrolSignupInWaitlistJourney(system, CAMPAIGN_ID, seedSignup(db, "lin", { createdAt: new Date().toISOString() }), db);

    const asked = await press({ action: "switch" });
    expect([asked.status, await asked.json()]).toEqual([409, { error: "confirm_existing_signups", detail: { existing: 1 } }]);
    const moved = await press({ action: "switch", existingSignups: "include" });
    expect([moved.status, await moved.json()]).toMatchObject([200, { ok: true, engine: "lifecycle", status: { engine: "lifecycle" } }]);
    expect(db.dump("waitlist_enrolments").map((e) => e.signupId)).toEqual(["lin"]);
  });
});
