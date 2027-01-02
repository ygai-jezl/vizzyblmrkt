import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import { releaseGraph } from "@/lib/pressReleases/kind";

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const search = vi.hoisted(() => ({ indexPlanAfterSave: vi.fn(), removePlanAfterDelete: vi.fn() }));
vi.mock("@/lib/search/writeThrough", () => search);
const model = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<object>()), generateJsonWithSchema: model }));

const { GET, PUT } = await import("./route");
const { POST } = await import("./approve/route");
const plans = await import("../route");
const layOut = await import("../generate/route");
const fillPiece = await import("../nodes/[nodeId]/generate/route");

/** A press release over the API. Wrenfold Cycles, its van and its people are made up. */

const T = "2027-02-01T09:00:00.000Z";
const admin = { tenantId: "ten_wrenfold", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const words = {
  headline: "Wrenfold Cycles Sends a Repair Van to Villages With No Bike Shop",
  place: "Hexley",
  date: "2027-02-03",
  opening: "From Monday, a repair van stops in 12 villages that have no bike shop.",
  blocks: [{ kind: "quote", id: "q1", words: "So we're coming to them.", person: "Ida Marsh", role: "founder", agreed: true }],
  about: "Wrenfold Cycles has mended bikes in Hexley since 2009.",
};

const PATH = "workspaces/ws_1/content_plans";
let db: FakeFirestore;
const at = (planId = "plan_1", workspaceId = "ws_1") => ({ params: Promise.resolve({ workspaceId, planId }) });
const url = "http://localhost/api/admin/workspace/ws_1/content-plans/plan_1/release";
const json = (method: string, body: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const read = (...where: Parameters<typeof at>) => GET(new Request(url), at(...where));
const save = (body: unknown, ...where: Parameters<typeof at>) => PUT(new Request(url, json("PUT", body)), at(...where));
const approve = (body: unknown, ...where: Parameters<typeof at>) => POST(new Request(`${url}/approve`, json("POST", body)), at(...where));
const said = async (res: Response) => [res.status, await res.json()];
const stored = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1")).graph.nodes[0]!;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_wrenfold");
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_wrenfold", name: "News" });
  db.seed("workspaces", "ws_b", { id: "ws_b", tenantId: "ten_other", name: "Theirs" });
  for (const workspaceId of ["ws_1", "ws_b"]) {
    for (const [id, hubChannel] of [["plan_1", "press_release"], ["plan_2", "newsletter"]] as const) {
      db.seed(`workspaces/${workspaceId}/content_plans`, id, ContentPlanSchema.parse({
        id, tenantId: workspaceId === "ws_1" ? "ten_wrenfold" : "ten_other", workspaceId, name: "Repair van", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel },
        graph: releaseGraph({ name: "Repair van", spark: "A repair van for villages with no bike shop." }), createdAt: T, updatedAt: T,
      }));
    }
  }
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("a press release over the API", () => {
  it("starts empty, and is kept with a version, read back and found by search", async () => {
    expect(await said(await read())).toMatchObject([200, { release: { version: 0, headline: "", approved: null } }]);
    expect(await said(await save({ base: 0, release: words }))).toMatchObject([200, { release: { version: 1, headline: words.headline, blocks: [{ agreed: { by: "usr_admin" } }] } }]);
    expect(await said(await read())).toMatchObject([200, { release: { version: 1, opening: words.opening } }]);
    expect(search.indexPlanAfterSave.mock.calls[0]![1].graph.nodes[0].body).toContain("# Wrenfold Cycles Sends a Repair Van");
  });

  it("gives the other person's back instead of writing over it", async () => {
    await save({ base: 0, release: words });
    expect(await said(await save({ base: 0, release: { ...words, headline: "Mine" } }))).toMatchObject([409, { error: "changed", release: { version: 1, headline: words.headline } }]);
  });

  it("takes a half written one, and says what it can't take", async () => {
    expect((await save({ base: 0, release: { headline: "A van", blocks: [{ kind: "quote", id: "a" }] } })).status).toBe(200);
    expect(await said(await save({ base: 1, release: { ...words, date: "2027-02-30" } }))).toMatchObject([400, { error: "invalid_input", issues: [expect.stringContaining("release.date")] }]);
    for (const nothing of [{ release: words }, { base: 0 }, null]) expect((await save(nothing)).status).toBe(400);
    expect(await said(await save({ base: 1, release: { ...words, blocks: Array.from({ length: 9 }, (_, i) => ({ kind: "words", id: `w${i}`, text: "x".repeat(2900) })) } }))).toEqual([413, { error: "too_long" }]);
    expect(stored().release).toMatchObject({ version: 1, headline: "A van" });
  });

  it("is approved by an admin only, and only once it is finished", async () => {
    await save({ base: 0, release: { ...words, place: "" } });
    expect(await said(await approve({ version: 1, approved: true }))).toEqual([409, { error: "not_ready", missing: ["Add the place."] }]);
    await save({ base: 1, release: words });
    session.getAdminContext.mockResolvedValue(member);
    expect(await said(await approve({ version: 2, approved: true }))).toEqual([403, { error: "forbidden" }]);
    session.getAdminContext.mockResolvedValue(admin);
    expect(await said(await approve({ version: 1, approved: true }))).toMatchObject([409, { error: "changed", release: { version: 2 } }]);
    expect(stored().status).toBe("generated");
    expect(await said(await approve({ version: 2, approved: true }))).toMatchObject([200, { release: { version: 2, approved: { by: "usr_admin" } } }]);
    expect(stored().status).toBe("approved");
    expect(await said(await approve({ version: 2, approved: false }))).toMatchObject([200, { release: { version: 2, approved: null } }]);
    expect(stored().status).toBe("generated");
    for (const nothing of [{ version: 2 }, { approved: true }, null]) expect((await approve(nothing)).status).toBe(400);
  });

  it("gives back an approval the page hasn't seen, instead of taking it off", async () => {
    await save({ base: 0, release: words });
    await approve({ version: 1, approved: true });
    const { at: when } = stored().release!.approved!;
    const mine = { ...words, headline: "Mine" };
    for (const approved of [null, "2027-01-31T09:00:00.000Z"]) expect(await said(await save({ base: 1, approved, release: mine }))).toMatchObject([409, { error: "changed", release: { version: 1, approved: { by: "usr_admin", at: when } } }]);
    expect(stored().status).toBe("approved");
    for (const nonsense of [7, "", {}]) expect((await save({ base: 1, approved: nonsense, release: mine })).status).toBe(400);
    expect(await said(await save({ base: 1, approved: when, release: mine }))).toMatchObject([200, { release: { version: 2, headline: "Mine", approved: null } }]);
  });

  it("starts with the About of the last one an admin approved", async () => {
    const PLAN = db.raw(PATH, "plan_1") as object;
    db.seed(PATH, "plan_3", { ...PLAN, id: "plan_3" });
    const about = async () => (await said(await read("plan_3")))[1].release.about;
    session.getAdminContext.mockResolvedValue(member);
    await save({ base: 0, release: words });
    expect(await about()).toBe("");
    session.getAdminContext.mockResolvedValue(admin);
    await approve({ version: 1, approved: true });
    expect(await about()).toBe(words.about);
    // Changed in one that isn't approved, or taken back, it stays the brand's.
    await save({ base: 1, release: { ...words, about: "We mend bikes." } });
    await approve({ version: 2, approved: true });
    await approve({ version: 2, approved: false });
    await save({ base: 2, release: { ...words, about: "Not yet." } });
    expect(await about()).toBe("We mend bikes.");
  });

  it("can't be changed, approved or scheduled through the older save, which any member may use", async () => {
    await save({ base: 0, release: words });
    session.getAdminContext.mockResolvedValue(member);
    const put = (body: unknown) => plans.PUT(new Request(url, json("PUT", body)), at());
    const before = stored();
    expect(await said(await put({ graph: { nodes: [{ ...before, status: "approved", body: "My words." }], edges: [] } }))).toEqual([409, { error: "press_release" }]);
    // Scheduling a workflow counts as approving it, and nothing posts a release.
    expect(await said(await put({ status: "scheduled" }))).toEqual([409, { error: "press_release" }]);
    expect(stored()).toEqual(before);
    // Its name may change there, and it may be archived, as any workflow's may.
    expect((await put({ name: "Van" })).status).toBe(200);
    expect((await put({ status: "archived" })).status).toBe(200);
    expect(stored()).toEqual(before);
  });

  it("can't be laid out or written again through the routes other pieces use", async () => {
    await save({ base: 0, release: words });
    await approve({ version: 1, approved: true });
    session.getAdminContext.mockResolvedValue(member);
    const before = structuredClone(db.raw(PATH, "plan_1"));
    const piece = stored();
    expect(await said(await layOut.POST(new Request(url, { method: "POST" }), at()))).toMatchObject([200, { plan: { status: "ready", graph: { nodes: [piece] } } }]);
    expect(await said(await fillPiece.POST(new Request(url, { method: "POST" }), { params: Promise.resolve({ workspaceId: "ws_1", planId: "plan_1", nodeId: piece.id }) }))).toEqual([409, { error: "press_release" }]);
    expect(db.raw(PATH, "plan_1")).toEqual(before);
    expect(model).not.toHaveBeenCalled();
  });

  it("is refused from another site, while the switch is off, signed out, and for a brand it isn't open to", async () => {
    const elsewhere = { headers: { "sec-fetch-site": "cross-site" } };
    expect((await PUT(new Request(url, { ...json("PUT", { base: 0, release: words }), ...elsewhere }), at())).status).toBe(403);
    expect((await POST(new Request(url, { ...json("POST", { version: 1, approved: true }), ...elsewhere }), at())).status).toBe(403);
    const asks = [() => read(), () => save({ base: 0, release: words }), () => approve({ version: 1, approved: true })];
    const all = async () => Promise.all(asks.map(async (ask) => said(await ask())));
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    expect(await all()).toEqual(asks.map(() => [403, { error: "not_included" }]));
    session.getAdminContext.mockResolvedValue(null);
    expect(await all()).toEqual(asks.map(() => [401, { error: "unauthorized" }]));
    vi.stubEnv("PRESS_RELEASES_ENABLED", "");
    expect(await all()).toEqual(asks.map(() => [503, { error: "press_releases_disabled" }]));
    expect(stored().release).toBeUndefined();
  });

  it("is a press release, in the brand's own workspace", async () => {
    const theirs = structuredClone(db.raw("workspaces/ws_b/content_plans", "plan_1"));
    for (const ask of [read, (...where: Parameters<typeof at>) => save({ base: 0, release: words }, ...where), (...where: Parameters<typeof at>) => approve({ version: 1, approved: true }, ...where)]) {
      expect(await said(await ask("plan_2"))).toEqual([409, { error: "not_a_release" }]);
      expect(await said(await ask("gone"))).toEqual([404, { error: "not_found" }]);
      expect(await said(await ask("plan_1", "ws_b"))).toEqual([404, { error: "not_found" }]);
      // Somebody else's workspace id on the brand's own plan finds nothing either.
      expect(await said(await ask("plan_1", "ws_gone"))).toEqual([404, { error: "not_found" }]);
    }
    expect(db.raw("workspaces/ws_b/content_plans", "plan_1")).toEqual(theirs);
  });
});
