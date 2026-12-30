import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/**
 * Someone at work in a brand that isn't their own (every brand made in the app is one: it is a place
 * on its team and a switch) when it is stopped, and started again. Nobody signs them out, so what they
 * type must never be saved in another brand than the one they see. Made up people and brands.
 */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const auth = vi.hoisted(() => ({ verifySessionCookie: vi.fn(), listUsers: vi.fn(), revokeRefreshTokens: vi.fn() }));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => auth }));
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: ({ name }: { name: string }) => void jar.delete(name),
  }),
}));

const { startBrand, stopBrand } = await import("./stop");
const { POST: makeBrand } = await import("@/app/api/admin/tenants/route");
const { POST: switchTo } = await import("@/app/api/admin/tenants/switch/route");
const { POST: addPerson } = await import("@/app/api/admin/audience/everyone/route");

let db: FakeFirestore;
const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" }, body: JSON.stringify(body) });
const add = async (name: string) => (await addPerson(post("/api/admin/audience/everyone", { email: `${name}@customer.test`, firstName: name }))).status;
const peopleOf = (tenantId: string) => db.dump("contacts").filter((c) => c.tenantId === tenantId).map((c) => String(c.email).split("@")[0]);
const by = { actor: "script:sam", sleep: async () => {} };

beforeEach(async () => {
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  vi.stubEnv("ADMIN_ALLOWED_EMAILS", "sam@mainstay.test");
  for (const name of ["AUDIENCE_ADD_PERSON_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_PERSON_LINKS_ENABLED"]) vi.stubEnv(name, "true");
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_main", { tenantName: "Mainstay Tools" });
  jar.clear();
  jar.set("__session", "s");
  auth.verifySessionCookie.mockResolvedValue({ uid: "uid_sam", email: "sam@mainstay.test", email_verified: true, tenant_id: "ten_main", region: "us", role: "admin" });
  auth.listUsers.mockResolvedValue({ users: [{ uid: "uid_sam", customClaims: { tenant_id: "ten_main" } }] });
  // Sam makes a brand in the app, and is switched into it.
  expect((await makeBrand(post("/api/admin/tenants", { name: "Tidewell Bikes", rootDomain: "tidewell.test", region: "us" }))).status).toBe(201);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("a page left open in a brand they had switched to", () => {
  it("saves nothing anywhere once the brand is stopped, and goes on in it once it is started again", async () => {
    expect(await add("ann")).toBe(201);
    await stopBrand("ten_tidewell-bikes", by);
    expect(auth.revokeRefreshTokens).not.toHaveBeenCalled();
    expect(await add("ben")).toBe(401);
    expect([peopleOf("ten_main"), peopleOf("ten_tidewell-bikes")]).toEqual([[], ["ann"]]);
    await startBrand("ten_tidewell-bikes", by);
    expect(await add("cal")).toBe(201);
    expect([peopleOf("ten_main"), peopleOf("ten_tidewell-bikes")]).toEqual([[], ["ann", "cal"]]);
  });

  it("can't be switched to again while it is closed, nor by anyone who isn't on its team", async () => {
    const ask = (tenantId: string) => switchTo(post("/api/admin/tenants/switch", { tenantId }));
    const into = async (tenantId: string) => (await ask(tenantId)).status;
    await stopBrand("ten_tidewell-bikes", by);
    // They are on its team, so they are told which it is.
    const closed = await ask("ten_tidewell-bikes");
    expect([closed.status, await closed.json()]).toEqual([409, { error: "tenant_unavailable", brand: "Tidewell Bikes" }]);
    await startBrand("ten_tidewell-bikes", by);
    expect(await into("ten_tidewell-bikes")).toBe(200);
    // A brand that isn't theirs reads the same as one that isn't there, stopped or not.
    seedBrand(db, "ten_harbour", { tenantName: "Harbour Teas" });
    setStopped(db, "ten_harbour", true);
    for (const id of ["ten_harbour", "ten_nobody"]) {
      const no = await ask(id);
      expect([no.status, await no.json()], id).toEqual([403, { error: "forbidden" }]);
    }
    db.cols.get("tenants")!.delete("ten_tidewell-bikes");
    expect(await into("ten_tidewell-bikes")).toBe(409);
  });

  it("once they went to their own brand, that is where they work, though the other is started again meanwhile", async () => {
    await stopBrand("ten_tidewell-bikes", by);
    expect((await switchTo(post("/api/admin/tenants/switch", { tenantId: "ten_main" }))).status).toBe(200);
    expect(await add("ben")).toBe(201);
    await startBrand("ten_tidewell-bikes", by);
    expect(await add("cal")).toBe(201);
    expect([peopleOf("ten_main"), peopleOf("ten_tidewell-bikes")]).toEqual([["ben", "cal"], []]);
  });
});
