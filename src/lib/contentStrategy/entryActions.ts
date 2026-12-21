import { listLearned } from "@/lib/autopilot/learned";
import { AUTOPILOT_RUNNING, autopilotHolds } from "@/lib/autopilot/planLock";
import { isBlogRefreshEnabled } from "@/lib/brandMap/flags";
import { refreshHref } from "@/lib/content/blog/freshnessHref";
import { mayStartReview } from "@/lib/content/blog/refreshGate";
import { readReview, startReview } from "@/lib/content/blog/refreshReview";
import { readNextUp } from "@/lib/nextUp/pick";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { NextUpDoc } from "@/lib/types/autopilot";
import type { BrandMapPage } from "@/lib/types/brandMapPage";
import type { Tenant } from "@/lib/types/tenant";
import { COMBINED_REASON, type ContentPlan, type ContentSlot, type RoadmapEntry } from "@/lib/types/contentStrategy";
import { pageRows, titleOf } from "./nextUp";
import { questionsNow, type QuestionDeps, type QuestionNow } from "./questions";
import { combineId, isSlotSkipped } from "./roadmap";

/**
 * From plan to article (CONTENT_PLAN_ACTIONS_ENABLED): where each coming roadmap entry stands now,
 * and Start refresh. Nothing here is stored: the state is read from the brand map's questions and
 * article rows, the refresh review, the Learned list and Next up, the same records Next up's own
 * picks read, so acting in one place shows in both. Done for a combine, a skip on the Learned list
 * with its own reason, is written beside the plan's other skips (markCombined in ./adminApi).
 */

export { COMBINED_REASON };

/** An article written here, by its plan. */
export interface ArticleRef {
  planId: string;
  workspaceId: string;
}

/** One of a combine's live articles. */
export interface CombinePage {
  title: string;
  url: string | null;
  planId: string | null;
  workspaceId: string | null;
  liveAt: string | null;
}

/** Where a roadmap entry stands now, and so which button it shows. */
export type EntryNow =
  | { status: "to_write"; questionId: string }
  | { status: "writing"; article: ArticleRef | null }
  | { status: "live"; url: string | null }
  | { status: "due_refresh"; article: ArticleRef | null; url: string | null }
  | { status: "refresh_running" | "refresh_ready"; article: ArticleRef }
  | { status: "combine"; pages: CombinePage[] }
  | { status: "combined" }
  | { status: "skipped" }
  | { status: "gone" };

export interface EntryDeps extends QuestionDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** Skips on the Learned list hold a slot this long; a combine marked done holds it for good. */
const SKIP_DAYS = 30;

/** The question ids skipped lately, and the combines marked done, from the Learned list. */
export async function skipsNow(ctx: TenantContext, deps: EntryDeps = {}): Promise<{ skipped: Set<string>; combined: Set<string> }> {
  const since = (deps.now ?? (() => new Date()))().getTime() - SKIP_DAYS * 86_400_000;
  const rows = (await listLearned(ctx, { db: deps.db }).catch(() => [])).filter((e) => e.kind === "skipped_pick" && e.questionId);
  const combined = new Set(rows.filter((e) => e.reason === COMBINED_REASON).map((e) => e.questionId!));
  const skipped = new Set(rows.filter((e) => Date.parse(e.at) >= since || e.reason === COMBINED_REASON).map((e) => e.questionId!));
  return { skipped, combined };
}

export const refOf = (p: { planId: string | null; workspaceId: string | null } | null | undefined): ArticleRef | null =>
  p?.planId && p.workspaceId ? { planId: p.planId, workspaceId: p.workspaceId } : null;

/**
 * Each entry's state now, by slot id. Reads: the entries' questions in one go, their live article
 * rows, one refresh review per live article being refreshed, the Learned list and Next up.
 */
export async function entriesNow(
  ctx: TenantContext,
  plan: Pick<ContentPlan, "slots">,
  entries: readonly Pick<RoadmapEntry, "slotId" | "action">[],
  deps: EntryDeps = {},
): Promise<{ now: Map<string, EntryNow>; inNextUp: Set<string> }> {
  const slots = new Map(plan.slots.map((s) => [s.id, s] as const));
  const mine = entries.flatMap((e) => (slots.has(e.slotId) ? [{ entry: e, slot: slots.get(e.slotId)! }] : []));
  const [questions, pages, skips, nextUp] = await Promise.all([
    questionsNow(ctx, mine.filter((m) => m.entry.action === "write").flatMap((m) => m.slot.questionIds), deps, { pages: true }).catch(() => new Map<string, QuestionNow>()),
    pageRows(ctx, mine.filter((m) => m.entry.action !== "write").flatMap((m) => m.slot.coveredBy), deps),
    skipsNow(ctx, deps),
    readNextUp(ctx, deps).catch(() => null),
  ]);
  const now = new Map<string, EntryNow>();
  await Promise.all(
    mine.map(async ({ entry, slot }) => {
      const one = await oneNow(ctx, entry.action, slot, { questions, pages, skips }, deps);
      if (one) now.set(slot.id, one);
    }),
  );
  return { now, inNextUp: slotsInNextUp(nextUp) };
}

/** The slots Next up's current picks fill. Pure. */
export function slotsInNextUp(doc: Pick<NextUpDoc, "picks"> | null): Set<string> {
  return new Set((doc?.picks ?? []).flatMap((p) => (p.slot?.id ? [p.slot.id] : [])));
}

type Read = {
  questions: Map<string, QuestionNow>;
  pages: Map<string, BrandMapPage>;
  skips: { skipped: Set<string>; combined: Set<string> };
};

/**
 * One entry's state; null when its records weren't read (none of its questions or article rows came
 * back), so a moment's failed read shows no status rather than calling the entry gone.
 */
async function oneNow(ctx: TenantContext, action: RoadmapEntry["action"], slot: ContentSlot, read: Read, deps: EntryDeps): Promise<EntryNow | null> {
  const rows = slot.coveredBy.flatMap((id) => (read.pages.has(id) ? [read.pages.get(id)!] : []));
  if (action === "combine") {
    if (read.skips.combined.has(combineId(slot))) return { status: "combined" };
    if (isSlotSkipped(slot, read.skips.skipped)) return { status: "skipped" };
    if (!rows.length) return null;
    const live = rows.filter((p) => p.state === "live");
    if (live.length < 2) return live[0] ? { status: "live", url: live[0].url } : { status: "gone" };
    return { status: "combine", pages: live.slice(0, 4).map((p) => ({ title: titleOf(p), url: p.url, planId: p.planId, workspaceId: p.workspaceId, liveAt: p.liveAt })) };
  }
  if (isSlotSkipped(slot, read.skips.skipped)) return { status: "skipped" };
  if (action === "refresh") {
    if (!rows.length) return null;
    const page = rows.find((p) => p.state === "live");
    if (!page) return { status: "gone" };
    const article = refOf(page);
    if (article && isBlogRefreshEnabled()) {
      const review = await readReview(ctx, article.planId, { db: deps.db }).catch(() => null);
      if (review?.workspaceId === article.workspaceId && review.active) return { status: "refresh_running", article };
      if (review?.workspaceId === article.workspaceId && review.state === "ready") return { status: "refresh_ready", article };
    }
    return { status: "due_refresh", article, url: page.url };
  }
  // A write: live once any of its questions is answered, being written while one is planned or drafted.
  const qs = slot.questionIds.flatMap((id) => (read.questions.has(id) ? [read.questions.get(id)!] : []));
  if (!qs.length) return null;
  const answered = qs.find((q) => q.state === "answered");
  if (answered) return { status: "live", url: answered.page?.url ?? null };
  const along = qs.find((q) => q.state === "planned" || q.state === "drafted");
  if (along) return { status: "writing", article: refOf(along.page) };
  const open = qs.find((q) => q.state === "open");
  return open ? { status: "to_write", questionId: open.id } : { status: "gone" };
}

// ---- Starting things ----------------------------------------------------------------------------

export interface StartDeps {
  db?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  review?: typeof startReview;
}

export type StartResult = { ok: true; link: string; started: boolean } | { ok: false; status: number; error: string };

/**
 * A refresh review of an article written here, started by a person (or the one already running
 * handed back), and the link to it: the brand's grant and monthly cap first, then the article
 * (never one the autopilot is writing).
 */
export async function startRefreshFor(ctx: TenantContext, args: ArticleRef & { question?: { id: string; text: string } }, deps: StartDeps = {}): Promise<StartResult> {
  if (!isBlogRefreshEnabled()) return { ok: false, status: 503, error: "refresh_unavailable" };
  const may = await mayStartReview(ctx, { db: deps.db, ...(deps.loadTenant ? { loadTenant: deps.loadTenant } : {}) });
  if (!may.ok) return { ok: false, status: may.status, error: may.error };
  const plan = await getContentPlan(ctx, args.workspaceId, args.planId, deps.db);
  if (!plan) return { ok: false, status: 404, error: "article_gone" };
  if (autopilotHolds(plan)) return { ok: false, status: 409, error: AUTOPILOT_RUNNING.error };
  const started = await (deps.review ?? startReview)(ctx, { plan, by: "person", ...(args.question ? { question: args.question } : {}) }, { db: deps.db });
  if (!started.ok) return { ok: false, status: started.status, error: started.error };
  return { ok: true, link: refreshHref({ planId: plan.id, workspaceId: plan.workspaceId }), started: started.started };
}
