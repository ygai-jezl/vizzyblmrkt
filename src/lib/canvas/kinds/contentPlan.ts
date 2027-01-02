import { z } from "zod";
import { WEB_SEARCH_LIMIT_MESSAGE } from "@/lib/plans/resources";
import { forTenant, getTenantById, isRateLimited } from "@/lib/tenant";
import { updateBlogHero } from "@/lib/tenant/workspaceContent";
import { BlogHeroSchema } from "@/lib/types/contentPlan";
import { makeBlogHero } from "@/lib/content/blog/hero";
import { assembleBrandContext, resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { isBlogHeroEnabled, isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import {
  createContentPlan,
  deleteContentPlan,
  getContentPlan,
  updateContentPlan,
  updateContentPlanNode,
} from "@/lib/tenant/workspaceContent";
import { isContentChatAuthoringEnabled } from "@/lib/content/chatAuthoring";
import { IntakeSchema, planFromIntake } from "@/lib/content/create/intake";
import { runArchitect } from "@/lib/content/create/architectRun";
import { keepWorkflow } from "@/lib/aiDrafts/places/workflow";
import { fillPlanNodes } from "@/lib/content/create/fillPlan";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { pieceSkillsSaid } from "@/lib/brandSkills/writers/said";
import type { generateNode } from "@/lib/content/create/generateNode";
import { checkPlanBlogFacts, isCitableBlogPlan, researchPlanBlog } from "@/lib/content/blog/hubActions";
import { removePlanPageSoftly } from "@/lib/content/blog/pageActions";
import { cameFromOf } from "@/lib/content/blog/cameFrom";
import { reconcileWithSavedMap } from "@/lib/content/blog/mapActions";
import { agentWritten } from "@/lib/content/blog/brief";
import { isTheirFiguresEnabled } from "@/lib/content/blog/flags";
import { recordPlanDraft } from "@/lib/agentRecord/drafts";
import { newsletterHomeFor } from "@/lib/newsletter/home";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { OWN_POST, isPostPlan } from "@/lib/content/create/ownPost";
import { mayWriteReleases } from "@/lib/pressReleases/access";
import { isReleasePlan, PRESS_RELEASE_CHANNEL, RELEASE_PIECE } from "@/lib/pressReleases/kind";
import { changeFromChat, draftedRelease } from "@/lib/pressReleases/vizzy";
import { RELEASE_CHAT_WORDS } from "@/lib/pressReleases/words";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasKind } from "../types";

/**
 * The `content_plan` canvas kind (nav v2 phase 4) — Vizzy drafts a content plan
 * in a programme from the chat, through the SAME intake, architect and copywriter
 * as the Create wizard, so the two produce identical drafts. Two modes:
 *  - `create`: a new plan from an intake; the architect lays out the pieces, then
 *    the hub is written (or, for an email sequence, the emails). The rest waits
 *    for the operator to approve the hub and press Generate on the canvas. A blog
 *    hub is researched first (buyer questions, link targets, checked sources) and
 *    written to the CITABLE structure, as on the canvas; its fact check runs here
 *    when there is time, else the operator runs it on the canvas. A LinkedIn post on
 *    its own (CAROUSELS_ENABLED) is one piece, so it is written and nothing waits. So
 *    is a press release (PRESS_RELEASES_ENABLED, src/lib/pressReleases/vizzy.ts).
 *  - `refill`: rewrite chosen pieces from instructions. Never an approved or
 *    scheduled piece, and never a promo or spoke before the hub is approved. An approved
 *    press release may change, which takes its approval off.
 * Vizzy never approves, schedules or publishes; the tenant comes only from the
 * signed capability token.
 */

const ContentPlanInput = z.object({
  scope: z.object({
    workspaceId: z.string().min(1).max(200),
    planId: z.string().min(1).max(80).nullish(),
  }),
  mode: z.enum(["create", "refill"]).default("create"),
  intake: z.unknown().optional(),
  nodeIds: z.array(z.string().min(1).max(80)).min(1).max(20).optional(),
  instructions: z.string().trim().max(1500).optional(),
  /** A blog hub's hero in its own style (BLOG_HERO_ENABLED): a style id, else the brand's. */
  heroStyleId: z.string().trim().min(1).max(40).optional(),
});

/** Each draft is an architect call plus several copywriter calls: keep it bounded per tenant. */
const AUTHOR_LIMIT = { prefix: "content_author", burstLimit: 3, hourlyLimit: 12 };
/** A change to a press release is one short call, and people ask for one small change after another. */
const RELEASE_CHANGE_LIMIT = { prefix: "release_change", burstLimit: 10, hourlyLimit: 60 };
/** Vizzy's request has to return. Blog research gets this long for its searches… */
const BLOG_RESEARCH_MS = 40_000;
/** …and the fact check only runs if the article was written inside this long. */
const BLOG_CHECK_BY_MS = 100_000;
const BLOG_CHECK_MS = 45_000;
/** The blog hero (BLOG_HERO_ENABLED) is made only if started inside this long, and must be
 *  done by HERO_DONE_BY_MS; otherwise the canvas makes it when the article is opened. */
const HERO_BY_MS = 125_000;
const HERO_DONE_BY_MS = 150_000;
const SOCIAL = new Set(["promo_pre", "promo_post", "spoke"]);

export interface ContentPlanDeps {
  db?: FirestoreLike;
  architect?: typeof runArchitect;
  generate?: typeof generateNode;
  /** Blog hubs: the research before writing, and the fact check after. */
  research?: typeof researchPlanBlog;
  checkFacts?: typeof checkPlanBlogFacts;
  /** The blog hero, made when the turn has time, else asked for. */
  makeHero?: typeof makeBlogHero;
  askHero?: typeof updateBlogHero;
  /** The agent's request has to return: fill what fits in this long. */
  budgetMs?: number;
  now?: () => number;
}

function card(plan: ContentPlan, ws: Pick<Workspace, "id" | "name">, failed: number) {
  const url = `/admin/workspace/${ws.id}/create/${plan.id}`;
  const nodes = plan.graph.nodes.filter((n) => n.type !== "trigger" && n.type !== "wait" && n.type !== "condition");
  const written = nodes.filter((n) => n.status === "generated" || n.status === "approved").length;
  return {
    url,
    card: {
      kind: "content_plan",
      id: plan.id,
      title: plan.name,
      subtitle: ws.name,
      url,
      stats: [
        { label: "pieces", value: nodes.length },
        { label: "written", value: written },
        { label: "to write", value: nodes.length - written },
      ],
      warnings: failed,
    },
  };
}

/** The brand's skills the pieces just written followed, for Vizzy to pass on (BRAND_SKILLS_WRITERS_ENABLED). "" with the switch off. */
const writtenWith = (plan: ContentPlan, filled: string[]): string =>
  isBrandSkillsWritersEnabled() ? pieceSkillsSaid(plan.graph.nodes.filter((n) => filled.includes(n.id)).map((n) => n.skills)) : "";

export async function authorContentPlanDraft(
  { ctx, input, brief, made }: CanvasAuthorArgs,
  deps: ContentPlanDeps = {},
): Promise<CanvasAuthorOutcome> {
  if (!isContentChatAuthoringEnabled()) return { ok: false, status: 503, error: "unavailable" };
  const req = ContentPlanInput.safeParse(input);
  if (!req.success) {
    return { ok: false, status: 400, error: "invalid_input", issues: req.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  }
  const changesRelease = req.data.mode === "refill" && Boolean(req.data.nodeIds?.includes(RELEASE_PIECE));
  if (await isRateLimited(`tenant:${ctx.tenantId}`, changesRelease ? RELEASE_CHANGE_LIMIT : AUTHOR_LIMIT, { db: deps.db })) {
    return { ok: false, status: 429, error: "rate_limited" };
  }
  const ws = await forTenant(ctx, deps.db).workspaces.getById(req.data.scope.workspaceId);
  if (!ws || ws.archivedAt) return { ok: false, status: 404, error: "workspace_not_found" };
  const now = deps.now ?? Date.now;
  const started = now();
  // `quick`: one writing pass per piece — a second pass would not fit in the agent's request.
  // Each piece is stamped by its own writer's kind, made by Vizzy.
  const fillOpts = { db: deps.db, generate: deps.generate, budgetMs: deps.budgetMs ?? 75_000, concurrency: 3, quick: true, by: "vizzy" as const };

  if (req.data.mode === "refill") {
    const planId = req.data.scope.planId;
    if (!planId || !req.data.nodeIds?.length) {
      return { ok: false, status: 400, error: "invalid_input", issues: ["refill needs scope.planId and nodeIds"] };
    }
    const plan = await getContentPlan(ctx, ws.id, planId, deps.db);
    if (!plan || plan.status === "archived") return { ok: false, status: 404, error: "plan_not_found" };
    if (isReleasePlan(plan)) return changeFromChat(ctx, { workspace: ws, plan, nodeIds: req.data.nodeIds, change: req.data.instructions ?? "" }, { db: deps.db, quick: true, by: "vizzy" });
    const hub = plan.graph.nodes.find((n) => n.type === "hub");
    const refused: string[] = [];
    for (const id of req.data.nodeIds) {
      const node = plan.graph.nodes.find((n) => n.id === id);
      if (!node) refused.push(`${id}: not in this plan`);
      else if (node.status === "approved") refused.push(`${id}: approved by a person — leave it alone`);
      else if (node.distributionStatus || node.scheduledAt) refused.push(`${id}: already scheduled`);
      else if (SOCIAL.has(node.type) && hub && hub.status !== "approved") refused.push(`${id}: approve the hub first`);
    }
    if (refused.length) return { ok: false, status: 409, error: "nodes_locked", issues: refused };

    if (req.data.instructions) {
      for (const id of req.data.nodeIds) {
        const node = plan.graph.nodes.find((n) => n.id === id)!;
        const next = [node.brief?.trim(), `Change: ${req.data.instructions}`].filter(Boolean).join("\n\n").slice(-2000);
        // A brief is no words of the piece's, so the node keeps its words' stamp.
        await updateContentPlanNode(ctx, ws.id, plan.id, id, { brief: next, made }, deps.db);
      }
    }
    const result = await fillPlanNodes(ctx, { workspace: ws, planId: plan.id, nodeIds: req.data.nodeIds }, fillOpts);
    const revision = (plan.agentRevision ?? 0) + 1;
    await updateContentPlan(ctx, ws.id, plan.id, { agentRevision: revision }, deps.db);
    const fresh = (await getContentPlan(ctx, ws.id, plan.id, deps.db)) ?? plan;
    // The agent record: a plan Vizzy made, as it now stands (soft, never fails the save).
    await recordPlanDraft(ctx, ws.id, fresh, "vizzy", { db: deps.db });
    const { url, card: c } = card(fresh, ws, result.failed.length);
    return {
      ok: true,
      id: plan.id,
      status: fresh.status,
      url,
      summary:
        `Rewrote ${result.filled.length} of ${req.data.nodeIds.length} piece${req.data.nodeIds.length === 1 ? "" : "s"} in “${plan.name}”.` +
        (result.notReached.length ? ` ${result.notReached.length} didn't fit in time — generate them on the canvas.` : "") +
        " Review them on the canvas; nothing is scheduled." +
        writtenWith(fresh, result.filled),
      warnings: result.failed.map((id) => `${id}: couldn't be written`),
      card: c,
      // The plan counts no made of its own; each piece counts under its own writer's kind.
      saved: "rewritten",
    };
  }

  // create
  const intake = IntakeSchema.safeParse(req.data.intake);
  if (!intake.success) {
    return {
      ok: false,
      status: 422,
      error: "invalid_intake",
      issues: intake.error.issues.slice(0, 20).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    };
  }
  if (intake.data.topology.hubChannel === "ebook") {
    return { ok: false, status: 422, error: "ebook_in_studio", issues: ["eBooks are written in the eBook studio, not from chat."] };
  }
  // A LinkedIn post on its own is for a brand that may make carousels (get_content_context lists it only then).
  if (intake.data.topology.hubChannel === "linkedin" && !(await mayMakeCarousels(ctx, deps.db))) {
    return { ok: false, status: 422, error: "invalid_intake", issues: ["topology.hubChannel: a LinkedIn post on its own isn't open to this brand yet; use a hub channel from get_content_context"] };
  }
  if (intake.data.topology.hubChannel === PRESS_RELEASE_CHANNEL && !(await mayWriteReleases(ctx, deps.db))) {
    return { ok: false, status: 422, error: "invalid_intake", issues: [`topology.hubChannel: ${RELEASE_CHAT_WORDS.notIncluded}; use a hub channel from get_content_context`] };
  }
  // A newsletter goes into the brand's one newsletter, whichever programme is on screen
  // (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57); anything else stays where it was asked for.
  const home = await newsletterHomeFor(ctx, ws, intake.data, deps.db);
  const fields = planFromIntake(intake.data);
  // A subject and question Vizzy named by id are checked against the saved map before they're kept.
  if (fields.blog) fields.blog = await reconcileWithSavedMap(ctx, fields.blog, { db: deps.db });
  // Vizzy's Spark, main question and What buyers ask are its words, not a person's
  // (CONTENT_THEIR_FIGURES_ENABLED). Research adds the competitors' numbers it is shown.
  if (fields.blog && isTheirFiguresEnabled()) fields.blog = agentWritten(fields.blog, fields.scope.spark);
  // The plan keeps no stamp of its own and counts no made: it only gathers pieces, and each piece
  // is stamped and counted under its own writer's kind, as the autopilot's are (learning loops
  // step 5). Nothing could answer a made plan, so it would only ever read as unused.
  const cameFrom = await cameFromOf(ctx, fields, {}, { db: deps.db });
  const created = await createContentPlan(ctx, home.id, { ...fields, ...(cameFrom ? { cameFrom } : {}), authoredBy: "agent", agentRevision: 1, agentBrief: brief.slice(0, 4000) }, deps.db);
  // A blog hub is researched while the architect lays out the plan (neither needs the
  // other). Research is fail-soft: without it the hub is written from the brand's own
  // knowledge alone.
  const citableBlog = isCitableBlogPlan(created);
  const researching = citableBlog
    ? (deps.research ?? researchPlanBlog)(ctx, { workspace: home, plan: created, timeoutMs: BLOG_RESEARCH_MS }, { db: deps.db }).catch(
        (err) => {
          console.error("[canvas/content_plan] blog research failed", err);
          return null;
        },
      )
    : null;
  let built: Awaited<ReturnType<typeof runArchitect>>;
  try {
    built = await (deps.architect ?? runArchitect)(ctx, { workspace: home, plan: created });
  } catch (err) {
    console.error("[canvas/content_plan] architect failed", err);
    built = { ok: false, status: 502, error: "architect_failed" };
  }
  // Let research finish (and save the brief) before the plan is written to or removed.
  const researchOutcome = await researching;
  const researched = Boolean(researchOutcome?.ok);
  // Researched, but not on the web: the brand's web searches for research are used up this month.
  const searchLimited = Boolean(researchOutcome && researchOutcome.ok && researchOutcome.searchLimited);
  if (!built.ok) {
    // Nothing is written yet: don't leave an empty plan behind for every retry.
    await deleteContentPlan(ctx, home.id, created.id, deps.db).catch(() => undefined);
    // Research may have put it on the brand map already.
    await removePlanPageSoftly(ctx, created.id, { db: deps.db });
    return { ok: false, status: built.status, error: built.error };
  }
  await updateContentPlan(ctx, home.id, created.id, { graph: built.graph, status: "generating" }, deps.db);
  // The pieces and links as the AI laid them out, kept until the first piece is scheduled (AI_DRAFTS_KEPT_ENABLED; soft).
  await keepWorkflow(ctx, { workspaceId: home.id, planId: created.id, graph: built.graph, made: built.made }, { db: deps.db });

  // Write what can be written without a person: the hub (its spokes wait for its
  // approval), or every email of a sequence.
  const sequence = created.strategy.objective === "email_sequence";
  const toFill = built.graph.nodes
    .filter((n) => n.status === "empty" && (sequence ? n.type === "email" : n.type === "hub"))
    .map((n) => n.id);
  const result = await fillPlanNodes(ctx, { workspace: home, planId: created.id, nodeIds: toFill }, fillOpts);
  let plan = (await getContentPlan(ctx, home.id, created.id, deps.db)) ?? { ...created, graph: built.graph };

  // The blog hub's fact check, if the article was written quickly enough to leave time.
  let factsChecked = false;
  const blogHub = citableBlog && result.filled.length ? plan.graph.nodes.find((n) => n.type === "hub") : undefined;
  if (blogHub && now() - started < BLOG_CHECK_BY_MS) {
    const checked = await (deps.checkFacts ?? checkPlanBlogFacts)(
      ctx,
      { workspace: home, plan, nodeId: blogHub.id, timeoutMs: BLOG_CHECK_MS },
      { db: deps.db },
    ).catch(() => null);
    factsChecked = Boolean(checked?.ok);
    if (factsChecked) plan = (await getContentPlan(ctx, home.id, created.id, deps.db)) ?? plan;
  }

  // The blog hero: made now if the turn has time (no retry; the title card if painting
  // fails), else asked for, and the canvas makes it the first time the article is opened.
  let hero: "made" | "asked" | null = null;
  const writtenHub = blogHub ? plan.graph.nodes.find((n) => n.id === blogHub.id) : undefined;
  if (writtenHub?.body.trim() && isBlogHeroEnabled()) {
    const elapsed = now() - started;
    if (elapsed < HERO_BY_MS) {
      const tenant = await getTenantById(ctx.tenantId, deps.db).catch(() => null);
      const made = await (deps.makeHero ?? makeBlogHero)({
        ctx,
        tenant,
        workspaceId: home.id,
        planId: plan.id,
        nodeId: writtenHub.id,
        ...(req.data.heroStyleId ? { styleOverride: req.data.heroStyleId } : {}),
        budgetMs: Math.min(40_000, HERO_DONE_BY_MS - elapsed),
        retry: false,
        // With image style versions on (learning loops step 4), the brand context the article
        // card's hero gets, with what was learned for the hero's style, read in the brand's own
        // region. Off, Vizzy's hero is painted with no brand context, as before (decision 22).
        ...(isImageStyleVersionsOn()
          ? {
              brandContextFor: (learned: string | null | undefined) =>
                assembleBrandContext({
                  brandVoice: resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice, workspaceBrandVoice: home.brandVoice }),
                  audience: home.audience ?? null,
                  brandKit: tenant?.brandKit ?? null,
                  typography: tenant?.brandTypography ?? null,
                  learnedImageStyle: learned,
                }),
            }
          : {}),
      }).catch(() => null);
      if (made?.ok && made.hero.heroRef) hero = "made";
    }
    if (!hero) {
      const asked = await (deps.askHero ?? updateBlogHero)(
        ctx,
        home.id,
        plan.id,
        writtenHub.id,
        (stored) =>
          stored?.heroRef
            ? "keep"
            : BlogHeroSchema.parse({ ...(stored ?? {}), status: "pending", startedAt: null, styleOverride: req.data.heroStyleId ?? null, ...(req.data.heroStyleId && isPicksKeptEnabled() ? { styleBy: "vizzy" } : {}) }),
        deps.db,
      ).catch(() => null);
      if (asked) hero = "asked";
    }
    if (hero) plan = (await getContentPlan(ctx, home.id, created.id, deps.db)) ?? plan;
  }

  // The agent record: the plan as Vizzy left it (soft, never fails the save).
  await recordPlanDraft(ctx, home.id, plan, "vizzy", { db: deps.db });
  if (isReleasePlan(plan)) return draftedRelease(ctx, { workspace: home, plan }, { db: deps.db });
  const { url, card: c } = card(plan, home, result.failed.length);
  // Vizzy repeats this to the operator, so it says exactly what was done to a blog hub —
  // and nothing about research or a fact check when neither ran (the flag is off).
  const blogSteps = blogHub
    ? `the article is ${researched ? (searchLimited ? "researched from the brand's own sources and written" : "researched and written") : "written"}` +
      (factsChecked ? " and fact-checked" : "") +
      (searchLimited ? ` (${WEB_SEARCH_LIMIT_MESSAGE.replace(/\.$/, "")}, so Google wasn't searched)` : "") +
      (researched ? "" : " (research didn't finish: press Research on the canvas for sources)") +
      (factsChecked ? "" : " (press Check facts on the canvas before you approve it)") +
      (hero === "made" ? ", with its hero image" : hero === "asked" ? " (its hero image is made when you open it)" : "")
    : null;
  if (isPostPlan(plan)) {
    return {
      ok: true,
      id: plan.id,
      status: plan.status,
      url,
      summary:
        `Drafted “${plan.name}” in ${home.name}: one ${OWN_POST}, ${result.filled.length ? "written. Read it on the canvas and approve it there." : "which still needs writing. Open it and press Generate the post."}` +
        " Nothing is scheduled." +
        writtenWith(plan, result.filled),
      warnings: result.failed.map((id) => `${id}: couldn't be written`),
      card: c,
      saved: "none",
    };
  }
  const written = sequence
    ? `${result.filled.length} of ${toFill.length} emails written`
    : result.filled.length
      ? (blogSteps ?? "the hub is written")
      : "the hub still needs writing";
  return {
    ok: true,
    id: plan.id,
    status: plan.status,
    url,
    summary:
      `Drafted “${plan.name}” in ${home.name}: ${c.stats[0]!.value} pieces planned, ${written}. ` +
      (sequence
        ? "Review the emails on the canvas."
        : "Approve the hub on the canvas, then press Generate for the promos and spokes.") +
      " Nothing is scheduled." +
      writtenWith(plan, result.filled),
    warnings: result.failed.map((id) => `${id}: couldn't be written`),
    card: c,
    // Its pieces count made under their writers' kinds as they are written (fillPlanNodes).
    saved: "none",
  };
}

export const contentPlanCanvasKind: CanvasKind<"content_plan"> = {
  kind: "content_plan",
  label: "content plan",
  authorDraft: (args) => authorContentPlanDraft(args),
};
