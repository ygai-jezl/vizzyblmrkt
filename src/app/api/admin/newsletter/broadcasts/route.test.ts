import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sending the brand's newsletter: origin, the switch, sign-in, then only admins send, schedule or cancel.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const api = vi.hoisted(() => ({
  createIssueBroadcast: vi.fn(async () => ({ status: 201, body: { broadcast: { id: "bc_1" } } })),
  sendIssueBroadcast: vi.fn(async () => ({ status: 200, body: { ok: true, status: "sent" } })),
  scheduleIssueBroadcast: vi.fn(async () => ({ status: 200, body: { ok: true, status: "scheduled" } })),
  unscheduleIssueBroadcast: vi.fn(async () => ({ status: 200, body: { ok: true, status: "draft" } })),
}));
vi.mock("@/lib/newsletter/broadcastApi", () => api);

const create = await import("./route");
const send = await import("./[broadcastId]/send/route");
const schedule = await import("./[broadcastId]/schedule/route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const params = { params: Promise.resolve({ broadcastId: "bc_1" }) };
const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/newsletter/broadcasts", { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const calls = [
  () => create.POST(req("POST", { planId: "issue_2026-12-21", subject: "Hi" })),
  () => send.POST(req("POST"), params),
  () => schedule.POST(req("POST", { scheduledAt: "2026-12-24T10:00:00Z" }), params),
  () => schedule.DELETE(req("DELETE"), params),
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("newsletter broadcast routes", () => {
  it("answer 503 with the switch off, 401 signed out, and 403 to a member or another site", async () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    for (const call of calls) expect((await call()).status).toBe(503);
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    for (const call of calls) expect((await call()).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    for (const call of calls) expect((await call()).status).toBe(403);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await send.POST(req("POST", undefined, { origin: "https://evil.example.com" }), params)).status).toBe(403);
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it("pass an admin's request on with the session's brand", async () => {
    expect((await calls[0]!()).status).toBe(201);
    expect(api.createIssueBroadcast).toHaveBeenCalledWith(admin, { planId: "issue_2026-12-21", subject: "Hi" });
    await calls[1]!();
    expect(api.sendIssueBroadcast).toHaveBeenCalledWith(admin, "bc_1");
    await calls[2]!();
    expect(api.scheduleIssueBroadcast).toHaveBeenCalledWith(admin, "bc_1", { scheduledAt: "2026-12-24T10:00:00Z" });
    await calls[3]!();
    expect(api.unscheduleIssueBroadcast).toHaveBeenCalledWith(admin, "bc_1");
  });
});
