import { getWorkLogRow, getWorkTask, retroRowId } from "@/lib/tenant";
import { readRetroLane } from "@/lib/tenant/loopLane";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { isLoopsRetroOn } from "@/lib/loops/flags";
import { retroCardOf, roundForAction } from "@/lib/loops/retro/pick";
import type { RetroEntry, RetroOutcome } from "@/lib/loops/retro/types";
import { addWeeks, checkLineWords, followWhat, RETRO_COPY, RETRO_STEP_WORDS, weekOf, weeksBetween } from "@/lib/loops/retro/words";
import type { AgentActionId, DeclineWhy } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { dayIn } from "./schedule";
import { brandIn, nowOf, seesTask, type WorkDeps, type WorkScope } from "./scope";
import { retroSuggestionOf } from "./suggestion";
import type { WorkLogRow, WorkTask } from "./types";

/**
 * The weekly retro as Work shows it (LOOPS_RETRO_ENABLED, learning loops step 6), for the people
 * LOOPS_OPERATOR_EMAILS names only. Server only; every read is through src/lib/tenant.
 *
 * - The Log: a retro row shows only to an operator, as a person, with the switch on (seesRetroRow,
 *   which the Log's own filter and Work's evidence check both use); off, stored entries stay and
 *   nobody sees them, operators included. The shown day's entry is read by its id, whole, since
 *   the Log's year long reads leave its body out.
 * - A task added from a retro card: an operator's task page reads the home organisation's newest
 *   two entries by id and says the retro's reading of it; anyone else's page reads no entry and
 *   says only that the people who run the copy see the count. A follow up Work reads itself (a
 *   Worse read's, or a task held off) has no retro count, so it gets no line from the retro at all.
 */

/** Whether this person sees the weekly retro: an operator, as a person (never a coding agent's key), with the switch on. */
export function seesRetro(scope: Pick<WorkScope, "operator" | "actor">): boolean {
  return isLoopsRetroOn() && scope.operator && scope.actor.kind === "person";
}

/** Whether a Log row shows to this person: every row but a retro entry, which only seesRetro shows. */
export function seesRetroRow(scope: Pick<WorkScope, "operator" | "actor">, row: Pick<WorkLogRow, "kind">): boolean {
  return row.kind !== "retro" || seesRetro(scope);
}

/** What became of a card the entry suggested, read live where the person is; absent when it isn't there. */
export interface RetroCardState {
  outcome: RetroOutcome;
  why?: DeclineWhy;
  /** The task it became, once added. */
  taskId?: string;
  /** That task's ref, when the person sees it. */
  ref?: number;
}

/** The weekly retro's entry on a day of the Log, for an operator. */
export interface RetroLogView {
  /** The row's id, and when it was written. */
  id: string;
  at: string;
  entry: RetroEntry;
  /**
   * Each suggested card's state now, by its action id, read in the session brand: a card waits in
   * the home brand's Review, so from another brand its state isn't read and it is left out.
   */
  cards: Record<string, RetroCardState>;
  /** The regions the organisation's brands are kept in, for the Read line's "Acme's Work (2 regions)". */
  regions: number;
  /** No entry was written for the week before: the first weekly retro in this organisation. */
  first: boolean;
  /**
   * The newest card of the last 4 weeks someone added with a new title: what the retro wrote and
   * the title it has now, read live (the entry keeps neither). Null when there is none to read.
   */
  edit: { before: string; after: string } | null;
}

/** The weeks How the team took them covers. */
const TOOK_WEEKS = 4;

/** The newest card of the last 4 weeks added with a new title, as the retro wrote it and as the task has it now. */
async function newestEdit(scope: WorkScope, entry: RetroEntry, deps: WorkDeps): Promise<RetroLogView["edit"]> {
  const o = entry.outcomes.find((x) => x.outcome === "edited" && x.taskId && (x.edited ?? []).includes("title") && x.week < entry.week && weeksBetween(x.week, entry.week) <= TOOK_WEEKS);
  if (!o?.taskId) return null;
  const a = await getAgentAction(scope.ctx, o.agentActionId as AgentActionId, { db: deps.regionDb?.(scope.ctx.region) });
  const before = a ? retroSuggestionOf(a)?.task.title : undefined;
  const t = await getWorkTask(scope.organisationId, o.taskId, scope.ctx.region, deps);
  return before && t && seesTask(scope, t) && t.title !== before ? { before, after: t.title } : null;
}

/**
 * One retro entry of the person's organisation, by its row id: read whole, in its region (one read),
 * with each suggested card's state read live (and the task it became, by id), whether the week
 * before had an entry (one read by id), and the newest title someone changed before adding a card
 * (two reads). Null when there is no retro entry by that id. Throws when the row can't be read.
 *
 * It checks nobody: its two callers do. The Log (retroLogView, below) shows it to an operator, as
 * a person, with the switch on; Vizzy's get_retro (src/lib/work/retroAgent.ts) reads it for an
 * operator in the brand the retro writes into, and gives it on with no count across brands. A scan
 * in retroAgent.test.ts holds the readers to these two.
 */
export async function readRetroEntry(scope: WorkScope, id: string, region: Region, deps: WorkDeps = {}): Promise<RetroLogView | null> {
  const row = await getWorkLogRow(scope.organisationId, id, region, deps);
  if (!row || row.kind !== "retro" || !row.retro) return null;
  const now = nowOf(deps);
  const cards: Record<string, RetroCardState> = {};
  for (const s of row.retro.suggested) {
    try {
      const a = await getAgentAction(scope.ctx, s.agentActionId as AgentActionId, { db: deps.regionDb?.(scope.ctx.region) });
      const c = a ? retroCardOf(a, now) : null;
      if (!c) continue;
      const t = c.taskId ? await getWorkTask(scope.organisationId, c.taskId, scope.ctx.region, deps).catch(() => null) : null;
      cards[s.agentActionId] = { outcome: c.outcome, ...(c.why ? { why: c.why } : {}), ...(c.taskId ? { taskId: c.taskId } : {}), ...(t && seesTask(scope, t) ? { ref: t.ref } : {}) };
    } catch {
      // A card that can't be read shows its title only.
    }
  }
  const before = await getWorkLogRow(scope.organisationId, retroRowId(scope.organisationId, addWeeks(row.retro.week, -1)), region, deps).catch(() => null);
  const edit = await newestEdit(scope, row.retro, deps).catch(() => null);
  return { id: row.id, at: row.at, entry: row.retro, cards, regions: new Set(scope.brands.map((b) => b.region)).size, first: !before, edit };
}

/**
 * The retro entry written on the shown day, for an operator: the newest retro row among the day's
 * rows (lean, so with no body), read again by its id through readRetroEntry. Null for anyone else,
 * on a day with none, or when the row can't be read.
 */
export async function retroLogView(scope: WorkScope, rows: readonly WorkLogRow[], shown: string, deps: WorkDeps = {}): Promise<RetroLogView | null> {
  if (!seesRetro(scope)) return null;
  const tz = scope.session.timeZone;
  const lean = rows.filter((r) => r.kind === "retro" && dayIn(r.at, tz) === shown).sort((a, b) => b.at.localeCompare(a.at))[0];
  if (!lean) return null;
  try {
    return await readRetroEntry(scope, lean.id, lean.region, deps);
  } catch {
    return null;
  }
}

/** The card kinds whose follow up the retro gives no reading of its own for: Work counts a Worse read's follow up, and a task held off is Done is the win. */
const WORK_READS = ["read_worse", "held_off"] as const;

/** Follow ups the retro gives no reading of its own for, by key. */
const workReadsIt = (key: string): boolean => WORK_READS.some((k) => key.startsWith(`${k}:`));

/** Whether a task was added from one of the weekly retro's cards. */
export const fromRetroCard = (t: Pick<WorkTask, "origin">): boolean => t.origin.kind === "suggestion" && t.origin.agent === "retro";

/**
 * Whether a task came from a card whose follow up Work reads itself, decided from the task alone
 * with no read: the card's id is a round of `read_worse:<original>` or `held_off:<original>` in the
 * brand the task was added from (where the card waited), for an original the task's evidence names.
 */
function fromWorkReadCard(t: Pick<WorkTask, "origin" | "addedFrom">): boolean {
  const o = t.origin;
  if (o.kind !== "suggestion" || o.agent !== "retro") return false;
  const id = o.agentActionId as AgentActionId;
  return o.evidence.some((e) => e.kind === "work_task" && WORK_READS.some((k) => roundForAction(t.addedFrom, `${k}:${e.ref}`, id) !== null));
}

/**
 * The retro's reading of a task it led to, beside Work's own check line (decision 9 of the plan):
 * - null for a follow up Work reads itself (a Worse read's, or a task held off), for everyone: Work's
 *   line says it all, and the retro keeps no count of it to speak of;
 * - for an operator, from the newest of the home organisation's last two entries, read by id in the
 *   home brand's region, that follows this task up: the retro's count or its reading, floored, or
 *   null when no entry follows it;
 * - for anyone else, the line that says only the people who run the copy see the count, with no read;
 * - null for a task that didn't come from a retro card, or with the switch off.
 */
export async function retroCheckLine(scope: WorkScope, task: Pick<WorkTask, "id" | "origin" | "region" | "addedFrom">, deps: WorkDeps = {}): Promise<string | null> {
  if (!isLoopsRetroOn() || !fromRetroCard(task) || fromWorkReadCard(task)) return null;
  if (!seesRetro(scope)) return RETRO_COPY.checkLineOthers;
  try {
    const home = (await readRetroLane(deps.controlDb)).home;
    if (!home || home.organisationId !== scope.organisationId) return null;
    const region = brandIn(scope, home.brandId)?.region ?? task.region;
    const last = addWeeks(weekOf(nowOf(deps).toISOString()), -1);
    for (const week of [last, addWeeks(last, -1)]) {
      const row = await getWorkLogRow(scope.organisationId, retroRowId(scope.organisationId, week), region, deps);
      const fu = row?.kind === "retro" ? row.retro?.followUps.find((f) => f.taskId === task.id) : undefined;
      // A follow up of a Worse read is Work's own check, and a task held off has none: Work's line says it all.
      if (fu) return workReadsIt(fu.key) ? null : checkLineWords(fu, followWhat(fu.key, (s) => RETRO_STEP_WORDS[s] ?? s));
    }
    return null;
  } catch {
    return null;
  }
}
