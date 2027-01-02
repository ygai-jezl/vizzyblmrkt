import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ADMIN, foundFirmsSwitches, seedFirm } from "@/lib/raise/find/testing/world";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { setTenantRaiseBrief } from "@/lib/tenant/control";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/** The investors on a brand's own lists: admins only, for the session's brand only. Every firm is made up. */

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { GET } = await import("./route");
const url = "http://localhost/api/admin/raise/investors/firms";
const get = (headers: Record<string, string> = {}, query = "") => GET(new Request(`${url}${query}`, { headers }));
const at = "2026-09-01T00:00:00.000Z";
const brand = (id: string) => ({ tenantName: id, rootDomain: `${id.replace("_", "-")}.test`, status: "active", region: "us", allowedOrigins: [], billingTier: "mvp_free", ownerId: "u_admin", createdAt: at, updatedAt: at });
const names = async (res: Response) => ((await res.json()) as { firms: Array<{ name: string }> }).firms.map((f) => f.name);

let db: FakeFirestore;
beforeEach(async () => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
  for (const id of ["ten_a", "ten_b"]) db.seed("tenants", id, brand(id));
  await boardWorld(db);
  session.getAdminContext.mockResolvedValue(ADMIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("isn't there with the switch off, is blocked from another site, 401 signed out, 403 for a member", async () => {
  vi.stubEnv("RAISE_BRIEF_ENABLED", "false");
  expect((await get()).status).toBe(404);
  vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
  expect(session.getAdminContext).not.toHaveBeenCalled();
  expect((await get({ "sec-fetch-site": "cross-site" })).status).toBe(403);
  session.getAdminContext.mockResolvedValue(null);
  expect((await get()).status).toBe(401);
  session.getAdminContext.mockResolvedValue({ ...ADMIN, userId: "u_member", role: "member" });
  expect((await get()).status).toBe(403);
});

it("gives this brand's investors alone, whatever the address asks for", async () => {
  seedFirm(db, "teal.example", "Teal Ventures");
  seedFirm(db, "a-customer.example", "A Customer", { addedBy: undefined });
  await boardWorld(db, { ctx: { ...ADMIN, tenantId: "ten_b" } });
  seedFirm(db, "theirs.example", "Theirs", {}, "ten_b");
  const res = await get({}, "?tenantId=ten_b");
  expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-store"]);
  expect(await names(res)).toEqual(["Teal Ventures"]);
  session.getAdminContext.mockResolvedValue({ ...ADMIN, tenantId: "ten_b" });
  expect(await names(await get())).toEqual(["Theirs"]);
});

it("says beside what the firms were read, never who saved it", async () => {
  await setTenantRaiseBrief("ten_a", { round: "seed", amount: 500_000, currency: "GBP", sectors: ["health"], country: "GB", stage: "running" }, "u_admin", db);
  seedFirm(db, "teal.example", "Teal Ventures");
  const body = await (await get()).json();
  expect(body).toMatchObject({ show: true, total: 1, complete: true, stage: "Research", brief: { round: "seed", sectors: ["health"] } });
  expect(body.brief).not.toHaveProperty("by");
});

it("says so in words of its own when it fails, and logs only the kind", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  store.db = { collection: () => { throw new TypeError("Teal Ventures"); } };
  const res = await get();
  expect([res.status, await res.json()]).toEqual([500, { error: "failed" }]);
  expect(logged.mock.calls.flat().map(String).filter((l) => l.startsWith("[raise-brief]"))).toEqual(["[raise-brief] firms failed tenant=ten_a code=TypeError"]);
});
