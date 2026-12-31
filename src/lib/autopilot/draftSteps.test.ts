import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { ContentPlan } from "@/lib/types/contentPlan";
import type { AutopilotRun } from "@/lib/types/autopilot";

// The pipeline the canvas uses, faked: each saves what it did, as the real ones do.
const shared = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
const node = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, role: type, status: "empty", body: "", position: { x: 0, y: 0 }, ...extra });
vi.mock("@/lib/content/blog/mapActions", () => ({ reconcileWithSavedMap: async (_ctx: unknown, b: unknown) => b, loadArticleMap: async () => null, askOfPlan: () => ({}) }));
vi.mock("@/lib/content/create/architectRun", () => ({
  runArchitect: vi.fn(async () => ({ ok: true, graph: { nodes: [node("hub", "hub", { channel: "blog" }), node("pre", "promo_pre", { channel: "linkedin" }), node("li", "spoke", { channel: "linkedin" })], edges: [] } })),
}));
vi.mock("@/lib/content/blog/hubActions", async () => {
  const wc = await import("@/lib/tenant/workspaceContent");
  return {
    researchPlanBlog: vi.fn(async (ctx: TenantContext, { workspace, plan }: { workspace: { id: string }; plan: ContentPlan }) => {
      await wc.updateContentPlan(ctx, workspace.id, plan.id, { blog: { ...plan.blog!, researchedAt: "2026-11-18T12:00:00.000Z" } }, shared.db);
      return { ok: true };
    }),
    matchPlanSeen: vi.fn(async () => ({ ok: true, seen: { questions: [{ id: "note_1", question: "What did clients ask?", answer: "" }] } })),
    checkPlanBlogFacts: vi.fn(async () => ({ ok: true })),
  };
});
vi.mock("@/lib/content/create/fillPlan", async () => {
  const wc = await import("@/lib/tenant/workspaceContent");
  return {
    fillPlanNode: vi.fn(async (ctx: TenantContext, { workspace, plan, nodeId }: { workspace: { id: string }; plan: ContentPlan; nodeId: string }) => {
      const nodes = plan.graph.nodes.map((n) => (n.id === nodeId ? { ...n, status: "generated" as const, body: `Written: ${nodeId}` } : n));
      await wc.updateContentPlan(ctx, workspace.id, plan.id, { graph: { ...plan.graph, nodes } }, shared.db);
      return { ok: true, node: nodes.find((n) => n.id === nodeId) };
    }),
  };
});

const { advanceRun } = await import("./advance");
const { DRAFT_STEPS, releasePlan } = await import("./draftSteps");
const { createRun, getRun, heldQuestionIds, readyToWrite, recentRuns } = await import("./runs");
const { takeOver } = await import("./takeOver");
const { getContentPlan, listContentPlans, setBlogOutline, updateContentPlan } = await import("@/lib/tenant/workspaceContent");
const { BlogOutlineSchema } = await import("@/lib/types/contentPlan");
const { forTenant } = await import("@/lib/tenant");
const { nextArticleItems } = await import("@/lib/review/summary");
const { isoWeek, runAutopilot } = await import("./tick");
const { blogReference, textMark } = await import("@/lib/content/blog/brief");
const { unsupportedFigures } = await import("@/lib/content/blog/figures");

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const Q = { questionId: "q_aaaaaaa1", text: "How do I get cited by AI answers?", subjectId: "sub_aaaaaaaa", subjectName: "Getting cited" };
const TRAYS = { use: [{ text: "How does ChatGPT choose sources?", kind: "paa" as const, reason: "fits", subject: null, you: null, them: null }], other: [], drop: [] };

function setup(tenant: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  shared.db = db;
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Blog", archivedAt: null } as never);
  const clock = { t: Date.parse("2026-11-16T09:00:00.000Z") };
  const deps = {
    db,
    now: () => new Date(clock.t),
    loadTenant: async () => ({ id: "ten_A", region: "us", grantedFeatures: ["next_up", "article_autopilot"], autopilot: { mode: "draft", workspaceId: "ws1", channels: ["linkedin"] }, ...tenant }) as never,
    steps: DRAFT_STEPS,
    onEnded: (c: TenantContext, r: AutopilotRun) => releasePlan(c, r, { db }),
  };
  return { db, deps, clock };
}

async function draftRun(deps: ReturnType<typeof setup>["deps"]) {
  const run = await createRun(A, { id: "run_aaaaaaaaaaaaaaaaaaaaaaaa", mode: "draft", trigger: "schedule", step: "create", question: Q }, deps);
  await forTenant(A, deps.db).autopilotRuns.update(run.id, { trays: TRAYS });
  return run.id;
}

const step = (id: string, deps: ReturnType<typeof setup>["deps"]) => advanceRun(A, id, { deadlineMs: Date.now() + 100_000 }, deps as never);

beforeEach(() => {
  vi.stubEnv("BRAND_MAP_NEXT_UP_ENABLED", "true");
  vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a Draft run", () => {
  it("says its article came from the autopilot, with RULE_RESULTS_KEPT_ENABLED on", async () => {
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
    const { deps } = setup();
    await step(await draftRun(deps), deps);
    expect(await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", deps.db)).toMatchObject({ cameFrom: "autopilot" });
  });

  it("makes the full workflow, step by step, locked while it writes, and never approves or schedules it", async () => {
    const { deps } = setup();
    const id = await draftRun(deps);
    expect(await step(id, deps)).toMatchObject({ step: "seen", planId: "ap_aaaaaaaaaaaaaaaaaaaaaaaa", workspaceId: "ws1" });
    const plan = await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", deps.db);
    expect(plan).toMatchObject({ authoredBy: "agent", agentBrief: `autopilot:${id}`, autopilot: { runId: id, state: "working" } });
    expect(plan!.topology).toMatchObject({ hubChannel: "blog", spokeChannels: ["linkedin"] });
    expect(plan!.blog!.buyerQuestions).toBe("How does ChatGPT choose sources?");
    // Nothing of a competitor's in it, and the switch off: the brief is as it always was.
    expect(plan!.blog).not.toHaveProperty("theirFigures");
    expect(plan!.blog).not.toHaveProperty("suggested");
    expect(plan).not.toHaveProperty("cameFrom");

    expect(await step(id, deps)).toMatchObject({ step: "write", askedIds: ["note_1"] });
    expect(await step(id, deps)).toMatchObject({ step: "check" });
    expect(await step(id, deps)).toMatchObject({ step: "nodes", nodesLeft: ["pre", "li"] });
    expect(await step(id, deps)).toMatchObject({ step: "done", active: false });
    const done = await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", deps.db);
    expect(done!.autopilot!.state).toBe("done");
    expect(done!.graph.nodes.map((n) => [n.id, n.status])).toEqual([
      ["hub", "generated"],
      ["pre", "generated"],
      ["li", "generated"],
    ]);
    expect(done!.graph.nodes.every((n) => !n.scheduledAt)).toBe(true);
  });

  describe("with an outline (CREATE_BLOG_OUTLINE_ENABLED)", () => {
    const PLAN = "ap_aaaaaaaaaaaaaaaaaaaaaaaa";
    const outline = (answer: string, by: "model" | "person" = "model") =>
      BlogOutlineSchema.parse({ answer, format: "guide", sections: [{ heading: "One" }, { heading: "Two" }], by, at: "2026-11-18T12:30:00.000Z" });
    const withOutline = (over: Record<string, unknown> = {}) => {
      vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
      vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "true");
      const s = setup();
      const make = vi.fn(async (): Promise<ReturnType<typeof outline> | null> => outline("Made for the run."));
      return { ...s, make, deps: { ...s.deps, outline: { canUse: async () => true, make, ...over } } };
    };
    const kept = async (db: FakeFirestore) => (await getContentPlan(A, "ws1", PLAN, db))!.blog!.outline;

    it("plans the article in a step of its own, between What we've seen and writing", async () => {
      const { deps, db, make } = withOutline();
      const id = await draftRun(deps);
      await step(id, deps);
      expect(await step(id, deps)).toMatchObject({ step: "outline", askedIds: ["note_1"] });
      expect(make).not.toHaveBeenCalled();
      expect(await step(id, deps)).toMatchObject({ step: "write" });
      expect(make).toHaveBeenCalledTimes(1);
      expect((make.mock.calls[0] as unknown as [unknown, { timeoutMs: number }])[1].timeoutMs).toBeLessThanOrEqual(45_000);
      expect((await kept(db))?.answer).toBe("Made for the run.");
      expect(await step(id, deps)).toMatchObject({ step: "check" });
    });

    it("goes on to writing when the outline can't be made, and with nothing left on the brief", async () => {
      for (const failing of [async () => null, async () => Promise.reject(new Error("down"))]) {
        const { deps, db } = withOutline({ make: failing });
        const id = await draftRun(deps);
        await step(id, deps);
        await step(id, deps);
        expect(await step(id, deps)).toMatchObject({ step: "write", error: null });
        expect(await kept(db)).toBeUndefined();
      }
    });

    it("goes straight to writing with the switch off or for a brand not granted, as before", async () => {
      const off = withOutline({ canUse: async () => false });
      let id = await draftRun(off.deps);
      await step(id, off.deps);
      expect(await step(id, off.deps)).toMatchObject({ step: "write" });
      const { deps } = withOutline();
      vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "false");
      id = await draftRun(deps);
      await step(id, deps);
      expect(await step(id, deps)).toMatchObject({ step: "write" });
    });

    it("makes the model's again when the run comes round with answers, and leaves a person's alone", async () => {
      const { deps, db, make } = withOutline();
      const id = await draftRun(deps);
      await step(id, deps);
      await setBlogOutline(A, "ws1", PLAN, outline("Before the answers."), db);
      await forTenant(A, db).autopilotRuns.update(id, { step: "outline" });
      await step(id, deps);
      expect((await kept(db))?.answer).toBe("Made for the run.");
      await setBlogOutline(A, "ws1", PLAN, outline("Ours.", "person"), db);
      await forTenant(A, db).autopilotRuns.update(id, { step: "outline" });
      expect(await step(id, deps)).toMatchObject({ step: "write" });
      expect(make).toHaveBeenCalledTimes(1);
      expect((await kept(db))?.answer).toBe("Ours.");
    });

    it("stops when a person took the article over", async () => {
      const { deps, db, make } = withOutline();
      const id = await draftRun(deps);
      await step(id, deps);
      await step(id, deps);
      await updateContentPlan(A, "ws1", PLAN, { autopilot: null }, db);
      expect(await step(id, deps)).toMatchObject({ step: "stopped", error: "taken_over" });
      expect(make).not.toHaveBeenCalled();
    });
  });

  it("puts competitors' questions in What buyers ask as asked, with their figures and words on the brief, so the figure check refuses them", async () => {
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    const { deps } = setup();
    const id = await draftRun(deps);
    const use = [
      { text: "Why do 73% of pages never get cited by AI answers?", kind: "theirs" as const, reason: "fits", subject: null, you: null, them: "Rival" },
      { text: "How does GA4 attribute ChatGPT traffic?", kind: "theirs" as const, reason: "fits", subject: null, you: null, them: "Rival" },
      { text: "Do AI answers cite pages older than 2 years?", kind: "paa" as const, reason: "fits", subject: null, you: null, them: null },
    ];
    await forTenant(A, deps.db).autopilotRuns.update(id, { trays: { use, other: [], drop: [] } });
    await step(id, deps);
    const plan = (await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", deps.db))!;
    expect(plan.blog!.buyerQuestions).toBe(use.map((i) => i.text).join("\n"));
    // Their claims and their words; Google's are neither.
    expect(plan.blog!.theirFigures).toEqual(["73"]);
    expect(plan.blog!.suggested).toEqual([textMark(use[0]!.text), textMark(use[1]!.text)]);

    // The writer's check and the fact check read figures against this reference.
    const draft = "Most pages are never cited: 73% of them, by one count, after 2 years.";
    const reference = (brief: NonNullable<ContentPlan["blog"]>) => blogReference({ plan, brief, knowledgeContext: "", proofBlock: "" });
    expect(unsupportedFigures(draft, reference(plan.blog!))).toEqual(["73%"]);
    // As it was: their question in What buyers ask made the same number look supported, as it still does
    // with the switch off, or once a person has edited their line.
    expect(unsupportedFigures(draft, reference({ ...plan.blog!, theirFigures: undefined }))).toEqual([]);
    expect(unsupportedFigures(draft, reference({ ...plan.blog!, buyerQuestions: plan.blog!.buyerQuestions.replace("never get cited", "never get quoted") }))).toEqual([]);
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "false");
    expect(unsupportedFigures(draft, reference(plan.blog!))).toEqual([]);
  });

  it("puts the strategy and plan its pick came from on the article's brief, only with How it went on", async () => {
    const basedOn = { strategyAt: "2026-11-02T09:00:00.000Z", planAt: null, situationId: "sit_aaaaaa01", slotId: null };
    for (const on of [true, false]) {
      vi.stubEnv("BRAND_MAP_ENABLED", "true");
      vi.stubEnv("BRAND_STRATEGY_ENABLED", "true");
      vi.stubEnv("STRATEGY_RESULTS_ENABLED", on ? "true" : "false");
      const { deps } = setup();
      const run = await createRun(A, { id: "run_aaaaaaaaaaaaaaaaaaaaaaaa", mode: "draft", trigger: "schedule", step: "create", question: Q, basedOn }, deps);
      expect(run.basedOn).toEqual(basedOn);
      await step(run.id, deps);
      const plan = await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", deps.db);
      expect(plan!.blog!.basedOn, String(on)).toEqual(on ? basedOn : undefined);
    }
  });

  it("finds its own plan again after a crash, never a second one", async () => {
    const { deps } = setup();
    const id = await draftRun(deps);
    await step(id, deps);
    await forTenant(A, deps.db).autopilotRuns.update(id, { step: "create", active: true });
    await step(id, deps);
    expect((await listContentPlans(A, "ws1", 100, deps.db)).length).toBe(1);
  });

  it("puts each draft on the usage meter once, also after a crash and retry", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { deps } = setup();
    const id = await draftRun(deps);
    await step(id, deps);
    await forTenant(A, deps.db).autopilotRuns.update(id, { step: "create", active: true });
    await step(id, deps);
    const { usageThisMonth } = await import("@/lib/plans/meter");
    expect((await usageThisMonth(A, { db: deps.db })).autopilot_drafts).toMatchObject({ total: 1, calls: 1, byPurpose: { autopilot: 1 } });
    vi.unstubAllEnvs();
  });

  it("counts one autopilot article as its run finishes, and none for a run that ends early (AI credits)", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { meterMonth, usageMeterId } = await import("@/lib/plans/meter");
    const actions = async (db: FakeFirestore) => (await forTenant(A, db).usageMeters.getById(usageMeterId("ten_A", meterMonth(new Date()))))?.actions;
    const { deps } = setup();
    const id = await draftRun(deps);
    for (let i = 0; i < 4; i += 1) await step(id, deps);
    expect(await actions(deps.db)).toBeUndefined();
    await step(id, deps);
    expect(await actions(deps.db)).toEqual({ autopilot_article: 1 });
    // A run with no programme to write into fails before anything is written: nothing counted.
    const empty = setup({ autopilot: { mode: "draft", workspaceId: "ws_missing", channels: ["linkedin"] } });
    const failed = await draftRun(empty.deps);
    await step(failed, empty.deps);
    expect(await actions(empty.db)).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("counts the article alone when a post couldn't be written, and Review says how many weren't", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { meterMonth, usageMeterId } = await import("@/lib/plans/meter");
    const { fillPlanNode } = await import("@/lib/content/create/fillPlan");
    const { agentContentPlanItem } = await import("@/lib/review/summary");
    const { deps } = setup();
    const id = await draftRun(deps);
    for (let i = 0; i < 4; i += 1) await step(id, deps);
    // The teaser fails and says so; the post's call never comes back.
    vi.mocked(fillPlanNode)
      .mockImplementationOnce(async (ctx, { workspace, plan, nodeId }) => {
        const nodes = plan.graph.nodes.map((n) => (n.id === nodeId ? { ...n, status: "error" as const, warnings: ["generation_failed"] } : n));
        await updateContentPlan(ctx, workspace.id, plan.id, { graph: { ...plan.graph, nodes } }, deps.db);
        return { ok: true, node: nodes.find((n) => n.id === nodeId)! } as never;
      })
      .mockRejectedValueOnce(new Error("down"));
    expect(await step(id, deps)).toMatchObject({ step: "done" });
    expect((await forTenant(A, deps.db).usageMeters.getById(usageMeterId("ten_A", meterMonth(new Date()))))?.actions).toEqual({ blog_article: 1 });
    const plan = (await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", deps.db))!;
    expect(agentContentPlanItem({ id: "ws1", name: "Blog" }, plan)?.detail).toContain("2 posts weren't written: open it and press Generate on each");
    vi.unstubAllEnvs();
  });

  it("gives each post its time from when it starts, with room for the model to finish", async () => {
    const { fillPlanNode } = await import("@/lib/content/create/fillPlan");
    const { deps } = setup();
    const id = await draftRun(deps);
    for (let i = 0; i < 4; i += 1) await step(id, deps);
    vi.mocked(fillPlanNode).mockClear();
    const before = Date.now();
    await step(id, deps);
    const deadlines = vi.mocked(fillPlanNode).mock.calls.map((c) => (c[2] as { deadlineMs: number }).deadlineMs);
    expect(deadlines).toHaveLength(2);
    for (const d of deadlines) expect(d - before).toBeGreaterThanOrEqual(35_000);
  });

  it("stops when a person takes over, and when the article was approved meanwhile", async () => {
    const { deps } = setup();
    const id = await draftRun(deps);
    await step(id, deps);
    await takeOver(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", { db: deps.db });
    expect(await getRun(A, id, deps)).toMatchObject({ step: "stopped", active: false });

    const second = setup();
    const id2 = await draftRun(second.deps);
    await step(id2, second.deps);
    const plan = (await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", second.deps.db))!;
    await updateContentPlan(A, "ws1", plan.id, { graph: { ...plan.graph, nodes: plan.graph.nodes.map((n) => (n.type === "hub" ? { ...n, status: "approved" as const } : n)) } }, second.deps.db);
    expect(await step(id2, second.deps)).toMatchObject({ step: "stopped", error: "approved" });
  });

  it("stays a suggestion at the month's web search cap, before any plan is made", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    const { deps } = setup({ featureLimits: { web_searches: 0 } });
    const id = await draftRun(deps);
    expect(await step(id, deps)).toMatchObject({ step: "sorted", error: "search_limit" });
    expect(await getContentPlan(A, "ws1", "ap_aaaaaaaaaaaaaaaaaaaaaaaa", deps.db)).toBeNull();
    vi.unstubAllEnvs();
  });

  it("stays a suggestion at the brand's monthly cap, or without the Draft feature", async () => {
    const { deps } = setup({ featureLimits: { article_autopilot: 0 } });
    const id = await draftRun(deps);
    expect(await step(id, deps)).toMatchObject({ step: "sorted", error: "monthly_limit" });
    const other = setup({ grantedFeatures: ["next_up"] });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "next_up,article_autopilot");
    const id2 = await draftRun(other.deps);
    expect(await step(id2, other.deps)).toMatchObject({ step: "sorted", error: "not_included" });
  });

  it("fails without a programme to write into, and lets go of a plan when it ends early", async () => {
    const { deps } = setup({ autopilot: { mode: "draft", workspaceId: "ws_gone", channels: [] } });
    const id = await draftRun(deps);
    expect(await step(id, deps)).toMatchObject({ step: "failed", error: "no_programme" });
  });
});

describe("the autopilot lane", () => {
  it("knows the week", () => {
    expect(isoWeek(new Date("2026-11-16T09:00:00.000Z"))).toBe("2026-W47");
    expect(isoWeek(new Date("2027-01-01T09:00:00.000Z"))).toBe("2026-W53");
  });

  it("starts the week's runs from the brand's day, one at a time, carrying on through the week, and nothing when it's off", async () => {
    const { deps, clock } = setup();
    const tenant = { id: "ten_A", region: "us", grantedFeatures: [], autopilot: { mode: "suggest", weekday: 1, perWeek: 2, channels: [] } };
    const tick = () => runAutopilot({ deadlineMs: Date.now() + 100_000 }, { ...deps, listTenants: async () => [tenant as never], clock: () => clock.t });
    // A Monday; a picker with nothing to pick stops the run, which is fine here.
    expect((await tick()).started).toBe(1);
    // Tuesday: the week's second run, which didn't fit on Monday.
    clock.t += 24 * 3_600_000;
    expect((await tick()).started).toBe(1);
    // Wednesday: the week's two are done.
    clock.t += 24 * 3_600_000;
    expect((await tick()).started).toBe(0);
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "false");
    expect(await runAutopilot({ deadlineMs: Date.now() + 100_000 }, { ...deps, listTenants: async () => [tenant as never], clock: () => clock.t })).toEqual({ tenants: 0, started: 0, advanced: 0 });
  });
});

describe("the autopilot lane, turned on late", () => {
  it("waits for the brand's day next week instead of starting after it", async () => {
    const { deps, clock } = setup();
    clock.t = Date.parse("2026-11-18T09:00:00.000Z"); // a Wednesday
    const tenant = { id: "ten_A", region: "us", grantedFeatures: [], autopilot: { mode: "suggest", weekday: 1, perWeek: 10, channels: [] } };
    expect((await runAutopilot({ deadlineMs: Date.now() + 100_000 }, { ...deps, listTenants: async () => [tenant as never], clock: () => clock.t })).started).toBe(0);
  });
});

describe("several runs a week", () => {
  it("never take a question another run had lately, and every sorted one is ready to write", async () => {
    const { deps } = setup();
    const at = "2026-11-16T09:00:00.000Z";
    const q = (n: number) => ({ ...Q, questionId: `q_aaaaaaa${n}`, text: `Question ${n}?` });
    await createRun(A, { id: "run_a1", mode: "suggest", trigger: "schedule", step: "sorted", question: q(1) }, deps);
    await createRun(A, { id: "run_a2", mode: "draft", trigger: "schedule", step: "done", question: q(2) }, deps);
    await createRun(A, { id: "run_a3", mode: "suggest", trigger: "schedule", step: "failed", question: q(3) }, deps);
    await createRun(A, { id: "run_a4", mode: "draft", trigger: "schedule", step: "sorted", question: q(4) }, deps);
    expect((await heldQuestionIds(A, deps)).sort()).toEqual(["q_aaaaaaa1", "q_aaaaaaa2", "q_aaaaaaa4"]);
    const runs = await recentRuns(A, 20, deps);
    expect(readyToWrite(runs, Date.parse(at)).map((r) => r.id).sort()).toEqual(["run_a1", "run_a4"]);
    expect(readyToWrite(runs, Date.parse(at) + 8 * 86_400_000)).toEqual([]);
  });

  it("reads runs from this month and last, not an unordered cut", async () => {
    const { deps, clock } = setup();
    await createRun(A, { id: "run_oct", mode: "suggest", trigger: "schedule", step: "sorted", question: Q }, { ...deps, now: () => new Date("2026-10-30T09:00:00.000Z") });
    await createRun(A, { id: "run_sep", mode: "suggest", trigger: "schedule", step: "sorted", question: Q }, { ...deps, now: () => new Date("2026-09-30T09:00:00.000Z") });
    await createRun(A, { id: "run_nov", mode: "suggest", trigger: "schedule", step: "sorted", question: Q }, deps);
    expect((await recentRuns(A, 20, { db: deps.db, now: () => new Date(clock.t) })).map((r) => r.id)).toEqual(["run_nov", "run_oct"]);
  });
});

describe("Review rows", () => {
  const base = { id: "run_1", tenantId: "ten_A", trigger: "schedule", question: Q, trays: TRAYS, askedIds: [], planId: null, workspaceId: null, updatedAt: "2026-11-18T12:00:00.000Z", error: null } as never;
  it("shows a sorted suggestion, a draft's questions and a run that couldn't finish", () => {
    const now = Date.parse("2026-11-18T13:00:00.000Z");
    const items = nextArticleItems(
      [
        { ...(base as object), mode: "suggest", step: "sorted" } as never,
        { ...(base as object), id: "run_2", mode: "draft", step: "done", askedIds: ["n1", "n2"], planId: "ap_x", workspaceId: "ws1" } as never,
        { ...(base as object), id: "run_3", mode: "draft", step: "failed", error: "no_programme" } as never,
      ],
      now,
    );
    expect(items.map((i) => i.title)).toEqual([
      "Next article ready to write: “How do I get cited by AI answers?”",
      "2 questions for your next article",
      "Autopilot couldn't finish: “How do I get cited by AI answers?”",
    ]);
    expect(items[1]!.href).toBe("/admin/workspace/ws1/create/ap_x");
    expect(nextArticleItems([{ ...(base as object), mode: "suggest", step: "sorted" } as never], now + 30 * 86_400_000)).toEqual([]);
    const two = nextArticleItems(
      [
        { ...(base as object), mode: "suggest", step: "sorted" } as never,
        { ...(base as object), id: "run_4", mode: "draft", step: "sorted", error: "monthly_limit", question: { ...Q, text: "Another one?" } } as never,
      ],
      now,
    );
    expect(two.map((i) => i.title)).toEqual(["Next article ready to write: “How do I get cited by AI answers?”", "Next article ready to write: “Another one?”"]);
    const searches = nextArticleItems([{ ...(base as object), id: "run_5", mode: "draft", step: "sorted", error: "search_limit" } as never], now);
    expect(searches[0]!.detail).toBe("This month's web searches for research are used up, so autopilot found and sorted it for you to write. Open Next up to write it.");
    expect(two[1]!.detail).toMatch(/drafts are used up/);
  });
});
