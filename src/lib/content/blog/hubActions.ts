import { followCheck } from "@/lib/content/create/aiOriginals";
import { retrieveSemanticKnowledgeContext, type ContextRetrievalRequest } from "@/lib/agents/knowledgeRetrieval";
import { getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { updateContentPlan, updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import type { BlogBrief, ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { ideasBlock, ideasToTell } from "@/lib/brandContext/ideas";
import { fenceProof, withIdeas } from "@/lib/content/create/generateNode";
import { tenantDomains } from "@/lib/knowledge/site";
import { briefOf } from "./brief";
import { evaluateCitable } from "./citable";
import { BLOG_WARNINGS, blogWarnings } from "./draft";
import { checkBlogFacts, type FactCheckDeps } from "./factCheck";
import { aiUsage } from "@/lib/plans/meter";
import { countMade } from "@/lib/loops/count";
import { rootOf } from "@/lib/loops/made";
import { learnedFor } from "@/lib/loops/read";
import { keepResearch } from "@/lib/aiDrafts/places/research";
import { isBlogCitableEnabled } from "./flags";
import { briefWithPress, type PressDeps } from "@/lib/publishers/press";
import { researchBlogBrief, type BlogResearchDeps, type BlogResearchResult } from "./research";
import { askOfPlan, fileArticleSuggestions, loadArticleMap, type MapDeps } from "./mapActions";
import { keepArticleFigures, statedNow } from "@/lib/brandFigures/articles";
import { withStated } from "@/lib/brandFigures/stated";
import { figuresForCheck } from "@/lib/brandFigures/forWriting";
import type { OwnFigures } from "@/lib/brandFigures/render";
import { isBrandMapScaleEnabled } from "@/lib/brandMap/flags";
import { mapQuestionsByWords } from "@/lib/brandMap/articleScale";
import { syncPlanPageSoftly } from "./pageActions";
import { rememberAuthor, withRememberedAuthor } from "./authors";
import { keepArticleSeen, matchSeen, refreshAnswers, type SeenDeps } from "./seen";
import { isBlogEditorialEnabled } from "./flags";
import { isBrandNotesEnabled, isBrandNotesQuestionsEnabled, isBrandNotesRestEnabled } from "@/lib/brandNotes/flags";
import { notesRestRules } from "@/lib/brandNotes/store";
import type { NotesRestRules } from "@/lib/types/brandNote";
import type { BlogSeen } from "@/lib/types/contentPlan";

/**
 * The two things a blog hub does besides being written — research before, and the fact
 * check after — each as one call that reads the plan, does the work and saves the result.
 * Shared by the Create canvas's routes and Vizzy's `content_plan` canvas kind, so a blog
 * drafted from chat is researched and checked exactly as one made by hand.
 */

type WorkspaceBits = Pick<Workspace, "id" | "name" | "audience">;

export type BlogActionError = { ok: false; status: number; error: string };

/** A plan whose hub is a blog article written to the CITABLE structure. */
export function isCitableBlogPlan(plan: ContentPlan): boolean {
  return isBlogCitableEnabled() && plan.topology.hubChannel === "blog" && plan.strategy.objective !== "email_sequence";
}

/**
 * What the tenant record says about the brand: its own name, when it has one (the brand
 * an article is published by), and the domains it is known to own — its root domain, the
 * origins it allow-listed and the sending domains it verified. Research uses those to
 * tell the brand's own pages from everyone else's.
 */
export async function tenantBrand(ctx: TenantContext): Promise<{ name: string | null; sites: string[]; notesRest: NotesRestRules }> {
  try {
    const tenant = await getTenantById(ctx.tenantId);
    return { name: tenant?.tenantName?.trim() || null, sites: tenantDomains(tenant), notesRest: notesRestRules(tenant?.brandNotesRest) };
  } catch {
    return { name: null, sites: [], notesRest: notesRestRules() };
  }
}

export type BlogResearchOutcome =
  | ({
      ok: true;
      brief: BlogBrief;
      /** With a brand map: how many names were respelled its way, and how many new ones were suggested for it. */
      map?: { respelled: number; suggested: number };
    } & Pick<BlogResearchResult, "searched" | "found" | "searchLimited">)
  | BlogActionError;

/** Research a blog plan's brief and save it on the plan. */
export async function researchPlanBlog(
  ctx: TenantContext,
  args: { workspace: WorkspaceBits; plan: ContentPlan; timeoutMs?: number; searchPurpose?: "blog_research" | "autopilot_research" },
  deps: BlogResearchDeps & MapDeps = {},
): Promise<BlogResearchOutcome> {
  const { workspace, plan } = args;
  if (!isBlogCitableEnabled()) return { ok: false, status: 503, error: "unavailable" };
  if (!isCitableBlogPlan(plan)) return { ok: false, status: 409, error: "not_a_blog_plan" };
  // Read side by side: the tenant record, and the brand map (null with its flag off or none saved).
  // With the pages switch on, the map also says what is answered and open, for research.
  const [brand, map] = await Promise.all([tenantBrand(ctx), loadArticleMap(ctx, deps, { pages: true, planId: plan.id, ask: askOfPlan(plan) })]);
  // At any size, research matches the questions it found against the whole map.
  const mapWords = deps.mapWords ?? (map && isBrandMapScaleEnabled() ? (texts: string[]) => mapQuestionsByWords(ctx, texts, { db: deps.db }) : undefined);
  const result = await researchBlogBrief(
    { ctx, workspace, plan, brandName: brand.name, ownSites: brand.sites, timeoutMs: args.timeoutMs, map, ...(args.searchPurpose ? { searchPurpose: args.searchPurpose } : {}) },
    { ...deps, ...(mapWords ? { mapWords } : {}) },
  );
  // An author named before has their role, bio and page filled in; what is typed now is kept for next time.
  result.brief = await withRememberedAuthor(ctx, result.brief, deps.db);
  await rememberAuthor(ctx, result.brief, deps.db);
  await updateContentPlan(ctx, workspace.id, plan.id, { blog: result.brief }, deps.db);
  // A brief research filled is counted made where it is saved, under the purpose it searched for (LOOPS_ENABLED, learning loops step 5).
  if (result.searched) {
    const autopilot = args.searchPurpose === "autopilot_research";
    const { stamp } = autopilot ? await learnedFor(ctx, "autopilot_research", { by: "autopilot" }) : await learnedFor(ctx, "blog_research");
    await countMade(ctx, autopilot ? "autopilot_research" : "blog_research", stamp, { type: "content_plan", db: deps.db });
    // The sources it found, kept until the article is approved or found live (AI_DRAFTS_KEPT_ENABLED; soft).
    await keepResearch(ctx, { workspaceId: workspace.id, planId: plan.id, brief: result.brief, made: stamp, kind: autopilot ? "autopilot_research" : "blog_research" }, { db: deps.db });
  }
  // Its questions, subject and names are the page's facts on the brand map.
  await syncPlanPageSoftly(ctx, { workspaceId: workspace.id, planId: plan.id }, { db: deps.db });
  const limited = result.searchLimited ? { searchLimited: true as const } : {};
  if (!result.mapFindings) return { ok: true, brief: result.brief, searched: result.searched, found: result.found, ...limited };
  // Names this article uses that the map does not have go to the map as suggestions.
  const suggested = await fileArticleSuggestions(
    ctx,
    { plan: { id: plan.id, workspaceId: workspace.id, name: plan.name }, unknown: result.mapFindings.unknown, title: result.brief.primaryQuestion },
    deps,
  );
  return {
    ok: true,
    brief: result.brief,
    searched: result.searched,
    found: result.found,
    ...limited,
    map: { respelled: result.mapFindings.respelled.length, suggested },
  };
}

export type BlogCheckOutcome = { ok: true; node: ContentNode; corrected: number; checked: boolean } | BlogActionError;

/** Fact-check a blog hub's copy against the brand's material, apply the corrections and save. */
export async function checkPlanBlogFacts(
  ctx: TenantContext,
  args: {
    workspace: WorkspaceBits;
    plan: ContentPlan;
    nodeId: string;
    timeoutMs?: number;
    /** False for an autopilot draft: its notes count as used only once a person approves it (keepApprovedSeen). */
    keepSeen?: boolean;
  },
  deps: FactCheckDeps & MapDeps & { retrieve?: typeof retrieveSemanticKnowledgeContext; canUsePress?: PressDeps["canUse"] } = {},
): Promise<BlogCheckOutcome> {
  const { workspace, plan } = args;
  if (!isBlogCitableEnabled()) return { ok: false, status: 503, error: "unavailable" };
  const node = plan.graph.nodes.find((n) => n.id === args.nodeId);
  if (!node) return { ok: false, status: 404, error: "node_not_found" };
  if (!isCitableBlogPlan(plan) || node.type !== "hub" || node.channel !== "blog") {
    return { ok: false, status: 409, error: "not_a_blog_hub" };
  }
  if (!node.body.trim()) return { ok: false, status: 409, error: "nothing_to_check" };
  // Approved or scheduled copy is a person's decision — the check never rewrites it.
  if (node.status === "approved" || node.distributionStatus || node.scheduledAt) {
    return { ok: false, status: 409, error: "node_locked" };
  }

  // The brand's own figures it states and still stands by. Unread, there is no check: it would list approved numbers to correct.
  let ownFigures: OwnFigures | null;
  let checked = node;
  try {
    if (node.blog?.ownFigures) checked = { ...node, blog: withStated(node.blog, await statedNow(ctx, node, { db: deps.db })) };
    ownFigures = await figuresForCheck(ctx, checked.blog ?? {}, { db: deps.db });
  } catch (err) {
    console.warn("[blog] the article's own figures couldn't be read for its fact check", err instanceof Error ? err.message.slice(0, 200) : "error");
    return { ok: false, status: 502, error: "check_unavailable" };
  }

  // The same grounding the writer had (same question, same number of chunks), and the live
  // answers to the questions it asked its team. What the press says counts only as it did for the
  // writer: with PUBLISHER_SOURCES_ENABLED, for a brand granted publisher articles.
  const brief = await briefWithPress(ctx, await refreshAnswers(ctx, briefOf(plan), { db: deps.db }, `${workspace.id}/${plan.id}`), { canUse: deps.canUsePress });
  const scopedTopic = plan.knowledge.groundingScope === "scoped" ? plan.scope.topics[0] : undefined;
  const req: ContextRetrievalRequest = {
    ctx,
    ownerKind: "workspace",
    ownerId: workspace.id,
    queryText: brief.primaryQuestion.trim() || node.brief || plan.scope.spark || node.role,
    limit: 12,
    bypassEnabledFlag: true,
    ...(scopedTopic ? { filter: { topic: scopedTopic } } : {}),
  };
  const [rag, map, ideas] = await Promise.all([
    (deps.retrieve ?? retrieveSemanticKnowledgeContext)(req).catch(() => null),
    loadArticleMap(ctx, deps),
    // What the brand's own ideas are and cost, as the writer had them (IDEA_OFFER_ENABLED).
    ideasToTell(ctx, deps.db),
  ]);
  // Unread, there is no check: it would list the founder's own price to correct.
  if (!ideas) return { ok: false, status: 502, error: "check_unavailable" };

  const result = await checkBlogFacts(
    {
      plan,
      node: checked,
      brief,
      // With a brand map, the brand is called what the map calls it.
      brandName: map?.identity.name.trim() || brief.publisherName.trim() || workspace.name,
      map,
      knowledgeContext: rag?.formatted ?? "",
      knowledgeUrls: (rag?.chunks ?? []).map((c) => c.sourceUri).filter(Boolean),
      proofBlock: withIdeas(fenceProof(plan.knowledge.proofAssets ?? []), ideasBlock(ideas)),
      timeoutMs: args.timeoutMs,
      usage: aiUsage(ctx, "fact_check", { db: deps.db }),
      ...(ownFigures ? { ownFigures } : {}),
      ...(brief.press ? { press: true } : {}),
    },
    deps,
  );
  if (!result.checked) return { ok: false, status: 502, error: "check_unavailable" };

  // Refresh the warnings the checks own; leave any other warning as it was.
  const report = evaluateCitable(result.body, { brief, meta: result.meta, pageUrl: plan.strategy.hubUrl, map, ...(brief.press ? { press: true } : {}) });
  const owned = new Set<string>(BLOG_WARNINGS);
  const warnings = [...node.warnings.filter((w) => !owned.has(w)), ...blogWarnings(result.meta, report)];
  // The checked copy is the check's, grown from the draft it started from (`root`). Words already
  // stamped (the writer's draft, or an earlier check) were counted made when they were written:
  // the check revises that made thing, so the node keeps its stamp and the check counts no made,
  // a rerun included, and the approval answers the writer once (learning loops step 5, decision
  // 20). Only a check of words with no stamp (a person's own) is a new made thing, the check's.
  const { stamp: checkStamp } = await learnedFor(ctx, "fact_check", { promptId: "content.blog_fact_check", root: rootOf(node.made) });
  const revises = Boolean(node.made && !("unstamped" in node.made));
  const stamp = revises ? node.made! : checkStamp;
  let updated: ContentNode | null;
  try {
    updated = await updateContentPlanNode(
      ctx,
      workspace.id,
      plan.id,
      node.id,
      { body: result.body, blog: result.meta, warnings, made: stamp },
      deps.db,
    );
  } catch {
    return { ok: false, status: 422, error: "invalid_node" };
  }
  if (!updated) return { ok: false, status: 404, error: "node_not_found" };
  await keepArticleFigures(ctx, { plan, before: node, after: updated }, { db: deps.db });
  if (!revises) await countMade(ctx, "fact_check", stamp, { type: "content_plan", db: deps.db });
  // The checked copy is still the AI's draft: it replaces the AI original the check started from.
  await followCheck(ctx, { planId: plan.id, nodeId: node.id, before: node.body, after: updated.body }, { db: deps.db }).catch(() => false);
  // The article is written: its author's details are kept for their next one, the notes it
  // was written with say so, and what a person wrote for it joins the brand's notes.
  await rememberAuthor(ctx, brief, deps.db);
  if (isBrandNotesEnabled() && args.keepSeen !== false) {
    const title = isSeenRestOn() ? plan.name.trim() || brief.primaryQuestion : undefined;
    await keepArticleSeen(ctx, { article: `${workspace.id}/${plan.id}`, brief, used: result.meta.style === "editorial", title }, { db: deps.db }).catch((err) =>
      console.error("[blog] keeping the article's notes failed", err),
    );
  }
  // The checked copy's names and links are the page's facts on the brand map.
  await syncPlanPageSoftly(ctx, { workspaceId: workspace.id, planId: plan.id }, { db: deps.db });
  return { ok: true, node: updated, corrected: result.corrected, checked: true };
}

export type BlogSeenOutcome = { ok: true; seen: BlogSeen } | BlogActionError;

/** Whether an article's notes can be matched: the brand's notes and the editorial writer that uses them. */
export function isSeenOn(): boolean {
  return isBrandNotesEnabled() && isBlogEditorialEnabled();
}

/** Whether an article's questions for its team are kept as open questions, each answered in its own box. */
export function isSeenQuestionsOn(): boolean {
  return isSeenOn() && isBrandNotesQuestionsEnabled();
}

/** Whether a note rests after an article uses it, and every article asks its team three new questions. */
export function isSeenRestOn(): boolean {
  return isSeenQuestionsOn() && isBrandNotesRestEnabled();
}

/**
 * Match a blog plan's article to the brand's notes (What we've seen) and save what was found on
 * its brief. Reads the persisted plan (the canvas saves first), so a note a person took out, one
 * they added and what they wrote are all kept.
 */
export async function matchPlanSeen(
  ctx: TenantContext,
  args: { workspace: WorkspaceBits; plan: ContentPlan },
  deps: SeenDeps = {},
): Promise<BlogSeenOutcome> {
  const { workspace, plan } = args;
  if (!isSeenOn()) return { ok: false, status: 503, error: "unavailable" };
  if (!isCitableBlogPlan(plan)) return { ok: false, status: 409, error: "not_a_blog_plan" };
  // The live answers to its questions first: one removed on Brand › What we've seen is gone.
  const brief = await refreshAnswers(ctx, briefOf(plan), deps, `${workspace.id}/${plan.id}`);
  const brand = await tenantBrand(ctx);
  const seen = await matchSeen(
    ctx,
    {
      plan,
      brief,
      brandName: brief.publisherName.trim() || brand.name || workspace.name,
      audience: workspace.audience,
      article: { ref: `${workspace.id}/${plan.id}`, title: plan.name.trim() || brief.primaryQuestion },
      rest: isSeenRestOn() ? brand.notesRest : null,
    },
    deps,
  );
  await updateContentPlan(ctx, workspace.id, plan.id, { blog: { ...brief, seen } }, deps.db);
  return { ok: true, seen };
}

/**
 * An autopilot draft's notes, kept once a person approves its hub (the plan save route): until then
 * a draft nobody wanted never uses up the brand's notes or starts their rest.
 */
export async function keepApprovedSeen(
  ctx: TenantContext,
  args: { workspaceId: string; before: ContentPlan; after: ContentPlan | null },
  deps: { db?: FirestoreLike } = {},
): Promise<boolean> {
  const { before, after } = args;
  if (!after?.autopilot || !after.blog || !isBrandNotesEnabled()) return false;
  const was = before.graph.nodes.find((n) => n.type === "hub")?.status;
  const hub = after.graph.nodes.find((n) => n.type === "hub");
  if (!hub || hub.status !== "approved" || was === "approved") return false;
  const title = isSeenRestOn() ? after.name.trim() || after.blog.primaryQuestion : undefined;
  await keepArticleSeen(ctx, { article: `${args.workspaceId}/${after.id}`, brief: after.blog, used: hub.blog?.style === "editorial", title }, { db: deps.db }).catch((err) =>
    console.error("[blog] keeping an approved draft's notes failed", err),
  );
  return true;
}
