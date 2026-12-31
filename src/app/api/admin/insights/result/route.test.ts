import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSite, SITE_CONNECTION, siteLive, type Did, type MadeUpSite } from "@/lib/connectors/testing/siteActions";
import { BOOKINGS, CLUB, KILN, ORDERS, OTHER, seedApp, seedKiln } from "@/lib/results/testing/kiln";
import { oneNumberOn } from "@/lib/results/testing/on";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// A brand's one number: switch, then sign-in, then admin; only what this brand can pick now, by our own name for it.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

/** What reads the tool: a stand in for Google, for what people did on the site. */
const tool = vi.hoisted(() => ({ live: null as unknown }));
vi.mock("@/lib/connectors/service", async (orig) => ({ ...(await orig<typeof import("@/lib/connectors/service")>()), readLiveFor: (...args: unknown[]) => (tool.live as (...a: unknown[]) => unknown)(...args) }));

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
    for (const key of [undefined, "", "x".repeat(301)]) expect(await (await get(key)).json(), String(key).slice(0, 9)).toEqual({ error: "invalid_input" });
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

describe("something done on the brand's site", () => {
  const ORDER = `action|${SITE_CONNECTION}|order_placed`;
  const DID: Did[] = [{ action: "order_placed", on: "2026-11-12", times: 14 }];
  const sees = (did: readonly Did[] = DID, over: Partial<MadeUpSite> = {}) => (tool.live = vi.fn(siteLive(did, { now: new Date(), ...over })));
  const list = () => GET(new Request(`${URL_}?actions=1`));
  const unread = () => (tool.live = async () => ({ ok: false, status: 502, error: "provider_error" }));
  beforeEach(async () => {
    vi.stubEnv("CONNECTOR_GA4_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GA4_ACTIONS_ENABLED", "true");
    // How this copy can be let in to a property, without which it offers no Google Analytics.
    vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", "made-up-identities");
    await seedSite(KILN, db);
    sees();
  });

  it("is listed for an admin of this brand, with what each came to last week", async () => {
    const res = await list();
    expect([res.status, await res.json(), res.headers.get("cache-control")]).toEqual([200, { accounts: [{ connectionId: SITE_CONNECTION, source: "Google Analytics 4", actions: [{ ...ORDERS, said: "14 last week" }] }] }, "no-store"]);
    // Asked one by one it is the same, as every other number is.
    expect(await (await get(ORDER)).json()).toEqual({ said: "14 last week" });
    expect(picked()).toBeUndefined();
  });

  it("503s with the switch off, 401s signed out and 403s a member, and asks Google nothing", async () => {
    const live = sees();
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect((await list()).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await list()).status).toBe(401);
    vi.stubEnv("BRAND_RESULT_ENABLED", "");
    expect((await list()).status).toBe(503);
    expect(live).not.toHaveBeenCalled();
  });

  it("400s when no tool sees this brand's site, 503s when that couldn't be looked up, and 404s with no brand", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    store.db = failingFirestore(db, { collections: ["data_connections"] });
    expect([(await list()).status, (await get(ORDER)).status, (await put({ number: ORDER })).status]).toEqual([503, 503, 503]);
    store.db = db;
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_other" });
    expect([(await list()).status, (await put({ number: ORDER })).status]).toEqual([400, 400]);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_gone" });
    expect([(await list()).status, (await put({ number: ORDER })).status]).toEqual([404, 404]);
    session.getAdminContext.mockResolvedValue(admin);
    vi.stubEnv("CONNECTOR_GA4_ACTIONS_ENABLED", "");
    expect([(await list()).status, (await put({ number: ORDER })).status]).toEqual([400, 400]);
    expect(picked()).toBeUndefined();
  });

  it("is saved by our own name for it, and only while the site marks it", async () => {
    expect((await put({ number: ORDER })).status).toBe(200);
    expect(picked()).toEqual({ ...ORDERS, by: "usr_nia", at: "2026-11-18T09:00:00.000Z" });
    sees(DID, { marked: ["purchase"] });
    for (const number of [ORDER, `action|${SITE_CONNECTION}|made_up`, `action|${SITE_CONNECTION}`, "action|dcn_theirs|purchase", "action"]) {
      const res = await put({ number });
      expect([res.status, await res.json()], number).toEqual([400, { error: "not_offered" }]);
    }
    expect(picked()).toMatchObject({ number: ORDERS.number });
  });

  it("asks only the account it is from, also when the brand has two", async () => {
    await seedSite(KILN, db, "dcn_madeupsitebbbbbbbbbb", { label: "Kiln blog" });
    await seedSite(OTHER, db, "dcn_madeupsitecccccccccc");
    const live = sees();
    expect((await put({ number: ORDER })).status).toBe(200);
    expect(live.mock.calls.map((c) => c[2])).toEqual([SITE_CONNECTION]);
    expect(picked()).toMatchObject({ number: ORDERS.number, source: expect.stringContaining("connected on 1 October 2026") });
    live.mockClear();
    expect((await (await list()).json()).accounts).toHaveLength(2);
  });

  it("isn't saved, nor called something that can't be picked, when Google couldn't be asked", async () => {
    unread();
    const res = await put({ number: ORDER });
    expect([res.status, await res.json(), picked()]).toEqual([503, { error: "unread" }, undefined]);
    // The list still comes, and says why there is nothing in it.
    expect(await (await list()).json()).toMatchObject({ accounts: [{ actions: [], problem: { said: "We couldn't read Google Analytics 4." } }] });
  });

  it("503s, and never as a page of our own error, when the brand's own record couldn't be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    store.db = failingFirestore(db, { collections: ["tenants"] });
    for (const answer of [await list(), await get(ORDER), await put({ number: ORDER }), await put({ number: "signups" })]) expect([answer.status, await answer.json()]).toEqual([503, { error: "unread" }]);
    expect(warn).toHaveBeenCalled();
    expect(picked()).toBeUndefined();
  });

  it("is never one with no name to read", async () => {
    sees([...DID, { action: "  ", on: "2026-11-12", times: 90 }]);
    expect((await (await list()).json()).accounts[0].actions.map((a: { name: string }) => a.name)).toEqual(["Order placed"]);
    expect((await put({ number: `action|${SITE_CONNECTION}|  ` })).status).toBe(400);
    expect(picked()).toBeUndefined();
  });

  it("can have the longest name a site may give", async () => {
    // A hundred characters, each of them two in the text a browser sends.
    const long = String.fromCodePoint(0x1f3fa).repeat(100);
    sees([{ action: long, on: "2026-11-12" }]);
    expect((await put({ number: `action|${SITE_CONNECTION}|${long}` })).status).toBe(200);
    expect(picked()).toMatchObject({ number: { kind: "action", action: long } });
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
