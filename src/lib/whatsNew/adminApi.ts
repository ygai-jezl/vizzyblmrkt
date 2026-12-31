import { z } from "zod";
import { forTenant, getTenantById } from "@/lib/tenant";
import { latestUsableMap } from "@/lib/connect/repoAnalysis";
import { brandCanUse } from "@/lib/plans/brandAccess";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan, updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import { CONTENT_PLAN_LIMITS } from "@/lib/types/contentPlan";
import type { Tenant } from "@/lib/types/tenant";
import { WHATS_NEW_KINDS, WHATS_NEW_LIMITS, whatsNewOf, type WhatsNewDraft, type WhatsNewDraftLine, type WhatsNewDraftPull } from "@/lib/types/whatsNew";
import { draftWhatsNew, type DraftDeps } from "./draft";
import { isWhatsNewEnabled } from "./flags";
import { presortPull } from "./presort";
import { readProductPulls, type ReadDeps } from "./read";
import { insertSection, sectionMarkdown } from "./section";
import { appRepos } from "./settings";
import { approveDraft, declineDraft, getDraft, lastApprovedEnd, listDrafts, updateDraft, type StoreDeps } from "./store";

/**
 * What's new's admin API (Work task 39), behind the routes under
 * /api/admin/connections/[connectionId]/whats-new. Each returns a status and a body; the routes
 * check the switch, sign-in and role first (lifecycleAdmin). Members read; only admins draft,
 * change, approve, decline or add a section to a newsletter.
 */

export type ApiResult = { status: number; body: unknown };

export interface ApiDeps extends StoreDeps {
  loadTenant?: (id: string) => Promise<Tenant | null>;
  read?: ReadDeps;
  readPulls?: typeof readProductPulls;
  draft?: DraftDeps;
}

const err = (status: number, error: string, extra: Record<string, unknown> = {}): ApiResult => ({ status, body: { error, ...extra } });

/** The switch, read first by every route. */
export function whatsNewGate(): ApiResult | null {
  return isWhatsNewEnabled() ? null : err(503, "whats_new_disabled");
}

/**
 * The brand's own access to `whats_new` (brandAccess.ts), read by every call here after the
 * switch: a brand without it is refused as its draft is, so What's new is closed to it, not only
 * hidden. (postDraft leaves it to draftWhatsNew, which checks the same.)
 */
async function notThisBrand(ctx: TenantContext, deps: ApiDeps): Promise<ApiResult | null> {
  const load = deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db));
  return (await brandCanUse(ctx, "whats_new", load)) ? null : err(403, "plan");
}

async function productOf(ctx: TenantContext, connectionId: string, db?: FirestoreLike) {
  const conn = await forTenant(ctx, db).productConnections.getById(connectionId);
  return conn && conn.status !== "revoked" && conn.kind === "custom" ? conn : null;
}

/** A pull request's key, as drafts keep it: `owner/name#number`. */
const KeySchema = z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}#\d{1,9}$/);

/**
 * The product's setting, its newest drafts in brief, the latest in full, and with `preview`, what a
 * fresh read finds now, sorted by the fixed rules only (no AI, no file names).
 */
export async function getWhatsNew(ctx: TenantContext, connectionId: string, opts: { preview: boolean }, deps: ApiDeps = {}): Promise<ApiResult> {
  const refused = await notThisBrand(ctx, deps);
  if (refused) return refused;
  const conn = await productOf(ctx, connectionId, deps.db);
  if (!conn) return err(404, "not_found");
  const settings = whatsNewOf(conn);
  const drafts = await listDrafts(ctx, connectionId, deps);
  const body: Record<string, unknown> = {
    setting: settings,
    latest: drafts[0] ?? null,
    drafts: drafts.slice(0, 10).map((d) => ({ id: d.id, status: d.status, createdAt: d.createdAt, window: d.window, lines: d.lines.length, pulls: d.pulls.length })),
  };
  if (opts.preview && settings?.enabled) {
    const tenant = await (deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db)))(ctx.tenantId).catch(() => null);
    const read = await (deps.readPulls ?? readProductPulls)({ settings, tenant, since: lastApprovedEnd(drafts), needsFiles: () => false }, deps.read);
    body.preview = read.ok
      ? { ok: true, window: read.window, merged: read.pulls.length, leftOut: read.pulls.filter((p) => presortPull(p, settings)).length, cut: read.repos.some((r) => r.cut) }
      : { ok: false, why: read.why };
  }
  return { status: 200, body };
}

const DraftBodySchema = z
  .object({
    /** Carry a person's ticks and kinds over from this draft. */
    from: z.string().max(40).optional(),
    ticks: z.record(KeySchema, z.enum(["in", "out"])).optional(),
    kinds: z.record(KeySchema, z.enum(WHATS_NEW_KINDS)).optional(),
  })
  .strict();

/** A person's ticks and kinds on a draft, to carry into the next one. Pure. */
export function choicesOf(draft: Pick<WhatsNewDraft, "pulls">): { ticks: Record<string, "in" | "out">; kinds: Record<string, (typeof WHATS_NEW_KINDS)[number]> } {
  const ticks: Record<string, "in" | "out"> = {};
  const kinds: Record<string, (typeof WHATS_NEW_KINDS)[number]> = {};
  for (const p of draft.pulls) {
    if (p.ticked) ticks[p.key] = p.ticked;
    if (p.sortedBy === "person") kinds[p.key] = p.kind;
  }
  return { ticks, kinds };
}

/** Draft What's new now. */
export async function postDraft(ctx: TenantContext, connectionId: string, raw: unknown, deps: ApiDeps = {}): Promise<ApiResult> {
  const parsed = DraftBodySchema.safeParse(raw ?? {});
  if (!parsed.success) return err(400, "invalid_input");
  let { ticks, kinds } = parsed.data;
  const from = parsed.data.from ? await getDraft(ctx, connectionId, parsed.data.from, deps) : null;
  if (parsed.data.from && !from) return err(404, "not_found");
  if (from) {
    const carried = choicesOf(from);
    ticks = { ...carried.ticks, ...ticks };
    kinds = { ...carried.kinds, ...kinds };
  }
  const r = await draftWhatsNew(ctx, { connectionId, by: ctx.userId ?? "member", ticks, kinds, ...(from ? { chosenOn: from } : {}) }, { db: deps.db, now: deps.now, loadTenant: deps.loadTenant, read: deps.read, ...deps.draft });
  return r.ok ? { status: 201, body: { draft: r.draft } } : err(r.status, r.error, r.window ? { window: r.window } : {});
}

/** The brand's GitHub App repositories a product may read, with the ones Learn from repo read first. */
export async function getRepos(ctx: TenantContext, connectionId: string, deps: ApiDeps = {}): Promise<ApiResult> {
  const refused = await notThisBrand(ctx, deps);
  if (refused) return refused;
  const conn = await productOf(ctx, connectionId, deps.db);
  if (!conn) return err(404, "not_found");
  const tenant = await (deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db)))(ctx.tenantId).catch(() => null);
  const app = appRepos(tenant);
  if (!app) return { status: 200, body: { connection: tenant?.gitConnections?.github ? "classic" : "none", repos: [], suggested: [] } };
  // The repositories the latest map learned from code read (never a proposal from an app builder's AI).
  const lastRead = await latestUsableMap(ctx, connectionId, deps.db).catch(() => null);
  const onInstall = new Set(app.repos.map((r) => r.fullPath.toLowerCase()));
  const suggested = [
    ...new Set(
      (lastRead?.repos ?? [])
        .filter((r) => r.provider === "github")
        .map((r) => /github\.com\/([^/\s]+\/[^/\s#?]+?)(?:\.git)?(?:[/#?]|$)/i.exec(r.url)?.[1] ?? "")
        .filter((p) => p && onInstall.has(p.toLowerCase())),
    ),
  ].slice(0, WHATS_NEW_LIMITS.repos);
  return { status: 200, body: { connection: "app", repos: app.repos, suggested } };
}

const PatchSchema = z
  .object({
    ticks: z.record(KeySchema, z.enum(["in", "out"]).nullable()).optional(),
    kinds: z.record(KeySchema, z.enum(WHATS_NEW_KINDS)).optional(),
    lines: z.array(z.object({ id: z.string().max(10), title: z.string().max(80), text: z.string().max(320) }).strict()).max(60).optional(),
    heading: z.string().max(WHATS_NEW_LIMITS.heading).optional(),
    /** The section as a person wrote it in the editor: kept as it is, in place of one made from the lines. */
    markdown: z.string().max(10_000).optional(),
  })
  .strict();

/** A draft with a person's changes applied. Pure. */
export function applyPatch(draft: WhatsNewDraft, patch: z.infer<typeof PatchSchema>): { pulls: WhatsNewDraftPull[]; lines: WhatsNewDraftLine[]; heading: string; markdown: string } {
  const pulls = draft.pulls.map((p) => {
    let next = p;
    if (patch.ticks && p.key in patch.ticks) next = { ...next, ticked: patch.ticks[p.key] ?? null };
    const kind = patch.kinds?.[p.key];
    if (kind && kind !== p.kind) next = { ...next, kind, sortedBy: "person", reason: null };
    return next;
  });
  let lines = draft.lines;
  if (patch.lines) {
    const byId = new Map(draft.lines.map((l) => [l.id, l]));
    lines = patch.lines
      .map((e) => {
        const was = byId.get(e.id);
        if (!was) return null;
        const title = e.title.replace(/\s+/g, " ").trim();
        const text = e.text.replace(/\s+/g, " ").trim();
        if (!text) return null;
        const changed = title !== was.title || text !== was.text;
        return changed ? { ...was, title, text, edited: true } : was;
      })
      .filter((l): l is WhatsNewDraftLine => l !== null);
  }
  const heading = patch.heading !== undefined ? patch.heading.replace(/\s+/g, " ").trim() || draft.heading : draft.heading;
  const markdown = patch.markdown !== undefined ? patch.markdown.trim() : patch.lines || patch.heading !== undefined ? sectionMarkdown(heading, lines) : draft.markdown;
  return { pulls, lines, heading, markdown };
}

/** Change a draft: ticks, kinds, lines, heading or the section's Markdown. */
export async function patchDraft(ctx: TenantContext, connectionId: string, draftId: string, raw: unknown, deps: ApiDeps = {}): Promise<ApiResult> {
  const refused = await notThisBrand(ctx, deps);
  if (refused) return refused;
  const parsed = PatchSchema.safeParse(raw);
  if (!parsed.success) return err(400, "invalid_input");
  const draft = await getDraft(ctx, connectionId, draftId, deps);
  if (!draft) return err(404, "not_found");
  const r = await updateDraft(ctx, connectionId, draftId, applyPatch(draft, parsed.data), ctx.userId ?? "member", deps);
  return r.ok ? { status: 200, body: { draft: r.value } } : err(r.status, r.error);
}

export async function approve(ctx: TenantContext, connectionId: string, draftId: string, deps: ApiDeps = {}): Promise<ApiResult> {
  const refused = await notThisBrand(ctx, deps);
  if (refused) return refused;
  const r = await approveDraft(ctx, connectionId, draftId, ctx.userId ?? "member", deps);
  return r.ok ? { status: 200, body: { draft: r.value } } : err(r.status, r.error);
}

export async function decline(ctx: TenantContext, connectionId: string, draftId: string, deps: ApiDeps = {}): Promise<ApiResult> {
  const refused = await notThisBrand(ctx, deps);
  if (refused) return refused;
  const r = await declineDraft(ctx, connectionId, draftId, ctx.userId ?? "member", deps);
  return r.ok ? { status: 200, body: { draft: r.value } } : err(r.status, r.error);
}

const AddSchema = z.object({ workspaceId: z.string().min(1).max(100), planId: z.string().min(1).max(100) }).strict();

/**
 * Put an approved section into a newsletter's hub, word for word (insertSection): refused while the
 * article autopilot holds the plan, for a plan that isn't a newsletter, ready and unscheduled, and
 * when the body would pass the hub's limit. The hub keeps what made it.
 */
export async function addToNewsletter(ctx: TenantContext, connectionId: string, draftId: string, raw: unknown, deps: ApiDeps = {}): Promise<ApiResult> {
  const refused = await notThisBrand(ctx, deps);
  if (refused) return refused;
  const parsed = AddSchema.safeParse(raw);
  if (!parsed.success) return err(400, "invalid_input");
  const draft = await getDraft(ctx, connectionId, draftId, deps);
  if (!draft) return err(404, "not_found");
  if (draft.status !== "approved" || !draft.markdown.trim()) return err(409, "not_approved");
  const { workspaceId, planId } = parsed.data;
  const ws = await forTenant(ctx, deps.db).workspaces.getById(workspaceId);
  if (!ws || ws.archivedAt) return err(404, "newsletter_not_found");
  const plan = await getContentPlan(ctx, workspaceId, planId, deps.db);
  if (!plan || plan.status === "archived") return err(404, "newsletter_not_found");
  if (plan.topology.hubChannel !== "newsletter") return err(409, "not_a_newsletter");
  if (plan.autopilot?.state === "working") return err(409, "autopilot_working");
  const hub = plan.graph.nodes.find((n) => n.type === "hub");
  if (!hub || !hub.body.trim()) return err(409, "newsletter_not_ready");
  if (hub.scheduledAt || plan.status === "scheduled") return err(409, "newsletter_scheduled");
  const body = insertSection(hub.body, draft.markdown);
  if (body.length > CONTENT_PLAN_LIMITS.MAX_BODY_CHARS) return err(409, "too_long");
  const updated = await updateContentPlanNode(ctx, workspaceId, planId, hub.id, { body, made: hub.made ?? { unstamped: "person_wrote" } }, deps.db);
  if (!updated) return err(404, "newsletter_not_found");
  return { status: 200, body: { added: true, workspaceId, planId, nodeId: hub.id } };
}
