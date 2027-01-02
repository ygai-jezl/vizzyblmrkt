import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import { isBlogDatesEnabled } from "@/lib/brandMap/flags";
import { isAiOriginalsEnabled } from "./create/flags";
import { readPlanOriginals } from "./create/aiOriginals";
import { editMeasures } from "./editMeasures";
import { meaningsOf, numberKeys } from "@/lib/metrics/meanings";
import type { AiOriginalDoc } from "@/lib/types/aiOriginal";
import type { FirestoreLike } from "@/lib/tenant/types";
import { ContentObjective, SequenceType, type ContentPlan } from "@/lib/types/contentPlan";
import { verifyCanvasContext, isCanvasAuthConfigured, tenantContextFromCanvasToken } from "@/lib/canvas/auth";
import { getContentPlan, listContentPlans, listTemplates } from "@/lib/tenant/workspaceContent";
import { isContentChatAuthoringEnabled } from "./chatAuthoring";
import { CONTENT_MATRIX_TOPICS } from "./contentMatrix";
import { CHANNELS } from "./channels";
import { isBrandMapChatEnabled, isBrandMapPagesEnabled, isBrandMapSituationsEnabled } from "@/lib/brandMap/flags";
import { listSituations, readSituation } from "@/lib/brandMap/situations";
import { isBlogBrandMapEnabled } from "./blog/flags";
import { loadArticleMap } from "./blog/mapActions";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { unfinishedOn } from "@/lib/carousel/checks";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { carouselOf, wordsOn, type Carousel } from "@/lib/carousel/types";
import { mayWriteReleases } from "@/lib/pressReleases/access";
import { brandToday } from "@/lib/pressReleases/brand";
import { isReleasePlan, PRESS_RELEASE_CHANNEL } from "@/lib/pressReleases/kind";
import { whatIsLeft } from "@/lib/pressReleases/vizzy";

/**
 * What Vizzy (the content_ops agent, nav v2 phase 4) may READ to draft or edit a
 * content plan: the brand's programmes, their template counts and recent plans,
 * and one plan's pieces — plus the values an intake accepts. Brand content only:
 * never a subscriber, an email address or anyone's data. Auth is the signed
 * canvas capability token, gated by CONTENT_CHAT_AUTHORING_ENABLED (separate from
 * the lifecycle gate, which needs the lifecycle flags).
 */

export type ApiResult = { status: number; body: unknown };

export function contentAgentGate(req: Request): { ok: true; ctx: TenantContext } | { ok: false; result: ApiResult } {
  if (!isContentChatAuthoringEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  return { ok: true, ctx: tenantContextFromCanvasToken(verified.claims) };
}

const clip = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);
/** All of a press release but one far longer than any a journalist reads. */
const RELEASE_BODY = 8000;
const isPiece = (t: string) => t !== "trigger" && t !== "wait" && t !== "condition";

function planSummary(p: ContentPlan) {
  const pieces = p.graph.nodes.filter((n) => isPiece(n.type));
  return {
    id: p.id,
    name: p.name,
    objective: p.strategy.objective,
    status: p.status,
    hubChannel: p.topology.hubChannel,
    pieces: pieces.length,
    written: pieces.filter((n) => n.status === "generated" || n.status === "approved").length,
    approved: pieces.filter((n) => n.status === "approved").length,
    authoredBy: p.authoredBy ?? "human",
    createdAt: p.createdAt,
  };
}

/**
 * The brand map's subjects and their questions, for "write this next" (BRAND_MAP_CHAT_ENABLED,
 * with articles written from the map). A question's state is known only with the pages
 * switch on: answered (a live page), in progress (planned or drafted), or open.
 */
async function mapSubjects(ctx: TenantContext, db?: FirestoreLike) {
  const map = await loadArticleMap(ctx, { db }, { pages: true });
  if (!map) return null;
  // A map at any size is never listed whole: the open questions of the situations to focus on.
  if (map.atScale) return focusQuestions(ctx, db);
  const known = isBrandMapPagesEnabled();
  return {
    statesKnown: known,
    subjects: map.subjects.map((s) => ({
      id: s.id,
      name: s.name,
      questions: s.questions.map((q) => {
        const by = map.answered[q.id];
        return { id: q.id, text: q.text, ...(known ? { state: by?.state === "live" ? "answered" : by ? "in progress" : "open" } : {}) };
      }),
    })),
  };
}

/** At most this many open questions are offered from a map at any size. */
const FOCUS_QUESTIONS = 30;

/**
 * A map at any size, for "write this next": the open questions of the buying situations the
 * brand stars to focus on (focus first wherever we suggest what to write), at most 30, with
 * their subjects and situation. Without situations, none: Vizzy reads one subject at a time.
 */
async function focusQuestions(ctx: TenantContext, db?: FirestoreLike) {
  const note = "The brand map is large: these are the open questions of the buying situations it focuses on. Ask the brand map for any other subject.";
  if (!isBrandMapSituationsEnabled()) return { statesKnown: true, atAnySize: true, subjects: [], note };
  const focus = (await listSituations(ctx, { db }).catch(() => [])).filter((s) => s.status === "decided" && s.focus);
  const subjects = new Map<string, { id: string; name: string; questions: Array<{ id: string; text: string; state: "open"; situationId: string }> }>();
  let offered = 0;
  for (const s of focus) {
    if (offered >= FOCUS_QUESTIONS) break;
    const read = await readSituation(ctx, s.id, { db }).catch(() => null);
    for (const q of read?.questions ?? []) {
      if (offered >= FOCUS_QUESTIONS || q.status !== "decided" || q.state !== "open") continue;
      const subject = subjects.get(q.subjectId) ?? { id: q.subjectId, name: q.subjectName, questions: [] };
      if (subject.questions.some((x) => x.id === q.id)) continue;
      subject.questions.push({ id: q.id, text: q.text, state: "open", situationId: s.id });
      subjects.set(q.subjectId, subject);
      offered += 1;
    }
  }
  return { statesKnown: true, atAnySize: true, situations: focus.map((s) => ({ id: s.id, text: s.text })), subjects: [...subjects.values()], note };
}

/** The brand's programmes (the one in view first), each with template counts and recent plans. */
export async function agentContentContext(
  ctx: TenantContext,
  opts: { workspaceId?: string | null } = {},
  db?: FirestoreLike,
): Promise<ApiResult> {
  const [found, brandMap, ownPosts, releases] = await Promise.all([
    forTenant(ctx, db).workspaces.find({ where: [], limit: 200 }),
    isBrandMapChatEnabled() && isBlogBrandMapEnabled() ? mapSubjects(ctx, db).catch(() => null) : null,
    mayMakeCarousels(ctx, db),
    mayWriteReleases(ctx, db),
  ]);
  const all = found.filter((w) => !w.archivedAt);
  all.sort((a, b) => (a.id === opts.workspaceId ? -1 : b.id === opts.workspaceId ? 1 : 0));
  const programmes = await Promise.all(
    all.slice(0, 20).map(async (w) => {
      const [plans, templates] = await Promise.all([
        listContentPlans(ctx, w.id, 10, db).catch(() => [] as ContentPlan[]),
        listTemplates(ctx, w.id, 300, db).catch(() => []),
      ]);
      const byChannel: Record<string, number> = {};
      for (const t of templates) {
        const ch = t.channel ?? "any";
        byChannel[ch] = (byChannel[ch] ?? 0) + 1;
      }
      return {
        id: w.id,
        name: w.name,
        inView: w.id === opts.workspaceId,
        audience: clip(w.audience, 300),
        /** A programme voice is only used when the brand has no voice of its own. */
        hasOwnVoice: !!w.brandVoice?.trim(),
        templates: byChannel,
        recentPlans: plans.slice(0, 10).map(planSummary),
      };
    }),
  );
  return {
    status: 200,
    body: {
      programmes,
      // A blog article can be for a subject, and answer one of its questions (subject_id, question_id).
      ...(brandMap ? { brandMap } : {}),
      allowed: {
        objectives: ContentObjective.options,
        sequenceTypes: SequenceType.options,
        // "linkedin" is one LinkedIn post on its own, with no other pieces (CAROUSELS_ENABLED). "press_release" is one press release (PRESS_RELEASES_ENABLED).
        hubChannels: ["newsletter", "blog", ...(ownPosts ? ["linkedin"] : []), ...(releases ? [PRESS_RELEASE_CHANNEL] : [])],
        spokeChannels: CHANNELS.map((c) => c.id).filter((id) => id !== "standalone" && id !== "newsletter" && id !== "blog" && id !== "ebook"),
        topics: CONTENT_MATRIX_TOPICS.map((t) => ({ id: t.id, label: t.label })),
      },
    },
  };
}

/** One plan's pieces — ids, types, statuses and (clipped) copy — so Vizzy can rewrite the right ones. */
export async function agentContentPlan(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  db?: FirestoreLike,
): Promise<ApiResult> {
  const ws = await forTenant(ctx, db).workspaces.getById(workspaceId);
  if (!ws) return { status: 404, body: { error: "workspace_not_found" } };
  const plan = await getContentPlan(ctx, workspaceId, planId, db);
  if (!plan) return { status: 404, body: { error: "plan_not_found" } };
  // How each piece changed from its AI draft (CONTENT_AI_ORIGINALS_ENABLED); off, the read is as before.
  const originals = isAiOriginalsEnabled() ? new Map((await readPlanOriginals(ctx, plan.id, { db })).filter((o) => o.workspaceId === workspaceId).map((o) => [o.nodeId, o] as const)) : null;
  const release = isReleasePlan(plan);
  const today = release ? brandToday(await getTenantById(ctx.tenantId, db)) : "";
  const body = {
    plan: planSummary(plan),
    pieces: plan.graph.nodes
      .filter((n) => isPiece(n.type))
      .slice(0, 60)
      .map((n) => ({
        id: n.id,
        type: n.type,
        channel: n.channel,
        role: n.role,
        status: n.status,
        scheduled: !!(n.distributionStatus || n.scheduledAt),
        brief: clip(n.brief, 400),
        subject: n.subject ?? null,
        // A press release is read whole, as Vizzy is asked to change one part of it at a time.
        body: clip(n.body, release ? RELEASE_BODY : 1200),
        // A live blog article's true dates (BLOG_DATES_ENABLED), as stored: an ISO instant or a day.
        ...(isBlogDatesEnabled() && n.channel === "blog" && n.blog?.live && n.blog.dates?.published
          ? {
              published: { at: n.blog.dates.published.at, from: n.blog.dates.published.source },
              updated: n.blog.dates.updated ? { at: n.blog.dates.updated.at, from: n.blog.dates.updated.source } : null,
            }
          : {}),
        ...(originals ? { edit: editBlock(originals.get(n.id) ?? null, n) } : {}),
        // The brand's skills its writer followed, by name (BRAND_SKILLS_WRITERS_ENABLED), so Vizzy says which from our record.
        ...(isBrandSkillsWritersEnabled() && n.skills?.used.length ? { followedSkills: n.skills.used.map((s) => s.name) } : {}),
        ...(isCarouselsEnabled() && carouselOf(n) ? { carousel: { ...carouselBlock(carouselOf(n)!), ...(isBrandSkillsWritersEnabled() && n.carouselSkills?.used.length ? { followedSkills: n.carouselSkills.used.map((s) => s.name) } : {}) } } : {}),
        // What is left to do on a press release before an admin can approve it, and what to look at. Never who the press contact is.
        ...(release && n.release ? { release: whatIsLeft(n.release, today) } : {}),
      })),
  };
  return { status: 200, body: originals ? { ...body, meanings: meaningsOf(numberKeys(body)) } : body };
}

/** A LinkedIn post's carousel (CAROUSELS_ENABLED): what each slide says, what its pictures show as words, and what it still needs. */
function carouselBlock({ title, slides, firstComment }: Carousel) {
  return {
    name: title,
    slides: slides.map((slide, i) => ({ number: i + 1, kind: slide.kind, words: wordsOn({ ...slide, alt: undefined }), shows: slide.alt || null, stillNeeds: unfinishedOn(slide) })),
    firstComment: firstComment || null,
  };
}

/** A piece's AI draft and how a person changed it: the last approval's measures, else the copy as it is now. */
function editBlock(doc: AiOriginalDoc | null, node: { type: string; channel: string; body: string }) {
  if (!doc) return null;
  const pair = doc.pairs.find((p) => p.original.at === doc.original.at) ?? null;
  const m = pair
    ? pair.measures
    : editMeasures(doc.original.body, node.body, { originalAt: doc.original.at, approvedAt: new Date().toISOString(), regenerations: doc.regenerations, sections: node.type === "hub" && node.channel === "blog" });
  return {
    aiDraftAt: doc.original.at,
    writtenBy: doc.original.by,
    promptId: doc.original.stamp?.promptId ?? null,
    sources: doc.original.sources,
    // The approved pieces the writer followed as examples (CONTENT_APPROVED_EXAMPLES_ENABLED), each openable with get_content_plan.
    ...(doc.original.examples?.length
      ? { followedExamples: doc.original.examples.map((e) => ({ workspaceId: e.workspaceId, planId: e.planId, pieceId: e.nodeId })) }
      : {}),
    approvedAt: pair?.final.at ?? null,
    approvedBy: pair ? (pair.trigger === "live" ? "found live" : "a person") : null,
    approvedAsWritten: m.approvedAsWritten,
    draftWordsChanged: m.wordsChanged,
    draftWordsChangedShare: m.wordsChangedShare,
    draftSectionsAdded: m.sectionsAdded.length,
    draftSectionsCut: m.sectionsCut.length,
    sectionsAddedNames: m.sectionsAdded,
    sectionsCutNames: m.sectionsCut,
    draftFiguresChanged: m.figuresAdded.length + m.figuresRemoved.length,
    draftLinksChanged: m.linksAdded.length + m.linksCut.length,
    draftRegenerations: m.regenerations,
    draftMinutesToApprove: m.minutesToApprove,
  };
}
