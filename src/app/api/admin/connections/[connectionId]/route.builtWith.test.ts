import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetConnectionCaches } from "@/lib/connect/connectionAuth";
import { createConnection } from "@/lib/connect/keys";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

// Built with, on a product that is already connected (Work tasks 44 and 85): the route's gates, what it
// refuses, and the prompt its Integration guide then holds.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const { PATCH } = await import("./route");
const { GET: GUIDE } = await import("./guide/route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const otherBrand = { ...admin, tenantId: "ten_B", userId: "usr_other" };
const ctx = admin as TenantContext;

let id = "";
const params = () => ({ params: Promise.resolve({ connectionId: id }) });
const patch = (body: unknown, headers: Record<string, string> = {}) =>
  PATCH(new Request(`http://localhost/api/admin/connections/${id}`, { method: "PATCH", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), params());
const guide = async () => {
  const res = await GUIDE(new Request(`http://localhost/api/admin/connections/${id}/guide`), params());
  return ((await res.json()) as { guide: { builderPrompt: { builder: string; prompt: string } | null } }).guide.builderPrompt;
};
const builtWith = async () => (await forTenant(ctx, store.db as FakeFirestore).productConnections.getById(id))?.builtWith ?? null;

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(async () => {
  vi.clearAllMocks();
  __resetConnectionCaches();
  for (const k of ["LIFECYCLE_ENABLED", "API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED"]) vi.stubEnv(k, "true");
  const db = new FakeFirestore();
  store.db = db;
  id = (await createConnection(ctx, { name: "Fernhill", kind: "custom" }, db)).connection.id;
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("PATCH /api/admin/connections/{id} with Built with", () => {
  it("refuses a cross-site request, a signed out one and a member, and changes nothing", async () => {
    expect((await patch({ builtWith: "lovable" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await patch({ builtWith: "lovable" })).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce(member);
    expect((await patch({ builtWith: "lovable" })).status).toBe(403);
    expect(await builtWith()).toBeNull();
  });

  it("400s for a builder it doesn't know, and for Lovable while its switch is off", async () => {
    expect((await patch({ builtWith: "bolt" })).status).toBe(400);
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    expect((await patch({ builtWith: "lovable" })).status).toBe(400);
    expect(await builtWith()).toBeNull();
  });

  it("404s for another brand's product", async () => {
    session.getAdminContext.mockResolvedValueOnce(otherBrand);
    expect((await patch({ builtWith: "lovable" })).status).toBe(404);
    expect(await builtWith()).toBeNull();
  });

  it("keeps an admin's choice, and the guide then holds Lovable's prompt", async () => {
    expect(await guide()).toBeNull();
    const res = await patch({ builtWith: "lovable" });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toMatch(/secretEnc|ygs_[A-Za-z0-9]{20}/);
    expect(await builtWith()).toMatchObject({ platform: "lovable", by: "chosen" });
    const prompt = await guide();
    expect(prompt?.builder).toBe("lovable");
    expect(prompt?.prompt).toContain("# Connect Fernhill to YouGrow");
  });
});
