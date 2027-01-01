import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { ContentPlanSchema } from "@/lib/types/contentPlan";

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const search = vi.hoisted(() => ({ indexPlanAfterSave: vi.fn() }));
vi.mock("@/lib/search/writeThrough", () => search);

const { GET, PUT } = await import("./route");

const T = "2026-12-01T09:00:00.000Z";
const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const node = { id: "hub", type: "hub", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, body: "Words." };
const words = { title: "Bread", slides: [{ id: "a", kind: "words", headline: "Bake twice", points: [] }] };

const at = (nodeId = "hub", workspaceId = "ws_1") => ({ params: Promise.resolve({ workspaceId, planId: "plan_1", nodeId }) });
const url = "http://localhost/api/admin/workspace/ws_1/content-plans/plan_1/nodes/hub/carousel";
const read = (...where: Parameters<typeof at>) => GET(new Request(url), at(...where));
const save = (body: unknown, ...where: Parameters<typeof at>) =>
  PUT(new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), at(...where));
const said = async (res: Response) => [res.status, await res.json()];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  const db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_A");
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_A", name: "Posts" });
  db.seed("workspaces", "ws_b", { id: "ws_b", tenantId: "ten_B", name: "Theirs" });
  for (const workspaceId of ["ws_1", "ws_b"]) {
    db.seed(`workspaces/${workspaceId}/content_plans`, "plan_1", ContentPlanSchema.parse({
      id: "plan_1", tenantId: "ten_A", workspaceId, name: "P", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" },
      graph: { nodes: [node, { ...node, id: "x", channel: "x" }], edges: [] }, createdAt: T, updatedAt: T,
    }));
  }
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("a post's carousel over the API", () => {
  it("is kept with a version, read back, and found by search", async () => {
    expect(await said(await read())).toEqual([200, { carousel: null }]);
    expect(await said(await save({ base: 0, carousel: words }))).toEqual([200, { carousel: { ...words, version: 1 } }]);
    expect(await said(await read())).toEqual([200, { carousel: { ...words, version: 1 } }]);
    expect(search.indexPlanAfterSave.mock.calls[0]![1].graph.nodes[0].carousel.title).toBe("Bread");
  });

  it("gives the other person's back instead of writing over it", async () => {
    await save({ base: 0, carousel: words });
    expect(await said(await save({ base: 0, carousel: { ...words, title: "Mine" } }))).toEqual([409, { error: "changed", carousel: { ...words, version: 1 } }]);
  });

  it("takes a half written slide, and says what it can't take", async () => {
    const half = [{ id: "a", kind: "screens", headline: "" }, { id: "b", kind: "phone", headline: "" }, { id: "c", kind: "numbers", title: "", figures: [{ value: "", label: "" }], chart: { title: "", bars: [] } }];
    expect((await save({ base: 0, carousel: { title: "", slides: half } })).status).toBe(200);
    expect(await said(await save({ base: 1, carousel: { ...words, slides: [{ ...words.slides[0], headline: "x".repeat(141) }] } }))).toMatchObject([400, { error: "invalid_input", issues: [expect.stringContaining("carousel.slides.0.headline")] }]);
    expect((await save({ carousel: words })).status).toBe(400);
    expect((await save(null)).status).toBe(400);
  });

  it("is refused from another site, while the switch is off, signed out, and for a brand it isn't open to", async () => {
    expect((await PUT(new Request(url, { method: "PUT", headers: { "sec-fetch-site": "cross-site" }, body: JSON.stringify({ base: 0, carousel: words }) }), at())).status).toBe(403);
    expect(await said(await read())).toEqual([200, { carousel: null }]);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    expect(await said(await save({ base: 0, carousel: words }))).toEqual([403, { error: "not_included" }]);
    session.getAdminContext.mockResolvedValue(null);
    expect(await said(await save({ base: 0, carousel: words }))).toEqual([401, { error: "unauthorized" }]);
    vi.stubEnv("CAROUSELS_ENABLED", "");
    expect(await said(await read())).toEqual([503, { error: "carousels_disabled" }]);
  });

  it("is for a LinkedIn post in the brand's own workspace", async () => {
    for (const ask of [read, (...where: Parameters<typeof at>) => save({ base: 0, carousel: words }, ...where)]) {
      expect(await said(await ask("x"))).toEqual([409, { error: "not_linkedin" }]);
      expect(await said(await ask("gone"))).toEqual([404, { error: "not_found" }]);
      expect(await said(await ask("hub", "ws_b"))).toEqual([404, { error: "not_found" }]);
    }
  });
});
