import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Room › Your story (RAISE_ROOM_STORY_ENABLED): the switch, then sign-in, then the role, then input.
// Members read; admins change. Made-up brands only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const route = await import("./route");

const URL_ = "http://localhost/api/admin/raise/room/story";
const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const get = () => route.GET(new Request(URL_));
const post = (body: unknown, headers: Record<string, string> = {}) => route.POST(new Request(URL_, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const SAVE = { op: "save", kit: "investor", parts: { what: "Acme fills empty slots at small clinics" }, numbers: [], deck: null, seen: null };
const SWITCHES = ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED", "RAISE_ROOM_STORY_ENABLED"];
const tenant = (tenantName: string) => ({ tenantName, rootDomain: "acme.example.test", status: "active", region: "us", allowedOrigins: [], billingTier: "pro", ownerId: "usr_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  for (const k of SWITCHES) vi.stubEnv(k, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
  db.seed("tenants", "ten_acme", tenant("Acme"));
  db.seed("tenants", "ten_other", tenant("Other"));
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/room/story", () => {
  it("404 with any switch it needs off, before anything else", async () => {
    for (const k of SWITCHES) {
      for (const j of SWITCHES) vi.stubEnv(j, "true");
      vi.stubEnv(k, "false");
      for (const res of [await get(), await post(SAVE)]) {
        expect(res.status, k).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      }
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(db.dump("raise_docs")).toEqual([]);
  });

  it("401 signed out, a member reads but 403 on a change", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post(SAVE)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await get()).status).toBe(200);
    expect((await post(SAVE)).status).toBe(403);
    expect(db.dump("raise_docs")).toEqual([]);
  });

  it("400 for a bad body, 403 when the plan lacks the kit, 429 over the limit", async () => {
    for (const bad of ["not json", {}, { op: "nope" }, { ...SAVE, tenantId: "ten_other" }]) expect((await post(bad)).status).toBe(400);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "raise_kit");
    const refused = await post(SAVE);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "not_included" });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    limits.isRateLimited.mockResolvedValueOnce(true);
    expect((await post(SAVE)).status).toBe(429);
    expect(db.dump("raise_docs")).toEqual([]);
  });

  it("saves and turns on the story of the session's brand, never one the address names", async () => {
    const saved = await route.POST(new Request(`${URL_}?tenantId=ten_other`, { method: "POST", headers: { "content-type": "application/json", "x-tenant-id": "ten_other" }, body: JSON.stringify(SAVE) }));
    expect(saved.status).toBe(200);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    const { story } = await saved.json();
    expect(story).toMatchObject({ on: false, parts: SAVE.parts });
    // A page that showed no story can't turn this one on.
    const unseen = await post({ op: "on", kit: "investor", on: true, seen: null });
    expect([unseen.status, await unseen.json()]).toEqual([409, { error: "changed" }]);
    expect((await (await post({ op: "on", kit: "investor", on: true, seen: { at: story.at, on: false } })).json()).story).toMatchObject({ on: true });
    expect(await (await get()).json()).toMatchObject({ included: true, brand: "Acme", kit: "investor", links: 0, story: { on: true, parts: SAVE.parts } });
    expect(db.dump("raise_docs").map((d) => d.tenantId)).toEqual(["ten_acme"]);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_other", userId: "usr_other" });
    expect(await (await get()).json()).toMatchObject({ brand: "Other", story: null });
  });

  it("refuses a cross site request", async () => {
    expect((await post(SAVE, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(db.dump("raise_docs")).toEqual([]);
  });
});
