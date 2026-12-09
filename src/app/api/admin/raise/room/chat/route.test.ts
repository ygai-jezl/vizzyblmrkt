import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Room › Ask the room (ROOM_CHAT_ENABLED): the switch, then sign-in, then the role, then input.
// Members read; admins change. Made-up brands only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const route = await import("./route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const get = () => route.GET(new Request("http://localhost/api/admin/raise/room/chat"));
const post = (body: unknown) => route.POST(new Request("http://localhost/api/admin/raise/room/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const SWITCHES = ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED", "ROOM_CHAT_ENABLED"];

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  for (const k of SWITCHES) vi.stubEnv(k, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
  db.seed("tenants", "ten_acme", { tenantName: "Acme", rootDomain: "acme.example.test", status: "active", region: "us", allowedOrigins: [], billingTier: "pro", ownerId: "usr_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z", emailSenderConfig: { privacyPolicyUrl: "https://acme.example.test/privacy", domains: [] } });
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/room/chat", () => {
  it("404 with any switch it needs off, before anything else", async () => {
    for (const k of SWITCHES) {
      for (const j of SWITCHES) vi.stubEnv(j, "true");
      vi.stubEnv(k, "false");
      for (const res of [await get(), await post({ op: "settings", on: true })]) {
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      }
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401 signed out, a member reads but 403 on a change", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post({ op: "settings", on: true })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await get()).status).toBe(200);
    expect((await post({ op: "settings", on: true })).status).toBe(403);
  });

  it("400 for a bad body, 403 when the plan lacks it, and turns it on for an admin", async () => {
    expect((await post({ op: "nope" })).status).toBe(400);
    expect((await post({ op: "settings", on: true, tenantId: "ten_other" })).status).toBe(400);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "room_chat");
    const refused = await post({ op: "settings", on: true });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "not_included" });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    const ok = await post({ op: "settings", on: true });
    expect(ok.status).toBe(200);
    expect((await ok.json()).settings).toEqual({ on: true, lines: [], name: "", deckId: null });
  });

  it("refuses a cross site request", async () => {
    const res = await route.POST(new Request("http://localhost/api/admin/raise/room/chat", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" }, body: "{}" }));
    expect(res.status).toBe(403);
  });
});
