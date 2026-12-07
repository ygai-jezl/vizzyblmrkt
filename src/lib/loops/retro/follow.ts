import type { MeasureKind, WorkRead, WorkStatus } from "@/lib/work/types";
import { LOOP_RULES } from "../registry";
import { compare, lookAt, type Call, type Tally } from "../verdict";
import { cellCount, numberFromCells } from "./pick";
import { RetroFollowUpSchema, RETRO_LIMITS, type RetroCall, type RetroCardSignal, type RetroCell, type RetroFollowUp, type RetroValue } from "./types";
import { addWeeks, fitLine, FOLLOW_WORDS, followHead, followWhat, RETRO_STEP_WORDS, valueWords, weekMonday, weekOf, weeksBetween } from "./words";

/**
 * How the weekly retro follows up each task it led to (learning loops step 6, decision 14 of the
 * plan), pure: every reading counts from Work's own lookStart (src/lib/work/schedule.ts), the later
 * of Done and On for users with the delivery line on, which the caller works out exactly as Work's
 * own check does and passes in. The retro has no rule of its own for it, so the entry and Work's
 * check agree.
 *
 * - A reading uses only closed ISO weeks that start on or after that date, for LOOP_RULES.followWeeks
 *   weeks; then the task is no longer followed.
 * - While the task's own pull request is below On for users and Work's check isn't due, its line
 *   says it isn't on for users yet and gives no reading.
 * - Counts across brands (a stall, failing learning, lost stamps, a lane behind) compare the raw
 *   counts in memory: the cells the card began at, read again, against the same cells in the newest
 *   closed week. Only the reading, the floored values and the words are kept: a count under 10
 *   organisations is kept as "fewer_than_10".
 * - The one exception, a checks_failing task, counts merges from when its own pull request merged
 *   (else Done): a process change acts on merges from when it lands. Its process check is the
 *   verdict's compare on the share of merges whose named check failed, the 4 weeks before against
 *   the weeks since, read only at the verdict's looks with LOOP_RULES.processBand, and guarded by
 *   reverts plus fix merges per merge, as the verdict guards a check.
 * - A follow up of a Worse read is counted by Work, as the original was; a task held off is Done is
 *   the win, followed by whether the original went on for users or was dropped.
 */

/** One week's repo counts from an entry: merges into the branch, those the check failed on, fix merges and reverts. */
export interface RepoWeekCounts {
  week: string;
  merged: number;
  failed: number;
  fixes: number;
  reverts: number;
}

export interface FollowInput {
  /** The card the task was added from: its key, signal and the week it was suggested. */
  card: { key: string; signal: RetroCardSignal; week: string };
  /** The task, with its title only when it is in the home brand's region. */
  task: { id: string; ref: number; title: string | null; status: WorkStatus; closedAt: string | null };
  /** The kind of win kept on the task. */
  measureKind: MeasureKind | null;
  /** lookStart(task, { delivery: isWorkDeliveryEnabled() }): null while the task is open. */
  lookStart: string | null;
  /** When the delivery line saw it go on for users, for the words. */
  onForUsersAt: string | null;
  /** Its own repo pull request is below On for users and Work's check isn't due: no reading yet. */
  waitingForUsers: boolean;
  /** Work's check on the task: when it is due and the newest read of its measure. */
  work: { due: string | null; read: WorkRead | null };
  /** The closed week this run is for. */
  week: string;
  /** For a count across brands: the cells the card began at (from its fleet_cell refs) and the rows read, both weeks. */
  fleet?: { cells: readonly RetroCell[]; rows: ReadonlyMap<string, unknown> };
  /** For a count across brands, when they weren't read this week: off on this copy, or the read failed. No reading then. */
  fleetUnread?: "off" | "failed";
  /** For a task held off: the task it followed, by ref, and what became of it. */
  original?: { ref: number; state: "on" | "dropped" | "held" };
  /** For checks_failing: the check, the task's own pull request and when it merged, and the weeks' repo counts. */
  repo?: { name: string; pr: number | null; mergedAt: string | null; weeks: readonly RepoWeekCounts[] };
}

const day = (at: string): string => at.slice(0, 10);

/** The cells the card began at, in another week's rows: the same counters, the newest closed week. */
export function cellsAt(cells: readonly RetroCell[], week: string): RetroCell[] {
  return cells.map((c) => ({ id: c.id.replace(/:\d{4}-W\d{2}$/, `:${week}`), cell: c.cell }));
}

/** Whether a kind's number is a share (coverage, brands visited) rather than a count of organisations. */
const isShare = (kind: RetroCardSignal) => kind === "stamps_lost" || kind === "lane_behind";

/** The organisations behind a share's cells, so a share keeps the floor of 10 too. */
function shareOrgs(kind: RetroCardSignal, cells: readonly RetroCell[], rows: ReadonlyMap<string, unknown>): number {
  const first = cells[0];
  if (!first) return 0;
  return cellCount(rows, { id: first.id, cell: kind === "stamps_lost" ? "cov.orgs" : "orgs" });
}

/** A raw number as a follow up keeps it: a count from 10 organisations, a share from 10, else floored. */
function keep(kind: RetroCardSignal, raw: number, orgs: number): RetroValue | null {
  if (isShare(kind)) return orgs >= LOOP_RULES.cellOrgs ? { share: Math.round(raw * 10_000) / 10_000 } : null;
  return raw >= LOOP_RULES.cellOrgs ? { n: raw } : "fewer_than_10";
}

/** Lower is better for every number the retro follows: a share moves only past the process band. */
function callOf(kind: RetroCardSignal, was: number, now: number): Exclude<RetroCall, "too_few" | "not_on_yet" | "not_read"> {
  const band = isShare(kind) ? LOOP_RULES.processBand : 0;
  if (now < was - band) return "better";
  if (now > was + band) return "worse";
  return "same";
}

/** A tally scaled to a look's size, so both sides hold exactly that look's merges, as compare needs. */
const atLook = (t: Tally, look: number): Tally => ({ hits: Math.min(look, Math.round((t.hits * look) / t.n)), n: look });

/**
 * The process check on a checks_failing task: merges with the check failing, the 4 weeks before
 * `from`'s week against the closed weeks since (starting on or after `from`), read through the
 * verdict's compare at the largest look both sides reach, lower being better, and guarded by
 * reverts plus fix merges per merge. Too few below the first look.
 */
export function processCheck(weeks: readonly RepoWeekCounts[], from: string, now: string): { before: Tally; after: Tally; call: Call } {
  const fromWeek = weekOf(from);
  const startsAfter = weekMonday(fromWeek) >= day(from) ? fromWeek : addWeeks(fromWeek, 1);
  const beforeWeeks = new Set([1, 2, 3, 4].map((n) => addWeeks(fromWeek, -n)));
  const sum = (ws: readonly RepoWeekCounts[], pick: (w: RepoWeekCounts) => number) => ws.reduce((n, w) => n + Math.max(0, pick(w)), 0);
  const before = weeks.filter((w) => beforeWeeks.has(w.week));
  const after = weeks.filter((w) => w.week >= startsAfter && w.week <= now);
  const tally = (ws: readonly RepoWeekCounts[], pick: (w: RepoWeekCounts) => number): Tally => {
    const n = sum(ws, (w) => w.merged);
    return { hits: Math.min(n, sum(ws, pick)), n };
  };
  const b = tally(before, (w) => w.failed);
  const a = tally(after, (w) => w.failed);
  const look = lookAt(b.n, a.n);
  if (look === null) return { before: b, after: a, call: "too_few" };
  const check = compare(atLook(b, look), atLook(a, look), "lower", LOOP_RULES.processBand);
  const gb = tally(before, (w) => w.fixes + w.reverts);
  const ga = tally(after, (w) => w.fixes + w.reverts);
  const gLook = lookAt(gb.n, ga.n);
  const guard = gLook === null ? null : compare(atLook(gb, gLook), atLook(ga, gLook), "lower", LOOP_RULES.processBand);
  if (guard?.call === "worse") return { before: b, after: a, call: "worse" };
  if (check.call === "better" && guard && guard.call === "too_few" && guard.movedWrongWay) return { before: b, after: a, call: "too_few" };
  return { before: b, after: a, call: check.call };
}

const READ_CALL: Record<WorkRead, RetroCall> = { better: "better", same: "same", worse: "worse", too_soon: "too_few" };

/**
 * A task's follow up this week, or null when there is none: the task is open (nothing to read yet),
 * dropped, or past LOOP_RULES.followWeeks weeks from where its reading counts.
 */
export function followUp(i: FollowInput): RetroFollowUp | null {
  if (!i.task.closedAt || i.task.status === "dropped") return null;
  const kind = i.card.signal;
  const mergedFrom = kind === "checks_failing" && i.repo?.mergedAt ? i.repo.mergedAt : null;
  const fromAt = mergedFrom ?? i.lookStart ?? i.task.closedAt;
  const from = day(fromAt);
  if (weeksBetween(weekOf(from), i.week) > LOOP_RULES.followWeeks) return null;
  const head = followHead({
    ref: i.task.ref,
    title: i.task.title,
    suggestedWeek: i.card.week,
    done: kind === "checks_failing" && mergedFrom ? null : day(i.task.closedAt),
    merged: mergedFrom ? day(mergedFrom) : null,
    // A process check counts from its merge, so On for users isn't where it reads from.
    onForUsers:
      kind !== "checks_failing" && i.onForUsersAt && i.lookStart && day(i.lookStart) === day(i.onForUsersAt) && day(i.onForUsersAt) !== day(i.task.closedAt) ? day(i.onForUsersAt) : null,
  });
  const base = { taskId: i.task.id, ref: i.task.ref, key: i.card.key, from };
  const make = (fu: Omit<RetroFollowUp, "taskId" | "ref" | "key" | "from" | "words">, reading: string): RetroFollowUp | null => {
    const parsed = RetroFollowUpSchema.safeParse({ ...base, ...fu, words: fitLine(`${head}: ${reading}`, RETRO_LIMITS.words) });
    return parsed.success ? parsed.data : null;
  };

  if (i.waitingForUsers && kind !== "checks_failing") return make({ was: null, now: null, call: "not_on_yet" }, FOLLOW_WORDS.notOnYet);

  if (kind === "checks_failing") {
    if (!i.repo) return make({ was: null, now: null, call: "too_few" }, FOLLOW_WORDS.noWeekYet);
    const p = processCheck(i.repo.weeks, fromAt, i.week);
    const share = (t: Tally): RetroValue | null => (t.n > 0 ? { share: Math.round((t.hits / t.n) * 10_000) / 10_000 } : null);
    return make(
      { was: share(p.before), now: share(p.after), call: p.call, repo: { name: i.repo.name, pr: mergedFrom ? i.repo.pr : null, before: p.before, after: p.after } },
      FOLLOW_WORDS.process(i.repo.name, p.before, p.after, p.call),
    );
  }

  if (i.measureKind === "done" && kind !== "held_off") return make({ was: null, now: null }, FOLLOW_WORDS.doneWin);

  if (kind === "held_off") {
    if (!i.original) return make({ was: null, now: null }, FOLLOW_WORDS.doneWin);
    return make({ was: null, now: null }, FOLLOW_WORDS.heldOff(i.original.ref, i.original.state));
  }

  if (kind === "read_worse") {
    const read = i.work.read;
    return make({ was: null, now: null, ...(read ? { call: READ_CALL[read] } : {}) }, FOLLOW_WORDS.workReads(read, read ? null : i.work.due ? day(i.work.due) : null));
  }

  // A count across brands not read this week: no reading, and the words say why.
  if (i.fleetUnread) return make({ was: null, now: null, call: "not_read" }, FOLLOW_WORDS.fleetUnread(i.fleetUnread));
  // A count across brands: no reading until a week has closed that starts on or after `from`.
  if (!i.fleet || weekMonday(i.week) < from) return make({ was: null, now: null, call: "too_few" }, FOLLOW_WORDS.noWeekYet);
  const then = i.fleet.cells;
  const nowCells = cellsAt(then, i.week);
  const wasRaw = numberFromCells(kind, then.map((c) => cellCount(i.fleet!.rows, c)));
  const nowRaw = numberFromCells(kind, nowCells.map((c) => cellCount(i.fleet!.rows, c)));
  const was = keep(kind, wasRaw, shareOrgs(kind, then, i.fleet.rows));
  const now = keep(kind, nowRaw, shareOrgs(kind, nowCells, i.fleet.rows));
  const call = callOf(kind, wasRaw, nowRaw);
  const what = followWhat(i.card.key, (s) => RETRO_STEP_WORDS[s] ?? s);
  const shown = was !== null && now !== null && was !== "fewer_than_10" && now !== "fewer_than_10";
  const reading = shown ? FOLLOW_WORDS.counted(what, valueWords(was), valueWords(now), isShare(kind)) : FOLLOW_WORDS.floored(what, call, was === "fewer_than_10" && now === "fewer_than_10", isShare(kind));
  return make({ was, now, call }, reading);
}

/** The entry's follow ups: the RETRO_LIMITS.followUps due soonest (by Work's check, then ref), and how many more. */
export function followUps(items: ReadonlyArray<{ fu: RetroFollowUp | null; due: string | null }>): { followUps: RetroFollowUp[]; more: number } {
  const all = items.filter((x): x is { fu: RetroFollowUp; due: string | null } => x.fu !== null).sort((a, b) => (a.due ?? "~").localeCompare(b.due ?? "~") || a.fu.ref - b.fu.ref);
  return { followUps: all.slice(0, RETRO_LIMITS.followUps).map((x) => x.fu), more: Math.max(0, all.length - RETRO_LIMITS.followUps) };
}
