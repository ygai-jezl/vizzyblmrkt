import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import { forTenant } from "./repository";
import type { FirestoreLike, TenantContext } from "./types";
import { IdeaItemSchema, type IdeaItem } from "@/lib/types/ideaItem";
import { TemplateSchema, type Template } from "@/lib/types/template";
import { EmailTemplateSchema, type EmailTemplate } from "@/lib/types/emailTemplate";
import {
  BlogArticleMetaSchema,
  BlogBriefSchema,
  ContentPlanSchema,
  ContentNodeSchema,
  EbookDocSchema,
  EbookChapterSchema,
  CONTENT_PLAN_LIMITS,
  type BlogArticleDates,
  type BlogArticleMeta,
  type BlogOutline,
  type BlogArticleFreshness,
  type BlogArticleLive,
  type BlogHero,
  type BlogTheirPoints,
  type ContentPlan,
  type ContentNode,
  type EbookDoc,
  type EbookChapter,
} from "@/lib/types/contentPlan";
import { sanitizeEbookHtmlCapped, reconcileChapterImages } from "@/lib/content/create/ebookHtml";
import { nodeStampsAfter } from "@/lib/loops/made";
import type { Made } from "@/lib/types/loopStamp";
import { CarouselSkillsSchema, withNotForPiece, type CarouselSkills, type PieceSkills } from "@/lib/types/brandSkill";
import { approvesOtherSlides, CarouselSchema, type Carousel, type CarouselFiles, type CarouselWords } from "@/lib/carousel/types";
import { isRelease, isReleasePlan, newsOf, releaseGraph } from "@/lib/pressReleases/kind";
import { whatIsMissing } from "@/lib/pressReleases/missing";
import { releaseBody } from "@/lib/pressReleases/text";
import { hasWords, isSameQuote, ReleaseSchema, type Release, type ReleaseWords } from "@/lib/pressReleases/types";
import type { ReleaseBrand } from "@/lib/pressReleases/brand";

/**
 * Tenant-layer access for a workspace's Content OS subcollections:
 *   workspaces/{workspaceId}/idea_items/{id}      (Idea Board captures)
 *   workspaces/{workspaceId}/templates/{id}       (templatized skeletons)
 *   workspaces/{workspaceId}/content_plans/{id}   (Create-pillar workflows)
 * in the tenant's REGIONAL database.
 *
 * SECURITY: like src/lib/tenant/knowledge.ts, the parent workspace doc is the
 * tenant boundary — callers MUST `verifyWorkspace(ctx, workspaceId)` first (a
 * tenant-scoped getById that returns false for a foreign/missing workspace). Every
 * doc also stamps tenantId+workspaceId as defence-in-depth.
 */
const IDEA_ITEMS = "idea_items" as const;
const TEMPLATES = "templates" as const;
const EMAIL_TEMPLATES = "email_templates" as const;
const CONTENT_PLANS = "content_plans" as const;

function workspaceDoc(ctx: TenantContext, workspaceId: string) {
  return getDb(databaseIdForRegion(ctx.region)).collection("workspaces").doc(workspaceId);
}

export async function verifyWorkspace(
  ctx: TenantContext,
  workspaceId: string,
  db?: FirestoreLike,
): Promise<boolean> {
  return Boolean(await forTenant(ctx, db).workspaces.getById(workspaceId));
}

// ── Idea items ───────────────────────────────────────────────────────────────

export type CreateIdeaInput = Omit<
  IdeaItem,
  "id" | "tenantId" | "workspaceId" | "createdAt" | "updatedAt"
>;

export async function createIdeaItem(
  ctx: TenantContext,
  workspaceId: string,
  input: CreateIdeaInput,
): Promise<IdeaItem> {
  const id = randomUUID();
  const now = new Date().toISOString();
  const item = IdeaItemSchema.parse({
    ...input,
    id,
    tenantId: ctx.tenantId,
    workspaceId,
    createdAt: now,
    updatedAt: now,
  });
  await workspaceDoc(ctx, workspaceId).collection(IDEA_ITEMS).doc(id).set(item);
  return item;
}

export async function listIdeaItems(
  ctx: TenantContext,
  workspaceId: string,
  limit = 200,
): Promise<IdeaItem[]> {
  const snap = await workspaceDoc(ctx, workspaceId)
    .collection(IDEA_ITEMS)
    .limit(Math.min(Math.max(limit, 1), 500))
    .get();
  const rows: IdeaItem[] = [];
  for (const d of snap.docs) {
    const parsed = IdeaItemSchema.safeParse(d.data());
    if (parsed.success) rows.push(parsed.data);
    else console.warn(`[workspaceContent] dropped invalid idea_item ${d.id}:`, parsed.error.message);
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

/**
 * A workspace's newest clippings, newest first, after `since` when given: ordered by when they were
 * saved before the limit is taken (listIdeaItems takes the limit first), on the one field, so no
 * composite index. Each row's owner is checked, as in listRecentContentPlans.
 */
export async function listRecentIdeaItems(
  ctx: TenantContext,
  workspaceId: string,
  opts: { since?: string | null; limit: number },
  db?: FirestoreLike,
): Promise<IdeaItem[]> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const items = database.collection(`workspaces/${workspaceId}/${IDEA_ITEMS}`);
  const from = opts.since ? items.where("createdAt", ">", opts.since) : items;
  const snap = await from.orderBy("createdAt", "desc").limit(Math.min(Math.max(opts.limit, 1), 100)).get();
  const rows: IdeaItem[] = [];
  for (const d of snap.docs) {
    const parsed = IdeaItemSchema.safeParse(d.data());
    if (parsed.success && parsed.data.tenantId === ctx.tenantId && parsed.data.workspaceId === workspaceId) rows.push(parsed.data);
  }
  return rows;
}

export async function getIdeaItem(
  ctx: TenantContext,
  workspaceId: string,
  ideaId: string,
): Promise<IdeaItem | null> {
  const doc = await workspaceDoc(ctx, workspaceId).collection(IDEA_ITEMS).doc(ideaId).get();
  if (!doc.exists) return null;
  const parsed = IdeaItemSchema.safeParse(doc.data());
  if (!parsed.success) return null;
  if (parsed.data.tenantId !== ctx.tenantId || parsed.data.workspaceId !== workspaceId) return null;
  return parsed.data;
}

export async function updateIdeaItem(
  ctx: TenantContext,
  workspaceId: string,
  ideaId: string,
  patch: Partial<Pick<IdeaItem, "status" | "templateId" | "title" | "note">>,
): Promise<void> {
  await workspaceDoc(ctx, workspaceId)
    .collection(IDEA_ITEMS)
    .doc(ideaId)
    .update({ ...patch, updatedAt: new Date().toISOString() });
}

export async function deleteIdeaItem(
  ctx: TenantContext,
  workspaceId: string,
  ideaId: string,
): Promise<void> {
  await workspaceDoc(ctx, workspaceId).collection(IDEA_ITEMS).doc(ideaId).delete();
}

// ── Templates ────────────────────────────────────────────────────────────────

export type CreateTemplateInput = Omit<
  Template,
  "id" | "tenantId" | "workspaceId" | "createdAt" | "updatedAt"
>;

export async function createTemplate(
  ctx: TenantContext,
  workspaceId: string,
  input: CreateTemplateInput,
): Promise<Template> {
  const id = randomUUID();
  const now = new Date().toISOString();
  const tpl = TemplateSchema.parse({
    ...input,
    id,
    tenantId: ctx.tenantId,
    workspaceId,
    createdAt: now,
    updatedAt: now,
  });
  await workspaceDoc(ctx, workspaceId).collection(TEMPLATES).doc(id).set(tpl);
  return tpl;
}

export async function listTemplates(
  ctx: TenantContext,
  workspaceId: string,
  limit = 300,
  db?: FirestoreLike,
): Promise<Template[]> {
  // A test's FakeFirestore backs the slash-path collection (see contentPlans()).
  const col = db ? db.collection(`workspaces/${workspaceId}/${TEMPLATES}`) : workspaceDoc(ctx, workspaceId).collection(TEMPLATES);
  const snap = await col.limit(Math.min(Math.max(limit, 1), 1000)).get();
  const rows: Template[] = [];
  for (const d of snap.docs) {
    const parsed = TemplateSchema.safeParse(d.data());
    if (parsed.success) rows.push(parsed.data);
    else console.warn(`[workspaceContent] dropped invalid template ${d.id}:`, parsed.error.message);
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

export async function getTemplate(
  ctx: TenantContext,
  workspaceId: string,
  templateId: string,
): Promise<Template | null> {
  const doc = await workspaceDoc(ctx, workspaceId).collection(TEMPLATES).doc(templateId).get();
  if (!doc.exists) return null;
  const parsed = TemplateSchema.safeParse(doc.data());
  if (!parsed.success) return null;
  if (parsed.data.tenantId !== ctx.tenantId || parsed.data.workspaceId !== workspaceId) return null;
  return parsed.data;
}

export async function updateTemplate(
  ctx: TenantContext,
  workspaceId: string,
  templateId: string,
  patch: Partial<
    Pick<
      Template,
      | "title"
      | "body"
      | "category"
      | "group"
      | "topic"
      | "tags"
      | "framework"
      | "blockType"
      | "moduleSize"
      | "channel"
      | "format"
      | "tier"
      | "placeholders"
      | "confidence"
      | "warnings"
      | "sourceSnapshot"
    >
  >,
): Promise<void> {
  await workspaceDoc(ctx, workspaceId)
    .collection(TEMPLATES)
    .doc(templateId)
    .update({ ...patch, updatedAt: new Date().toISOString() });
}

export async function deleteTemplate(
  ctx: TenantContext,
  workspaceId: string,
  templateId: string,
): Promise<void> {
  const col = workspaceDoc(ctx, workspaceId).collection(TEMPLATES);
  // Cascade: delete any spoke children first so they can't be orphaned.
  const children = await col.where("parentTemplateId", "==", templateId).get();
  const docs = children.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = col.firestore.batch();
    for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
  await col.doc(templateId).delete();
}

// ── Email templates (saved visual layouts) ───────────────────────────────────

export type CreateEmailTemplateInput = Omit<
  EmailTemplate,
  "id" | "tenantId" | "workspaceId" | "createdAt" | "updatedAt"
>;

export async function createEmailTemplate(
  ctx: TenantContext,
  workspaceId: string,
  input: CreateEmailTemplateInput,
): Promise<EmailTemplate> {
  const id = randomUUID();
  const now = new Date().toISOString();
  const tpl = EmailTemplateSchema.parse({
    ...input,
    id,
    tenantId: ctx.tenantId,
    workspaceId,
    createdAt: now,
    updatedAt: now,
  });
  await workspaceDoc(ctx, workspaceId).collection(EMAIL_TEMPLATES).doc(id).set(tpl);
  return tpl;
}

export async function listEmailTemplates(
  ctx: TenantContext,
  workspaceId: string,
  limit = 300,
): Promise<EmailTemplate[]> {
  const snap = await workspaceDoc(ctx, workspaceId)
    .collection(EMAIL_TEMPLATES)
    .limit(Math.min(Math.max(limit, 1), 1000))
    .get();
  const rows: EmailTemplate[] = [];
  for (const d of snap.docs) {
    const parsed = EmailTemplateSchema.safeParse(d.data());
    if (parsed.success) rows.push(parsed.data);
    else console.warn(`[workspaceContent] dropped invalid email template ${d.id}:`, parsed.error.message);
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

export async function getEmailTemplate(
  ctx: TenantContext,
  workspaceId: string,
  templateId: string,
): Promise<EmailTemplate | null> {
  const doc = await workspaceDoc(ctx, workspaceId).collection(EMAIL_TEMPLATES).doc(templateId).get();
  if (!doc.exists) return null;
  const parsed = EmailTemplateSchema.safeParse(doc.data());
  if (!parsed.success) return null;
  if (parsed.data.tenantId !== ctx.tenantId || parsed.data.workspaceId !== workspaceId) return null;
  return parsed.data;
}

export async function deleteEmailTemplate(
  ctx: TenantContext,
  workspaceId: string,
  templateId: string,
): Promise<void> {
  await workspaceDoc(ctx, workspaceId).collection(EMAIL_TEMPLATES).doc(templateId).delete();
}

/**
 * Append a new structural group to the workspace's `templateGroups` (combobox
 * options). Uses arrayUnion so concurrent templatize calls don't clobber each
 * other (the read-modify-write race). Verifies the workspace is the tenant's
 * first, then writes by document path (tenant-scoped via that check).
 */
export async function addTemplateGroup(
  ctx: TenantContext,
  workspaceId: string,
  group: string,
): Promise<void> {
  const g = group.trim();
  if (!g) return;
  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) return; // tenant-scoped existence check
  if ((ws.templateGroups ?? []).some((x) => x.toLowerCase() === g.toLowerCase())) return;
  await workspaceDoc(ctx, workspaceId).update({
    templateGroups: FieldValue.arrayUnion(g),
    updatedAt: new Date().toISOString(),
  });
}

// ── Content plans (Create pillar) ──────────────────────────────────────────────

export type CreateContentPlanInput = Omit<
  ContentPlan,
  "id" | "tenantId" | "workspaceId" | "createdAt" | "updatedAt"
>;

/**
 * A workspace's content_plans subcollection. Slash-path ref (like updateContentPlan)
 * so a test's FakeFirestore can back it; the real SDK reads the nested collection.
 */
function contentPlans(ctx: TenantContext, workspaceId: string, db?: FirestoreLike) {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  return database.collection(`workspaces/${workspaceId}/${CONTENT_PLANS}`);
}

export async function createContentPlan(
  ctx: TenantContext,
  workspaceId: string,
  input: CreateContentPlanInput,
  db?: FirestoreLike,
  /** A fixed id (an autopilot run's): created only if absent, so a retried step finds the first. */
  opts: { id?: string } = {},
): Promise<ContentPlan> {
  if (opts.id) {
    const existing = await getContentPlan(ctx, workspaceId, opts.id, db);
    if (existing) return existing;
  }
  const id = opts.id ?? randomUUID();
  const now = new Date().toISOString();
  // A press release has its one piece from the start, whoever makes it: from then on only its own saves change that piece.
  const graph = isReleasePlan(input) ? releaseGraph({ name: input.name, spark: input.scope.spark ?? "", byAgent: input.authoredBy === "agent" || input.graph?.nodes.some((n) => n.newsBy === "agent") }) : input.graph;
  const plan = ContentPlanSchema.parse({
    ...input,
    // A new plan's nodes have made nothing yet: only updateContentPlanNode stamps a node. The plan
    // keeps no stamp of its own (learning loops step 5): it gathers pieces, which keep theirs.
    ...(graph ? { graph: { ...graph, nodes: graph.nodes.map((n) => withoutRelease(withoutCarousel(withoutSkills(withoutStamps(n))))) } } : {}),
    id,
    tenantId: ctx.tenantId,
    workspaceId,
    createdAt: now,
    updatedAt: now,
  });
  await contentPlans(ctx, workspaceId, db).doc(id).set(plan);
  return plan;
}

export async function listContentPlans(
  ctx: TenantContext,
  workspaceId: string,
  limit = 200,
  db?: FirestoreLike,
): Promise<ContentPlan[]> {
  const snap = await contentPlans(ctx, workspaceId, db)
    .limit(Math.min(Math.max(limit, 1), 500))
    .get();
  const rows: ContentPlan[] = [];
  for (const d of snap.docs) {
    const parsed = ContentPlanSchema.safeParse(d.data());
    if (parsed.success) rows.push(parsed.data);
    else console.warn(`[workspaceContent] dropped invalid content_plan ${d.id}:`, parsed.error.message);
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

/**
 * A workspace's newest plans, newest first: ordered by when they were made before the limit is
 * taken (listContentPlans takes the limit first), on the one field, so no composite index.
 */
export async function listRecentContentPlans(
  ctx: TenantContext,
  workspaceId: string,
  limit = 100,
  db?: FirestoreLike,
): Promise<ContentPlan[]> {
  const snap = await contentPlans(ctx, workspaceId, db)
    .orderBy("createdAt", "desc")
    .limit(Math.min(Math.max(limit, 1), 500))
    .get();
  const rows: ContentPlan[] = [];
  for (const d of snap.docs) {
    const parsed = ContentPlanSchema.safeParse(d.data());
    if (parsed.success && parsed.data.tenantId === ctx.tenantId && parsed.data.workspaceId === workspaceId) rows.push(parsed.data);
  }
  return rows;
}

/**
 * A page of a workspace's plans in id order, after the id `after`, for a pass that must reach every
 * plan however many there are (an erase): `next` is the id to start the next page after, or null at
 * the end. Ordered on the id only, so no composite index.
 */
export async function pageContentPlans(
  ctx: TenantContext,
  workspaceId: string,
  opts: { after?: string | null; limit: number },
  db?: FirestoreLike,
): Promise<{ plans: ContentPlan[]; next: string | null }> {
  const limit = Math.min(Math.max(opts.limit, 1), 500);
  let q = contentPlans(ctx, workspaceId, db).orderBy("__name__", "asc");
  if (opts.after) q = q.startAfter(opts.after);
  const snap = await q.limit(limit).get();
  const plans: ContentPlan[] = [];
  for (const d of snap.docs) {
    const parsed = ContentPlanSchema.safeParse(d.data());
    if (parsed.success && parsed.data.tenantId === ctx.tenantId && parsed.data.workspaceId === workspaceId) plans.push(parsed.data);
  }
  return { plans, next: snap.docs.length === limit ? snap.docs[snap.docs.length - 1]!.id : null };
}

export async function getContentPlan(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  db?: FirestoreLike,
): Promise<ContentPlan | null> {
  const doc = await contentPlans(ctx, workspaceId, db).doc(planId).get();
  if (!doc.exists) return null;
  const parsed = ContentPlanSchema.safeParse(doc.data());
  if (!parsed.success) return null;
  // Defence in depth: never return a doc whose stamped owner doesn't match (matches
  // the TenantCollection.getById / knowledgeRetrieval re-check pattern).
  if (parsed.data.tenantId !== ctx.tenantId || parsed.data.workspaceId !== workspaceId) return null;
  return parsed.data;
}

/** Patch a plan's name / status / graph / eBook draft (full-field replace).
 *
 * The distribution fields (`distributionStatus`, `scheduledAt`) are SERVER-OWNED — written only
 * by the schedule route + Distribute worker via `updateContentPlanNode`, never by canvas editing.
 * The canvas Save sends its whole in-memory graph, which was seeded once at mount and is unaware
 * of any distribution write that landed since; replacing the graph wholesale would silently revert
 * a worker-written `posted`/`failed` (or a schedule's `scheduledAt`) to a stale value. So when a
 * `graph` is provided we re-read the current doc and overlay each existing node's distribution
 * fields (matched by id) onto the incoming graph before writing — making updateContentPlanNode the
 * single writer of those fields. Vizzy's draft (`aiDraft`), the node's stamps (`made`,
 * `imageMade`, learning loops step 5) and its `carousel` with its files are server-owned the same way:
 * a Save keeps the stored ones and can never set, change or clear them. Only a post that isn't stored
 * any more comes back with the slides it's sent with. The files of a post it takes away are deleted.
 *
 * A press release's piece is the server's whole (PRESS_RELEASES_ENABLED): its words, its quotes'
 * ticks and its approval are saveRelease's and approveRelease's alone, so a Save leaves its graph as
 * it is stored, whatever it sends. */
export async function updateContentPlan(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  patch: Partial<
    Pick<ContentPlan, "name" | "status" | "graph" | "ebookDraft" | "authoredBy" | "agentRevision" | "agentBrief" | "blog" | "autopilot">
  > & {
    /** The plan's hub URL (an article's address), written alone so the rest of its strategy stays. */
    hubUrl?: string | null;
  },
  // Injectable for tests (a FakeFirestore); defaults to the tenant's regional DB otherwise.
  db?: FirestoreLike,
): Promise<void> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const { hubUrl, ...fields } = patch;
  const strategy = hubUrl !== undefined ? { "strategy.hubUrl": hubUrl } : {};
  // Slash-path collection ref (see updateContentPlanNode) so the real SDK reads the nested
  // subcollection and the fake treats it as a flat keyed map.
  const ref = database.collection(`workspaces/${workspaceId}/${CONTENT_PLANS}`).doc(planId);
  // Fast path: no graph replacement → a plain field update can't clobber node distribution state.
  if (!patch.graph) {
    await ref.update({ ...fields, ...strategy, updatedAt: new Date().toISOString() });
    return;
  }
  // Graph replacement: overlay each existing node's server-owned distribution fields (matched by
  // id) onto the incoming graph, INSIDE a transaction, so a worker write that lands between the
  // read and the write can't be lost (and neither can this write clobber it) — the read+merge+write
  // is atomic, mirroring updateContentPlanNode.
  const incoming = patch.graph;
  const saved = await database.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists ? ContentPlanSchema.safeParse(snap.data()) : null;
    const owned = current?.success
      ? new Map(
          current.data.graph.nodes.map(
            (n) =>
              [
                n.id,
                {
                  distributionStatus: n.distributionStatus ?? null,
                  scheduledAt: n.scheduledAt ?? null,
                  aiDraft: n.aiDraft ?? null,
                  ...(n.clippingsReadAt ? { clippingsReadAt: n.clippingsReadAt } : {}),
                  ...(n.skills ? { skills: n.skills } : {}),
                  ...(n.carousel ? { carousel: n.carousel } : {}),
                  ...(n.carouselFiles ? { carouselFiles: n.carouselFiles } : {}),
                  ...(n.carouselSkills ? { carouselSkills: n.carouselSkills } : {}),
                  live: n.blog?.live,
                  hero: n.blog?.hero,
                  dates: n.blog?.dates,
                  freshness: n.blog?.freshness,
                  theirFigures: n.blog?.theirFigures,
                  theirPoints: n.blog?.theirPoints,
                  pressPoints: n.blog?.pressPoints,
                  fromOutline: n.blog?.fromOutline,
                  ownFigures: n.blog?.ownFigures,
                  status: n.status,
                  channel: n.channel,
                  body: n.body,
                  made: n.made,
                  imageMade: n.imageMade,
                },
              ] as const,
          ),
        )
      : new Map<
          string,
          {
            distributionStatus: ContentNode["distributionStatus"];
            scheduledAt: ContentNode["scheduledAt"];
            aiDraft: ContentNode["aiDraft"];
            clippingsReadAt?: string;
            skills?: PieceSkills;
            carousel?: Carousel;
            carouselFiles?: CarouselFiles;
            carouselSkills?: CarouselSkills;
            live: BlogArticleLive | null | undefined;
            hero: BlogHero | undefined;
            dates: BlogArticleDates | undefined;
            freshness: BlogArticleFreshness | undefined;
            theirFigures: string[] | undefined;
            theirPoints: BlogTheirPoints | undefined;
            pressPoints: BlogTheirPoints | undefined;
            fromOutline: BlogArticleMeta["fromOutline"];
            ownFigures: BlogArticleMeta["ownFigures"];
            status: ContentNode["status"];
            channel: ContentNode["channel"];
            body: string;
            made: ContentNode["made"];
            imageMade: ContentNode["imageMade"];
          }
        >();
    // A press release's piece isn't written at all, so parts this copy of the app can't read stay too.
    if (current?.success && isReleasePlan(current.data)) {
      const { graph: _sent, ...others } = fields;
      void _sent;
      tx.update(ref, { ...others, ...strategy, updatedAt: new Date().toISOString() });
      return { before: current.data, after: { graph: current.data.graph } };
    }
    const graph = {
      ...incoming,
      nodes: incoming.nodes.map(withoutRelease).map((n) => {
        const keep = owned.get(n.id);
        // Vizzy's draft and the node's stamps are only ever the stored ones: a Save can't set,
        // change or clear them (learning loops step 5: a Save can't forge or clear a stamp).
        // A post somebody else took off the canvas comes back with its slides. Their files went with it.
        if (!keep) return withoutCarouselRecord(withoutSkills(withoutStamps(withoutAiDraft(n))));
        const { live, hero, dates, freshness, theirFigures, theirPoints, pressPoints, fromOutline, ownFigures, aiDraft, status, channel, body, made, imageMade, ...distribution } = keep;
        const merged = withoutStamps(withoutAiDraft({ ...withoutCarousel(withoutSkills(n)), ...distribution, ...(keepsLiveApproval(n, { live, status, body }) ? { status } : {}), ...(approvesOtherSlides(n, { status, channel, carousel: keep.carousel }) ? { status: status === "approved" ? ("generated" as const) : status } : {}) }));
        const stamped = { ...merged, ...(made ? { made } : {}), ...(imageMade ? { imageMade } : {}) };
        return withStoredTheirFigures(withStoredBlog(aiDraft ? { ...stamped, aiDraft } : stamped, { live, hero, dates, freshness }), { theirFigures, theirPoints, pressPoints, fromOutline, ownFigures });
      }),
    };
    tx.update(ref, { ...fields, ...strategy, graph, updatedAt: new Date().toISOString() });
    return { before: current?.data ?? null, after: { graph } };
  });
  if (saved.before?.graph.nodes.some((n) => n.carouselFiles)) {
    const { forgetCarouselFiles } = await import("@/lib/carousel/keptFiles");
    await forgetCarouselFiles(ctx, { workspaceId, before: saved.before, after: saved.after });
  }
}

/**
 * An article approved by being found live (Found live) stays approved through a save from a canvas
 * opened before that: the save sends the same text with its older status. A changed text still
 * takes the approval back, as typing does.
 */
function keepsLiveApproval(
  incoming: Pick<ContentNode, "status" | "body">,
  stored: { live: BlogArticleLive | null | undefined; status: ContentNode["status"]; body: string },
): boolean {
  return Boolean(stored.live?.approvedOnLive) && stored.status === "approved" && incoming.status !== "approved" && incoming.body === stored.body;
}

/**
 * Put an outline on a plan's blog brief (CREATE_BLOG_OUTLINE_ENABLED) and touch nothing else: the
 * stored brief is read in the same transaction, so what a person or research saved while the outline
 * was being made stays. False when the plan is gone or no longer reads.
 */
export async function setBlogOutline(ctx: TenantContext, workspaceId: string, planId: string, outline: BlogOutline, db?: FirestoreLike): Promise<boolean> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const ref = database.collection(`workspaces/${workspaceId}/${CONTENT_PLANS}`).doc(planId);
  return database.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists ? ContentPlanSchema.safeParse(snap.data()) : null;
    if (!current?.success || current.data.tenantId !== ctx.tenantId) return false;
    tx.update(ref, { blog: { ...(current.data.blog ?? BlogBriefSchema.parse({})), outline }, updatedAt: new Date().toISOString() });
    return true;
  });
}

/** The node without its stamps (written only by updateContentPlanNode, never by a Save or a create). */
function withoutStamps<N extends { made?: unknown; imageMade?: unknown }>(node: N): N {
  if (!("made" in node) && !("imageMade" in node)) return node;
  const { made: _made, imageMade: _image, ...rest } = node;
  void _made;
  void _image;
  return rest as N;
}

/** The node without its `skills` (written only by fillPlanNode and setNotForPiece, never by a Save or a create). */
function withoutSkills<N extends { skills?: unknown }>(node: N): N {
  if (!("skills" in node)) return node;
  const { skills: _drop, ...rest } = node;
  void _drop;
  return rest as N;
}

/** The node without its `carousel`, and without what is kept of it (written only by saveCarousel, keepCarouselFiles and setNotForPiece, never by a create, nor by a Save of a post that is stored). */
function withoutCarousel<N extends { carousel?: unknown; carouselFiles?: unknown; carouselSkills?: unknown }>(node: N): N {
  if (!("carousel" in node)) return withoutCarouselRecord(node);
  const { carousel: _drop, ...rest } = withoutCarouselRecord(node);
  void _drop;
  return rest as N;
}

/** The node with its slides, and without the server's record of them: the files made of them and the skills they were written with. */
function withoutCarouselRecord<N extends { carouselFiles?: unknown; carouselSkills?: unknown }>(node: N): N {
  if (!("carouselFiles" in node) && !("carouselSkills" in node)) return node;
  const { carouselFiles: _files, carouselSkills: _skills, ...rest } = node;
  void _files;
  void _skills;
  return rest as N;
}

/** The node without a `release`: only a press release's own workflow has one, and only saveRelease writes it. */
function withoutRelease<N extends { release?: unknown }>(node: N): N {
  if (!("release" in node)) return node;
  const { release: _drop, ...rest } = node;
  void _drop;
  return rest as N;
}

/** The node without an `aiDraft` (written only by fillPlanNode, never by a canvas Save). */
function withoutAiDraft<N extends { aiDraft?: unknown }>(node: N): N {
  if (!("aiDraft" in node)) return node;
  const { aiDraft: _drop, ...rest } = node;
  void _drop;
  return rest as N;
}

/**
 * A blog article's server-owned marks keep their stored values through every other write (a
 * canvas save, a fact check, a rewrite), so none of them can undo one or bring back one that
 * was taken away:
 *  - `blog.live`, set only by the live check or a person's word on it (`setLive` below);
 *  - `blog.hero`, set only by the hero's own writer (`updateBlogHero`). The fact check saves
 *    the whole meta it read at its start, and a hero made meanwhile would otherwise be lost;
 *  - `blog.dates` (BLOG_DATES_ENABLED), set only with the live mark (`setDates` below). A rewrite
 *    replaces the whole meta, and the day the page went up must outlive it;
 *  - `blog.freshness` (BLOG_FRESHNESS_ENABLED), set only by the freshness watch and a check
 *    (`setFreshness` below): its clock and events are the clock test's record.
 */
function withStoredBlog<N extends Pick<ContentNode, "blog">>(
  node: N,
  stored: {
    live: BlogArticleLive | null | undefined;
    hero: BlogHero | undefined;
    dates: BlogArticleDates | undefined;
    freshness?: BlogArticleFreshness | undefined;
  },
): N {
  const { live, hero, dates, freshness } = stored;
  if (
    live === undefined &&
    node.blog?.live === undefined &&
    hero === undefined &&
    node.blog?.hero === undefined &&
    dates === undefined &&
    node.blog?.dates === undefined &&
    freshness === undefined &&
    node.blog?.freshness === undefined
  ) {
    return node;
  }
  const blog = { ...(node.blog ?? BlogArticleMetaSchema.parse({})) };
  if (live === undefined) delete blog.live;
  else blog.live = live;
  if (hero === undefined) delete blog.hero;
  else blog.hero = hero;
  if (dates === undefined) delete blog.dates;
  else blog.dates = dates;
  if (freshness === undefined) delete blog.freshness;
  else blog.freshness = freshness;
  return { ...node, blog };
}

/**
 * The competitors' numbers an article's checks read (`blog.theirFigures`, CONTENT_THEIR_FIGURES_ENABLED),
 * which of their points it covers (`blog.theirPoints`, COMPETITOR_COVERAGE_ENABLED) and which of the
 * press's points it covers (`blog.pressPoints`, PUBLISHER_SOURCES_ENABLED) are the writer's, and so are
 * the outline it was written from (`blog.fromOutline`, CREATE_BLOG_OUTLINE_ENABLED) and the brand's own
 * figures it states (`blog.ownFigures`, BRAND_FIGURES_ENABLED): a canvas Save keeps the stored ones,
 * whatever it sends. The writer and the fact check write them with the meta they save.
 */
function withStoredTheirFigures<N extends Pick<ContentNode, "blog">>(
  node: N,
  stored: { theirFigures: string[] | undefined; theirPoints: BlogTheirPoints | undefined; pressPoints: BlogTheirPoints | undefined; fromOutline?: BlogArticleMeta["fromOutline"]; ownFigures?: BlogArticleMeta["ownFigures"] },
): N {
  const { theirFigures, theirPoints, pressPoints, fromOutline, ownFigures } = stored;
  if (
    theirFigures === undefined &&
    node.blog?.theirFigures === undefined &&
    theirPoints === undefined &&
    node.blog?.theirPoints === undefined &&
    pressPoints === undefined &&
    node.blog?.pressPoints === undefined &&
    fromOutline === undefined &&
    node.blog?.fromOutline === undefined &&
    ownFigures === undefined &&
    node.blog?.ownFigures === undefined
  )
    return node;
  const blog = { ...(node.blog ?? BlogArticleMetaSchema.parse({})) };
  if (theirFigures === undefined) delete blog.theirFigures;
  else blog.theirFigures = theirFigures;
  if (theirPoints === undefined) delete blog.theirPoints;
  else blog.theirPoints = theirPoints;
  if (pressPoints === undefined) delete blog.pressPoints;
  else blog.pressPoints = pressPoints;
  if (fromOutline === undefined) delete blog.fromOutline;
  else blog.fromOutline = fromOutline;
  if (ownFigures === undefined) delete blog.ownFigures;
  else blog.ownFigures = ownFigures;
  return { ...node, blog };
}

/**
 * A node write's fields, and what made them (learning loops step 5, decision 19): `made` is
 * required, so a new caller must say. Its stamp from learnedFor when YouGrow made the words or the
 * image, or `{ unstamped: reason }` when it didn't: a person's own image or words, an image taken
 * away, or a save that only records dates, where something is or that a person checked it.
 */
export type ContentNodeWrite = NodeFieldsPatch & { made: Made };

type NodeFieldsPatch = Partial<
    Pick<
      ContentNode,
      | "body"
      | "placeholderValues"
      | "status"
      | "scheduledAt"
      | "distributionStatus"
      | "warnings"
      | "brief"
      | "templateId"
      | "format"
      | "subject"
      | "previewText"
      | "subjectVariants"
      | "layout"
      | "ebook"
      | "imageAssetRef"
      | "imageAspect"
      | "imagePrompt"
      | "imageStyleId"
      | "imageHeadline"
      | "imageFormat"
      | "imageFormatInputs"
      | "imageChart"
      | "blog"
      | "aiDraft"
      | "clippingsReadAt"
      | "skills"
    >
  >;

/**
 * Persist a SINGLE node's fields (body/placeholders/status/etc.) atomically. Run
 * inside a transaction so concurrent per-node generates (the client fills empty
 * nodes in parallel) don't clobber each other's writes to the shared graph array.
 * Returns the updated node, or null if the plan/node is gone.
 *
 * The only writer of a node's stamps (nodeStampsAfter): an image's stamp goes to `imageMade` when
 * the write sets the image, any other to `made` when it sets the words, and both are kept only
 * with LOOPS_ENABLED on. Counting what was made is the caller's, where the output is saved.
 */
export async function updateContentPlanNode(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  nodeId: string,
  write: ContentNodeWrite,
  // Injectable so the Distribute worker (which threads its own FirestoreLike through, a
  // FakeFirestore under test) reflects node status against the SAME db instead of reaching
  // for the real getDb(). Defaults to the tenant's regional DB for all normal callers.
  db?: FirestoreLike,
  opts: {
    /** The live check's own write: the new live mark, from the one stored (read in the transaction),
     *  and the node before and after this write's patch. */
    setLive?: (stored: BlogArticleLive | null, change: { before: ContentNode; after: ContentNode }) => BlogArticleLive | null;
    /** More of the patch, decided from the plan and node as stored (in the transaction), so a check
     *  and the write it guards can't be split by another write (Found live's approval). */
    patchFor?: (plan: ContentPlan, stored: ContentNode) => Partial<Pick<ContentNode, "status">>;
    /** The article's dates with the live mark (BLOG_DATES_ENABLED): from the ones stored and the new
     *  live mark. Undefined removes them (the article isn't live). */
    setDates?: (stored: BlogArticleDates | undefined, live: BlogArticleLive | null) => BlogArticleDates | undefined;
    /** The article's freshness (BLOG_FRESHNESS_ENABLED), from the one stored and the node as stored.
     *  Undefined removes it. */
    setFreshness?: (stored: BlogArticleFreshness | undefined, node: ContentNode) => BlogArticleFreshness | undefined;
  } = {},
): Promise<ContentNode | null> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  // Slash-path collection ref (`workspaces/{ws}/content_plans`): the real admin SDK reads it as
  // the nested subcollection, while FirestoreLike/FakeFirestore treats it as a flat keyed map —
  // so the worker's reflection runs against the injected fake in tests instead of real Firestore,
  // and DocRefLike need not expose a `.collection()` the abstraction doesn't model.
  const ref = database.collection(`workspaces/${workspaceId}/${CONTENT_PLANS}`).doc(planId);
  return database.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const parsed = ContentPlanSchema.safeParse(snap.data());
    if (!parsed.success) return null;
    const plan = parsed.data;
    // Defence in depth inside the transaction: reject a plan whose stamped owner
    // doesn't match before mutating it.
    if (plan.tenantId !== ctx.tenantId || plan.workspaceId !== workspaceId) return null;
    const idx = plan.graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) return null;
    if (isUnreadableRelease(plan, snap.data())) return null;
    const stored = plan.graph.nodes[idx]!;
    const { made, ...patch } = write;
    // A press release's words and approval are saveRelease's and approveRelease's alone.
    if (isRelease(plan, stored)) {
      delete patch.body;
      delete patch.status;
    }
    // A "Not for this" pressed while the piece was being written again stays.
    if (patch.skills) patch.skills = (stored.skills?.not ?? []).reduce(withNotForPiece, patch.skills);
    const stamps = nodeStampsAfter(stored, made, { body: "body" in patch, image: "imageAssetRef" in patch });
    const merged = ContentNodeSchema.parse({
      ...withoutStamps({ ...stored, ...withoutStamps(patch as NodeFieldsPatch & { made?: unknown; imageMade?: unknown }), ...(opts.patchFor ? opts.patchFor(plan, stored) : {}) }),
      ...stamps,
    });
    const live = opts.setLive ? opts.setLive(stored.blog?.live ?? null, { before: stored, after: merged }) : stored.blog?.live;
    const dates = opts.setDates ? opts.setDates(stored.blog?.dates, live ?? null) : stored.blog?.dates;
    // "Not live" takes the article's clock away with its live mark: a clock runs only while it is live.
    const cleared = Boolean(opts.setLive) && live === null;
    const freshness = cleared ? undefined : opts.setFreshness ? opts.setFreshness(stored.blog?.freshness, stored) : stored.blog?.freshness;
    const next = ContentNodeSchema.parse(withStoredBlog(merged, { live, hero: stored.blog?.hero, dates, freshness }));
    const nodes = [...plan.graph.nodes];
    nodes[idx] = next;
    tx.update(ref, {
      "graph.nodes": nodes,
      updatedAt: new Date().toISOString(),
    });
    return next;
  });
}

/**
 * The blog hero's own write: `next` gets the stored hero and the node, and returns the hero to
 * save, or "keep" to write nothing (another run holds the lease, or this run was overtaken).
 * In a transaction, like every node write, so a canvas save or fact check landing at the same
 * moment can't lose it. Null when the plan or node is gone or not the caller's.
 */
export async function updateBlogHero(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  nodeId: string,
  next: (stored: BlogHero | undefined, node: ContentNode) => BlogHero | "keep",
  db?: FirestoreLike,
): Promise<{ node: ContentNode; hero: BlogHero | undefined; wrote: boolean } | null> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const ref = database.collection(`workspaces/${workspaceId}/${CONTENT_PLANS}`).doc(planId);
  return database.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const parsed = ContentPlanSchema.safeParse(snap.data());
    if (!parsed.success) return null;
    const plan = parsed.data;
    if (plan.tenantId !== ctx.tenantId || plan.workspaceId !== workspaceId) return null;
    const idx = plan.graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) return null;
    const stored = plan.graph.nodes[idx]!;
    const hero = next(stored.blog?.hero, stored);
    if (hero === "keep") return { node: stored, hero: stored.blog?.hero, wrote: false };
    const node = ContentNodeSchema.parse({ ...stored, blog: { ...(stored.blog ?? BlogArticleMetaSchema.parse({})), hero } });
    const nodes = [...plan.graph.nodes];
    nodes[idx] = node;
    tx.update(ref, { "graph.nodes": nodes, updatedAt: new Date().toISOString() });
    return { node, hero: node.blog?.hero, wrote: true };
  });
}

/**
 * Someone says a skill isn't for this piece (BRAND_SKILLS_WRITERS_ENABLED): it stays off the piece
 * whatever its brief becomes. Said of its `carousel`, it stays off the slides only. In a transaction,
 * like every node write, and it touches nothing else. False when the plan or the piece is gone, isn't
 * the caller's, or can't be read here (isUnreadableRelease).
 */
export async function setNotForPiece(ctx: TenantContext, piece: { workspaceId: string; planId: string; nodeId: string; part?: "carousel" }, skillId: string, db?: FirestoreLike): Promise<boolean> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const ref = database.collection(`workspaces/${piece.workspaceId}/${CONTENT_PLANS}`).doc(piece.planId);
  return database.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const parsed = snap.exists ? ContentPlanSchema.safeParse(snap.data()) : null;
    if (!parsed?.success || parsed.data.tenantId !== ctx.tenantId || parsed.data.workspaceId !== piece.workspaceId) return false;
    const nodes = parsed.data.graph.nodes;
    if (!nodes.some((n) => n.id === piece.nodeId) || isUnreadableRelease(parsed.data, snap.data())) return false;
    tx.update(ref, { "graph.nodes": nodes.map((n) => (n.id !== piece.nodeId ? n : piece.part ? { ...n, carouselSkills: { ...CarouselSkillsSchema.parse(n.carouselSkills ?? {}), ...withNotForPiece(n.carouselSkills, skillId) } } : { ...n, skills: withNotForPiece(n.skills, skillId) })), updatedAt: new Date().toISOString() });
    return true;
  });
}

export type CarouselSaved =
  /** `old`: the files that showed it as it was, for the caller to delete. */
  | { ok: true; plan: ContentPlan; carousel: Carousel; old?: CarouselFiles }
  | { ok: false; error: "not_found" | "not_linkedin" | "too_big" }
  /** Somebody saved it since, or took it away: theirs. */
  | { ok: false; error: "changed"; carousel: Carousel | null }
  /** `unless` held for the post as it's stored. */
  | { ok: false; error: "locked" };

/**
 * Keeps a LinkedIn post's carousel (CAROUSELS_ENABLED, Work task 90). `base` is the version somebody
 * changed, 0 for a first one. When another is stored by now, somebody else saved in between: nothing
 * is written, and theirs comes back. In a transaction, like every node write. The post was approved
 * with the carousel as it was, so a change takes the approval back, as changed words do, and its
 * files go: they show it as it was. `unless` leaves a post alone by how it's stored at that moment, so
 * what Vizzy is still making can't take back an approval somebody just gave. `skills` are the ones a
 * whole new carousel was written with: any other save leaves the record of them as it is.
 */
export async function saveCarousel(
  ctx: TenantContext,
  post: { workspaceId: string; planId: string; nodeId: string },
  words: CarouselWords,
  base: number,
  db?: FirestoreLike,
  { unless, skills }: { unless?: (stored: ContentNode) => boolean; skills?: CarouselSkills | null } = {},
): Promise<CarouselSaved> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const ref = database.collection(`workspaces/${post.workspaceId}/${CONTENT_PLANS}`).doc(post.planId);
  return database.runTransaction(async (tx): Promise<CarouselSaved> => {
    const snap = await tx.get(ref);
    const parsed = snap.exists ? ContentPlanSchema.safeParse(snap.data()) : null;
    if (!parsed?.success || parsed.data.tenantId !== ctx.tenantId || parsed.data.workspaceId !== post.workspaceId) return { ok: false, error: "not_found" };
    const plan = parsed.data;
    const node = plan.graph.nodes.find((n) => n.id === post.nodeId);
    if (!node) return { ok: false, error: "not_found" };
    if (node.channel !== "linkedin") return { ok: false, error: "not_linkedin" };
    const stored = node.carousel ?? null;
    const carousel = CarouselSchema.parse({ ...words, version: base + 1 });
    // The same already: nothing was changed, or this save got in before and only its answer was lost.
    if (stored && JSON.stringify({ ...carousel, version: stored.version }) === JSON.stringify(stored)) return { ok: true, plan, carousel: stored };
    if ((stored?.version ?? 0) !== base) return { ok: false, error: "changed", carousel: stored };
    if (unless?.(node)) return { ok: false, error: "locked" };
    const old = node.carouselFiles ?? undefined;
    // What someone said isn't for it stays said. Without slides, nothing speaks for how they were written.
    const not = node.carouselSkills?.not ?? [];
    const written = !carousel.slides.length ? null : skills === undefined ? node.carouselSkills : skills;
    const carouselSkills = written || not.length ? CarouselSkillsSchema.parse({ ...written, not }) : null;
    const nodes = plan.graph.nodes.map((n) => (n === node ? { ...withoutCarousel(n), carousel, ...(carouselSkills ? { carouselSkills } : {}), status: n.status === "approved" ? ("generated" as const) : n.status } : n));
    const updatedAt = new Date().toISOString();
    const next = { ...plan, graph: { ...plan.graph, nodes }, updatedAt };
    if (Buffer.byteLength(JSON.stringify(next), "utf8") > PLAN_BYTES) return { ok: false, error: "too_big" };
    tx.update(ref, { "graph.nodes": nodes, updatedAt });
    return { ok: true, plan: next, carousel, ...(old ? { old } : {}) };
  });
}
/** A carousel that would make its plan bigger than this is refused (Firestore's limit is 1 MiB, with every number and field name at its own size). */
const PLAN_BYTES = 800_000;

/**
 * Keeps the files made of a post's carousel beside it. `version` is the one they show. Null when it
 * has changed since, so they aren't kept. `spare` are the ones nobody needs now, for the caller to delete.
 */
export async function keepCarouselFiles(
  ctx: TenantContext,
  post: { workspaceId: string; planId: string; nodeId: string },
  files: CarouselFiles,
  version: number,
  db?: FirestoreLike,
): Promise<{ files: CarouselFiles; spare: CarouselFiles | null } | null> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const ref = database.collection(`workspaces/${post.workspaceId}/${CONTENT_PLANS}`).doc(post.planId);
  return database.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const plan = snap.exists ? ContentPlanSchema.safeParse(snap.data()) : null;
    const node = plan?.success && plan.data.tenantId === ctx.tenantId ? plan.data.graph.nodes.find((n) => n.id === post.nodeId) : undefined;
    if (!plan?.data || node?.carousel?.version !== version) return null;
    const kept = node.carouselFiles ?? null;
    // The very same are there: somebody else's got in first, or these did and only the answer was lost.
    if (kept?.key === files.key) return { files: kept, spare: kept.pdf === files.pdf ? null : files };
    // Not an edit: the plan keeps the time of its last one.
    tx.update(ref, { "graph.nodes": plan.data.graph.nodes.map((n) => (n === node ? { ...n, carouselFiles: files } : n)) });
    return { files, spare: kept };
  });
}

/** Where a press release is: the workflow that is one. */
export interface ReleasePlace {
  workspaceId: string;
  planId: string;
}
type ReleaseRefused = { ok: false; error: "not_found" | "not_a_release" | "unreadable" | "too_long" | "too_big" | "forbidden" };
/** Somebody saved it since: theirs. */
type ReleaseChanged = { ok: false; error: "changed"; release: Release };
/** `before` and `plan` are the workflow as it was and as it is now, for whoever follows an approval. */
type ReleaseKept = { ok: true; before: ContentPlan; plan: ContentPlan; release: Release };
export type ReleaseSaved = ReleaseKept | ReleaseRefused | ReleaseChanged;
export type ReleaseApproved = ReleaseKept | ReleaseRefused | ReleaseChanged | { ok: false; error: "not_ready"; missing: string[] };
/** What goes on the piece when an AI wrote the whole release: what made its words, the skills they followed (null leaves the line there as it is), what it was written without, and the news it was written from, which somebody else may have changed meanwhile. */
export interface ReleaseDrafted {
  news: string;
  newsBy: ContentNode["newsBy"];
  made: Made;
  skills: PieceSkills | null;
  warnings: string[];
}
/** The approval a release had as somebody, or an AI, last read it. Null for none. */
type ApprovalSeen = Pick<NonNullable<Release["approved"]>, "at"> | null;
/** Who is saving one: somebody on its page, or an AI that wrote in it, with the numbers nobody gave it (numbersNotGiven). Each says which approval they have seen. */
export type ReleaseBy = { byPerson: true; approved?: ApprovalSeen } | { byPerson?: false; unsure: readonly string[]; approved: ApprovalSeen; drafted?: ReleaseDrafted };
/** Whether an admin has approved it since. Undefined: they don't say what they saw. */
const isApprovedSince = ({ approved }: Release, seen: ApprovalSeen | undefined): boolean => seen !== undefined && approved !== null && approved.at !== seen?.at;

/** A press release whose words or parts are there, and whose parts this copy of the app can't read: a write to its piece would lose them. `stored` is the plan as the database has it. */
function isUnreadableRelease(plan: ContentPlan, stored: unknown): boolean {
  const raw = (stored as { graph: { nodes: Array<{ id: string; release?: unknown }> } }).graph.nodes;
  return plan.graph.nodes.some((n) => isRelease(plan, n) && !n.release && Boolean(n.body || raw.find(({ id }) => id === n.id)?.release));
}

/** One write to a press release's workflow, in a transaction as every write to a piece is: `act` gets it once it is found, theirs and readable. */
async function onRelease<T>(ctx: TenantContext, at: ReleasePlace, act: (before: ContentPlan, node: ContentNode, write: (fields: Record<string, unknown>) => void) => T, db?: FirestoreLike): Promise<T | ReleaseRefused> {
  const database = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const ref = database.collection(`workspaces/${at.workspaceId}/${CONTENT_PLANS}`).doc(at.planId);
  return database.runTransaction(async (tx): Promise<T | ReleaseRefused> => {
    const snap = await tx.get(ref);
    const parsed = snap.exists ? ContentPlanSchema.safeParse(snap.data()) : null;
    if (!parsed?.success || parsed.data.tenantId !== ctx.tenantId || parsed.data.workspaceId !== at.workspaceId) return { ok: false, error: "not_found" };
    const before = parsed.data;
    if (!isReleasePlan(before)) return { ok: false, error: "not_a_release" };
    const node = before.graph.nodes.find((n) => isRelease(before, n));
    if (!node) return { ok: false, error: "not_found" };
    if (isUnreadableRelease(before, snap.data())) return { ok: false, error: "unreadable" };
    return act(before, node, (fields) => tx.update(ref, fields));
  });
}

/**
 * One change to a press release. `change` gets its piece, whose release is as it is stored, none
 * before its first save, and gives what to store, with the rest of the piece where that changes too,
 * "same" when that is what is stored already, or why not.
 */
async function changeRelease<No extends { ok: false }>(
  ctx: TenantContext,
  at: ReleasePlace,
  change: (stored: Release | null, node: ContentNode) => { release: Release; status: ContentNode["status"]; piece?: ContentNode; news?: string } | "same" | No,
  db?: FirestoreLike,
): Promise<ReleaseKept | ReleaseRefused | No> {
  return onRelease<ReleaseKept | ReleaseRefused | No>(
    ctx,
    at,
    (before, node, write) => {
      const next = change(node.release ?? null, node);
      if (next === "same") return { ok: true, before, plan: before, release: node.release! };
      if ("ok" in next) return next;
      const body = releaseBody(next.release);
      if (body.length > CONTENT_PLAN_LIMITS.MAX_BODY_CHARS) return { ok: false, error: "too_long" };
      const news = next.news !== undefined && next.news !== newsOf(before, node) ? next.news : null;
      const nodes = before.graph.nodes.map((n) => (n === node ? { ...(next.piece ?? n), ...(news === null ? {} : { brief: briefOf(news) }), release: next.release, body, status: next.status } : n));
      const updatedAt = new Date().toISOString();
      // It is the workflow's only piece, so once it has words the workflow is past being laid out.
      const status = body && (before.status === "draft" || before.status === "generating") ? "ready" : before.status;
      const plan = { ...before, ...(news === null ? {} : { scope: { ...before.scope, spark: news } }), graph: { ...before.graph, nodes }, status, updatedAt };
      if (Buffer.byteLength(JSON.stringify(plan), "utf8") > PLAN_BYTES) return { ok: false, error: "too_big" };
      write({ "graph.nodes": nodes, ...(news === null ? {} : { "scope.spark": news }), status, updatedAt });
      return { ok: true, before, plan, release: next.release };
    },
    db,
  );
}

/** The start of the news, for everything else that reads briefs. The workflow's angle has all of it (newsOf). */
const briefOf = (news: string): string => news.slice(0, 2000);
/** The piece with who put its news down, and no note of it when a person did. */
function withNewsBy(node: ContentNode, newsBy: ContentNode["newsBy"]): ContentNode {
  const { newsBy: _was, ...rest } = node;
  void _was;
  return newsBy ? { ...rest, newsBy } : rest;
}

/**
 * Keeps what somebody says a release is about, before anything is written from it, so their words
 * are there whatever the AI does. `base` is the version they had open: when it has changed since, or
 * an admin has approved it, nothing is kept, and nothing should be written over it. It changes no
 * word of the release.
 */
export async function keepReleaseNews(ctx: TenantContext, at: ReleasePlace, { news, base, approved }: { news: string; base: number; approved?: ApprovalSeen }, db?: FirestoreLike): Promise<{ ok: true; plan: ContentPlan; node: ContentNode } | ReleaseRefused | ReleaseChanged> {
  return onRelease<{ ok: true; plan: ContentPlan; node: ContentNode } | ReleaseChanged>(
    ctx,
    at,
    (before, node, write) => {
      if (node.release && (node.release.version !== base || isApprovedSince(node.release, approved))) return { ok: false, error: "changed", release: node.release };
      if (newsOf(before, node) === news) return { ok: true, plan: before, node };
      const piece = withNewsBy({ ...node, brief: briefOf(news) }, undefined);
      const plan = { ...before, scope: { ...before.scope, spark: news }, graph: { ...before.graph, nodes: before.graph.nodes.map((n) => (n === node ? piece : n)) }, updatedAt: new Date().toISOString() };
      write({ "scope.spark": news, "graph.nodes": plan.graph.nodes, updatedAt: plan.updatedAt });
      return { ok: true, plan, node: piece };
    },
    db,
  );
}

/**
 * Keeps what somebody wrote in a press release (PRESS_RELEASES_ENABLED, Work task 116). `base` is the
 * version they changed, 0 for a first one. When another is stored by now, somebody else saved in
 * between: nothing is written, and theirs comes back. Any change takes the approval off.
 *
 * A quote's tick says that the person agreed to these very words. Only somebody signed in can give
 * one (`byPerson`), and the server notes who and when. It stays while the words, the person and what
 * they do stay: the AI and Vizzy can keep one, and never make one. A number nobody gave is the other way round: an
 * AI's save lists it (`unsure`), and only a person can say it is right, or take that back. One an AI wrote whole
 * (`drafted`) says on its piece what made its words, as every piece does. When an admin has approved the
 * words since whoever changes them read them, they stay, as they would if somebody had changed one.
 */
export async function saveRelease(
  ctx: TenantContext,
  at: ReleasePlace,
  words: ReleaseWords,
  base: number,
  brand: ReleaseBrand,
  opts: ReleaseBy & { now?: () => Date },
  db?: FirestoreLike,
): Promise<ReleaseSaved> {
  const now = (opts.now ?? (() => new Date()))().toISOString();
  const somebody = Boolean(opts.byPerson) && ctx.source === "idtoken";
  const drafted = opts.byPerson ? undefined : opts.drafted;
  return changeRelease<ReleaseChanged>(
    ctx,
    at,
    (stored, node) => {
      const agreed = (quote: Extract<ReleaseWords["blocks"][number], { kind: "quote" }>) => {
        if (!quote.agreed || !quote.words || !quote.person) return null;
        const was = stored?.blocks.find((b) => b.id === quote.id);
        if (was?.kind === "quote" && was.agreed && isSameQuote(was, quote)) return was.agreed;
        return somebody ? { by: ctx.userId ?? null, at: now } : null;
      };
      const release = ReleaseSchema.parse({
        ...words,
        blocks: words.blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: agreed(b) } : b)),
        // One taken out of the words stays on the list, as Undo can bring it back. The checks say only the ones that are there.
        unsure: opts.byPerson ? ((somebody && words.unsure) || (stored?.unsure ?? [])) : opts.unsure,
        version: base + 1,
        // It stays in the language it was started in, whatever the brand's is by now, until it is written anew.
        language: drafted ? brand.language : (stored?.language ?? brand.language),
        company: brand.company,
      });
      if (stored) {
        const same = (but: Partial<Release>) => JSON.stringify({ ...release, version: stored.version, approved: stored.approved, ...but }) === JSON.stringify(stored);
        // Nothing was changed, or this save got in before and only its answer was lost.
        if (same({ company: stored.company })) return "same";
        // Saying that a number is right changes no word, so what an admin approved still stands.
        const noWord = same({ unsure: stored.unsure });
        if (stored.version !== base || (!noWord && isApprovedSince(stored, opts.approved))) return { ok: false, error: "changed", release: stored };
        if (noWord) release.approved = stored.approved;
      }
      const piece = drafted && {
        ...withNewsBy(withoutStamps(node), drafted.newsBy),
        ...nodeStampsAfter(node, drafted.made, { body: true, image: false }),
        warnings: drafted.warnings,
        // A "Not for this" pressed while it was being written stays.
        ...(drafted.skills ? { skills: (node.skills?.not ?? []).reduce(withNotForPiece, drafted.skills) } : {}),
      };
      return { release: stored ? release : { ...release, version: 1 }, status: release.approved ? "approved" : hasWords(release) ? "generated" : "empty", ...(piece ? { piece, news: drafted.news } : {}) };
    },
    db,
  );
}

/**
 * An admin approves a press release, or takes that back (`approved` false). `version` is the one
 * they read: when it has changed since, theirs isn't the one that would be approved, so nothing is
 * and the newer one comes back. Nobody else can: not a member, not Vizzy, and nothing that runs by
 * itself. It has to be finished first (whatIsMissing).
 */
export async function approveRelease(ctx: TenantContext, at: ReleasePlace, { version, approved }: { version: number; approved: boolean }, opts: { now?: () => Date } = {}, db?: FirestoreLike): Promise<ReleaseApproved> {
  if (ctx.role !== "admin" || ctx.source !== "idtoken") return { ok: false, error: "forbidden" };
  return changeRelease<ReleaseChanged | { ok: false; error: "not_ready"; missing: string[] }>(
    ctx,
    at,
    (stored) => {
      if (!stored) return { ok: false, error: "not_ready", missing: [] };
      if (stored.version !== version) return { ok: false, error: "changed", release: stored };
      if (Boolean(stored.approved) === approved) return "same";
      if (!approved) return { release: { ...stored, approved: null }, status: "generated" };
      const missing = whatIsMissing(stored);
      if (missing.length) return { ok: false, error: "not_ready", missing: missing.map((m) => m.say) };
      return { release: { ...stored, approved: { by: ctx.userId ?? null, at: (opts.now ?? (() => new Date()))().toISOString() } }, status: "approved" };
    },
    db,
  );
}

/**
 * Persist the whole eBook draft atomically (the single mutation point for the studio —
 * ToC edits, chapter writes, image slots, resize, reorder). Runs in a transaction so a
 * chat-driven op and a streamed chapter write can't clobber each other. Re-validates the
 * incoming doc via `EbookDocSchema.parse` and re-checks tenant ownership before writing.
 * Returns the persisted eBook, or null if the plan is gone / not owned by the caller.
 */
export async function updateContentPlanEbook(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  ebook: EbookDoc,
): Promise<EbookDoc | null> {
  const db = getDb(databaseIdForRegion(ctx.region));
  const ref = workspaceDoc(ctx, workspaceId).collection(CONTENT_PLANS).doc(planId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const parsed = ContentPlanSchema.safeParse(snap.data());
    if (!parsed.success) return null;
    const plan = parsed.data;
    if (plan.tenantId !== ctx.tenantId || plan.workspaceId !== workspaceId) return null;
    const next = EbookDocSchema.parse(ebook);
    tx.update(ref, { ebookDraft: next, updatedAt: new Date().toISOString() });
    return next;
  });
}

/**
 * Persist a SINGLE eBook chapter atomically. Unlike updateContentPlanEbook (a whole-doc
 * replace used by the client-authoritative studio PATCH), this re-reads the CURRENT
 * ebookDraft inside the transaction and patches only the target chapter — so a streamed
 * chapter write can't clobber a concurrent edit to a DIFFERENT chapter (the streaming
 * route holds a request-start snapshot for many seconds). Returns the updated chapter, or
 * null if the plan / draft / chapter is gone or not owned by the caller.
 */
export async function updateContentPlanChapter(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  chapterId: string,
  patch: Partial<Pick<EbookChapter, "title" | "summary" | "bodyHtml" | "status" | "images">>,
): Promise<EbookChapter | null> {
  const db = getDb(databaseIdForRegion(ctx.region));
  const ref = workspaceDoc(ctx, workspaceId).collection(CONTENT_PLANS).doc(planId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const parsed = ContentPlanSchema.safeParse(snap.data());
    if (!parsed.success) return null;
    const plan = parsed.data;
    if (plan.tenantId !== ctx.tenantId || plan.workspaceId !== workspaceId) return null;
    const draft = plan.ebookDraft;
    if (!draft) return null;
    const idx = draft.chapters.findIndex((c) => c.id === chapterId);
    if (idx < 0) return null;
    const nextChapter = EbookChapterSchema.parse({ ...draft.chapters[idx], ...patch });
    const chapters = [...draft.chapters];
    chapters[idx] = nextChapter;
    const nextDraft = EbookDocSchema.parse({ ...draft, chapters });
    tx.update(ref, { ebookDraft: nextDraft, updatedAt: new Date().toISOString() });
    return nextChapter;
  });
}

/**
 * Apply a pure read-modify-write to the eBook draft ATOMICALLY: reads the CURRENT
 * `ebookDraft` inside the transaction, runs `mutate`, then server-authoritatively
 * re-sanitizes + caps every chapter body (so no mutate fn — a chat op, an image insert —
 * can ever persist unsafe or oversized markup), validates, and writes. This is the write
 * path for chat ops (applyEbookOps) and image-slot updates: because it re-reads inside the
 * tx, it never clobbers a concurrent write the way a client-supplied whole-doc replace can.
 * Returns the persisted draft, or null if the plan/draft is gone or not owned by the caller.
 */
export async function mutateContentPlanEbookDraft(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  mutate: (draft: EbookDoc) => EbookDoc,
): Promise<EbookDoc | null> {
  const db = getDb(databaseIdForRegion(ctx.region));
  const ref = workspaceDoc(ctx, workspaceId).collection(CONTENT_PLANS).doc(planId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const parsed = ContentPlanSchema.safeParse(snap.data());
    if (!parsed.success) return null;
    const plan = parsed.data;
    if (plan.tenantId !== ctx.tenantId || plan.workspaceId !== workspaceId) return null;
    if (!plan.ebookDraft) return null;
    const mutated = mutate(plan.ebookDraft);
    const safe: EbookDoc = {
      ...mutated,
      chapters: mutated.chapters.map((c) => {
        // Sanitize + cap the body, then reconcile image slots against it: if the cap truncated
        // an anchor, its slot is dropped so bodyHtml and images[] can never disagree.
        const bodyHtml = sanitizeEbookHtmlCapped(c.bodyHtml, CONTENT_PLAN_LIMITS.MAX_CHAPTER_CHARS);
        return { ...c, bodyHtml, images: reconcileChapterImages(bodyHtml, c.images) };
      }),
    };
    const next = EbookDocSchema.parse(safe);
    tx.update(ref, { ebookDraft: next, updatedAt: new Date().toISOString() });
    return next;
  });
}

export async function deleteContentPlan(
  ctx: TenantContext,
  workspaceId: string,
  planId: string,
  db?: FirestoreLike,
): Promise<void> {
  await contentPlans(ctx, workspaceId, db).doc(planId).delete();
  // Its earlier versions and its review go with it (article refresh). A plan never refreshed has none.
  const repo = forTenant(ctx, db);
  const kept = await repo.articleVersions.getById(`av_${planId}`).catch(() => null);
  if (kept && kept.workspaceId === workspaceId) await repo.articleVersions.delete(kept.id).catch(() => undefined);
  const review = await repo.articleReviews.getById(`ar_${planId}`).catch(() => null);
  if (review && review.workspaceId === workspaceId) await repo.articleReviews.delete(review.id).catch(() => undefined);
  // Each piece's AI original goes with it too (CONTENT_AI_ORIGINALS_ENABLED). A plan written with it off has none.
  await repo.aiOriginals.deleteWhere([["planId", "==", planId], ["workspaceId", "==", workspaceId]]).catch(() => 0);
  // And each AI draft kept for it, beside what the team used (AI_DRAFTS_KEPT_ENABLED).
  await repo.aiDrafts.deleteWhere([["planId", "==", planId], ["workspaceId", "==", workspaceId]]).catch(() => 0);
  // And what it got from Google, added up (RULE_RESULTS_KEPT_ENABLED).
  await repo.articleResults.deleteWhere([["planId", "==", planId], ["workspaceId", "==", workspaceId]]).catch(() => 0);
}
