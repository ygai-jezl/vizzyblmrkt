import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BlogOutline, ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { getContentPlan, getTemplate, updateContentPlan, updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import { activeBrandVoiceText } from "./activeBrandVoice";
import { generateNode, type GeneratedNodePatch } from "./generateNode";
import { aiDraftFor } from "./aiDraft";
import { postEditPreferencesFor } from "@/lib/distribute/learnFromPostEdit";
import { askOfPlan, loadArticleMap, type MapDeps } from "@/lib/content/blog/mapActions";
import { keepOutline, makeOutline, outlineOn, type OutlineDeps } from "@/lib/content/blog/articleOutline";
import { isFreshOutline } from "@/lib/content/blog/outlineEvidence";
import type { ArticleMap } from "@/lib/content/blog/articleMap";
import { isBlogCitableEnabled } from "@/lib/content/blog/flags";
import { syncPlanPageSoftly } from "@/lib/content/blog/pageActions";
import { wakeLiveWatch } from "@/lib/content/blog/liveWatchWake";
import { saveVersion } from "@/lib/content/blog/versions";
import { keepArticleFigures } from "@/lib/brandFigures/articles";
import { SKILLS_MS, keptSkills, outlineSkillsChanged, skillsForNode, type AskSkills } from "@/lib/brandSkills/writers/forPieces";
import { CLIPPINGS_CHARS, jobOfNode } from "@/lib/brandSkills/writers/piece";
import type { PickDeps } from "@/lib/brandSkills/writers/pick";
import { PieceSkillsSchema } from "@/lib/types/brandSkill";
import { pinOriginal } from "./aiOriginals";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { stampWithPack } from "@/lib/agents/inputs";
import type { AgentName } from "@/lib/types/agentAction";
import type { Made } from "@/lib/types/loopStamp";
import { countAction } from "@/lib/plans/meter";
import type { CreditActionId } from "@/lib/plans/credits";
import { approvedSectionFor, bodyWithSection } from "@/lib/whatsNew/newsletter";
import { CONTENT_PLAN_LIMITS } from "@/lib/types/contentPlan";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import { normalizeNewsletterSettings } from "@/lib/newsletter/settings";
import { composeIssue, composeWithoutOpening, issueParts } from "@/lib/newsletter/sections";
import { clippingsBlock, issueClippings } from "@/lib/newsletter/clippings";
import type { IssueGap } from "@/lib/newsletter/gaps";

/** The paid action a written piece counts as (AI credits), by the purpose it was written under. */
const WRITTEN_ACTION: Partial<Record<string, CreditActionId>> = {
  blog_write: "blog_article",
  content_hub: "hub_piece",
  content_email: "post_or_email",
  content_write: "post_or_email",
};

/**
 * Fill plan nodes with copy. Shared by the Create canvas's per-node route and
 * Vizzy's `content_plan` canvas kind (nav v2 phase 4), so both write the same
 * way. Brand voice comes from activeBrandVoiceText (the brand voice wins).
 */

/** `outline`: the one made on the way (CREATE_BLOG_OUTLINE_ENABLED), now on the brief, so the page can show it. */
export type FillResult = { ok: true; node: ContentNode; outline?: BlogOutline } | { ok: false; status: number; error: string };

export interface FillDeps {
  db?: FirestoreLike;
  /** The copywriter (tests inject a stub). */
  generate?: typeof generateNode;
  /** One writing pass per piece — the caller has a deadline (Vizzy's request must return). */
  quick?: boolean;
  /** A time every model call must finish by (an unattended autopilot run). */
  deadlineMs?: number;
  /** The saved brand map (tests inject one); read only for a blog hub, with its flag on. */
  loadMap?: MapDeps["loadMap"];
  /** How the person edits Vizzy's posts (tests inject a stub); read only for LinkedIn and X. */
  preferences?: typeof postEditPreferencesFor;
  /** The agent writing it (Vizzy's canvas, the autopilot), for the stamp's `by`; none for a person. */
  by?: AgentName;
  /** Making an article's outline (tests inject stubs). */
  outline?: Pick<OutlineDeps, "canUse"> & { make?: typeof makeOutline };
  /** Picking and reading the brand's skills (tests inject the model and the files). */
  skills?: Pick<PickDeps, "generate" | "files">;
}

type WorkspaceBits = Pick<Workspace, "id" | "brandVoice" | "audience"> & Partial<Pick<Workspace, "name">>;

/**
 * The outline an article is written from (CREATE_BLOG_OUTLINE_ENABLED and the brand granted), or null:
 * then it is written as before. A fresh one on the brief is used by every writer. When there is none,
 * or it was planned with a skill that has changed or been turned off since, or that someone said isn't
 * for this article (`skills` set: the switch is on), only a person's Generate makes one, and keeps it on the brief: an agent's write (Vizzy, the
 * autopilot) has a deadline the writing needs, and the autopilot makes its own in a step before.
 */
export async function outlineForWrite(
  ctx: TenantContext,
  args: { workspaceId: string; plan: ContentPlan; map?: ArticleMap | null; skills?: AskSkills | null },
  deps: Pick<FillDeps, "db" | "quick" | "deadlineMs" | "by" | "outline"> = {},
): Promise<{ outline: BlogOutline; made: boolean } | null> {
  if (!(await outlineOn(ctx, deps.outline))) return null;
  const { plan } = args;
  const not = args.skills ? plan.graph.nodes.find((n) => n.type === "hub")?.skills?.not : undefined;
  const kept = plan.blog?.outline;
  if (kept && isFreshOutline(plan.blog!, { not })) {
    // When which skills fit can't be checked either, a new one would only be planned without any.
    const again = args.skills && (await outlineSkillsChanged(ctx, kept, { db: deps.db }, SKILLS_MS)) && !(await args.skills())?.unread;
    if (!again) return { outline: kept, made: false };
  }
  if (deps.quick || deps.deadlineMs || deps.by) return null;
  const outline = await (deps.outline?.make ?? makeOutline)(ctx, args, { db: deps.db }).catch(() => null);
  if (!outline) return null;
  // One that couldn't be kept still plans this article; the page is only told of one it will find again.
  const made = await keepOutline(ctx, { workspaceId: args.workspaceId, planId: plan.id, outline }, { db: deps.db });
  return { outline, made };
}

/**
 * What an issue of the brand's one newsletter is written with (NEWSLETTER_ONE_PER_BRAND_ENABLED,
 * Work task 57): its Settings and the clippings saved since the last issue. `leaveOpening` is true
 * when nobody gave it anything to say, no clipping, no brief and no angle: then no model is called
 * and the opening stays for a person, rather than a topic made up. Null for any other hub.
 * A newsletter that can't be read throws: an issue written as any other hub would drop its sections.
 */
async function issueSetup(ctx: TenantContext, ws: WorkspaceBits, plan: ContentPlan, node: ContentNode, db?: FirestoreLike) {
  if (node.type !== "hub" || node.channel !== "newsletter" || !isOneNewsletterEnabled()) return null;
  const newsletter = await getBrandNewsletter(ctx, db);
  if (!newsletter || newsletter.id !== ws.id) return null;
  // Before they are read, so one saved meanwhile makes the next issue instead of none.
  const readAt = new Date().toISOString();
  const read = await issueClippings(ctx, { newsletterId: newsletter.id, planId: plan.id }, db);
  const clippings = read?.items ?? [];
  return {
    name: newsletter.name,
    settings: normalizeNewsletterSettings(newsletter.newsletter),
    clippings,
    unreadable: read === null,
    readAt: read ? readAt : null,
    leaveOpening: !clippings.length && !node.brief?.trim() && !plan.scope.spark.trim(),
  };
}

/** Fill ONE node and flip the plan to "ready" once nothing is left empty. */
export async function fillPlanNode(
  ctx: TenantContext,
  args: { workspace: WorkspaceBits; plan: ContentPlan; nodeId: string },
  deps: FillDeps = {},
): Promise<FillResult> {
  const { workspace: ws, plan, nodeId } = args;
  const node = plan.graph.nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, status: 404, error: "node_not_found" };

  // If the operator chose a template for this node, fill ITS skeleton (else compose).
  // Only honor a template native to this node's channel — a stale/mismatched pick (e.g.
  // a LinkedIn template left on a node after switching it to X) falls back to composing.
  let skeletonBody: string | null = null;
  if (node.templateId) {
    const tpl = await getTemplate(ctx, ws.id, node.templateId);
    skeletonBody = tpl && tpl.channel === node.channel ? tpl.body : null;
  }

  let issue: Awaited<ReturnType<typeof issueSetup>>;
  try {
    issue = await issueSetup(ctx, ws, plan, node, deps.db);
  } catch (err) {
    console.error("[newsletter] reading the newsletter for its issue failed", err);
    return { ok: false, status: 503, error: "newsletter_unreadable" };
  }

  // A blog hub is written from the brand map when there is one (null otherwise: as before).
  const blogHub = node.type === "hub" && node.channel === "blog";
  const [brandVoice, brandMap, editPreferences] = await Promise.all([
    activeBrandVoiceText(ctx.tenantId, ws.brandVoice),
    blogHub ? loadArticleMap(ctx, { db: deps.db, loadMap: deps.loadMap }, { ask: askOfPlan(plan) }) : Promise.resolve(null),
    // Empty unless learning from post edits is on and this is a LinkedIn or X post.
    (deps.preferences ?? postEditPreferencesFor)(ctx, node.channel),
  ]);
  const clippingTitles = (issue?.clippings ?? []).map((c) => c.title).join(", ").slice(0, 1000);
  // For the pick, an equal share of the room for each, with a few of its words: a link saved with
  // only a note is titled by its site.
  const share = Math.floor(CLIPPINGS_CHARS / Math.max(issue?.clippings.length ?? 0, 1)) - 2;
  const clippingsAbout = (issue?.clippings ?? []).map((c) => `${c.title}: ${c.note?.trim() || c.text?.trim() || ""}`.slice(0, share)).join("; ");
  // Which of the brand's skills it follows (BRAND_SKILLS_WRITERS_ENABLED): asked when the writing starts,
  // or its outline's, and the two share the answer.
  const skills = issue?.leaveOpening ? null : skillsForNode(ctx, plan, node, { ...deps.skills, ...(deps.db ? { db: deps.db } : {}) }, clippingsAbout);
  // Planned before it is written: a CITABLE article only, never one filling a template's skeleton.
  const planned = blogHub && !skeletonBody?.trim() && isBlogCitableEnabled() ? await outlineForWrite(ctx, { workspaceId: ws.id, plan, map: brandMap, ...(skills ? { skills } : {}) }, deps) : null;
  // Nothing to write an opening from: no model call, and the words on the hub stay as they are.
  const patch: GeneratedNodePatch = issue?.leaveOpening
    ? { body: node.body, placeholderValues: node.placeholderValues, status: "generated", warnings: [], format: "newsletter-section" }
    : await (deps.generate ?? generateNode)({
    ctx,
    workspaceId: ws.id,
    plan,
    node,
    brandVoice,
    audience: ws.audience ?? null,
    skeletonBody,
    brandName: ws.name ?? null,
    quick: deps.quick,
    deadlineMs: deps.deadlineMs,
    ...(brandMap ? { brandMap } : {}),
    ...(planned ? { outline: planned.outline } : {}),
    ...(editPreferences.length ? { editPreferences } : {}),
    ...(deps.by ? { by: deps.by } : {}),
    ...(deps.db ? { db: deps.db } : {}),
    ...(skills ? { skills } : {}),
    ...(issue ? { issue: { newsletterName: issue.name, clippings: clippingsBlock(issue.clippings), titles: clippingTitles } } : {}),
  });

  // An issue that couldn't be written again keeps the words it has, and who made them: only what
  // happened is saved, so a writer that didn't answer never empties what a person may have edited.
  if (issue && patch.status === "error" && node.body.trim()) {
    const code: IssueGap = "not_rewritten";
    const warnings = [...node.warnings.filter((w) => w !== code), code];
    const kept = await updateContentPlanNode(ctx, ws.id, plan.id, nodeId, { warnings, made: { unstamped: "nothing_made" } }, deps.db);
    return kept ? { ok: true, node: kept } : { ok: false, status: 404, error: "node_not_found" };
  }

  // What made the words (LOOPS_ENABLED, learning loops step 5): the writer's stamp, under the
  // purpose it wrote with. A blog article that read what the team's edits taught before writing
  // (BLOG_EDITS_LEARNING_ENABLED) brings that read's stamp; for every other piece nothing learns
  // yet, so reading after the call changes no prompt.
  // What went in rides on the stamp as its pack, when the writer kept one (STAMP_INPUTS_ENABLED) and it fits.
  const made: Made = patch.madeBy
    ? stampWithPack(patch.learnedStamp ?? (await learnedFor(ctx, patch.madeBy.purpose, { promptId: patch.madeBy.promptId, ...(deps.by ? { by: deps.by } : {}) })).stamp, patch.madeBy.pack)
    : // Left as they were, the hub's words keep the stamp of whoever made them.
      (issue?.leaveOpening && node.body.trim() && node.made) || { unstamped: "nothing_made" };
  const aiDraft = aiDraftFor(node, patch, new Date().toISOString());
  // A newsletter hub takes its product's approved What's new section (NEWSLETTER_WHATS_NEW_ENABLED,
  // Work task 39), word for word after the opening the writer made: the writer never sees it.
  const newsletterHub = node.type === "hub" && node.channel === "newsletter";
  const hubWritten = newsletterHub && patch.status === "generated" && !!patch.body.trim();
  // In the brand's one newsletter the issue takes its sections from the newsletter's Settings
  // instead: What's new from each ticked product and the blog's newest article, in Settings' order.
  // The writer never sees them either. What was left out, and why, goes on the hub's warnings.
  const composed =
    issue && (hubWritten || issue.leaveOpening)
      ? await issueParts(ctx, issue.settings, { db: deps.db }).then((parts) =>
          issue.leaveOpening
            ? composeWithoutOpening(node.body, plan.name, issue.settings, parts, CONTENT_PLAN_LIMITS.MAX_BODY_CHARS)
            : composeIssue(patch.body, issue.settings, parts, CONTENT_PLAN_LIMITS.MAX_BODY_CHARS),
        )
      : null;
  const openingGap: IssueGap[] = !issue ? [] : issue.unreadable ? ["opening_unreadable"] : issue.leaveOpening ? ["opening_no_clippings"] : [];
  const section = hubWritten && !issue ? await approvedSectionFor(ctx, plan.whatsNewFrom, { db: deps.db }) : null;
  const withSection = composed?.body ?? (section ? bodyWithSection(patch.body, section.markdown, CONTENT_PLAN_LIMITS.MAX_BODY_CHARS) : null);
  const tracksSection = newsletterHub && !issue && (!!plan.whatsNewFrom || !!node.whatsNewDraftId);
  // What the words were written with (BRAND_SKILLS_WRITERS_ENABLED), for the line under them. Words
  // written without skills, or not written at all, lose the line that spoke for the ones before.
  const followed = patch.followed && (await keptSkills(ctx, patch.followed.skills, { job: jobOfNode(node)!, ms: patch.followed.ms, tokens: patch.followed.tokens }, { db: deps.db }));
  const nodeSkills = followed?.from || followed?.unread ? followed : node.skills && !issue?.leaveOpening ? PieceSkillsSchema.parse({}) : null;
  // A rewrite of an article that has copy keeps that copy as a version first (article refresh),
  // so Regenerate can be undone. Nothing is kept for a first draft.
  if (blogHub) await saveVersion(ctx, { plan, node, reason: "regenerate" }, { db: deps.db }).catch(() => null);

  // The persist re-validates the merged node via ContentNodeSchema.parse (throwing):
  // a schema-invalid patch is a 422, not an uncaught 500.
  let updated: ContentNode | null;
  try {
    updated = await updateContentPlanNode(
      ctx,
      ws.id,
      plan.id,
      nodeId,
      {
        body: withSection ?? patch.body,
        placeholderValues: patch.placeholderValues,
        // An issue with nothing in it at all isn't written: it stays to do, with why.
        status: composed && !composed.body ? "empty" : patch.status,
        warnings: composed ? [...patch.warnings, ...openingGap, ...composed.leftOut] : patch.warnings,
        format: patch.format,
        // Email nodes carry subject/preview/variants (+ a reconciled layout); other node
        // types omit them so we don't overwrite with undefined.
        ...(patch.subject !== undefined ? { subject: patch.subject } : {}),
        ...(patch.previewText !== undefined ? { previewText: patch.previewText } : {}),
        ...(patch.subjectVariants !== undefined ? { subjectVariants: patch.subjectVariants } : {}),
        ...(patch.layout !== undefined ? { layout: patch.layout } : {}),
        // A blog hub written to the CITABLE structure carries its meta + check findings.
        ...(patch.blog !== undefined ? { blog: patch.blog } : {}),
        // Vizzy's draft of a LinkedIn or X post, kept beside the text a person will edit.
        ...(aiDraft ? { aiDraft } : {}),
        ...(tracksSection ? { whatsNewDraftId: withSection && section ? section.draftId : null } : {}),
        // The next issue's clippings start after the ones read for this one.
        ...(composed?.body && issue?.readAt ? { clippingsReadAt: issue.readAt } : {}),
        ...(nodeSkills ? { skills: nodeSkills } : {}),
        made,
      },
      deps.db,
    );
  } catch {
    return { ok: false, status: 422, error: "invalid_node" };
  }
  if (!updated) return { ok: false, status: 404, error: "node_not_found" };
  if (patch.madeBy) await countMade(ctx, patch.madeBy.purpose, made, { type: "content_plan", db: deps.db });
  // AI credits: a piece counts once, where it is saved written; one that failed counts nothing. The
  // autopilot counts its whole article once, as its run finishes (src/lib/autopilot/draftSteps.ts).
  const written = patch.madeBy && updated.status === "generated" && deps.by !== "autopilot" ? WRITTEN_ACTION[patch.madeBy.purpose] : undefined;
  if (written) await countAction(ctx, written, 1, { db: deps.db });
  // Each of the brand's own figures lists the articles that state it (BRAND_FIGURES_ENABLED).
  if (blogHub) await keepArticleFigures(ctx, { plan, before: node, after: updated }, { db: deps.db });
  // The copy as the writer made it, kept beside the copy a person will edit (CONTENT_AI_ORIGINALS_ENABLED).
  if (patch.madeBy && updated.status === "generated") {
    await pinOriginal(
      ctx,
      { plan, node: updated, body: updated.body, meta: { metaTitle: updated.blog?.metaTitle, metaDescription: updated.blog?.metaDescription }, madeBy: patch.madeBy },
      { db: deps.db },
    ).catch((err) => console.error("[ai originals] pinning a draft failed", err));
  }

  // Flip to "ready" once nothing is left empty/generating. Read FRESH state after the
  // node transaction committed (not the pre-update snapshot) so concurrent per-node
  // fills can't all act on a stale count and leave the plan stuck in "generating".
  const fresh = await getContentPlan(ctx, ws.id, plan.id, deps.db);
  if (fresh && (fresh.status === "generating" || fresh.status === "draft")) {
    const remaining = fresh.graph.nodes.filter((n) => n.status === "empty" || n.status === "generating");
    if (remaining.length === 0) await updateContentPlan(ctx, ws.id, plan.id, { status: "ready" }, deps.db);
  }
  // A written blog article is a draft page on the brand map.
  if (blogHub && fresh) await syncPlanPageSoftly(ctx, { workspaceId: ws.id, planId: plan.id, plan: fresh }, { db: deps.db });
  // A written article is one Found live watches for on the brand's site.
  if (blogHub && fresh) await wakeLiveWatch(ctx, { db: deps.db });
  return { ok: true, node: updated, ...(planned?.made ? { outline: planned.outline } : {}) };
}

/**
 * Fill several nodes, a few at a time, within a time budget (the agent's request
 * must return). Each node reads the plan fresh, so a spoke sees its hub's copy.
 * Nodes not reached stay empty for the operator to generate from the canvas.
 */
export async function fillPlanNodes(
  ctx: TenantContext,
  args: { workspace: WorkspaceBits; planId: string; nodeIds: string[] },
  opts: FillDeps & { budgetMs?: number; concurrency?: number; now?: () => number } = {},
): Promise<{ filled: string[]; failed: string[]; notReached: string[] }> {
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? 75_000);
  const queue = [...args.nodeIds];
  const filled: string[] = [];
  const failed: string[] = [];
  const worker = async () => {
    for (;;) {
      if (now() >= deadline) return;
      const nodeId = queue.shift();
      if (!nodeId) return;
      const plan = await getContentPlan(ctx, args.workspace.id, args.planId, opts.db);
      if (!plan) {
        failed.push(nodeId);
        continue;
      }
      const r = await fillPlanNode(ctx, { workspace: args.workspace, plan, nodeId }, opts).catch(() => null);
      (r?.ok ? filled : failed).push(nodeId);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, worker));
  return { filled, failed, notReached: queue };
}
