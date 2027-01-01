import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentGraphSchema, ContentPlanSchema } from "@/lib/types/contentPlan";
import { CarouselSkillsSchema, PieceSkillsSchema, type CarouselSkills, type PieceSkills } from "@/lib/types/brandSkill";
import { markNotForPiece } from "@/lib/brandSkills/uses";
import { createContentPlan, saveCarousel, setNotForPiece, updateContentPlan, updateContentPlanNode } from "./workspaceContent";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { TenantContext } from "./types";
import { forTenant } from "./index";

/** The skills a piece was written with are the server's record: a canvas Save can't set, change or
 *  clear them, and a "Not for this" stays with the piece (BRAND_SKILLS_WRITERS_ENABLED). */

const PATH = "workspaces/ws_1/content_plans";
const T = "2020-01-01T00:00:00.000Z";
const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { ...A, tenantId: "ten_B" };
const S1 = `bs_${"1".repeat(32)}`;
const S2 = `bs_${"2".repeat(32)}`;
const USE = `bsu_${"a".repeat(32)}`;
const place = { workspaceId: "ws_1", planId: "plan_1", nodeId: "n1" };
const kept = (over: Partial<PieceSkills> = {}) => PieceSkillsSchema.parse({ used: [{ skillId: S1, version: 1, name: "Restock post", useId: USE }], from: "abc", ...over });
const node = { id: "n1", type: "spoke" as const, channel: "linkedin", role: "LinkedIn Post", position: { x: 0, y: 0 }, body: "Words.", status: "generated" as const };

let db: FakeFirestore;
const seed = (...nodes: Record<string, unknown>[]) => {
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_A", name: "Blog posts" });
  db.seed(PATH, "plan_1", ContentPlanSchema.parse({ id: "plan_1", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes, edges: [] }, createdAt: T, updatedAt: T }));
};
const stored = () => {
  const raw = db.raw(PATH, "plan_1") as Record<string, unknown>;
  return ((raw["graph.nodes"] as unknown[]) ?? (raw.graph as { nodes: unknown[] }).nodes) as Array<{ id: string; body: string; skills?: PieceSkills; carouselSkills?: CarouselSkills }>;
};
const save = (...nodes: Record<string, unknown>[]) => updateContentPlan(A, "ws_1", "plan_1", { graph: ContentGraphSchema.parse({ nodes, edges: [] }) }, db);

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
  vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a piece's skills through saves", () => {
  it("stay as stored when a canvas Save leaves them out, changes them or makes them up", async () => {
    seed({ ...node, skills: kept({ not: [S2] }) }, { ...node, id: "n2" }, { ...node, id: "n3", skills: kept() });
    await save({ ...node, body: "My words." }, { ...node, id: "n2", skills: kept() }, { ...node, id: "n3", skills: null }, { ...node, id: "n4", skills: kept() });
    const [n1, n2, n3, n4] = stored();
    expect(n1).toMatchObject({ body: "My words.", skills: kept({ not: [S2] }) });
    expect(n2).not.toHaveProperty("skills");
    expect(n3!.skills).toEqual(kept());
    expect(n4).not.toHaveProperty("skills");
  });

  it("aren't taken from whoever makes a workflow", async () => {
    const plan = ContentPlanSchema.parse({ id: "x", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes: [{ ...node, skills: kept() }], edges: [] }, createdAt: T, updatedAt: T });
    const made = await createContentPlan(A, "ws_1", plan as never, db);
    expect(made.graph.nodes[0]).not.toHaveProperty("skills");
  });

  it("a record this copy can't read doesn't lose the workflow", () => {
    const read = ContentGraphSchema.parse({ nodes: [{ ...node, skills: { used: "?" } }], edges: [] });
    expect(read.nodes[0]!.body).toBe("Words.");
    expect(read.nodes[0]!.skills).toBeUndefined();
  });
});

describe("the skills a post's carousel was written with", () => {
  const slides = (headline: string) => ({ title: "Bread", slides: [{ kind: "words" as const, id: "a", headline, points: [] }] });
  const written = (over: Partial<CarouselSkills> = {}) => CarouselSkillsSchema.parse({ ...kept(), ask: "Show a day", ...over });
  const post = { ...node, carousel: { ...slides("One"), version: 1 } };

  it("are kept with the slides, and stay when somebody changes one of them", async () => {
    seed(node);
    expect(await saveCarousel(A, place, slides("One"), 0, db, { skills: written() })).toMatchObject({ ok: true });
    expect(stored()[0]!.carouselSkills).toEqual(written());
    await saveCarousel(A, place, slides("Two"), 1, db);
    expect(stored()[0]!.carouselSkills).toEqual(written());
    expect(stored()[0]).not.toHaveProperty("skills");
  });

  it("go with slides written without any, and with the last slide, and what isn't for it stays said", async () => {
    seed({ ...post, carouselSkills: written({ not: [S2] }) });
    await saveCarousel(A, place, slides("Two"), 1, db, { skills: null });
    expect(stored()[0]!.carouselSkills).toMatchObject({ used: [], ask: "", not: [S2] });
    await saveCarousel(A, place, slides("Three"), 2, db, { skills: written() });
    expect(stored()[0]!.carouselSkills).toEqual(written({ not: [S2] }));
    await saveCarousel(A, place, { title: "", slides: [] }, 3, db);
    expect(stored()[0]!.carouselSkills).toMatchObject({ used: [], not: [S2] });
    seed({ ...post, carouselSkills: written() });
    await saveCarousel(A, place, { title: "", slides: [] }, 1, db);
    expect(stored()[0]).not.toHaveProperty("carouselSkills");
  });

  it("are never what a canvas Save or a new workflow says they are", async () => {
    seed({ ...post, carouselSkills: written() }, { ...post, id: "n2" });
    await save({ ...post, carouselSkills: null }, { ...post, id: "n2", carouselSkills: written() }, { ...post, id: "n3", carouselSkills: written() });
    const [n1, n2, n3] = stored();
    expect(n1!.carouselSkills).toEqual(written());
    for (const n of [n2, n3]) expect(n).not.toHaveProperty("carouselSkills");
    const made = await createContentPlan(A, "ws_1", { ...ContentPlanSchema.parse({ id: "x", tenantId: "ten_A", workspaceId: "ws_1", name: "P", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes: [{ ...node, carouselSkills: written() }], edges: [] }, createdAt: T, updatedAt: T }) } as never, db);
    expect(made.graph.nodes[0]).not.toHaveProperty("carouselSkills");
  });

  it("are told apart from the post's own when one isn't for the slides", async () => {
    seed({ ...post, skills: kept(), carouselSkills: written() });
    expect(await markNotForPiece(A, S1, null, { ...place, part: "carousel" }, { db })).toEqual({ ok: true, value: null });
    expect(stored()[0]).toMatchObject({ skills: { not: [] }, carouselSkills: { not: [S1], ask: "Show a day", used: [{ skillId: S1 }] } });
  });
});

describe("Not for this on a piece", () => {
  it("stays when the writer keeps its own record at the same time", async () => {
    seed({ ...node, skills: kept() });
    expect(await setNotForPiece(A, place, S1, db)).toBe(true);
    // The writer read the piece before the press, so its record doesn't have it.
    await updateContentPlanNode(A, "ws_1", "plan_1", "n1", { body: "Fresh.", skills: kept({ from: "def" }), made: { unstamped: "nothing_made" } }, db);
    expect(stored()[0]).toMatchObject({ body: "Fresh.", skills: { from: "def", not: [S1] } });
  });

  it("touches only that piece, in the brand's own workflow", async () => {
    seed({ ...node, skills: kept() }, { ...node, id: "n2", skills: kept() });
    expect(await setNotForPiece(B, place, S1, db)).toBe(false);
    expect(await setNotForPiece(A, { ...place, nodeId: "gone" }, S1, db)).toBe(false);
    expect(await setNotForPiece(A, { ...place, planId: "gone" }, S1, db)).toBe(false);
    expect(stored().map((n) => n.skills!.not)).toEqual([[], []]);
    await setNotForPiece(A, place, S1, db);
    expect(stored().map((n) => n.skills!.not)).toEqual([[S1], []]);
    expect(stored()[0]).toMatchObject({ body: "Words.", skills: { used: kept().used } });
  });

  it("marks the kept use too, and holds without one", async () => {
    seed({ ...node, skills: kept() });
    const uses = forTenant(A, db).brandSkillUses;
    await uses.create(USE, { skillId: S1, version: 1, by: "writer", job: "posts", ms: 1, tokens: 1, notForThis: false, createdAt: T });
    expect(await markNotForPiece(A, S1, USE, place, { db })).toEqual({ ok: true, value: null });
    expect((await uses.getById(USE))?.notForThis).toBe(true);
    expect((await markNotForPiece(A, S2, null, place, { db })).ok).toBe(true);
    // A use that isn't this skill's, or isn't there, never stops the piece being told.
    expect((await markNotForPiece(A, S2, `bsu_${"f".repeat(32)}`, place, { db })).ok).toBe(true);
    expect(stored()[0]!.skills!.not).toEqual([S1, S2]);
  });

  it("is refused for another brand's workflow, for what isn't a skill, and with the switch off", async () => {
    seed({ ...node, skills: kept() });
    expect(await markNotForPiece(B, S1, USE, place, { db })).toMatchObject({ ok: false, status: 404 });
    expect(await markNotForPiece(A, "bs_x", USE, place, { db })).toMatchObject({ ok: false, status: 404 });
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "");
    expect(await markNotForPiece(A, S1, USE, place, { db })).toMatchObject({ ok: false, status: 503 });
    expect(stored()[0]!.skills!.not).toEqual([]);
  });
});
