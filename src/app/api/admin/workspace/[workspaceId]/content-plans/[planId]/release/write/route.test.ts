import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { releaseGraph } from "@/lib/pressReleases/kind";
import { releaseWordsOf } from "@/lib/pressReleases/types";
import { PieceSkillsSchema } from "@/lib/types/brandSkill";
import { ContentPlanSchema } from "@/lib/types/contentPlan";

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const search = vi.hoisted(() => ({ indexPlanAfterSave: vi.fn(), removePlanAfterDelete: vi.fn() }));
vi.mock("@/lib/search/writeThrough", () => search);
const model = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<object>()), generateJsonWithSchema: model }));
vi.mock("@/lib/agents/knowledgeRetrieval", async (importOriginal) => ({ ...(await importOriginal<object>()), retrieveSemanticKnowledgeContext: vi.fn(async () => null) }));

const { POST } = await import("./route");
const { GET, PUT } = await import("../route");
const { POST: APPROVE } = await import("../approve/route");

/** Having the AI write a press release, over the API. Only the AI is stood in for. Wrenfold Cycles, its van and its people are made up. */

const T = "2027-02-01T09:00:00.000Z";
const admin = { tenantId: "ten_wrenfold", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const NEWS = "From Monday our repair van stops in 12 villages with no bike shop. Ida Marsh, our founder, is behind it.";
const ANSWER = {
  headline: "Wrenfold Cycles Sends a Repair Van to 12 Villages",
  place: "",
  date: "",
  opening: "From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop.",
  blocks: [{ kind: "words", text: "The van is red." }, { kind: "quote", text: "So we're coming to them.", person: "Ida Marsh", role: "founder" }],
  about: "Wrenfold Cycles mends bikes.",
};

const PATH = "workspaces/ws_1/content_plans";
let db: FakeFirestore;
const at = (planId = "plan_1", workspaceId = "ws_1") => ({ params: Promise.resolve({ workspaceId, planId }) });
const url = "http://localhost/api/admin/workspace/ws_1/content-plans/plan_1/release";
const json = (method: string, body: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const write = (body: unknown = { base: 0, news: NEWS }, ...where: Parameters<typeof at>) => POST(new Request(`${url}/write`, json("POST", body)), at(...where));
const said = async (res: Response) => [res.status, await res.json()];
const stored = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1"));
const release = (planId = "plan_1") => ContentPlanSchema.parse(db.raw(PATH, planId)).graph.nodes[0]!.release!;

beforeEach(() => {
  vi.clearAllMocks();
  for (const on of ["PRESS_RELEASES_ENABLED", "CONTENT_AI_ORIGINALS_ENABLED", "LOOPS_ENABLED"]) vi.stubEnv(on, "true");
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_wrenfold", { tenantName: "Wrenfold Cycles" });
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_wrenfold", name: "News" });
  db.seed("workspaces", "ws_b", { id: "ws_b", tenantId: "ten_other", name: "Theirs" });
  for (const workspaceId of ["ws_1", "ws_b"]) {
    for (const [id, hubChannel] of [["plan_1", "press_release"], ["plan_2", "newsletter"]] as const) {
      db.seed(`workspaces/${workspaceId}/content_plans`, id, ContentPlanSchema.parse({
        id, tenantId: workspaceId === "ws_1" ? "ten_wrenfold" : "ten_other", workspaceId, name: "Repair van", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel },
        graph: releaseGraph({ name: "Repair van", spark: "" }), createdAt: T, updatedAt: T,
      }));
    }
  }
  session.getAdminContext.mockResolvedValue(member);
  model.mockReset().mockResolvedValue(JSON.stringify(ANSWER));
});
afterEach(() => vi.unstubAllEnvs());

describe("writing a press release over the API", () => {
  it("keeps what somebody typed, and gives back the release with what it followed", async () => {
    expect(await said(await write())).toMatchObject([200, { release: { version: 1, headline: ANSWER.headline }, news: NEWS, warnings: [], skills: null }]);
    expect(stored()).toMatchObject({ scope: { spark: NEWS }, status: "ready" });
    expect(release()).toMatchObject({ version: 1, approved: null });
    expect(search.indexPlanAfterSave).toHaveBeenCalledOnce();
  });

  it("gives a page that lost the answer all of it, when it looks again", async () => {
    const answer = await said(await write());
    expect(await said(await GET(new Request(url), at()))).toEqual(answer);
    // What the draft followed, and what couldn't be read for it, are kept beside it on the piece.
    const plan = stored();
    const skills = PieceSkillsSchema.parse({ used: [{ skillId: "skl_voice", name: "Our voice", version: 2 }] });
    db.seed(PATH, "plan_1", { ...plan, graph: { ...plan.graph, nodes: [{ ...plan.graph.nodes[0]!, warnings: ["ideas_unread"], skills }] } });
    expect(await said(await GET(new Request(url), at()))).toMatchObject([200, { release: { version: 1 }, warnings: ["ideas_unread"], skills }]);
  });

  it("keeps what they typed even when the AI gives nothing", async () => {
    model.mockResolvedValue(null);
    expect(await said(await write())).toEqual([502, { error: "generation_failed" }]);
    expect(stored().scope.spark).toBe(NEWS);
    expect(stored().graph.nodes[0]).toMatchObject({ brief: NEWS, body: "", status: "empty" });
    expect(search.indexPlanAfterSave).not.toHaveBeenCalled();
  });

  it("writes nothing over somebody else's: theirs comes back, and the AI isn't asked", async () => {
    await write();
    await PUT(new Request(url, json("PUT", { base: 1, release: { ...releaseWordsOf(release()), headline: "Theirs" } })), at());
    model.mockClear();
    expect(await said(await write({ base: 1, news: "Other news." }))).toMatchObject([409, { error: "changed", release: { version: 2, headline: "Theirs" } }]);
    expect(model).not.toHaveBeenCalled();
    expect(stored().scope.spark).toBe(NEWS);
  });

  it("writes nothing over an approval the page hasn't seen, and the AI isn't asked", async () => {
    await write();
    const words = releaseWordsOf(release());
    session.getAdminContext.mockResolvedValue(admin);
    await PUT(new Request(url, json("PUT", { base: 1, release: { ...words, place: "Hexley", date: "2027-02-03", blocks: words.blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: true } : b)) } })), at());
    await APPROVE(new Request(`${url}/approve`, json("POST", { version: 2, approved: true })), at());
    model.mockClear();
    expect(await said(await write({ base: 2, approved: null, news: "Other news." }))).toMatchObject([409, { error: "changed", release: { version: 2, approved: { by: "usr_admin" } } }]);
    expect([model.mock.calls.length, stored().scope.spark]).toEqual([0, NEWS]);
    expect(await said(await write({ base: 2, approved: release().approved!.at, news: "Other news." }))).toMatchObject([200, { release: { version: 3, approved: null } }]);
  });

  it("counts one approved as the AI wrote it as kept, and one somebody changed as edited", async () => {
    const counted = () => (sumWeek(db, "ten_wrenfold", loopWeekOf(new Date())) as { c: Record<string, Record<string, { v0: { none: object } }>> }).c.press_release_write!.press_release_write!.v0.none;
    session.getAdminContext.mockResolvedValue(admin);
    const blank = db.raw(PATH, "plan_1")!;
    const approveWith = async (planId: string, change: object = {}) => {
      db.seed(PATH, planId, { ...blank, id: planId });
      await write(undefined, planId);
      const words = releaseWordsOf(release(planId));
      // What a person adds to any release: where and when, and a yes to the quote.
      const finished = { ...words, place: "Hexley", date: "2027-02-03", blocks: words.blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: true } : b)), ...change };
      expect((await PUT(new Request(url, json("PUT", { base: 1, release: finished })), at(planId))).status).toBe(200);
      expect(await said(await APPROVE(new Request(`${url}/approve`, json("POST", { version: 2, approved: true })), at(planId)))).toMatchObject([200, { release: { approved: { by: "usr_admin" } } }]);
    };
    await approveWith("plan_3");
    expect(counted()).toEqual({ made: 1, kept: 1 });
    await approveWith("plan_4", { opening: "A red van will stop in 12 villages." });
    expect(counted()).toMatchObject({ made: 2, kept: 1, edited: 1 });
  });

  it("is refused from another site, while the switch is off, signed out, and for a brand it isn't open to", async () => {
    expect((await POST(new Request(`${url}/write`, { ...json("POST", { base: 0, news: NEWS }), headers: { "sec-fetch-site": "cross-site" } }), at())).status).toBe(403);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    expect(await said(await write())).toEqual([403, { error: "not_included" }]);
    session.getAdminContext.mockResolvedValue(null);
    expect(await said(await write())).toEqual([401, { error: "unauthorized" }]);
    vi.stubEnv("PRESS_RELEASES_ENABLED", "");
    expect(await said(await write())).toEqual([503, { error: "press_releases_disabled" }]);
    expect(model).not.toHaveBeenCalled();
    expect(stored().scope.spark).toBe("");
  });

  it("needs its news, and a press release of the brand's own", async () => {
    for (const nothing of [{ news: NEWS }, { base: 0 }, { base: 0, news: "  " }, { base: 0, news: "x".repeat(4001) }, null]) expect((await write(nothing)).status).toBe(400);
    const theirs = structuredClone(db.raw("workspaces/ws_b/content_plans", "plan_1"));
    expect(await said(await write(undefined, "plan_2"))).toEqual([409, { error: "not_a_release" }]);
    expect(await said(await write(undefined, "gone"))).toEqual([404, { error: "not_found" }]);
    expect(await said(await write(undefined, "plan_1", "ws_b"))).toEqual([404, { error: "not_found" }]);
    expect(db.raw("workspaces/ws_b/content_plans", "plan_1")).toEqual(theirs);
    expect(model).not.toHaveBeenCalled();
  });
});
