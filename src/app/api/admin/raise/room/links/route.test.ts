import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Send the room (RAISE_ROOM_LINKS_ENABLED): the switch, then sign-in, then the role, then input.
// Admins only. Made-up brands and people only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const links = await import("./route");
const { boardWorld } = await import("@/lib/raise/pipeline/testing/world");
const sent = await import("../sent/route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const PERSON = `ct_${"a".repeat(40)}`;
const req = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const linkReq = (body: unknown) => req("/api/admin/raise/room/links", body);
const sentReq = (body: unknown) => req("/api/admin/raise/room/sent", body);

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.test");
  session.getAdminContext.mockResolvedValue(admin);
  db.seed("contacts", PERSON, { tenantId: "ten_acme", email: "jo@meadow.example.test", firstName: "Jo" });
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/room/links and /sent", () => {
  it("404 with either switch off, before anything else", async () => {
    for (const k of ["RAISE_ROOM_LINKS_ENABLED", "RAISE_ROOM_ENABLED"]) {
      for (const j of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED"]) vi.stubEnv(j, "true");
      vi.stubEnv(k, "false");
      for (const res of [await links.POST(linkReq({ op: "make", personId: PERSON })), await sent.POST(sentReq({ personId: PERSON }))]) {
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      }
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401 signed out and 403 for a member", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await links.POST(linkReq({ op: "make", personId: PERSON }))).status).toBe(401);
    expect((await sent.POST(sentReq({ personId: PERSON }))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await links.POST(linkReq({ op: "make", personId: PERSON }))).status).toBe(403);
    expect((await sent.POST(sentReq({ personId: PERSON }))).status).toBe(403);
  });

  it("400 for a bad body, 409 for someone not on the board, and makes a link on the platform's address for an admin", async () => {
    expect((await links.POST(linkReq({ op: "share", personId: PERSON }))).status).toBe(400);
    expect((await links.POST(linkReq({ op: "make", personId: PERSON, tenantId: "ten_other" }))).status).toBe(400);
    const notOnBoard = await links.POST(linkReq({ op: "make", personId: PERSON }));
    expect(notOnBoard.status).toBe(409);
    expect(await notOnBoard.json()).toEqual({ error: "not_on_board" });
    for (const k of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "RAISE_PIPELINE_ENABLED"]) vi.stubEnv(k, "true");
    const w = await boardWorld(db, { ctx: admin as never });
    const jo = await w.add({ email: "jo@meadow.example.test", first: "Jo", stage: "contacted" });
    const res = await links.POST(linkReq({ op: "make", personId: jo }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).link).toMatch(/^https:\/\/app\.example\.test\/room\/r-[A-Za-z0-9_-]{24}$/);
  });
});
