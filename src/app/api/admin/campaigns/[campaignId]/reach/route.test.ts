import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Before a broadcast (CONSENT_CHECK_ENABLED): who of the launch's confirmed people gets it, from the
// consent record. Counts only. Made-up people.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const { GET } = await import("./route");

const member = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u_member", role: "member" } as const;
const SWITCHES = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_CHECK_ENABLED"];
const get = (campaignId: string, headers: Record<string, string> = {}) => GET(new Request("http://localhost/x", { headers }), { params: Promise.resolve({ campaignId }) });

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Beta" });
  db.seed("signups", "s1", { tenantId: "ten_A", campaignId: "camp1", email: "ann@example.com", status: "verified_active", createdAt: "2026-09-01T00:00:00.000Z" });
  for (const s of SWITCHES) vi.stubEnv(s, "true");
  session.getAdminContext.mockResolvedValue(member);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET a launch's reach before a broadcast", () => {
  it("needs the same origin, the switch and a session; members read it", async () => {
    expect((await get("camp1", { origin: "https://evil.example.com" })).status).toBe(403);
    vi.stubEnv("CONSENT_CHECK_ENABLED", "false");
    const off = await get("camp1");
    expect(off.status).toBe(503);
    expect(await off.json()).toEqual({ error: "consent_check_disabled" });
    vi.stubEnv("CONSENT_CHECK_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    expect((await get("camp1")).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    const res = await get("camp1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reach: { get: 0, total: 1, atLeast: false, reasons: [{ why: "never_agreed", n: 1 }] } });
  });

  it("answers 404 for another brand's launch, and never names a person", async () => {
    session.getAdminContext.mockResolvedValue({ ...member, tenantId: "ten_B" });
    expect((await get("camp1")).status).toBe(404);
    session.getAdminContext.mockResolvedValue(member);
    expect(JSON.stringify(await (await get("camp1")).json())).not.toContain("@");
  });
});
