import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A newsletter made in Create keeps the product it takes What's new from (NEWSLETTER_WHATS_NEW_ENABLED,
// Work task 39): only one of this brand's own products. Made-up brand and products.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const products = vi.hoisted(() => ({
  pcn_app: { id: "pcn_app", tenantId: "ten_A", kind: "custom", status: "active" },
  pcn_gone: { id: "pcn_gone", tenantId: "ten_A", kind: "custom", status: "revoked" },
  pcn_sb: { id: "pcn_sb", tenantId: "ten_A", kind: "sandbox", status: "active" },
}) as Record<string, unknown>);
const access = vi.hoisted(() => ({ brandHasWhatsNew: vi.fn(async () => true) }));
vi.mock("@/lib/whatsNew/access", () => access);
vi.mock("@/lib/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant")>()),
  forTenant: () => ({
    workspaces: { getById: async () => ({ id: "ws1", tenantId: "ten_A", name: "Newsletter" }) },
    productConnections: { getById: async (id: string) => products[id] ?? null },
  }),
}));
const content = vi.hoisted(() => ({ createContentPlan: vi.fn(async (_ctx: unknown, _ws: string, fields: Record<string, unknown>) => ({ id: "plan_1", strategy: { hubUrl: null }, ...fields })), listContentPlans: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: async () => undefined }));

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const intake = (whatsNewFrom: unknown) => ({
  name: "This week at Acme",
  strategy: { objective: "newsletter_signups", hubUrl: null },
  scope: { topics: [], spark: "" },
  knowledge: {},
  topology: { hubChannel: "newsletter", spokeChannels: [] },
  whatsNewFrom,
});
const post = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/workspace/ws1/content-plans", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ workspaceId: "ws1" }) });
const saved = () => content.createContentPlan.mock.calls.at(-1)![2] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST content-plans with What's new", () => {
  it("keeps one of the brand's products on a new newsletter", async () => {
    expect((await post(intake("pcn_app"))).status).toBe(200);
    expect(saved().whatsNewFrom).toBe("pcn_app");
  });

  it("refuses a product that's gone, a sandbox or none of the brand's, and saves nothing", async () => {
    for (const id of ["pcn_gone", "pcn_sb", "pcn_theirs"]) {
      const r = await post(intake(id));
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "product_not_found" });
    }
    expect(content.createContentPlan).not.toHaveBeenCalled();
  });

  it("keeps none for a brand without whats_new, as with the switch off", async () => {
    access.brandHasWhatsNew.mockResolvedValueOnce(false);
    expect((await post(intake("pcn_app"))).status).toBe(200);
    expect(saved()).not.toHaveProperty("whatsNewFrom");
    expect(access.brandHasWhatsNew).toHaveBeenCalledWith(admin);
  });

  it("keeps none with the switch off, and checks nothing", async () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect((await post(intake("pcn_theirs"))).status).toBe(200);
    expect(saved()).not.toHaveProperty("whatsNewFrom");
  });
});
