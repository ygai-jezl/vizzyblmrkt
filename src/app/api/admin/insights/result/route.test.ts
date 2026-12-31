import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOKINGS, CLUB, seedApp, seedKiln } from "@/lib/results/testing/kiln";
import { oneNumberOn } from "@/lib/results/testing/on";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// A brand's one number: switch, then sign-in, then admin; only what this brand can pick now, by our own name for it.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { GET, PUT } = await import("./route");

const URL_ = "http://localhost/api/admin/insights/result";
const admin = { tenantId: "ten_kiln", region: "eu", source: "idtoken", userId: "usr_nia", role: "admin" };
const BOOKED = `event|${CLUB}|workshop.booked`;
const get = (number?: string) => GET(new Request(number === undefined ? URL_ : `${URL_}?number=${encodeURIComponent(number)}`));
const put = (body: unknown, origin = "http://localhost") =>
  PUT(new Request(URL_, { method: "PUT", headers: { "content-type": "application/json", origin, host: "localhost" }, body: typeof body === "string" ? body : JSON.stringify(body) }));

let db: FakeFirestore;
const picked = (id = "ten_kiln") => db.raw("tenants", id)?.resultPick;
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date("2026-11-18T09:00:00.000Z"), toFake: ["Date"] });
  oneNumberOn();
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  db = new FakeFirestore();
  seedKiln(db);
  seedKiln(db, {}, "ten_other");
  seedApp(db);
  store.db = db;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("who can ask", () => {
  it("503s with the switch off, before anyone is looked up, and saves nothing", async () => {
    vi.stubEnv("BRAND_RESULT_ENABLED", "");
    expect((await get("signups")).status).toBe(503);
    expect((await put({ number: "signups" })).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(picked()).toBeUndefined();
  });

  it("401s signed out and 403s a member, reading and saving alike, and a save from another site", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect([(await get("signups")).status, (await put({ number: "signups" })).status]).toEqual([401, 401]);
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect([(await get("signups")).status, (await put({ number: "signups" })).status]).toEqual([403, 403]);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await put({ number: "signups" }, "https://elsewhere.example")).status).toBe(403);
    expect(picked()).toBeUndefined();
  });
});

describe("GET, what a number came to last week", () => {
  it("counts it for this brand, and keeps nothing", async () => {
    db.seed("signups", "s1", { tenantId: "ten_kiln", status: "pending", createdAt: "2026-11-10T09:00:00.000Z" });
    db.seed("signups", "s2", { tenantId: "ten_other", status: "pending", createdAt: "2026-11-10T09:00:00.000Z" });
    const res = await get("signups");
    expect([res.status, await res.json(), res.headers.get("cache-control")]).toEqual([200, { said: "1 last week" }, "no-store"]);
    expect(await (await get(BOOKED)).json()).toEqual({ said: "Kiln Club hasn't sent this yet, so there's nothing to count." });
    expect(db.dump("result_weeks")).toEqual([]);
    expect(picked()).toBeUndefined();
  });

  it("400s no number, one too long, and one this brand can't pick", async () => {
    for (const key of [undefined, "", "x".repeat(201)]) expect(await (await get(key)).json(), String(key).slice(0, 9)).toEqual({ error: "invalid_input" });
    for (const key of ["everything", `event|${CLUB}|made.up`, "event|pcn_theirs|workshop.booked", "payments|dcn_theirs"]) {
      const res = await get(key);
      expect([res.status, await res.json()], key).toEqual([400, { error: "not_offered" }]);
    }
  });

  it("503s, and never says 0, when the records couldn't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    store.db = failingFirestore(db, { counts: true });
    expect([(await get("signups")).status, (await get("signups")).headers.get("content-type")]).toEqual([503, "application/json"]);
    // The app's actions couldn't be listed: that isn't the same as an action that isn't there.
    store.db = failingFirestore(db, { collections: ["product_connections"] });
    expect(await (await get(BOOKED)).json()).toEqual({ error: "unread" });
  });

  it("404s when the brand's record is gone", async () => {
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_gone" });
    expect((await get("signups")).status).toBe(404);
  });
});

describe("PUT, picking a number", () => {
  it.each([["no body", "not json"], ["null", null], ["no number", {}], ["a number spelled out", { number: { kind: "signups" } }], ["a name of their own", { number: "signups", name: "Sales" }], ["a brand in the body", { number: "signups", tenantId: "ten_other" }]])(
    "400s %s, and saves nothing",
    async (_name, body) => {
      expect((await put(body)).status).toBe(400);
      expect([picked(), picked("ten_other")]).toEqual([undefined, undefined]);
    },
  );

  it("saves it for this brand only, by our own name for it, with who and when", async () => {
    const res = await put({ number: BOOKED });
    expect([res.status, await res.json()]).toEqual([200, { number: BOOKED }]);
    expect(picked()).toEqual({ ...BOOKINGS, by: "usr_nia", at: "2026-11-18T09:00:00.000Z" });
    expect(picked("ten_other")).toBeUndefined();
    expect((await put({ number: "signups" })).status).toBe(200);
    expect(picked()).toMatchObject({ number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow" });
  });

  it("400s one that can't be counted any more, 503s when that couldn't be looked up, and keeps the number they had", async () => {
    await put({ number: "signups" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    seedApp(db, CLUB, { status: "revoked" });
    const gone = await put({ number: BOOKED });
    expect([gone.status, await gone.json()]).toEqual([400, { error: "not_offered" }]);
    store.db = failingFirestore(db, { collections: ["product_connections"] });
    expect((await put({ number: BOOKED })).status).toBe(503);
    expect(picked()).toMatchObject({ number: { kind: "signups" } });
  });

  it("404s when the brand's record is gone", async () => {
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_gone" });
    expect((await put({ number: "signups" })).status).toBe(404);
  });
});
