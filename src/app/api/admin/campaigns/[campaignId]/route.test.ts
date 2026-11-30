import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Deleting a launch (ADR-0032): its voice chats leave brand search first, and when one can't be
// taken out, nothing is deleted, so the sign-ups still name the chats for the next try. The purge
// itself is src/lib/tenant/launchDeletion.ts's (its own tests); here it is a stub.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const voice = vi.hoisted(() => ({ removeLaunchVoiceChats: vi.fn() }));
vi.mock("@/lib/voiceInsights/searchKind", () => voice);
const tenant = vi.hoisted(() => ({ deleteLaunch: vi.fn() }));
vi.mock("@/lib/tenant", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant")>()), deleteLaunch: tenant.deleteLaunch }));

const { DELETE } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const params = { params: Promise.resolve({ campaignId: "spring" }) };
const del = (body: unknown) =>
  DELETE(new Request("http://localhost/api/admin/campaigns/spring", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), params);

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue(admin);
  voice.removeLaunchVoiceChats.mockResolvedValue(2);
  tenant.deleteLaunch.mockResolvedValue({ deleted: { signups: 2 }, auditComplete: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("DELETE /api/admin/campaigns/[campaignId]", () => {
  it("takes the launch's voice chats out of search, then deletes it", async () => {
    const res = await del({ confirm: "spring" });
    expect(res.status).toBe(200);
    expect(voice.removeLaunchVoiceChats).toHaveBeenCalledWith(admin, "spring");
    expect(tenant.deleteLaunch).toHaveBeenCalledTimes(1);
    expect(voice.removeLaunchVoiceChats.mock.invocationCallOrder[0]!).toBeLessThan(tenant.deleteLaunch.mock.invocationCallOrder[0]!);
  });

  it("deletes nothing when a voice chat can't be taken out of search", async () => {
    voice.removeLaunchVoiceChats.mockRejectedValue(new Error("voice_chat_search_remove_failed"));
    const res = await del({ confirm: "spring" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "search_cleanup_failed" });
    expect(tenant.deleteLaunch).not.toHaveBeenCalled();
  });

  it("is for admins only, with the launch id typed to confirm, before anything is touched", async () => {
    session.getAdminContext.mockResolvedValue(member);
    expect((await del({ confirm: "spring" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await del({ confirm: "autumn" })).status).toBe(400);
    session.getAdminContext.mockResolvedValue(null);
    expect((await del({ confirm: "spring" })).status).toBe(401);
    expect(voice.removeLaunchVoiceChats).not.toHaveBeenCalled();
    expect(tenant.deleteLaunch).not.toHaveBeenCalled();
  });
});
