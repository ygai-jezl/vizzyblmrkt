import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { reasonsOn } from "@/lib/raise/said/testing/env";

// Save the intro draft as the admin types (RAISE_INTRO_KEEP_ENABLED): the switch, the origin,
// sign-in, then admin; the brand always comes from the session, never the body.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const kept = vi.hoisted(() => ({ saveDraftRequest: vi.fn() }));
vi.mock("@/lib/raise/said/kept", () => kept);

const { PUT } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const BODY = { personId: "ct_" + "a".repeat(40), channel: "linkedin", subject: "", body: "Hi [name], I build Acme.", privacyLine: null };
const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/raise/said/intro/draft", { method: "PUT", headers: { "content-type": "application/json", host: "localhost", ...headers }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  reasonsOn(["RAISE_INTRO_KEEP_ENABLED"]);
  session.getAdminContext.mockResolvedValue(admin);
  kept.saveDraftRequest.mockResolvedValue({ status: 200, body: { ok: true, at: "2026-12-14T21:30:00.000Z" } });
});
afterEach(() => vi.unstubAllEnvs());

describe("PUT /api/admin/raise/said/intro/draft", () => {
  it("is not there with What investors said off", async () => {
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    expect((await PUT(req(BODY))).status).toBe(404);
    expect(kept.saveDraftRequest).not.toHaveBeenCalled();
  });

  it("refuses another site, someone signed out and a member", async () => {
    expect((await PUT(req(BODY, { origin: "https://evil.test" }))).status).toBe(403);
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await PUT(req(BODY))).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce(member);
    expect((await PUT(req(BODY))).status).toBe(403);
    expect(kept.saveDraftRequest).not.toHaveBeenCalled();
  });

  it("saves for the admin's own brand, never one the body names", async () => {
    const res = await PUT(req({ ...BODY, tenantId: "ten_B" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, at: "2026-12-14T21:30:00.000Z" });
    expect(kept.saveDraftRequest).toHaveBeenCalledWith(admin, { ...BODY, tenantId: "ten_B" });
  });
});

describe("saveDraftRequest behind the route", () => {
  it("refuses a body that names a brand, with the real module", async () => {
    const real = await vi.importActual<typeof import("@/lib/raise/said/kept")>("@/lib/raise/said/kept");
    const r = await real.saveDraftRequest(admin as never, { ...BODY, tenantId: "ten_B" }, { db: new FakeFirestore() });
    expect(r.status).toBe(400);
  });
});
