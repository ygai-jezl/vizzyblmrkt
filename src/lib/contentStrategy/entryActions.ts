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
import type { PassedOverReason, RepeatPair } from "@/lib/types/autopilot";
import { COMBINED_REASON, type ContentPlan, type ContentSlot, type RoadmapAction, type RoadmapEntry } from "@/lib/types/contentStrategy";
import { pageRows, titleOf } from "./nextUp";
import { questionsNow, type QuestionDeps, type QuestionNow } from "./questions";
import { combineId, isSlotSkipped, ownPages, ownQuestions, repeatingPages } from "./roadmap";
import { kindOf } from "./slots";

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

/**
 * A slot as it reads now, when that differs from the plan: a combine whose live articles don't
 * repeat each other is a refresh of the slot's own live articles (or, with nothing open, the page
 * kind its words give), so its why line and live list match the action it shows.
 */
export type SlotNow = Pick<ContentSlot, "kind" | "coveredBy">;

/** A slot with what it reads as now laid over it (see SlotNow), else the slot as planned. Pure. */
export function slotNow<S extends Pick<ContentSlot, "id" | "kind" | "coveredBy">>(slot: S, standing: { slots: ReadonlyMap<string, SlotNow> } | null | undefined): S {
  const now = standing?.slots.get(slot.id);
  return now ? { ...slot, ...now } : slot;
}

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
 * Each entry's state now, by slot id, and the action and slot an entry reads as when they differ
 * from the plan's (a combine whose live articles turn out not to repeat each other reads as a refresh).
 * Reads: the entries' questions in one go, their live article rows, one refresh review per live
 * article being refreshed, the Learned list and Next up.
 */
export async function entriesNow(
  ctx: TenantContext,
  plan: Pick<ContentPlan, "slots">,
  entries: readonly Pick<RoadmapEntry, "slotId" | "action">[],
  deps: EntryDeps = {},
): Promise<{ now: Map<string, EntryNow>; actions: Map<string, RoadmapAction>; slots: Map<string, SlotNow>; inNextUp: Set<string>; passedOver: Map<string, PassedOverReason> }> {
  const slots = new Map(plan.slots.map((s) => [s.id, s] as const));
  const mine = entries.flatMap((e) => (slots.has(e.slotId) ? [{ entry: e, slot: slots.get(e.slotId)! }] : []));
  const [questions, pages, skips, nextUp] = await Promise.all([
    questionsNow(ctx, mine.filter((m) => m.entry.action !== "refresh").flatMap((m) => m.slot.questionIds), deps, { pages: true }).catch(() => new Map<string, QuestionNow>()),
    pageRows(ctx, mine.filter((m) => m.entry.action !== "write").flatMap((m) => m.slot.coveredBy), deps),
    skipsNow(ctx, deps),
    readNextUp(ctx, deps).catch(() => null),
  ]);
  const now = new Map<string, EntryNow>();
  const actions = new Map<string, RoadmapAction>();
  const reads = new Map<string, SlotNow>();
  const read: Read = { questions, pages, skips, pairs: nextUp?.repeatsLive ?? [] };
  await Promise.all(
    mine.map(async ({ entry, slot }) => {
      const one = await oneNow(ctx, entry.action, slot, read, deps);
      if (!one) return;
      now.set(slot.id, one.now);
      if (one.action !== entry.action) actions.set(slot.id, one.action);
      if (one.slot) reads.set(slot.id, one.slot);
    }),
  );
  return { now, actions, slots: reads, inNextUp: slotsInNextUp(nextUp), passedOver: new Map((nextUp?.passedOver ?? []).map((p) => [p.slotId, p.reason] as const)) };
}

/** The slots Next up's current picks fill. Pure. */
export function slotsInNextUp(doc: Pick<NextUpDoc, "picks"> | null): Set<string> {
  return new Set((doc?.picks ?? []).flatMap((p) => (p.slot?.id ? [p.slot.id] : [])));
}

type Read = {
  questions: Map<string, QuestionNow>;
  pages: Map<string, BrandMapPage>;
  skips: { skipped: Set<string>; combined: Set<string> };
  /** The live articles Next up's repeat check last found repeating, by meaning. */
  pairs: readonly RepeatPair[];
};

/**
 * One entry's state, and the action it reads as; null when its records weren't read (none of its
 * questions or article rows came back), so a moment's failed read shows no status rather than
 * calling the entry gone.
 */
async function oneNow(ctx: TenantContext, planned: RoadmapAction, slot: ContentSlot, read: Read, deps: EntryDeps): Promise<{ now: EntryNow; action: RoadmapAction; slot?: SlotNow } | null> {
  let reads: SlotNow | undefined;
  const as = (now: EntryNow, action: RoadmapAction = planned) => ({ now, action, ...(reads ? { slot: reads } : {}) });
  let rows = slot.coveredBy.flatMap((id) => (read.pages.has(id) ? [read.pages.get(id)!] : []));
  let action = planned;
  if (action === "combine") {
    if (read.skips.combined.has(combineId(slot))) return as({ status: "combined" });
    if (isSlotSkipped(slot, read.skips.skipped)) return as({ status: "skipped" });
    if (!rows.length) return null;
    const live = rows.filter((p) => p.state === "live");
    if (live.length < 2) return as(live[0] ? { status: "live", url: live[0].url } : { status: "gone" });
    // Only a repeat of the slot's own question: a plan made before this rule could hold a repeat
    // pair on a slot about another question.
    const here = ownQuestions(slot.questionIds, (id) => read.questions.get(id)?.text);
    const repeating = new Set(repeatingPages(live, read.pairs, here));
    if (repeating.size >= 2) {
      const pages = live.filter((p) => repeating.has(p.id)).slice(0, 4);
      return as({ status: "combine", pages: pages.map((p) => ({ title: titleOf(p), url: p.url, planId: p.planId, workspaceId: p.workspaceId, liveAt: p.liveAt })) });
    }
    // A plan made before the combine rule: its live articles answer different questions of the
    // slot, so the slot is covered. An open question left is added to the slot's own live article,
    // as a refresh does; with none, there is nothing to do.
    rows = ownPages(rows, here, read.pairs);
    const own = ownPages(live, here, read.pairs);
    const qs = slot.questionIds.flatMap((id) => (read.questions.has(id) ? [read.questions.get(id)!] : []));
    const coveredBy = own.map((p) => p.id);
    if (!qs.some((q) => q.state === "open")) {
      const texts = qs.length ? qs.map((q) => q.text) : [slot.title];
      reads = { kind: kindOf({ texts, intents: qs.map((q) => q.intent), live: own.length, repeat: false, due: false, open: 0 }), coveredBy };
      return as({ status: "live", url: own[0]!.url }, "refresh");
    }
    reads = { kind: "refresh", coveredBy };
    action = "refresh";
  }
  if (isSlotSkipped(slot, read.skips.skipped)) return as({ status: "skipped" }, action);
  if (action === "refresh") {
    if (!rows.length) return null;
    const page = rows.find((p) => p.state === "live");
    if (!page) return as({ status: "gone" }, action);
    const article = refOf(page);
    if (article && isBlogRefreshEnabled()) {
      const review = await readReview(ctx, article.planId, { db: deps.db }).catch(() => null);
      if (review?.workspaceId === article.workspaceId && review.active) return as({ status: "refresh_running", article }, action);
      if (review?.workspaceId === article.workspaceId && review.state === "ready") return as({ status: "refresh_ready", article }, action);
    }
    return as({ status: "due_refresh", article, url: page.url }, action);
  }
  // A write: live once any of its questions is answered, being written while one is planned or drafted.
  const qs = slot.questionIds.flatMap((id) => (read.questions.has(id) ? [read.questions.get(id)!] : []));
  if (!qs.length) return null;
  const answered = qs.find((q) => q.state === "answered");
  if (answered) return as({ status: "live", url: answered.page?.url ?? null });
  const along = qs.find((q) => q.state === "planned" || q.state === "drafted");
  if (along) return as({ status: "writing", article: refOf(along.page) });
  const open = qs.find((q) => q.state === "open");
  return as(open ? { status: "to_write", questionId: open.id } : { status: "gone" });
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
