import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";

// The board's Quiet after (INVESTOR_QUIET_LEARNING_ENABLED): who may set it, and to what.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const { POST, PUT } = await import("./route");
// Loaded here, as a save loads it to clear Review's count, and the first load is slow.
await import("@/lib/review/summary");
const { keepQuietAnswer } = await import("@/lib/loops/picks/keep");

const admin = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" } as const;
const ON = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "RAISE_PIPELINE_ENABLED", "PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "INVESTOR_QUIET_LEARNING_ENABLED"];
const put = (body: unknown, headers: Record<string, string> = {}) =>
  PUT(new Request("http://localhost/api/admin/raise/pipeline/quiet-after", { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

let db: FakeFirestore;
const saved = () => db.raw("tenants", "ten_a")!.ruleNumbers;
beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  for (const k of ON) vi.stubEnv(k, "true");
  session.getAdminContext.mockReset();
  session.getAdminContext.mockResolvedValue(admin);
  db.seed("tenants", "ten_a", { tenantName: "Example", rootDomain: "example.com", status: "active", region: "us", allowedOrigins: ["https://example.com"], billingTier: "mvp_free", ownerId: "u_owner", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" });
});
afterEach(() => vi.unstubAllEnvs());

describe("PUT /api/admin/raise/pipeline/quiet-after", () => {
  it.each(["RAISE_PIPELINE_ENABLED", "INVESTOR_QUIET_LEARNING_ENABLED", "PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED"])("doesn't exist with %s off", async (k) => {
    vi.stubEnv(k, "false");
    expect((await put({ from: 14, to: 21 })).status).toBe(404);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(saved()).toBeUndefined();
  });

  it("blocks another site, and needs a session and an admin", async () => {
    expect((await put({ from: 14, to: 21 }, { origin: "https://elsewhere.test" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await put({ from: 14, to: 21 })).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect((await put({ from: 14, to: 21 })).status).toBe(403);
    expect(saved()).toBeUndefined();
  });

  it.each([null, {}, { from: 14 }, { from: 14, to: 15 }, { from: 14, to: "21" }, { from: 14, to: 14 }, { from: 14, to: 21, tenantId: "ten_b" }])("refuses %j", async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(saved()).toBeUndefined();
  });

  it("saves it for the signed in brand, and says when it couldn't", async () => {
    const r = await put({ from: 14, to: 21 });
    expect([r.status, await r.json()]).toEqual([200, { ok: true, quietAfterDays: 21, cleared: 0 }]);
    expect(saved()).toEqual({ quietAfterDays: 21 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    store.db = failingFirestore(db, { collections: ["tenants"] });
    const failed = await put({ from: 21, to: 30 });
    expect([failed.status, await failed.json()]).toEqual([503, { error: "not_saved", message: "Couldn't save that. Try again." }]);
    expect(saved()).toEqual({ quietAfterDays: 21 });
    vi.restoreAllMocks();
  });
});

describe("POST /api/admin/raise/pipeline/quiet-after", () => {
  const post = (body: unknown) => POST(new Request("http://localhost/api/admin/raise/pipeline/quiet-after", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

  it("keeps the number as it is, for an admin and the offer there is", async () => {
    vi.stubEnv("RAISE_FOLLOWUPS_ENABLED", "true");
    expect((await post({ from: 14, to: 21 })).status).toBe(409);
    for (let i = 0; i < 10; i++) await keepQuietAnswer(admin, { days: 15, pick: "dismissed" }, { db });
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect((await post({ from: 14, to: 21 })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post({ from: 14, to: 21 })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await post({ from: 14 })).status).toBe(400);
    expect((await post({ from: 14, to: 21 })).status).toBe(200);
    expect(saved()).toBeUndefined();
    expect((await post({ from: 14, to: 21 })).status).toBe(409);
  });
});
