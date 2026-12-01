import type { TenantContext } from "@/lib/tenant/types";
import { actionsMadeBetween, draftsMadeBetween, standingOf, type DayDraft, type DraftStanding } from "@/lib/agentRecord/dayDrafts";
import type { EventActor } from "@/lib/ontology/events";
import { REVIEW_IDS, reviewRowHref } from "@/lib/review/ids";
import type { AgentAction, AgentName } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { dayIn } from "./schedule";
import { logDraftHref } from "./screenWords";
import { mapLimit, nowOf, type WorkBrand, type WorkDeps, type WorkScope } from "./scope";
import { seesSuggestion, suggestionOf, WORK_SUGGEST_ACTION } from "./suggestion";
import { taskBecame, wasAdded, type TaskBecame } from "./suggestions";
import type { WorkTask } from "./types";

/**
 * Drafts from Vizzy on Work's Log (ADR-0026 decision 10, ADR-0031): what Vizzy, research and the
 * autopilot drafted on the shown day for each brand shown, and what became of each as it stands
 * now. It is a view over the same records Review reads (agent_actions, by the same ids and state),
 * never a copy: nothing is stored, and deciding a draft anywhere shows here on the next read.
 *
 * - The agent record's lines (src/lib/agentRecord/dayDrafts.ts) and, while Vizzy's Work tools are
 *   on, Work's own task suggestions, read in the same three states and filtered as Review shows
 *   them (seesSuggestion). Each brand is read in its own region; a brand whose read fails adds its
 *   region to the Log's regions note.
 * - Styles and notes for admins only: owners, and admins of the session brand.
 * - While a draft waits, its row opens its row on Review, or the draft's own page when Review
 *   doesn't list it (Vizzy's changes to a live journey, a refill of a plan with a piece approved);
 *   once kept, the draft's own page; a task suggestion that was added opens the task it became, read live by the id the suggestion
 *   targets, so a renamed task shows its new title and a deleted one says so. Pages of another brand
 *   open only from that brand, so their rows name the brand and open nothing.
 */

/** A row of Drafts from Vizzy. */
export interface LogDraft extends DraftStanding {
  /** The record's or the suggestion's id (aa_…): its row on the Log is logDraftAnchor(id). */
  id: string;
  brandId: string;
  /** The record's line ("lifecycle_journey", "brand_map_research"), or work_task for a task Vizzy suggested for Work. */
  kind: string;
  agent: AgentName;
  /** The brand's own name for the draft (a task suggestion's title), while it keeps one. */
  label: string | null;
  made: string;
  requestedBy: EventActor;
  /** Review's row for it while it waits: the join (src/lib/review/ids.ts). */
  reviewId: string | null;
  /** A task suggestion that was added: the task as it is now, or that it was deleted, or isn't one this person sees. */
  task: TaskBecame | null;
  /** Where the row opens: its row on Review while it waits (its own page when Review doesn't list it), its own page once kept, the task it became. */
  open: { to: "review" | "page" | "task"; href: string } | null;
  /** Saved again later: the day it is on now, the link to its row there, and what became of it. */
  later: (DraftStanding & { day: string; href: string }) | null;
}

export interface LogDrafts {
  /** Newest first. */
  drafts: LogDraft[];
  atLeast: boolean;
  /** Regions where a brand's drafts couldn't be read. */
  down: Region[];
}

/** The tasks the Log reads anyway, by id. */
type Known = Promise<ReadonlyMap<string, WorkTask>>;

/** The most added suggestions one brand's tasks are read for by id, after those the Log already read. */
const TASK_READS = 20;

const brandCtx = (scope: WorkScope, b: WorkBrand): TenantContext => (b.id === scope.ctx.tenantId ? scope.ctx : { tenantId: b.id, region: b.region, source: "system" });

/** What became of a record, and nothing else of it. */
const standingPart = (s: DraftStanding): DraftStanding => ({
  outcome: s.outcome,
  keptAs: s.keptAs,
  decidedBy: s.decidedBy,
  decidedAt: s.decidedAt,
  edited: s.edited,
  kept: s.kept,
  dismissed: s.dismissed,
  why: s.why,
});

/** A row from the agent record. */
function recordRow(d: DayDraft, b: WorkBrand, scope: WorkScope, tz: string): LogDraft {
  const own = b.id === scope.session.id;
  const open: LogDraft["open"] = !own
    ? null
    : d.outcome === "waiting" && d.reviewId
      ? { to: "review", href: reviewRowHref(d.reviewId) }
      : (d.outcome === "waiting" || d.outcome === "kept") && d.href
        ? { to: "page", href: d.href }
        : null;
  const laterDay = d.later ? dayIn(new Date(d.later.made), tz) : null;
  return {
    ...standingPart(d),
    id: d.id,
    brandId: b.id,
    kind: d.key,
    agent: d.agent,
    label: d.label,
    made: d.made,
    requestedBy: d.requestedBy,
    reviewId: d.reviewId,
    task: null,
    open,
    later: d.later && laterDay ? { ...standingPart(d.later), day: laterDay, href: logDraftHref(laterDay, d.later.id) } : null,
  };
}

/** A task Vizzy suggested for Work, with the task it became looked up by `taskOf`. */
function suggestionRow(a: AgentAction, title: string, b: WorkBrand, scope: WorkScope, nowIso: string, task: LogDraft["task"]): LogDraft {
  const standing = standingPart(standingOf(a, "added", nowIso));
  const own = b.id === scope.session.id;
  const reviewId = standing.outcome === "waiting" ? REVIEW_IDS.agentAction(a.id) : null;
  const open: LogDraft["open"] =
    own && reviewId ? { to: "review", href: reviewRowHref(reviewId) } : task && typeof task === "object" ? { to: "task", href: `/admin/work/${task.ref}` } : null;
  return { ...standing, id: a.id, brandId: b.id, kind: "work_task", agent: a.agent, label: title, made: a.createdAt, requestedBy: a.requestedBy, reviewId, task, open, later: null };
}

/** The task an added suggestion became, as it is now: from the tasks the Log read, else by id in the brand's region. */
async function tasksOf(scope: WorkScope, b: WorkBrand, ids: readonly string[], known: Known, deps: WorkDeps): Promise<Map<string, LogDraft["task"]>> {
  const out = new Map<string, LogDraft["task"]>();
  const missing: string[] = [];
  const read = await known.catch(() => new Map<string, WorkTask>());
  for (const id of ids) {
    const t = read.get(id);
    if (t) out.set(id, { ref: t.ref, title: t.title });
    else missing.push(id);
  }
  await mapLimit(missing.slice(0, TASK_READS), 5, async (id) => {
    try {
      out.set(id, await taskBecame(scope, id, b.region, deps));
    } catch {
      // Unread: the row names no task.
    }
  });
  return out;
}

const notCodingAgent = (a: AgentAction) => a.agent !== "coding_agent";

/**
 * One brand's drafts made in [from, to): the record's lines and, with `workVizzy`, Work's task
 * suggestions this person sees. Throws when the brand can't be read.
 */
async function brandDrafts(
  scope: WorkScope,
  b: WorkBrand,
  q: { from: string; to: string; admin: boolean; workVizzy: boolean; timeZone: string },
  known: Known,
  deps: WorkDeps,
): Promise<{ drafts: LogDraft[]; atLeast: boolean }> {
  const ctx = brandCtx(scope, b);
  const db = deps.regionDb?.(b.region);
  const nowMs = nowOf(deps).getTime();
  const [record, work] = await Promise.all([
    draftsMadeBetween(ctx, { from: q.from, to: q.to, admin: q.admin }, { db, nowMs }),
    // A coding agent's suggestion (K's Work slice, ADR-0034) isn't Vizzy's: it waits in Review's
    // From your coding agents, for its key's person and the owners, so it is neither listed nor
    // counted here. The read pages past them, so they never push Vizzy's out or turn on "at least".
    q.workVizzy ? actionsMadeBetween(ctx, WORK_SUGGEST_ACTION, q, db, notCodingAgent) : Promise.resolve({ rows: [] as AgentAction[], atLeast: false }),
  ]);
  const suggestions = work.rows.flatMap((a) => {
    const s = suggestionOf(a);
    return s && seesSuggestion(scope, s) ? [{ a, title: s.title }] : [];
  });
  const added = suggestions.filter(({ a }) => wasAdded(a)).map(({ a }) => a.target.id);
  const tasks = added.length ? await tasksOf(scope, b, added, known, deps) : new Map<string, LogDraft["task"]>();
  const nowIso = new Date(nowMs).toISOString();
  return {
    drafts: [
      ...record.drafts.map((d) => recordRow(d, b, scope, q.timeZone)),
      ...suggestions.map(({ a, title }) => suggestionRow(a, title, b, scope, nowIso, tasks.get(a.target.id) ?? null)),
    ],
    atLeast: record.atLeast || work.atLeast,
  };
}

/**
 * Drafts from Vizzy for the shown day, [from, to) on the session brand's wall clock: each brand
 * shown (the session brand in a brand view), five at a time, newest first. `known` is the tasks
 * the Log reads anyway, by id, awaited only once an added suggestion needs its task.
 */
export async function logDrafts(
  scope: WorkScope,
  q: { from: string; to: string; workVizzy: boolean },
  known: Known,
  deps: WorkDeps = {},
): Promise<LogDrafts> {
  // An organisation view isn't always an owner's: a member of a one brand organisation, or a brand
  // with no organisation record, gets it too, and then the role decides.
  const admin = scope.owner || scope.ctx.role === "admin";
  const brands = scope.view === "brand" ? [scope.session] : scope.brands;
  const down = new Set<Region>();
  const per = await mapLimit(brands, 5, async (b) => {
    try {
      return await brandDrafts(scope, b, { ...q, admin, timeZone: scope.session.timeZone }, known, deps);
    } catch (err) {
      console.warn(`[work] drafts for the Log unread in ${b.region}:`, err instanceof Error ? err.message.slice(0, 200) : "error");
      down.add(b.region);
      return { drafts: [] as LogDraft[], atLeast: false };
    }
  });
  const drafts = per.flatMap((p) => p.drafts).sort((x, y) => y.made.localeCompare(x.made) || y.id.localeCompare(x.id));
  return { drafts, atLeast: per.some((p) => p.atLeast), down: [...down] };
}
