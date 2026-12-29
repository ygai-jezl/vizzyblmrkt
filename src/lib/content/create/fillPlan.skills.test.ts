import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({ text: vi.fn(), timed: vi.fn(), pick: vi.fn() }));
vi.mock("@/lib/agents/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/agents/gemini")>()),
  generateText: model.text,
  generateTextWithDeadline: model.timed,
  generateJsonWithSchema: model.pick,
}));
vi.mock("@/lib/agents/knowledgeRetrieval", async (original) => ({ ...(await original<object>()), retrieveSemanticKnowledgeContext: vi.fn(async () => null) }));
vi.mock("./activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: vi.fn(async () => undefined) }));
vi.mock("@/lib/content/blog/liveWatchWake", () => ({ wakeLiveWatch: vi.fn(async () => undefined) }));
const templates = vi.hoisted(() => ({ getTemplate: vi.fn(async (): Promise<unknown> => null) }));
vi.mock("@/lib/tenant/workspaceContent", async (original) => ({ ...(await original<object>()), ...templates }));
const plans = vi.hoisted(() => ({ brandCanUse: vi.fn(async () => true) }));
vi.mock("@/lib/plans/brandAccess", async (original) => ({ ...(await original<object>()), ...plans }));

import { memoryFiles, writeSkill } from "@/lib/brandSkills/testing/skills";
import { SKILLS_MS } from "@/lib/brandSkills/writers/forPieces";
import { saveSkill, turnOff, turnOn } from "@/lib/brandSkills/store";
import { markNotForPiece } from "@/lib/brandSkills/uses";
import { keepOutline, makeOutline } from "@/lib/content/blog/articleOutline";
import { restoreVersion } from "@/lib/content/blog/versions";
import { SAMPLE_ARTICLE } from "@/lib/content/blog/testing/sampleArticle";
import { samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { seedClipping, seedNewsletter } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { updateContentPlan } from "@/lib/tenant/workspaceContent";
import type { BrandSkillJob, PieceSkills } from "@/lib/types/brandSkill";
import { BlogOutlineSchema, ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { fillPlanNode, type FillDeps } from "./fillPlan";

/**
 * A brand's skills in the pieces of a content workflow (BRAND_SKILLS_WRITERS_ENABLED, Work task 86),
 * for a made-up plant shop: what each writer is given, what the piece keeps, and what happens when a
 * skill isn't for a piece, changes, or can't be checked. Only the model is stood in for.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "member" };
const B: TenantContext = { ...A, tenantId: "ten_B", userId: "usr_b" };
const PLANS = "workspaces/ws1/content_plans";
const at = { position: { x: 0, y: 0 } };

const OUTLINE = JSON.stringify({ question: "Q?", answer: "Weekly.", format: "guide", sections: [{ heading: "One", claim: "c", evidence: [], missing: "" }, { heading: "Two", claim: "c", evidence: [], missing: "" }], missing: [] });

let db: FakeFirestore;
const files = memoryFiles();

const HUB = { id: "hub", type: "hub", channel: "blog", role: "Hub: Blog", brief: "How to water a fern.", body: SAMPLE_ARTICLE, status: "generated", ...at };
const POST = { id: "post", type: "spoke", channel: "linkedin", role: "Post: LinkedIn", brief: "The fern is back.", ...at };
const MAIL = { id: "mail", type: "email", channel: "email", role: "Email 1", brief: "Say the fern is back.", ...at };
const LETTER = { id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", brief: "Ferns this week.", ...at };

function planOf(nodes: object[], over: Record<string, unknown> = {}): ContentPlan {
  const plan = ContentPlanSchema.parse({ ...samplePlan(), graph: { nodes, edges: [] }, ...over });
  db.seed(PLANS, plan.id, plan as unknown as Record<string, unknown>);
  return plan;
}
const stored = (): ContentPlan => ContentPlanSchema.parse(db.raw(PLANS, "plan_1"));
const nodeOf = (id: string) => stored().graph.nodes.find((n) => n.id === id)!;
/** Write one piece of the stored plan, as the canvas, Vizzy or the autopilot does. */
const write = (nodeId: string, deps: FillDeps = {}) => fillPlanNode(A, { workspace: { id: "ws1" }, plan: stored(), nodeId }, { db, loadMap: async () => null, ...deps });
/** What the writer was last asked, whichever call it used; an outline is another thing. */
const told = () =>
  [model.timed, model.text]
    .flatMap((m) => m.mock.calls.map((c, i) => ({ prompt: String(c[0]), order: m.mock.invocationCallOrder[i]! })))
    .filter((c) => !c.prompt.startsWith("Plan ONE"))
    .sort((a, b) => a.order - b.order)
    .at(-1)!.prompt;
const picks = (...skills: number[]) => JSON.stringify({ pieces: [{ piece: 1, skills }] });
const skill = (name: string, jobs: BrandSkillJob[], instructions = `How we do ${name}.`, ctx = A) => writeSkill(ctx, { name, jobs, instructions }, { db, files });
const uses = () => db.dump("brand_skill_uses");

beforeEach(() => {
  db = new FakeFirestore();
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Leaf & Co" });
  vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
  vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
  vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
  plans.brandCanUse.mockReset().mockResolvedValue(true);
  const answer = async (prompt: string) =>
    prompt.startsWith("Plan ONE blog article") ? OUTLINE : prompt.includes("META_TITLE") ? `META_TITLE: T\nMETA_DESCRIPTION: D\nSLUG: s\n---\n${SAMPLE_ARTICLE}` : JSON.stringify({ subject: "Back", previewText: "p", subjectVariants: [], body: "The fern is back." });
  model.text.mockReset().mockImplementation(answer);
  model.timed.mockReset().mockImplementation(answer);
  model.pick.mockReset().mockResolvedValue(picks(1));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what each writer is given", () => {
  const pieces: Array<[string, BrandSkillJob, object[], string]> = [
    ["an article", "articles", [{ ...HUB, body: "" }], "hub"],
    ["a post", "posts", [HUB, POST], "post"],
    ["a workflow email", "emails", [HUB, MAIL], "mail"],
    ["a newsletter", "newsletters", [LETTER], "hub"],
  ];

  it.each(pieces)("%s: the brand's skill, under its brief, and the piece keeps which one", async (_what, job, nodes, id) => {
    const skillId = await skill("Fern care", [job], "Say the pot size first.");
    planOf(nodes);
    expect(await write(id)).toMatchObject({ ok: true, node: { status: "generated" } });
    const prompt = told();
    expect(prompt).toContain('<brand_skill name="Fern care">\nSay the pot size first.\n</brand_skill>');
    const brief = (nodes.find((n) => (n as { id: string }).id === id) as { brief: string }).brief;
    expect(prompt.indexOf(brief)).toBeGreaterThan(-1);
    expect(prompt.indexOf(brief)).toBeLessThan(prompt.indexOf("<brand_skills>\n"));
    const kept = nodeOf(id).skills!;
    expect(kept).toMatchObject({ used: [{ skillId, version: 1, name: "Fern care", useId: expect.stringMatching(/^bsu_/) }], unread: false, not: [] });
    expect(uses()).toHaveLength(1);
    expect(db.raw("brand_skill_uses", kept.used[0]!.useId!)).toMatchObject({ tenantId: "ten_A", skillId, version: 1, by: "writer", job, notForThis: false });
  });

  it.each(pieces)("%s: the prompt it has today with the switch off, and with it on but no skill that fits", async (_what, job, nodes, id) => {
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "");
    await skill("Fern care", [job]);
    planOf(nodes);
    await write(id);
    const today = told();
    expect(today).not.toMatch(/\[\[|brand_skill/);
    expect(model.pick).not.toHaveBeenCalled();
    expect(uses()).toEqual([]);
    expect(nodeOf(id)).not.toHaveProperty("skills");

    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    model.pick.mockResolvedValue(picks());
    planOf(nodes);
    await write(id);
    expect(told()).toBe(today);
    // Only what it was picked from is kept, so nothing shows and the same brief isn't checked again.
    expect(nodeOf(id).skills).toMatchObject({ used: [], unread: false, from: expect.stringMatching(/^[0-9a-f]{16}$/) });
    await write(id);
    expect(model.pick).toHaveBeenCalledTimes(1);
  });

  it("asks nothing when no skill is ticked for the job, and keeps nothing on the piece", async () => {
    await skill("Fern care", ["articles"]);
    planOf([HUB, POST]);
    await write("post");
    expect(model.pick).not.toHaveBeenCalled();
    expect(nodeOf("post")).not.toHaveProperty("skills");
  });

  it("never asks for a post whose article isn't written yet", async () => {
    await skill("Fern care", ["posts"]);
    planOf([{ ...HUB, body: "" }, POST]);
    expect(await write("post")).toMatchObject({ node: { status: "error", warnings: ["generate_hub_first"] } });
    expect(model.pick).not.toHaveBeenCalled();
  });

  it("never gives one brand's writer another brand's skill", async () => {
    await skill("Theirs", ["posts"], "Their secret recipe.", B);
    await skill("Fern care", ["posts"]);
    planOf([HUB, POST]);
    await write("post");
    expect(String(model.pick.mock.calls[0]![0])).not.toContain("Theirs");
    expect(told()).not.toContain("Their secret recipe.");
  });

  it("reads what an issue of the brand's newsletter is about in the clippings saved for it", async () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    seedNewsletter(db, "ten_A", "ws1");
    seedClipping(db, "ten_A", "ws1", "c1", { title: "Link: plants.example.com", note: "Ferns are back in stock", text: null });
    const skillId = await skill("Restock issue", ["newsletters"], "Say the pot size first.");
    // A long angle doesn't push the clippings out.
    planOf([{ ...LETTER, brief: "" }], { scope: { spark: "angle ".repeat(600) } });
    model.pick.mockResolvedValueOnce(picks());
    await write("hub");
    expect(String(model.pick.mock.calls[0]![0])).toContain("Saved for it: Link: plants.example.com: Ferns are back in stock");
    expect(told()).not.toContain("<brand_skills>");
    // The same clippings aren't asked about again. One more is another issue to choose for.
    await write("hub");
    expect(model.pick).toHaveBeenCalledTimes(1);
    // Every one is heard, however long the others are.
    for (let i = 2; i < 10; i++) seedClipping(db, "ten_A", "ws1", `c${i}`, { title: `Plant ${i}`, note: "Long note. ".repeat(100) });
    await write("hub");
    expect(model.pick).toHaveBeenCalledTimes(2);
    for (let i = 2; i < 10; i++) expect(String(model.pick.mock.calls[1]![0])).toContain(`Plant ${i}: Long note.`);
    expect(String(model.pick.mock.calls[1]![0])).toContain(`Angle: ${"angle ".repeat(600).trim()}`);
    expect(told()).toContain("Say the pot size first.");
    expect(nodeOf("hub").skills?.used).toMatchObject([{ skillId }]);
  });

  it("keeps a template's shape, and lets the skill guide its words", async () => {
    await skill("Fern care", ["posts"]);
    templates.getTemplate.mockResolvedValue({ id: "tpl_1", channel: "linkedin", body: "{{hook}}\n\n{{body}}" });
    planOf([HUB, { ...POST, templateId: "tpl_1" }]);
    await write("post");
    expect(told()).toContain("</brand_skills>\nThe skeleton above is the piece's shape: keep it");
    templates.getTemplate.mockResolvedValue(null);
    await write("post");
    expect(told()).not.toContain("The skeleton above is the piece's shape");
  });

  it("tells a newsletter with no web address yet to keep the skill's line and leave its link out", async () => {
    // "Leaf note: … {{hub_url}}" would lose the whole line, the one the skill asked for.
    const noAddress = "This piece has no web address yet, so never write {{hub_url}}";
    await skill("Weekly letter", ["newsletters"], "End with a line that starts Leaf note:");
    planOf([LETTER]);
    db.seed(PLANS, "plan_1", { ...stored(), strategy: { ...stored().strategy, hubUrl: null } } as unknown as Record<string, unknown>);
    await write("hub");
    expect(told()).toContain(`</brand_skills>\n${noAddress}`);
    db.seed(PLANS, "plan_1", { ...stored(), strategy: { ...stored().strategy, hubUrl: "https://acme.example/letter" } } as unknown as Record<string, unknown>);
    await write("hub");
    expect(told()).toContain("<brand_skills>");
    expect(told()).not.toContain(noAddress);
  });

  it("keeps the skill and its version with the AI's own copy, to compare edits by", async () => {
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "true");
    const skillId = await skill("Fern care", ["posts"]);
    planOf([HUB, POST]);
    await write("post");
    expect(db.raw("ai_originals", "ao_plan_1_post")).toMatchObject({ original: { skills: [{ skillId, version: 1 }], sources: expect.arrayContaining(["brand_skill"]) } });
  });
});

describe("Not for this, and a skill that changes", () => {
  it("leaves the skill out from the next write on, through a canvas save and a changed brief", async () => {
    const skillId = await skill("Fern care", ["posts"]);
    planOf([HUB, POST]);
    await write("post");
    const piece = { workspaceId: "ws1", planId: "plan_1", nodeId: "post" };
    expect(await markNotForPiece(A, skillId, nodeOf("post").skills!.used[0]!.useId, piece, { db })).toMatchObject({ ok: true });
    expect(uses()[0]).toMatchObject({ notForThis: true });
    // A save from a canvas opened before, with a new brief and its own idea of the skills.
    const open = stored();
    await updateContentPlan(A, "ws1", "plan_1", { graph: { ...open.graph, nodes: open.graph.nodes.map((n) => (n.id === "post" ? { ...n, brief: "Make it shorter.", skills: { used: [], not: [] } as unknown as PieceSkills } : n)) } }, db);
    expect(nodeOf("post")).toMatchObject({ brief: "Make it shorter.", skills: { not: [skillId] } });

    await write("post");
    expect(told()).not.toContain("<brand_skills>");
    expect(nodeOf("post").skills).toMatchObject({ used: [], not: [skillId] });
    expect(uses()).toHaveLength(1);
  });

  it("follows the version that is on now, and drops one that was turned off", async () => {
    const skillId = await skill("Fern care", ["posts"], "Old way.");
    planOf([HUB, POST]);
    await write("post");
    await saveSkill(A, skillId, { name: "Fern care", description: "x", jobs: ["posts"], instructions: "New way." }, 1, { admin: true }, { db });
    await turnOn(A, skillId, 2, { db });
    await write("post");
    expect(told()).toContain("New way.");
    expect(nodeOf("post").skills?.used).toMatchObject([{ version: 2 }]);
    await turnOff(A, skillId, { db });
    await write("post");
    expect(told()).not.toContain("<brand_skills>");
    expect(nodeOf("post").skills?.used).toEqual([]);
  });

  it("drops the line for words that weren't written, or were written with the switch off", async () => {
    const skillId = await skill("Fern care", ["posts"]);
    planOf([HUB, POST]);
    for (const spoil of [() => model.text.mockResolvedValueOnce(null), () => vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "")]) {
      await write("post");
      expect(nodeOf("post").skills?.used).toMatchObject([{ skillId }]);
      spoil();
      await write("post");
      expect(nodeOf("post").skills).toMatchObject({ used: [], from: "" });
      vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    }
  });

  it("drops the line when an earlier version of an article is put back, and keeps what isn't for it", async () => {
    for (const name of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED", "BLOG_REFRESH_ENABLED"]) vi.stubEnv(name, "true");
    const skillId = await skill("Fern care", ["articles"]);
    planOf([HUB]);
    await write("hub");
    const plan = stored();
    plan.graph.nodes[0]!.skills!.not = ["bs_other"];
    db.seed(PLANS, plan.id, plan as unknown as Record<string, unknown>);
    expect(plan.graph.nodes[0]!.skills?.used).toMatchObject([{ skillId }]);
    expect(await restoreVersion(A, { plan, nodeId: "hub", n: 1 }, { db })).toMatchObject({ ok: true });
    expect(nodeOf("hub").skills).toMatchObject({ used: [], from: "", not: ["bs_other"] });
  });
});

describe("when the skills can't be checked", () => {
  const agents: Array<[string, () => FillDeps]> = [
    ["a person", () => ({})],
    ["Vizzy", () => ({ quick: true, by: "vizzy" })],
    ["the autopilot", () => ({ quick: true, by: "autopilot", deadlineMs: Date.now() + 35_000 })],
  ];

  it.each(agents)("%s gets the piece all the same, and the piece says so", async (_who, deps) => {
    await skill("Fern care", ["posts"]);
    planOf([HUB, POST]);
    model.pick.mockResolvedValue(null);
    expect(await write("post", deps())).toMatchObject({ ok: true, node: { body: "The fern is back.", skills: { used: [], unread: true } } });
    // The next write checks again, and the line goes.
    model.pick.mockResolvedValue(picks(1));
    await write("post", deps());
    expect(nodeOf("post").skills).toMatchObject({ used: [{ name: "Fern care" }], unread: false });
  });

  it("never waits past its limit, which leaves the autopilot's post most of its time", async () => {
    await skill("Fern care", ["posts"]);
    planOf([HUB, POST]);
    vi.useFakeTimers();
    model.pick.mockImplementation(() => new Promise(() => undefined));
    const got = write("post", { quick: true, by: "autopilot", deadlineMs: Date.now() + 35_000 });
    await vi.advanceTimersByTimeAsync(SKILLS_MS);
    expect(await got).toMatchObject({ ok: true, node: { skills: { unread: true } } });
    expect((model.timed.mock.calls[0]![1] as { timeoutMs: number }).timeoutMs).toBeGreaterThan(25_000);
  });
});

describe("an article and its outline", () => {
  const outlines = () => model.timed.mock.calls.map((c) => String(c[0])).filter((p) => p.startsWith("Plan ONE blog article"));

  beforeEach(() => {
    vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "true");
  });

  it("are written with one pick, kept on the outline, and Regenerate checks again only when something changed", async () => {
    const skillId = await skill("Fern care", ["articles"], "Pot size first. No FAQ.");
    planOf([{ ...HUB, body: "" }]);
    await write("hub");
    expect(model.pick).toHaveBeenCalledTimes(1);
    expect(outlines()[0]).toContain("Pot size first. No FAQ.");
    expect(told()).toContain("Pot size first. No FAQ.");
    // The outline was planned with it, so its sections stand.
    expect(told()).toContain("The outline above already settles which sections there are");
    expect(stored().blog?.outline?.skills).toEqual({ from: nodeOf("hub").skills!.from, skillIds: [skillId], used: [{ skillId, version: 1 }] });
    expect(uses()).toHaveLength(1);

    await write("hub");
    expect(model.pick).toHaveBeenCalledTimes(1);
    expect(outlines()).toHaveLength(1);
    await skill("Repotting", ["articles"]);
    await write("hub");
    expect(model.pick).toHaveBeenCalledTimes(2);
  });

  it("share it too when the outline is made first, from its button or by the autopilot", async () => {
    const skillId = await skill("Fern care", ["articles"]);
    planOf([{ ...HUB, body: "" }]);
    const outline = (await makeOutline(A, { workspaceId: "ws1", plan: stored() }, { db }))!;
    expect(outline.skills?.skillIds).toEqual([skillId]);
    await keepOutline(A, { workspaceId: "ws1", planId: "plan_1", outline }, { db });
    await write("hub", { by: "autopilot", deadlineMs: Date.now() + 120_000 });
    expect(nodeOf("hub").skills?.used).toMatchObject([{ skillId }]);
    expect(model.pick).toHaveBeenCalledTimes(1);
  });

  it("are planned again once a skill the AI's outline used isn't for it; a person's outline is left alone", async () => {
    const skillId = await skill("Fern care", ["articles"]);
    for (const by of ["model", "person"] as const) {
      planOf([{ ...HUB, body: "" }]);
      await write("hub");
      const plan = stored();
      plan.blog!.outline = BlogOutlineSchema.parse({ ...plan.blog!.outline, by });
      db.seed(PLANS, plan.id, plan as unknown as Record<string, unknown>);
      await markNotForPiece(A, skillId, null, { workspaceId: "ws1", planId: "plan_1", nodeId: "hub" }, { db });
      const before = outlines().length;
      await write("hub");
      expect(told()).not.toContain("<brand_skills>");
      expect(outlines().length - before).toBe(by === "model" ? 1 : 0);
      expect(stored().blog?.outline).toMatchObject({ by });
      if (by === "model") {
        expect(outlines().at(-1)).not.toContain("<brand_skills>");
        expect(stored().blog?.outline).not.toHaveProperty("skills");
      }
    }
  });

  it("are planned again once a skill the AI's outline used is changed or turned off; when that can't be checked, the outline stands", async () => {
    const skillId = await skill("Fern care", ["articles"], "Pot size first.");
    planOf([{ ...HUB, body: "" }]);
    await write("hub");
    await saveSkill(A, skillId, { name: "Fern care", description: "Use when Fern care", jobs: ["articles"], instructions: "Price first." }, 1, { admin: true }, { db, files });
    // Saved but not on yet: nothing changes.
    await write("hub");
    expect(outlines()).toHaveLength(1);
    await turnOn(A, skillId, 2, { db });

    model.pick.mockRejectedValueOnce(new Error("down"));
    await write("hub");
    expect(outlines()).toHaveLength(1);
    expect(nodeOf("hub").skills?.unread).toBe(true);
    // An agent's write has no time to plan, so it doesn't follow the old order either.
    await write("hub", { by: "vizzy", deadlineMs: Date.now() + 120_000 });
    expect(outlines()).toHaveLength(1);
    expect(told()).toContain("Price first.");
    expect(told()).not.toContain("already settles which sections");

    await write("hub");
    expect(outlines()).toHaveLength(2);
    expect(outlines()[1]).toContain("Price first.");
    expect(told()).toContain("already settles which sections");
    expect(stored().blog?.outline?.skills?.used).toEqual([{ skillId, version: 2 }]);

    await turnOff(A, skillId, { db });
    await write("hub");
    expect(outlines()).toHaveLength(3);
    expect(outlines()[2]).not.toContain("<brand_skills>");
    expect(stored().blog?.outline).not.toHaveProperty("skills");
  });

  it("don't share an order the outline never had: one made before the skill was on", async () => {
    planOf([{ ...HUB, body: "" }], { blog: { ...samplePlan().blog, outline: BlogOutlineSchema.parse({ sections: [{ heading: "One" }, { heading: "Two" }], at: new Date().toISOString() }) } });
    await skill("Fern care", ["articles"]);
    await write("hub");
    expect(outlines()).toEqual([]);
    expect(told()).toContain("<brand_skills>");
    expect(told()).not.toContain("The outline above already settles");
  });
});
