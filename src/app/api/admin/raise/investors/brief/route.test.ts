import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFieldList } from "@/lib/audience/fieldList";
import { ADMIN, foundFirmsSwitches } from "@/lib/raise/find/testing/world";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";

/** What you're raising: admins only, for the session's brand only. Every brand is made up. */

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { GET, PUT } = await import("./route");
const url = "http://localhost/api/admin/raise/investors/brief";
const get = (headers: Record<string, string> = {}) => GET(new Request(url, { headers }));
const put = (body: unknown, headers: Record<string, string> = {}) => PUT(new Request(url, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const at = "2026-09-01T00:00:00.000Z";
const brand = (id: string, over: Record<string, unknown> = {}) => ({ tenantName: id, rootDomain: `${id.replace("_", "-")}.test`, status: "active", region: "us", allowedOrigins: [], billingTier: "mvp_free", ownerId: "u_admin", createdAt: at, updatedAt: at, ...over });
const ANSWERS = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };

let db: FakeFirestore;
const kept = (id = "ten_a") => (db.raw("tenants", id) as { raiseBrief?: unknown }).raiseBrief;

beforeEach(async () => {
  vi.clearAllMocks();
  __resetRateLimitState();
  db = new FakeFirestore();
  store.db = db;
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
  db.seed("tenants", "ten_a", brand("ten_a", { timeZone: "Europe/London" }));
  db.seed("tenants", "ten_b", brand("ten_b"));
  await boardWorld(db);
  session.getAdminContext.mockResolvedValue(ADMIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the gate", () => {
  it.each([
    ["reading it", get],
    ["saving it", (h?: Record<string, string>) => put(ANSWERS, h)],
  ] as const)("%s: not there with a switch off, blocked from another site, 401 signed out, 403 for a member", async (_, call) => {
    for (const k of ["RAISE_BRIEF_ENABLED", "RAISE_PIPELINE_ENABLED", "RAISE_PASTE_ENABLED", "PASTE_KEEP_ALL_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect([k, (await call()).status]).toEqual([k, 404]);
      vi.stubEnv(k, "true");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect((await call({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...ADMIN, userId: "u_member", role: "member" });
    expect((await call()).status).toBe(403);
    expect(kept()).toBeUndefined();
  });

  it("needs no tool that finds investors, so it works where none is switched on", async () => {
    for (const k of ["CONNECTORS_ENABLED", "CONNECTOR_INVESTORS_ENABLED", "RAISE_FOUND_FIRMS_ENABLED", "RAISE_KIT_ENABLED"]) vi.stubEnv(k, "false");
    expect((await get()).status).toBe(200);
  });
});

describe("what you're raising", () => {
  it("starts from what YouGrow knows, and once saved comes back as it was saved, for this brand only", async () => {
    const first = await get();
    expect(first.headers.get("cache-control")).toBe("no-store");
    const state = await first.json();
    expect(state).toMatchObject({ show: true, saved: null, start: { round: null, sectors: [], country: "GB", stage: null, currency: "GBP" } });
    expect(state.countries).toContainEqual({ value: "GB", label: "United Kingdom" });

    const saved = await put(ANSWERS);
    expect([saved.status, await saved.json()]).toEqual([200, { saved: ANSWERS }]);
    // Who saved it and when stay on the record.
    expect(await (await get()).json()).toMatchObject({ show: true, saved: ANSWERS, start: null });
    expect(kept()).toEqual({ ...ANSWERS, by: "u_admin", at: expect.any(String) });
    expect(kept("ten_b")).toBeUndefined();
  });

  it("refuses anything but the answers, saving nothing", async () => {
    const bad = [null, {}, [], { ...ANSWERS, tenantId: "ten_b" }, { ...ANSWERS, by: "u_other" }, { ...ANSWERS, currency: "XYZ" }, { ...ANSWERS, currency: "JPY" }, { ...ANSWERS, country: "ZZ" }, { ...ANSWERS, amount: 0 }, { ...ANSWERS, amount: "250000" }, { ...ANSWERS, sectors: [] }, { ...ANSWERS, sectors: ["home", "home"] }, { ...ANSWERS, sectors: ["home", "pets", "food_drink", "sport"] }, { ...ANSWERS, round: "series_z" }, { ...ANSWERS, stage: undefined }];
    for (const body of bad) {
      const res = await put(body);
      expect([JSON.stringify(body), res.status, await res.json()]).toEqual([JSON.stringify(body), 400, { error: "invalid_input" }]);
    }
    expect(kept()).toBeUndefined();
  });

  it("says a board isn't there to find investors for, on a brand that has none or raises only loans and grants", async () => {
    db = new FakeFirestore();
    store.db = db;
    db.seed("tenants", "ten_a", brand("ten_a"));
    expect(await (await get()).json()).toEqual({ show: false });
    const none = await put(ANSWERS);
    expect([none.status, await none.json()]).toEqual([409, { error: "not_set_up" }]);
    await boardWorld(db, { kit: "funding" });
    expect((await readFieldList(ADMIN, "person", db)).items.length).toBeGreaterThan(0);
    expect(await (await get()).json()).toEqual({ show: false });
    expect((await put(ANSWERS)).status).toBe(409);
    expect(kept()).toBeUndefined();
  });

  it("slows a person down after 20 in a minute", async () => {
    const seen: number[] = [];
    for (let i = 0; i < 21; i++) seen.push((await put(ANSWERS)).status);
    expect(seen.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(seen[20]).toBe(429);
  });

  it("logs a failure by its code only", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    store.db = { collection: () => { throw new TypeError("pre_seed 250000"); } };
    for (const res of [await get(), await put(ANSWERS)]) expect([res.status, await res.json()]).toEqual([500, { error: "failed" }]);
    const lines = logged.mock.calls.flat().map(String).filter((l) => l.startsWith("[raise-brief]"));
    expect(lines).toEqual(["[raise-brief] read failed tenant=ten_a code=TypeError", "[raise-brief] save failed tenant=ten_a code=TypeError"]);
  });
});
