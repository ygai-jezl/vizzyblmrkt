import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

// The Create wizard's suggested angle, end to end on the brand's own store (AI_DRAFTS_KEPT_ENABLED,
// Work task 56): the suggest route keeps each angle and hands back its id, Suggest another keeps the
// one showing as a no, and Create uses the one sent back as written or as edited. Made up brand.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const suggest = vi.hoisted(() => ({ suggestAngle: vi.fn() }));
vi.mock("@/lib/content/create/suggestAngle", async (original) => ({ ...(await original<typeof import("@/lib/content/create/suggestAngle")>()), suggestAngle: suggest.suggestAngle }));
vi.mock("@/lib/content/blog/liveWatchWake", () => ({ wakeLiveWatch: async () => undefined }));
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: async () => undefined }));

const { POST: create } = await import("./route");
const { POST: suggestRoute } = await import("./suggest-angle/route");
const { forTenant } = await import("@/lib/tenant");
const { readDraft } = await import("@/lib/aiDrafts/keep");
const { __resetRateLimitState } = await import("@/lib/tenant/rateLimit");

const admin: TenantContext = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const params = { params: Promise.resolve({ workspaceId: "ws_1" }) };
const ANGLE = "Bread that keeps a week starts with a slow starter.";
const ask = (body: Record<string, unknown> = {}) =>
  suggestRoute(new Request("http://localhost/api/admin/workspace/ws_1/content-plans/suggest-angle", { method: "POST", headers: { "content-type": "application/json", host: "localhost" }, body: JSON.stringify(body) }), params);
const make = (spark: string, extra: Record<string, unknown> = {}) =>
  create(
    new Request("http://localhost/api/admin/workspace/ws_1/content-plans", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Keeping bread", strategy: { objective: "brand_visibility", hubUrl: null }, scope: { topics: [], spark }, knowledge: {}, topology: { hubChannel: "newsletter", spokeChannels: [] }, ...extra }),
    }),
    params,
  );
const pairsOf = async (id: string) => (await readDraft(admin, id, { db: store.db as FakeFirestore }))!.pairs;

beforeEach(async () => {
  vi.clearAllMocks();
  __resetRateLimitState();
  vi.stubEnv("CREATE_SUGGEST_ANGLE_ENABLED", "true");
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  store.db = new FakeFirestore();
  session.getAdminContext.mockResolvedValue(admin);
  suggest.suggestAngle.mockResolvedValue({ ok: true, spark: ANGLE, basis: "brand" });
  await forTenant(admin, store.db as FakeFirestore).workspaces.create("ws_1", { name: "Hearth Bakery", createdAt: "2026-11-01T00:00:00.000Z" } as never);
});
afterEach(() => vi.unstubAllEnvs());

describe("the wizard's suggested angle", () => {
  it("a no on Suggest another, then the next one used as edited on Create", async () => {
    const first = (await (await ask()).json()) as { spark: string; draftId: string };
    expect(first.draftId).toMatch(/^ad_an_[a-f0-9]{20}$/);
    const second = (await (await ask({ previous: ANGLE, draftId: first.draftId })).json()) as { draftId: string };
    expect(await pairsOf(first.draftId)).toEqual([expect.objectContaining({ trigger: "suggest_another", declined: true })]);
    expect((await make("Bread that keeps a week starts with a cold, slow starter.", { angleDraftId: second.draftId })).status).toBe(200);
    expect(await pairsOf(second.draftId)).toEqual([expect.objectContaining({ trigger: "create", measures: expect.objectContaining({ changed: 1, keptAsMade: false }) })]);
  });

  it("a Suggest another that fails leaves the angle showing for Create, not turned down", async () => {
    const { draftId } = (await (await ask()).json()) as { draftId: string };
    suggest.suggestAngle.mockResolvedValueOnce({ ok: false, error: "model_unavailable", status: 502 });
    expect((await ask({ previous: ANGLE, draftId })).status).toBe(502);
    expect(await pairsOf(draftId)).toEqual([]);
    expect((await make(ANGLE, { angleDraftId: draftId })).status).toBe(200);
    expect(await pairsOf(draftId)).toEqual([expect.objectContaining({ trigger: "create", measures: expect.objectContaining({ keptAsMade: true }) })]);
  });

  it("creates as before with no id, an id of another shape, or the switch off", async () => {
    const { draftId } = (await (await ask()).json()) as { draftId: string };
    expect((await make(ANGLE)).status).toBe(200);
    expect((await make(ANGLE, { angleDraftId: "not-an-angle" })).status).toBe(200);
    expect(await pairsOf(draftId)).toEqual([]);
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect(await (await ask()).json()).toEqual({ spark: ANGLE, basis: "brand" });
    expect((await make(ANGLE, { angleDraftId: draftId })).status).toBe(200);
    expect(await pairsOf(draftId)).toEqual([]);
  });
});
