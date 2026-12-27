import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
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
const { deleteContentPlan } = await import("@/lib/tenant/workspaceContent");
const { readDraft } = await import("@/lib/aiDrafts/keep");
const { __resetRateLimitState } = await import("@/lib/tenant/rateLimit");

const admin: TenantContext = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const params = { params: Promise.resolve({ workspaceId: "ws_1" }) };
const ANGLE = "Bread that keeps a week starts with a slow starter.";
const MADE = { unstamped: "loops_off" };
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
  suggest.suggestAngle.mockResolvedValue({ ok: true, spark: ANGLE, basis: "brand", made: MADE });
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

  it("three angles then Create read as one chain, in order, and a wizard that was closed is never paired", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const about = { questionId: "q_1", subjectId: "sub_1" };
    suggest.suggestAngle.mockResolvedValue({ ok: true, spark: ANGLE, basis: "map", about, made: MADE });
    const next = async (draftId: string | null) => (await (await ask({ previous: ANGLE, draftId })).json()) as { draftId: string };
    const one = await next(null);
    // What it was suggested for stays on the server.
    expect(one).toEqual({ spark: ANGLE, basis: "map", draftId: one.draftId });
    const two = await next(one.draftId);
    const three = await next(two.draftId);
    const closed = await next(null);
    const { plan } = (await (await make(ANGLE, { angleDraftId: three.draftId })).json()) as { plan: { id: string } };
    const read = async (id: string) => (await readDraft(admin, id, { db: store.db as FakeFirestore }))!;
    const used = await read(three.draftId);
    expect(used).toMatchObject({ planId: plan.id, pairedAt: used.pairs[0]!.final.at });
    expect(used.angle).toEqual({ ...about, after: two.draftId });
    const passed = await read(two.draftId);
    expect(passed.pairs).toEqual([expect.objectContaining({ declined: true })]);
    expect(passed.angle).toEqual({ ...about, after: one.draftId });
    expect((await read(one.draftId)).angle).toEqual({ ...about, after: null });
    for (const id of [one.draftId, two.draftId, closed.draftId]) for (const k of ["pairedAt", "planId"]) expect(await read(id)).not.toHaveProperty(k);
    expect((await read(closed.draftId)).pairs).toEqual([]);
    // An id that wasn't an angle of this brand's is never the one it replaced.
    expect((await read((await next("ad_an_ffffffffffffffffffff")).draftId)).angle?.after).toBeNull();
    // Deleting the plan takes the angle it was made from with it.
    await deleteContentPlan(admin, "ws_1", plan.id, store.db as FakeFirestore);
    expect(await readDraft(admin, three.draftId, { db: store.db as FakeFirestore })).toBeNull();
    expect((await read(two.draftId)).pairs).toHaveLength(1);
  });

  it("keeps the learnings an angle was written with on its record, and counts every answer against them", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    vi.stubEnv("LOOPS_ENABLED", "true");
    const made = { made: "m1.content_angle.3.l", kind: "content_angle", scope: "content_angle", v: 3, arm: "learned", items: ["r1"], tokens: { rules: 9, examples: 0 }, prompt: null, at: "2027-01-10T10:00:00.000Z" };
    suggest.suggestAngle.mockResolvedValue({ ok: true, spark: ANGLE, basis: "brand", about: { questionId: null, subjectId: null }, made });
    const one = (await (await ask()).json()) as { draftId: string };
    const two = (await (await ask({ previous: ANGLE, draftId: one.draftId })).json()) as { draftId: string };
    await make(ANGLE, { angleDraftId: two.draftId });
    const db = store.db as FakeFirestore;
    for (const id of [one.draftId, two.draftId]) expect((await readDraft(admin, id, { db }))!.original.made).toEqual(made);
    expect(sumWeek(db, admin.tenantId, loopWeekOf(new Date()))).toMatchObject({ c: { content_angle: { content_angle: { v3: { learned: { made: 2, declined: 1, kept: 1 } } } } } });
  });

  it("the plan's name and question stay on the plan, where a person can reword them: a search it was opened with is never copied", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    suggest.suggestAngle.mockResolvedValue({ ok: true, spark: ANGLE, basis: "brand", about: { questionId: null, subjectId: null }, made: MADE });
    const search = "nora okafor sourdough class";
    const { draftId } = (await (await ask({ name: search, question: search })).json()) as { draftId: string };
    const article = { name: search, topology: { hubChannel: "blog", spokeChannels: [] }, blog: { primaryQuestion: search, buyerQuestions: "" } };
    const { plan } = (await (await make(ANGLE, { ...article, angleDraftId: draftId })).json()) as { plan: { id: string; blog: { primaryQuestion: string } } };
    expect(plan.blog.primaryQuestion).toBe(search);
    const db = store.db as FakeFirestore;
    expect(await readDraft(admin, draftId, { db })).toMatchObject({ planId: plan.id, pairedAt: expect.any(String) });
    expect(JSON.stringify(db.dump("ai_drafts"))).not.toMatch(/okafor|sourdough class/i);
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
