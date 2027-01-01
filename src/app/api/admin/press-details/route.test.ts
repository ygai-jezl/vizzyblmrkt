import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { pressDetails } from "@/lib/pressReleases/details";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

const { PUT, DELETE } = await import("./route");

/** The press contact over the API. Ida Marsh and Wrenfold Cycles are made up. */

const admin: TenantContext = { tenantId: "ten_wrenfold", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member: TenantContext = { ...admin, userId: "usr_member", role: "member" };
const ida = { name: "Ida Marsh", email: "press@wrenfold.example", phone: "01632 960145" };
const url = "http://localhost/api/admin/press-details";
const save = (body: unknown, headers = {}) => PUT(new Request(url, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const remove = (headers = {}) => DELETE(new Request(url, { method: "DELETE", headers }));
const said = async (res: Response) => [res.status, await res.json()];
const kept = async (ctx = admin) => (await pressDetails(ctx)).contact;

beforeEach(() => {
  vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
  const db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_wrenfold");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("the press contact over the API", () => {
  it("is named and taken out by an admin, in their own brand only", async () => {
    expect(await said(await save({ contact: { ...ida, name: " Ida  Marsh " } }))).toEqual([200, { contact: ida }]);
    expect(await kept()).toEqual(ida);
    expect(await kept({ ...admin, tenantId: "ten_other" })).toBeNull();
    session.getAdminContext.mockResolvedValue(member);
    expect(await said(await save({ contact: { ...ida, name: "Tom Reyes" } }))).toEqual([403, { error: "forbidden" }]);
    expect(await said(await remove())).toEqual([403, { error: "forbidden" }]);
    expect(await kept()).toEqual(ida);
    session.getAdminContext.mockResolvedValue(admin);
    expect(await said(await remove())).toEqual([200, { contact: null }]);
    expect(await kept()).toBeNull();
  });

  it("is refused when nobody could be reached by it", async () => {
    for (const nobody of [{ contact: { name: "Ida Marsh" } }, { contact: { ...ida, email: "press" } }, { contact: null }, {}, null]) expect((await save(nobody)).status).toBe(400);
    expect(await kept()).toBeNull();
  });

  it("is refused from another site, while the switch is off, signed out, and for a brand it isn't open to", async () => {
    await save({ contact: ida });
    const elsewhere = { "sec-fetch-site": "cross-site" };
    expect([(await save({ contact: ida }, elsewhere)).status, (await remove(elsewhere)).status]).toEqual([403, 403]);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    expect(await said(await save({ contact: ida }))).toEqual([403, { error: "not_included" }]);
    vi.stubEnv("PRESS_RELEASES_ENABLED", "");
    expect(await said(await save({ contact: ida }))).toEqual([503, { error: "press_releases_disabled" }]);
    session.getAdminContext.mockResolvedValue(null);
    expect(await said(await remove())).toEqual([401, { error: "unauthorized" }]);
    expect(await kept()).toEqual(ida);
    // Taking somebody's details out works all the same: no switch and no plan stands in the way.
    session.getAdminContext.mockResolvedValue(admin);
    expect((await remove()).status).toBe(200);
    expect(await kept()).toBeNull();
  });
});
