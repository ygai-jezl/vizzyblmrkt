import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import type { Workspace } from "@/lib/types/workspace";
import { ContentPlanSchema, type ContentNode, type ContentPlan } from "@/lib/types/contentPlan";
import { jobOfNode, isArticle } from "@/lib/brandSkills/writers/piece";
import { blogHubOf } from "@/lib/brandFigures/articles";
import { cameFromOf } from "@/lib/content/blog/cameFrom";
import { isCitableBlogPlan } from "@/lib/content/blog/hubActions";
import { buildPlanPage } from "@/lib/content/blog/pageRow";
import { listSchedulableNodes } from "@/lib/distribute/uiModel";
import { listReadyHubs } from "@/lib/distribute/weeklyHubs";
import { isBlogArticle } from "@/lib/i18n/articleTranslations";
import { newsletterHomeFor } from "@/lib/newsletter/home";
import { issueWritten } from "@/lib/newsletter/issuesTab";
import { planReviewId } from "@/lib/review/ids";
import { agentContentPlanItem, contentHubItem } from "@/lib/review/summary";
import { contentPlanSources } from "@/lib/search/feeders";
import { examplePieceOf } from "./approvedExamples";
import { architectPost } from "./architect";
import { isOwnPost, isPostPlan } from "./ownPost";

/**
 * A LinkedIn post that stands on its own takes the hub's place in its workflow, so every place that
 * looks for a newsletter, an article or an eBook meets it there. Each is asked here what it makes of
 * one. The brand and its post are made up.
 */

const ctx: TenantContext = { tenantId: "ten_acme", region: "us", source: "agent" };
const T = "2026-12-01T09:00:00.000Z";

const planOf = (over: Partial<ContentPlan> = {}, hub: Partial<ContentNode> = {}): ContentPlan => {
  const graph = architectPost({ name: "Why our ovens open at 4am", spark: "Good bread can't be hurried.", topicLabels: [] });
  graph.nodes[0] = { ...graph.nodes[0]!, id: "hub_1", body: "We open the ovens at 4am.", status: "generated", ...hub };
  return ContentPlanSchema.parse({
    id: "plan_1",
    tenantId: "ten_acme",
    workspaceId: "ws_1",
    name: "Why our ovens open at 4am",
    status: "ready",
    strategy: { objective: "brand_visibility" },
    scope: { spark: "Good bread can't be hurried." },
    knowledge: {},
    topology: { hubChannel: "linkedin", spokeChannels: [] },
    graph,
    createdAt: T,
    updatedAt: T,
    ...over,
  });
};

// Everything that reads articles and newsletters is on, so none is passed over for being off.
beforeEach(() => {
  for (const k of ["CREATE_BLOG_CITABLE_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "NEWSLETTER_ONE_PER_BRAND_ENABLED", "CONTENT_APPROVED_EXAMPLES_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a LinkedIn post that stands on its own", () => {
  it("is one only in a workflow made as one, and only while it is on a social channel", () => {
    const plan = planOf();
    const node = plan.graph.nodes[0]!;
    expect(isPostPlan(plan) && isOwnPost(plan, node)).toBe(true);
    // Someone moved it to X: still a post on its own. To a newsletter or a blog: that piece instead.
    expect(isOwnPost(plan, { type: "hub", channel: "x" })).toBe(true);
    for (const channel of ["newsletter", "blog", "ebook"]) expect(isOwnPost(plan, { type: "hub", channel }), channel).toBe(false);
    // A post added beside it is one of its spokes.
    expect(isOwnPost(plan, { type: "spoke", channel: "linkedin" })).toBe(false);
    // A newsletter's hub someone moved to LinkedIn has posts that point to it: written as it always was.
    for (const hubChannel of ["newsletter", "blog", "ebook"] as const) {
      expect(isOwnPost({ topology: { hubChannel } }, { type: "hub", channel: "linkedin" }), hubChannel).toBe(false);
    }
    expect(isPostPlan({}) || isPostPlan({ topology: null })).toBe(false);
  });

  it("is read back with the switch off, so none disappears when it is turned off", () => {
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    expect(planOf().topology.hubChannel).toBe("linkedin");
  });

  it("is found by search as a post, at its workflow", () => {
    expect(contentPlanSources(planOf())).toEqual([
      { kind: "post", ref: "plan_1/hub_1", title: "Why our ovens open at 4am", body: "We open the ovens at 4am.", format: "plain", url: "/admin/workspace/ws_1/create/plan_1" },
    ]);
    expect(contentPlanSources(planOf({}, { body: "" }))).toEqual([]);
  });

  it("can be scheduled, and is never offered as a newsletter to send", () => {
    const plan = planOf();
    expect(listSchedulableNodes([plan], []).map((s) => s.node.id)).toEqual(["hub_1"]);
    expect(listReadyHubs([plan])).toEqual([]);
    expect(issueWritten(plan)).toBeNull();
  });

  it("waits in Review as itself, whoever wrote it", () => {
    const ws = { id: "ws_1", name: "Acme Bakery" };
    const mine = planOf();
    expect(contentHubItem(ws, mine)).toMatchObject({ title: "Approve “Why our ovens open at 4am”", detail: "Acme Bakery · written, not approved yet" });
    expect(planReviewId("ws_1", mine)).toBe(contentHubItem(ws, mine)!.id);
    const vizzys = planOf({ authoredBy: "agent" });
    expect(agentContentPlanItem(ws, vizzys)?.detail).toBe("Acme Bakery · LinkedIn post drafted by Vizzy · not approved yet");
    expect(agentContentPlanItem(ws, planOf({ authoredBy: "agent" }, { body: "", status: "empty" }))?.detail).toBe("Acme Bakery · LinkedIn post drafted by Vizzy · not written yet");
  });

  it("is written as a post, and never taken for an article", async () => {
    const plan = planOf();
    const node = plan.graph.nodes[0]!;
    expect(jobOfNode(node)).toBe("posts");
    expect(examplePieceOf(node)).toBeNull();
    expect(isArticle(node) || isBlogArticle(plan, node) || isCitableBlogPlan(plan)).toBe(false);
    expect(blogHubOf(plan)).toBeUndefined();
    expect(buildPlanPage(plan)).toBeNull();
    expect(await cameFromOf(ctx, plan)).toBeUndefined();
  });

  it("stays in the programme it was made in, however many newsletters the brand has", async () => {
    const ws = { id: "ws_1", name: "Acme Bakery" } as Workspace;
    expect(await newsletterHomeFor(ctx, ws, planOf())).toBe(ws);
  });
});

describe("laying one out", () => {
  const laid = (over: Partial<Parameters<typeof architectPost>[0]> = {}) => architectPost({ name: "Day 1", spark: "", topicLabels: [], ...over });

  it("is one empty post, with nothing around it", () => {
    const { nodes, edges } = laid({ spark: "Good bread can't be hurried." });
    expect(edges).toEqual([]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ type: "hub", channel: "linkedin", role: "LinkedIn post", status: "empty", body: "", brief: "" });
  });

  it("says what it is about when nobody gave an angle, from the name and the topics", () => {
    expect(laid({ name: " Day 1 " }).nodes[0]!.brief).toBe("One LinkedIn post about “Day 1”.");
    expect(laid({ topicLabels: ["Baking", "Small business"] }).nodes[0]!.brief).toBe("One LinkedIn post about “Day 1”. Topics: Baking, Small business.");
    expect(laid({ spark: "   " }).nodes[0]!.brief).not.toBe("");
  });

  it("takes a LinkedIn template saved to stand on its own first, then any other, then none", () => {
    const x = { id: "t_x", channel: "x", tier: "standalone" };
    const spoke = { id: "t_spoke", channel: "linkedin", tier: "spoke" };
    const own = { id: "t_own", channel: "linkedin", tier: "standalone" };
    expect(laid({ templates: [x, spoke, own] }).nodes[0]!.templateId).toBe("t_own");
    expect(laid({ templates: [x, spoke] }).nodes[0]!.templateId).toBe("t_spoke");
    expect(laid({ templates: [x] }).nodes[0]!.templateId).toBeNull();
  });
});
