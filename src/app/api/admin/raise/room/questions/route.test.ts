import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Ask the room's questions for the team (ROOM_QUESTIONS_ENABLED): the switch, then sign-in, then the
// role, then input. Members read; admins change. Made-up brands only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const route = await import("./route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const PERSON = `ct_${"a".repeat(40)}`;
const get = (personId = PERSON) => route.GET(new Request(`http://localhost/api/admin/raise/room/questions?personId=${personId}`));
const post = (body: unknown) => route.POST(new Request("http://localhost/api/admin/raise/room/questions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const SWITCHES = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED", "ROOM_CHAT_ENABLED", "ROOM_QUESTIONS_ENABLED"];
const ANSWER = { op: "answer", id: "rqn_abcdefgh12345678", answer: "Yes." };

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  for (const k of SWITCHES) vi.stubEnv(k, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
  db.seed("tenants", "ten_acme", { tenantName: "Acme", rootDomain: "acme.example.test", status: "active", region: "us", allowedOrigins: [], billingTier: "pro", ownerId: "usr_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/room/questions", () => {
  it("404 with any switch it needs off, before anything else", async () => {
    for (const k of SWITCHES) {
      for (const j of SWITCHES) vi.stubEnv(j, "true");
      vi.stubEnv(k, "false");
      for (const res of [await get(), await post(ANSWER)]) {
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      }
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("403 from another site, before the session is read", async () => {
    const res = await route.POST(new Request("http://localhost/api/admin/raise/room/questions", { method: "POST", headers: { "content-type": "application/json", origin: "https://elsewhere.example.test" }, body: JSON.stringify(ANSWER) }));
    expect(res.status).toBe(403);
    const get = await route.GET(new Request(`http://localhost/api/admin/raise/room/questions?personId=${PERSON}`, { headers: { origin: "https://elsewhere.example.test", "sec-fetch-site": "cross-site" } }));
    expect(get.status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401 signed out, a member reads but 403 on a change, and bad input 400", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post(ANSWER)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    // Nobody with that id in this brand: nothing to show.
    expect((await get()).status).toBe(404);
    const res = await post(ANSWER);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
    session.getAdminContext.mockResolvedValue(admin);
    expect((await post({ op: "answer", id: "nope", answer: "x" })).status).toBe(400);
    expect((await post({ op: "delete", id: ANSWER.id })).status).toBe(400);
    expect((await get("ten_other")).status).toBe(404);
    // A question no brand of ours has.
    expect(await (await post(ANSWER)).json()).toEqual({ error: "not_found" });
  });
});
