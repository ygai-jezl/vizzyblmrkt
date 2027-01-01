import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, getTenantById: vi.fn(async () => null) };
});

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import type { ContentGraph, ContentNode } from "@/lib/types/contentPlan";
import { authorContentPlanDraft, type ContentPlanDeps } from "./contentPlan";
import { textMark } from "@/lib/content/blog/brief";
import { seedBrand } from "@/lib/newsletter/testing/seed";

/** The canvas route's stamp with LOOPS_ENABLED off (learning loops step 5). */
const LOOPS_OFF = { unstamped: "loops_off" } as const;

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1", role: "admin" };
const node = (id: string, type: ContentNode["type"], x: number): ContentNode =>
  ({ id, type, channel: type === "hub" ? "newsletter" : "linkedin", role: id, position: { x, y: 0 }, body: "", placeholderValues: {}, status: "empty", warnings: [] }) as unknown as ContentNode;
const GRAPH: ContentGraph = {
  nodes: [node("hub", "hub", 0), node("spoke_1", "spoke", 200), node("spoke_2", "spoke", 400)],
  edges: [
    { id: "e1", source: "hub", target: "spoke_1" },
    { id: "e2", source: "hub", target: "spoke_2" },
  ],
} as ContentGraph;

const architect = vi.fn(async () => ({ ok: true as const, graph: GRAPH }));
const generate = vi.fn(async (input: { node: ContentNode }) => ({
  body: `Copy for ${input.node.id}`,
  placeholderValues: {},
  status: "generated" as const,
  warnings: [],
  format: "post",
}));
const deps = (db: FakeFirestore): ContentPlanDeps => ({ db, architect, generate: generate as never, budgetMs: 10_000 });

const intake = {
  name: "Five 15-minute dinners",
  strategy: { objective: "newsletter_signups" },
  scope: { topics: ["audience"], spark: "quick dinners" },
  knowledge: {},
  topology: { hubChannel: "newsletter", spokeChannels: ["linkedin"] },
};

function world() {
  const db = new FakeFirestore();
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "The Weekly Plate", createdAt: "2026-09-01T00:00:00.000Z" });
  db.seed("workspaces", "ws_other", { tenantId: "ten_B", name: "Not yours", createdAt: "2026-09-01T00:00:00.000Z" });
  return db;
}
const plans = (db: FakeFirestore) => db.dump("workspaces/ws1/content_plans");

beforeEach(() => {
  __resetRateLimitState();
  vi.stubEnv("CONTENT_CHAT_AUTHORING_ENABLED", "true");
  architect.mockClear();
  generate.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("content_plan canvas kind", () => {
  it("is unavailable while switched off, and can't see another tenant's programme", async () => {
    vi.stubEnv("CONTENT_CHAT_AUTHORING_ENABLED", "false");
    expect(await authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake }, made: LOOPS_OFF, brief: "" }, deps(world()))).toMatchObject({ status: 503 });
    vi.stubEnv("CONTENT_CHAT_AUTHORING_ENABLED", "true");
    expect(await authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws_other" }, intake }, made: LOOPS_OFF, brief: "" }, deps(world()))).toMatchObject({ status: 404 });
  });

  it("drafts a plan like the wizard does and writes only the hub, never approving anything", async () => {
    const db = world();
    const r = await authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake }, made: LOOPS_OFF, brief: "Warm and practical" }, deps(db));
    // The plan counts no made of its own: its pieces count under their writers' kinds.
    expect(r).toMatchObject({ ok: true, saved: "none", card: { kind: "content_plan", stats: [{ value: 3 }, { value: 1 }, { value: 2 }] } });
    if (!r.ok) throw new Error("expected a draft");
    expect(r.url).toBe(`/admin/workspace/ws1/create/${r.id}`);
    const [plan] = plans(db);
    expect(plan).toMatchObject({ authoredBy: "agent", agentRevision: 1, agentBrief: "Warm and practical", status: "generating" });
    const nodes = (plan!.graph as ContentGraph).nodes;
    expect(nodes.find((n) => n.id === "hub")).toMatchObject({ status: "generated", body: "Copy for hub" });
    expect(nodes.filter((n) => n.type === "spoke").every((n) => n.status === "empty")).toBe(true);
    expect(nodes.some((n) => n.status === "approved")).toBe(false);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("drafts a newsletter into the brand's one newsletter while its switch is on (Work task 57)", async () => {
    const db = world();
    seedBrand(db, "ten_A", { newsletterId: "ws_nl" });
    db.seed("workspaces", "ws_nl", { tenantId: "ten_A", name: "Plate weekly", kind: "newsletter", createdAt: "2026-09-01T00:00:00.000Z" });
    const input = { scope: { workspaceId: "ws1" }, intake };
    // Off: where it was asked for, as before.
    expect(await authorContentPlanDraft({ ctx, input, made: LOOPS_OFF, brief: "" }, deps(db))).toMatchObject({ ok: true });
    expect(plans(db)).toHaveLength(1);
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    const r = await authorContentPlanDraft({ ctx, input, made: LOOPS_OFF, brief: "" }, deps(db));
    if (!r.ok) throw new Error("expected a draft");
    expect(r.url).toBe(`/admin/workspace/ws_nl/create/${r.id}`);
    expect(r.summary).toContain("in Plate weekly");
    expect(plans(db)).toHaveLength(1);
    expect(db.dump("workspaces/ws_nl/content_plans")).toHaveLength(1);
  });

  it("refuses eBooks (they're written in the studio) and bad intakes", async () => {
    const db = world();
    const ebook = { ...intake, topology: { hubChannel: "ebook", spokeChannels: [] } };
    expect(await authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake: ebook }, made: LOOPS_OFF, brief: "" }, deps(db))).toMatchObject({ status: 422, error: "ebook_in_studio" });
    expect(await authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake: { name: "" } }, made: LOOPS_OFF, brief: "" }, deps(db))).toMatchObject({ status: 422, error: "invalid_intake" });
  });

  it("refill leaves approved work alone and waits for the hub before spokes", async () => {
    const db = world();
    const r = await authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake }, made: LOOPS_OFF, brief: "" }, deps(db));
    if (!r.ok) throw new Error("expected a draft");
    const refill = (nodeIds: string[], instructions?: string) =>
      authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1", planId: r.id }, mode: "refill", nodeIds, instructions }, made: LOOPS_OFF, brief: "" }, deps(db));

    expect(await refill(["spoke_1"])).toMatchObject({ ok: false, status: 409, issues: ["spoke_1: approve the hub first"] });
    // A person approves the hub; now spokes can be written, and the canvas remounts on the new revision.
    const key = `workspaces/ws1/content_plans`;
    const plan = db.raw(key, r.id)!;
    const graph = plan.graph as ContentGraph;
    db.seed(key, r.id, { ...plan, graph: { ...graph, nodes: graph.nodes.map((n) => (n.id === "hub" ? { ...n, status: "approved" } : n)) } });
    __resetRateLimitState();
    const ok = await refill(["spoke_1"], "Lead with the time saved");
    // A refill is a rewrite of pieces, each counted under its own writer's kind (decision 20).
    expect(ok).toMatchObject({ ok: true, saved: "rewritten" });
    const after = db.raw(key, r.id)!;
    expect(after.agentRevision).toBe(2);
    const spoke = (after.graph as ContentGraph).nodes.find((n) => n.id === "spoke_1")!;
    expect(spoke).toMatchObject({ status: "generated" });
    expect(spoke.brief).toContain("Change: Lead with the time saved");
    __resetRateLimitState();
    db.cols.get("rate_limits")?.clear(); // the durable counter lives in Firestore too
    expect(await refill(["hub"])).toMatchObject({ ok: false, status: 409, issues: ["hub: approved by a person — leave it alone"] });
  });

  it("leaves no empty plan behind when the architect fails", async () => {
    const db = world();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = vi.fn(async () => {
      throw new Error("model unavailable");
    });
    const r = await authorContentPlanDraft(
      { ctx, input: { scope: { workspaceId: "ws1" }, intake }, made: LOOPS_OFF, brief: "" },
      { ...deps(db), architect: failing as never },
    );
    quiet.mockRestore();
    expect(r).toMatchObject({ ok: false, status: 502, error: "architect_failed" });
    expect(plans(db)).toHaveLength(0);
    expect(generate).not.toHaveBeenCalled();
  });

  it("researches a blog hub while the plan is laid out, writes it in one pass, and fact-checks it if there's time", async () => {
    vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
    const blogIntake = {
      ...intake,
      strategy: { objective: "brand_visibility" },
      topology: { hubChannel: "blog", spokeChannels: ["linkedin"] },
      blog: { primaryQuestion: "How do I track my brand in AI answers?", buyerQuestions: "Which engines?" },
    };
    const research = vi.fn(async () => ({ ok: true as const, brief: {} as never, searched: true, found: { questions: 6, links: 3, facts: 8, sources: 4, verifiedSources: 3 } }));
    const checkFacts = vi.fn(async () => ({ ok: true as const, node: {} as never, corrected: 2, checked: true }));
    const run = (clock: () => number) => {
      const db = world();
      return authorContentPlanDraft(
        { ctx, input: { scope: { workspaceId: "ws1" }, intake: blogIntake }, made: LOOPS_OFF, brief: "" },
        { ...deps(db), research: research as never, checkFacts: checkFacts as never, now: clock },
      ).then((r) => ({ r, db }));
    };

    const fast = await run(() => 0);
    expect(fast.r).toMatchObject({ ok: true });
    if (!fast.r.ok) throw new Error("expected a draft");
    expect(fast.r.summary).toContain("the article is researched and written and fact-checked");
    // Research ran on the new plan, with the operator's question, inside the agent's time budget.
    expect(research).toHaveBeenCalledTimes(1);
    const [, researchArgs] = research.mock.calls[0] as unknown as [unknown, { plan: { blog?: { primaryQuestion: string } }; timeoutMs: number }];
    expect(researchArgs.plan.blog?.primaryQuestion).toBe("How do I track my brand in AI answers?");
    expect(researchArgs.timeoutMs).toBe(40_000);
    // One writing pass per piece: a second would not fit in the agent's request.
    expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({ quick: true }));
    expect(checkFacts).toHaveBeenCalledTimes(1);

    // The article took too long to write: the check is left for the operator, and Vizzy says so.
    __resetRateLimitState();
    checkFacts.mockClear();
    let t = 0;
    const slow = await run(() => (t += 110_000)); // 110s between the start and the end of writing
    if (!slow.r.ok) throw new Error("expected a draft");
    expect(checkFacts).not.toHaveBeenCalled();
    expect(slow.r.summary).toContain("the article is researched and written (press Check facts on the canvas before you approve it)");

    // Research that didn't finish is said too, so Vizzy never claims sources that aren't there.
    __resetRateLimitState();
    research.mockResolvedValueOnce({ ok: false, status: 502, error: "unavailable" } as never);
    const unresearched = await run(() => 0);
    if (!unresearched.r.ok) throw new Error("expected a draft");
    expect(unresearched.r.summary).toContain("the article is written and fact-checked (research didn't finish: press Research on the canvas for sources)");
  });

  it("makes the blog hero when the turn has time, in the style asked for, else asks the canvas to", async () => {
    vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
    vi.stubEnv("BLOG_HERO_ENABLED", "true");
    const blogIntake = { ...intake, strategy: { objective: "brand_visibility" }, topology: { hubChannel: "blog", spokeChannels: [] } };
    const research = vi.fn(async () => ({ ok: true as const, brief: {} as never, searched: true, found: { questions: 1, links: 1, facts: 1, sources: 1, verifiedSources: 1 } }));
    const checkFacts = vi.fn(async () => ({ ok: true as const, node: {} as never, corrected: 0, checked: true }));
    const makeHero = vi.fn(async (_i: Record<string, unknown>) => ({ ok: true as const, node: {} as never, hero: { status: "ready", heroRef: "h.png" } as never }));
    const run = (clock: () => number) => {
      const db = world();
      return authorContentPlanDraft(
        { ctx, input: { scope: { workspaceId: "ws1" }, intake: blogIntake, heroStyleId: "soft_3d" }, made: LOOPS_OFF, brief: "" },
        { ...deps(db), research: research as never, checkFacts: checkFacts as never, makeHero: makeHero as never, now: clock },
      ).then((r) => ({ r, db }));
    };

    const fast = await run(() => 0);
    if (!fast.r.ok) throw new Error("expected a draft");
    expect(makeHero.mock.calls[0]![0]).toMatchObject({ styleOverride: "soft_3d", budgetMs: 40_000, retry: false });
    // With image style versions off, Vizzy's hero gets no brand context, as before (decision 22).
    expect(makeHero.mock.calls[0]![0]).not.toHaveProperty("brandContextFor");
    expect(fast.r.summary).toContain("fact-checked, with its hero image");

    // With them on (learning loops step 4), it gets the brand context the article card's hero
    // gets, with what was learned for the hero's style.
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    __resetRateLimitState();
    makeHero.mockClear();
    await run(() => 0);
    const brandContextFor = makeHero.mock.calls[0]![0].brandContextFor as (learned: string | null | undefined) => string;
    expect(brandContextFor("Warm daylight on flour.")).toContain("Learned brand image style (from operator-approved exemplars): Warm daylight on flour.");
    expect(brandContextFor(null)).not.toContain("Learned brand image style");
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "");

    // No time left: the hero is asked for, and the canvas makes it when the article is opened.
    __resetRateLimitState();
    makeHero.mockClear();
    let t = 0;
    const slow = await run(() => (t += 130_000));
    if (!slow.r.ok) throw new Error("expected a draft");
    expect(makeHero).not.toHaveBeenCalled();
    expect(slow.r.summary).toContain("(its hero image is made when you open it)");
    const hub = (Object.values(plans(slow.db))[0] as { graph: { nodes: ContentNode[] } }).graph.nodes.find((n) => n.type === "hub")!;
    expect(hub.blog?.hero).toMatchObject({ status: "pending", startedAt: null, styleOverride: "soft_3d", heroRef: null });
    expect(hub.blog?.hero).not.toHaveProperty("styleBy");

    // With picks kept (Work task 54), it says Vizzy picked the style, so it is never read as a person's.
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    __resetRateLimitState();
    const asked = await run(() => (t += 130_000));
    const askedHub = (Object.values(plans(asked.db))[0] as { graph: { nodes: ContentNode[] } }).graph.nodes.find((n) => n.type === "hub")!;
    expect(askedHub.blog?.hero).toMatchObject({ styleOverride: "soft_3d", styleBy: "vizzy" });
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
  });

  it("leaves a newsletter hub, and a blog hub with the flag off, exactly as before", async () => {
    const research = vi.fn();
    const db = world();
    const blogIntake = { ...intake, topology: { hubChannel: "blog", spokeChannels: ["linkedin"] } };
    const r = await authorContentPlanDraft(
      { ctx, input: { scope: { workspaceId: "ws1" }, intake: blogIntake }, made: LOOPS_OFF, brief: "" },
      { ...deps(db), research: research as never },
    );
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) throw new Error("expected a draft");
    expect(research).not.toHaveBeenCalled();
    expect(r.summary).toContain("the hub is written");
    // Flag off: nothing in what Vizzy relays speaks of research, sources or a fact check.
    expect(r.summary).not.toMatch(/research|fact-check|Check facts/i);
  });

  it("marks a blog brief Vizzy wrote as its words (CONTENT_THEIR_FIGURES_ENABLED)", async () => {
    vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
    const blogIntake = {
      ...intake,
      scope: { topics: [], spark: "Clinics lose 73% of new patients" },
      strategy: { objective: "brand_visibility" },
      topology: { hubChannel: "blog", spokeChannels: [] },
      blog: { primaryQuestion: "Why do clinics lose new patients?", buyerQuestions: "Do 40% come back?" },
    };
    const research = vi.fn(async () => ({ ok: true as const, brief: {} as never, searched: true, found: { questions: 0, links: 0, facts: 0, sources: 0, verifiedSources: 0 } }));
    const draft = async () => {
      const db = world();
      await authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake: blogIntake }, made: LOOPS_OFF, brief: "" }, { ...deps(db), research: research as never });
      return plans(db)[0]!.blog as Record<string, unknown>;
    };
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    // Research adds the competitors' numbers it is shown; creating reads nothing more.
    expect(await draft()).toMatchObject({ suggested: ["Clinics lose 73% of new patients", "Why do clinics lose new patients?", "Do 40% come back?"].map(textMark) });
    // Off: the brief is as it always was.
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "false");
    expect(await draft()).not.toHaveProperty("suggested");
  });

  describe("a LinkedIn post on its own (CAROUSELS_ENABLED)", () => {
    const own = { name: "Why our ovens open at 4am", strategy: { objective: "brand_visibility" }, scope: { spark: "Good bread can't be hurried." }, knowledge: {}, topology: { hubChannel: "linkedin", spokeChannels: [] } };
    const laid = vi.fn(async () => ({ ok: true as const, graph: { nodes: [{ ...node("hub", "hub", 0), channel: "linkedin", role: "LinkedIn post" }], edges: [] } as ContentGraph }));
    const draft = (db: FakeFirestore, over: Partial<ContentPlanDeps> = {}) =>
      authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake: own }, made: LOOPS_OFF, brief: "" }, { ...deps(db), architect: laid, ...over });

    it("is drafted and written, and says so with nothing left to do but read it", async () => {
      vi.stubEnv("CAROUSELS_ENABLED", "true");
      const db = world();
      const r = await draft(db);
      if (!r.ok) throw new Error("expected a draft");
      expect(r.summary).toBe("Drafted “Why our ovens open at 4am” in The Weekly Plate: one LinkedIn post, written. Read it on the canvas and approve it there. Nothing is scheduled.");
      expect(r.card).toMatchObject({ stats: [{ value: 1 }, { value: 1 }, { value: 0 }] });
      expect(plans(db)[0]).toMatchObject({ topology: { hubChannel: "linkedin", spokeChannels: [] }, graph: { nodes: [{ body: "Copy for hub", status: "generated" }] } });
    });

    it("says it still needs writing when the writer didn't answer", async () => {
      vi.stubEnv("CAROUSELS_ENABLED", "true");
      const r = await draft(world(), { budgetMs: 0 });
      if (!r.ok) throw new Error("expected a draft");
      expect(r.summary).toBe("Drafted “Why our ovens open at 4am” in The Weekly Plate: one LinkedIn post, which still needs writing. Open it and press Generate the post. Nothing is scheduled.");
    });

    it("is refused in words Vizzy can act on where it isn't open, and nothing is made", async () => {
      const db = world();
      expect(await draft(db)).toMatchObject({ ok: false, status: 422, error: "invalid_intake" });
      vi.stubEnv("CAROUSELS_ENABLED", "true");
      vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
      __resetRateLimitState();
      const r = await draft(db);
      expect(r).toMatchObject({ ok: false, status: 422, error: "invalid_intake", issues: [expect.stringContaining("isn't open to this brand yet")] });
      expect(plans(db)).toEqual([]);
    });
  });

  it("is rate-limited per tenant", async () => {
    const db = world();
    const go = () => authorContentPlanDraft({ ctx, input: { scope: { workspaceId: "ws1" }, intake }, made: LOOPS_OFF, brief: "" }, deps(db));
    for (let i = 0; i < 3; i += 1) expect(await go()).toMatchObject({ ok: true });
    expect(await go()).toMatchObject({ ok: false, status: 429 });
  });
});
