import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import type { Workspace } from "@/lib/types/workspace";
import { ContentPlanSchema, type ContentNode, type ContentPlan } from "@/lib/types/contentPlan";
import { blogHubOf } from "@/lib/brandFigures/articles";
import { isArticle } from "@/lib/brandSkills/writers/piece";
import { autopilotHolds } from "@/lib/autopilot/planLock";
import { CHANNELS, isChannel } from "@/lib/content/channels";
import { cameFromOf } from "@/lib/content/blog/cameFrom";
import { isCitableBlogPlan } from "@/lib/content/blog/hubActions";
import { buildPlanPage } from "@/lib/content/blog/pageRow";
import { examplePieceOf } from "@/lib/content/create/approvedExamples";
import { isOwnPost, isPostPlan } from "@/lib/content/create/ownPost";
import { carouselOf } from "@/lib/carousel/types";
import { programmeOverview } from "@/lib/content/programmeOverview";
import { listSchedulableNodes } from "@/lib/distribute/uiModel";
import { listReadyHubs } from "@/lib/distribute/weeklyHubs";
import { isBlogArticle } from "@/lib/i18n/articleTranslations";
import { newsletterHomeFor } from "@/lib/newsletter/home";
import { issueWritten } from "@/lib/newsletter/issuesTab";
import { planListedFor, planReviewId } from "@/lib/review/ids";
import { agentContentPlanItem, contentHubItem } from "@/lib/review/summary";
import { contentPlanSources } from "@/lib/search/feeders";
import { ScheduledPostChannel } from "@/lib/types/scheduledPost";
import { PRESS_RELEASE_CHANNEL, isRelease, isReleasePlan, newsOf, releaseGraph } from "./kind";
import { wrenfold } from "./testing/wrenfold";

/**
 * A press release takes the hub's place in its workflow, so every place that looks for a newsletter,
 * an article, an eBook or a post meets it there. Each is asked here what it makes of one. Wrenfold
 * Cycles, its van and its people are made up.
 */

const ctx: TenantContext = { tenantId: "ten_wrenfold", region: "us", source: "agent" };
const T = "2027-02-01T09:00:00.000Z";
const BODY = "# A Repair Van for Villages With No Bike Shop\n\nFrom Monday, a repair van stops in 12 villages.";

const planOf = (over: Partial<ContentPlan> = {}, hub: Partial<ContentNode> = {}): ContentPlan => {
  const graph = releaseGraph({ name: "Repair van", spark: "A repair van for villages with no bike shop." });
  graph.nodes[0] = { ...graph.nodes[0]!, id: "hub_1", body: BODY, status: "generated", ...hub };
  return ContentPlanSchema.parse({
    id: "plan_1",
    tenantId: "ten_wrenfold",
    workspaceId: "ws_1",
    name: "Repair van",
    status: "ready",
    strategy: { objective: "brand_visibility" },
    scope: { spark: "A repair van for villages with no bike shop." },
    knowledge: {},
    topology: { hubChannel: PRESS_RELEASE_CHANNEL, spokeChannels: [] },
    graph,
    createdAt: T,
    updatedAt: T,
    ...over,
  });
};

// Everything that reads articles and newsletters is on, so none is passed over for being off.
beforeEach(() => {
  for (const k of ["CREATE_BLOG_CITABLE_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "NEWSLETTER_ONE_PER_BRAND_ENABLED", "CONTENT_APPROVED_EXAMPLES_ENABLED", "CAROUSELS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a press release", () => {
  it("is one only in a workflow made as one", () => {
    const plan = planOf();
    expect(isReleasePlan(plan) && isRelease(plan, plan.graph.nodes[0]!)).toBe(true);
    expect(isRelease(plan, { type: "spoke" })).toBe(false);
    for (const hubChannel of ["newsletter", "blog", "ebook", "linkedin"] as const) {
      expect(isReleasePlan({ topology: { hubChannel } }) || isRelease({ topology: { hubChannel } }, { type: "hub" }), hubChannel).toBe(false);
    }
    expect(isReleasePlan({}) || isReleasePlan({ topology: null })).toBe(false);
  });

  it("is read back with the switch off, so none disappears when it is turned off", () => {
    vi.stubEnv("PRESS_RELEASES_ENABLED", "false");
    expect(planOf().topology.hubChannel).toBe(PRESS_RELEASE_CHANNEL);
  });

  it("is not a channel anybody can post or schedule to", () => {
    expect(isChannel(PRESS_RELEASE_CHANNEL) || CHANNELS.some((c) => c.id === PRESS_RELEASE_CHANNEL)).toBe(false);
    expect(ScheduledPostChannel.safeParse(PRESS_RELEASE_CHANNEL).success).toBe(false);
    expect(listSchedulableNodes([planOf(), planOf({}, { status: "approved" })], [])).toEqual([]);
  });

  it("is found by search as a press release, never as the newsletter whose place it takes", () => {
    const release = wrenfold({ headline: "" });
    const found = (hub: Partial<ContentNode>) => contentPlanSources(planOf({}, hub));
    expect(found({ release })).toEqual([{ kind: "press_release", ref: "plan_1", title: "Repair van", body: expect.stringContaining("Ida Marsh, founder"), format: "markdown", url: "/admin/workspace/ws_1/create/plan_1" }]);
    // Once it has a headline, that is what it's called.
    expect(found({ release: { ...release, headline: " A repair van for villages " } })).toMatchObject([{ title: "A repair van for villages" }]);
    // With nothing written, or with words whose parts this copy of the app can't read, it isn't found.
    expect([found({ body: "" }), found({})]).toEqual([[], []]);
  });

  it("is never found by a quote nobody has agreed to, which a result couldn't say of itself", () => {
    const release = wrenfold();
    const suggested = { ...release, blocks: release.blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: null } : b)) };
    const [source] = contentPlanSources(planOf({}, { release: suggested }));
    expect(source!.body).toContain("HEXLEY, 3 February 2027.");
    expect(source!.body).not.toMatch(/Ida Marsh|People told us|not agreed yet/);
    expect(contentPlanSources(planOf({}, { release: { ...suggested, headline: "", opening: "", blocks: [suggested.blocks[0]!] } }))).toEqual([]);
  });

  it("is never offered as a newsletter to send, or counted as an issue", () => {
    const plan = planOf({}, { status: "approved" });
    expect(listReadyHubs([plan])).toEqual([]);
    expect(issueWritten(plan)).toBeNull();
  });

  it("waits in Review as itself, whoever wrote it, and only for an admin", () => {
    const ws = { id: "ws_1", name: "Wrenfold Cycles" };
    const mine = planOf();
    expect(contentHubItem(ws, mine)).toMatchObject({ title: "Approve “Repair van”", detail: "Wrenfold Cycles · press release, not approved yet" });
    expect(planReviewId("ws_1", mine)).toBe(contentHubItem(ws, mine)!.id);
    expect(agentContentPlanItem(ws, planOf({ authoredBy: "agent" }))?.detail).toBe("Wrenfold Cycles · Press release drafted by Vizzy · not approved yet");
    expect(agentContentPlanItem(ws, planOf({ authoredBy: "agent" }, { body: "", status: "empty" }))?.detail).toBe("Wrenfold Cycles · Press release drafted by Vizzy · not written yet");
    expect((["admin", "member", undefined] as const).map((role) => planListedFor(role, mine))).toEqual([true, false, false]);
    // Everything else waits for anyone in the brand, as before.
    expect(planListedFor("member", { topology: { hubChannel: "newsletter" } }) && planListedFor(undefined, {})).toBe(true);
    const needsYou = (role?: "admin" | "member") => programmeOverview({ workspace: ws, ideas: [], templates: 0, plans: [mine], posts: [], newsletters: [], now: new Date(T), role }).needsYou.length;
    expect([needsYou("admin"), needsYou("member"), needsYou()]).toEqual([1, 0, 0]);
  });

  it("is never taken for an article, a post or a carousel", async () => {
    const plan = planOf();
    const node = plan.graph.nodes[0]!;
    expect(isPostPlan(plan) || isOwnPost(plan, node)).toBe(false);
    expect(examplePieceOf(node)).toBeNull();
    expect(isArticle(node) || isBlogArticle(plan, node) || isCitableBlogPlan(plan)).toBe(false);
    expect(blogHubOf(plan)).toBeUndefined();
    expect(buildPlanPage(plan)).toBeNull();
    expect(carouselOf(node)).toBeNull();
    expect(autopilotHolds(plan)).toBe(false);
    expect(await cameFromOf(ctx, plan)).toBeUndefined();
  });

  it("stays in the programme it was made in, however many newsletters the brand has", async () => {
    const ws = { id: "ws_1", name: "Wrenfold Cycles" } as Workspace;
    expect(await newsletterHomeFor(ctx, ws, planOf())).toBe(ws);
  });
});

describe("laying one out", () => {
  it("is one empty piece with nothing around it, and its brief is the news as somebody put it", () => {
    const { nodes, edges } = releaseGraph({ name: " Repair van ", spark: " A repair van for villages. " });
    expect(edges).toEqual([]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ type: "hub", channel: PRESS_RELEASE_CHANNEL, role: "Press release", status: "empty", body: "", brief: "A repair van for villages." });
    expect(releaseGraph({ name: " Repair van ", spark: "  " }).nodes[0]!.brief).toBe("Repair van");
  });

  it("is written from all of the news, though its brief holds only the start of it", () => {
    const news = `${"The van stops in Hexley. ".repeat(100)}It costs £35.`;
    const [node] = releaseGraph({ name: "Repair van", spark: news }).nodes;
    expect(node!.brief!.length).toBeLessThan(news.length);
    const about = (spark: string) => ({ scope: { ...planOf().scope, spark } });
    expect(newsOf(about(` ${news} `), node!)).toBe(news);
    // A brief somebody changed is what they want now, and a workflow with no angle has its name.
    expect(newsOf(planOf(), { brief: "The van's second month." })).toBe("The van's second month.");
    expect(newsOf(about(""), { brief: "Repair van" })).toBe("Repair van");
    expect(newsOf(planOf(), {})).toBe("A repair van for villages with no bike shop.");
  });
});
