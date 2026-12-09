import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Content › Raise kit › Room (RAISE_ROOM_ENABLED): the switch, then sign-in, then the role, then
// input. Members read; admins change. Made-up brands and links only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const route = await import("./route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const other = { tenantId: "ten_fernhill", region: "us", source: "idtoken", userId: "usr_fern", role: "admin", email: "fern@example.test" };
const req = (method: string, body?: unknown) => new Request("http://localhost/api/admin/raise/room", { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_ROOM_ENABLED", "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/room", () => {
  it("404s with the switch or the Raise kit off, before anything else", async () => {
    for (const [k, v] of [
      ["RAISE_ROOM_ENABLED", "false"],
      ["RAISE_KIT_ENABLED", "false"],
    ] as const) {
      vi.stubEnv("RAISE_ROOM_ENABLED", "true");
      vi.stubEnv("RAISE_KIT_ENABLED", "true");
      vi.stubEnv(k, v);
      for (const res of [await route.GET(req("GET")), await route.POST(req("POST", { op: "kit", kit: "funding" }))]) {
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      }
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401s signed out; a member reads but can't change it", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await route.GET(req("GET"))).status).toBe(401);
    expect((await route.POST(req("POST", { op: "kit", kit: "funding" }))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    const read = await route.GET(req("GET"));
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("no-store");
    const body = await read.json();
    expect(body).toMatchObject({ granted: true, room: { kit: "investor", ready: 0 } });
    expect((await route.POST(req("POST", { op: "kit", kit: "funding" }))).status).toBe(403);
  });

  it("lets an admin mark an item Ready, refuses a bad link and bad input, and keeps each brand's room its own", async () => {
    const ok = await route.POST(req("POST", { op: "item", id: "s_cap_table", status: "ready", link: "https://drive.example.test/cap", where: "google_drive" }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).room.ready).toBe(1);
    expect(await (await route.POST(req("POST", { op: "item", id: "s_cap_table", link: "http://drive.example.test/cap" }))).json()).toEqual({ error: "bad_link" });
    expect((await route.POST(req("POST", { op: "nope" }))).status).toBe(400);
    session.getAdminContext.mockResolvedValue(other);
    expect((await (await route.GET(req("GET"))).json()).room.ready).toBe(0);
  });
});
