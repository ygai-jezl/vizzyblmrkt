import { createHash } from "node:crypto";
import { appendWorkLog, appendWorkLogOnce, findWorkTaskByRef, listWorkLog, saveDraftedWorkLog } from "@/lib/tenant";
import { addDaysToKey, wallTimeToUtc } from "@/lib/lifecycle/sendWindow";
import type { Region } from "@/lib/types/tenant";
import { carryOverOn, deriveDay, LOG_LOOKBACK_DAYS, LOG_RAIL_DAYS, railDays, type InFlight, type LogDay } from "./day";
import type { CarryBody, LogEntryBody } from "./inputs";
import { draftRefusal, invalidInput, ok, refuse, type DraftedSave, type WorkResult } from "./result";
import { dayIn } from "./schedule";
import { planKeyOf } from "./screenWords";
import { brandIn, nowOf, seesTask, type WorkDeps, type WorkScope } from "./scope";
import { CARRIED_NOTE, CARRY_TOOL } from "./words";
import { dueChecks, entriesToday, loadTasks, writeOf, type RegionDown, type WorkTaskView } from "./service";
import { isDay, isOperatorCounted, withoutLoopLines, WORK_LIMITS, type EntryShip, type WorkLogRow, type WorkLogRowOf, type WorkStatus } from "./types";
import { placeForNew } from "./validate";
import { REGION_CONFIGS } from "@/lib/tenant";
import { isAgentRecordEnabled } from "@/lib/agentRecord/flags";
import { isWorkDeliveryEnabled, isWorkShipPathEnabled, isWorkVizzyEnabled } from "./flags";
import { logDrafts, type LogDraft } from "./logDrafts";
import { retroLogView, seesRetroRow, type RetroLogView } from "./retro";

/**
 * The Log (ADR-0020): the day's entries people type, what is still in flight, the tasks that
 * moved, the decisions made and, today, the checks due. Entries are stored; the rest of the day is
 * worked out from the rows when it is read (src/lib/work/day.ts). Days are the session brand's.
 * In the brand view only the brand's own rows show. While the agent record is on, the day also
 * lists what Vizzy, research and the autopilot drafted that day, read from the same records Review
 * reads (src/lib/work/logDrafts.ts, ADR-0031).
 */

/** The most rows one Log read takes in each region. */
const LOG_ROWS = 2000;

export interface LogDayView extends LogDay {
  today: boolean;
  timeZone: string;
  /** The tasks the day's rows name, by id: ref, title and status, for the ones the person sees. */
  tasks: Record<string, { ref: number; title: string; status: WorkStatus; brandId: string | null }>;
  /** The title of each plan the day's decisions approve, by planKeyOf(url, version, planId), from its task's plan link. */
  planTitles: Record<string, string>;
  /** Today only: the checks due now. */
  checks: WorkTaskView[];
  regionsDown: RegionDown[];
  /** A region held more rows in the days read than one read takes there, so the oldest in flight may be missing. */
  capped: boolean;
  /**
   * Today only: how many workstreams Carry over would log now, worked out as the carry works it
   * out (carryable). None on a past day, and none while a region didn't answer, when it refuses.
   */
  carry: number;
  /**
   * Drafts from Vizzy made that day, as they stand now, newest first (src/lib/work/logDrafts.ts):
   * null while the agent record is off (AGENT_RECORD_ENABLED).
   */
  drafts: LogDraft[] | null;
  /** A read of the drafts was full: say there may be more. */
  draftsAtLeast: boolean;
  /**
   * The weekly retro's entry written that day (LOOPS_RETRO_ENABLED, learning loops step 6), read
   * by its id, for an operator as a person only; null for anyone else and on a day with none. Work's
   * agent tools (get_work, get_log) never carry it: their scope is never an operator's.
   */
  retro?: RetroLogView | null;
}

/** The rows the Log reads for one day: a year back for what is in flight, to the end of the day. */
function logWindow(shown: string, tz: string): { readFrom: string; from: string; to: string } {
  const readFrom = addDaysToKey(shown, -LOG_LOOKBACK_DAYS);
  return {
    readFrom,
    from: new Date(wallTimeToUtc(readFrom, 0, 0, tz)).toISOString(),
    to: new Date(wallTimeToUtc(addDaysToKey(shown, 1), 0, 0, tz)).toISOString(),
  };
}

/**
 * The rows of a read this person sees: all of them in the organisation view, their brand's in the
 * brand view. The delivery line's rows (ADR-0038) show only while WORK_DELIVERY_ENABLED is on; off,
 * they stay stored and the Log is as it was before. The weekly retro's entry (learning loops step
 * 6) shows only to an operator, as a person, while LOOPS_RETRO_ENABLED is on (seesRetroRow): off,
 * it stays stored and nobody sees it, operators included, and a Work key's scope never does.
 */
export const mineOf = (scope: WorkScope, delivery = isWorkDeliveryEnabled()) => (r: WorkLogRow) =>
  (scope.view === "organisation" || r.brandId === scope.session.id) && (delivery || r.kind !== "delivery") && seesRetroRow(scope, r);

/**
 * What Carry over logs today for this person: carryOverOn's workstreams that they can log, each
 * with the region its entry is kept in. A brand's comes from the registry; a whole business one is
 * kept where its newest entry is, so whoever carries it, from any brand, writes the same row.
 */
function carryable(scope: WorkScope, rows: readonly WorkLogRow[], today: string, readFrom: string): Array<{ f: InFlight; region: Region }> {
  const regionOf = new Map(rows.map((r) => [r.id, r.region]));
  const out: Array<{ f: InFlight; region: Region }> = [];
  for (const f of carryOverOn(rows, today, scope.session.timeZone, readFrom)) {
    if (f.brandId === null) {
      const region = regionOf.get(f.id);
      if (scope.view === "organisation" && region) out.push({ f, region });
      continue;
    }
    const b = brandIn(scope, f.brandId);
    if (b && (scope.view === "organisation" || b.id === scope.session.id)) out.push({ f, region: b.region });
  }
  return out;
}

/**
 * A carried entry's id, worked out from the organisation and the entry it carries (the newest one
 * in flight): whoever taps Carry over, and however often, carrying that entry has one id, which the
 * store writes once (appendWorkLogOnce). Not from the day: each person's day is their brand's, so
 * the same date covers different hours in different time zones, and a carry made early in the day
 * in Berlin would block New York's own carry the next morning there. Anyone who sees the carried
 * entry sees it as newer, either today (so carryOverOn leaves the workstream out) or yesterday (so
 * the next carry is of that entry, under a new id).
 */
export function carriedEntryId(organisationId: string, f: Pick<InFlight, "id">): string {
  return `wl_${createHash("sha256").update(`${CARRY_TOOL}\n${organisationId}\n${f.id}`).digest("hex").slice(0, 24)}`;
}

/** A value that may hold a check with an operator's count on it: a purpose's units, or the learning loops' weeks. */
function withoutOperatorCount(v: unknown): unknown {
  if (!v || typeof v !== "object") return v;
  const counted = (v as { counted?: { units?: unknown; weeks?: unknown } | null }).counted;
  return isOperatorCounted(counted) ? { ...(v as Record<string, unknown>), counted: null } : v;
}

/** A typed links value, before or after, without its loop lines. */
function linksWithoutLoopLines(v: unknown): unknown {
  return Array.isArray(v) ? withoutLoopLines(v as Array<{ kind: string }>) : v;
}

/** A delivery row's detail as the Log reads it: the pull request, switches and check counts, never a commit id or GitHub's time. */
function deliveryDetailForViewer(d: WorkLogRowOf<"delivery">["detail"]): WorkLogRowOf<"delivery">["detail"] {
  return {
    pr: d.pr,
    ...(d.switches ? { switches: d.switches } : {}),
    ...(d.forSomeBrands !== undefined ? { forSomeBrands: d.forSomeBrands } : {}),
    ...(d.passed !== undefined ? { passed: d.passed } : {}),
    ...(d.failed !== undefined ? { failed: d.failed } : {}),
  };
}

/**
 * A delivery row for someone who isn't an operator: its detail as the Log reads it, and a move in
 * or out of this copy with where the code is ("here", "left") in place of this copy's commit ids.
 */
function deliveryRowForViewer(row: WorkLogRowOf<"delivery">): WorkLogRowOf<"delivery"> {
  const detail = deliveryDetailForViewer(row.detail);
  if (row.moment === "in_this_copy") return { ...row, after: "here", detail };
  if (row.moment === "left_this_copy") return { ...row, before: "here", after: "left", detail };
  return { ...row, detail };
}

/** A row without the tasks Ready to start listed (Work task 54): kept for a later learner, and no screen gets them. */
function withoutShown(row: WorkLogRow): WorkLogRow {
  if (row.kind !== "change" || row.shown === undefined) return row;
  const rest = { ...row };
  delete rest.shown;
  return rest;
}

/**
 * A row as someone who isn't an operator gets it: a count of this copy's own purposes, types or
 * loop kinds (a purpose's units, or the learning loops' weeks), kept on a read's row or in a
 * check's value before and after, and a loop line link in a typed links change, are for
 * operators only (decision 14). A delivery row names a pull request by its number and repo, never
 * its title, and keeps only what the Log reads: this copy's commit (in its detail, and as the
 * value of a move in or out of this copy) and the merge's commit stay on the stored row, for
 * operators.
 */
export function rowForViewer(scope: Pick<WorkScope, "operator">, stored: WorkLogRow): WorkLogRow {
  const row = withoutShown(stored);
  if (scope.operator) return row;
  if (row.kind === "delivery") return deliveryRowForViewer(row);
  if (row.kind === "check" && isOperatorCounted(row.check.counted)) return { ...row, check: { ...row.check, counted: null } };
  if (row.kind === "change" && row.field === "check") return { ...row, before: withoutOperatorCount(row.before), after: withoutOperatorCount(row.after) };
  if (row.kind === "change" && row.field === "typedLinks") return { ...row, before: linksWithoutLoopLines(row.before), after: linksWithoutLoopLines(row.after) };
  return row;
}

/** A Log entry's step shows only while WORK_SHIP_PATH_ENABLED is on; off, it stays stored and the entry reads as it did before. */
export function shipForNow<R extends WorkLogRow>(row: R, on = isWorkShipPathEnabled()): R {
  if (on || row.kind !== "entry" || row.ship === undefined) return row;
  const { ship: _ship, ...rest } = row;
  return rest as R;
}

/** One day of the Log, today unless a day is given (never one after today). */
export async function logDay(scope: WorkScope, day: string | null, deps: WorkDeps = {}): Promise<WorkResult<LogDayView>> {
  const now = nowOf(deps);
  const tz = scope.session.timeZone;
  const today = dayIn(now, tz);
  const shown = day ?? today;
  if (!isDay(shown) || shown > today || shown < addDaysToKey(today, -366)) return refuse("day_bad");
  const { readFrom, from, to } = logWindow(shown, tz);
  // The day rail always ends today: a past day reads the rail's own 14 days beside its own rows.
  const railFrom = new Date(wallTimeToUtc(addDaysToKey(today, -(LOG_RAIL_DAYS - 1)), 0, 0, tz)).toISOString();
  const railTo = new Date(wallTimeToUtc(addDaysToKey(today, 1), 0, 0, tz)).toISOString();
  const loading = loadTasks(scope, { brandId: scope.view === "brand" ? scope.session.id : undefined, allClosed: false }, deps);
  // Drafts from Vizzy: the shown day only, on the same wall clock, never the year the rest reads.
  const dayFrom = new Date(wallTimeToUtc(shown, 0, 0, tz)).toISOString();
  const [read, loaded, checks, railRead, drafts] = await Promise.all([
    listWorkLog(scope.organisationId, { from, to, limit: LOG_ROWS }, deps),
    loading,
    shown === today ? dueChecks(scope, deps) : Promise.resolve({ tasks: [], regionsDown: [] }),
    shown === today ? Promise.resolve(null) : listWorkLog(scope.organisationId, { from: railFrom, to: railTo, limit: LOG_ROWS }, deps),
    // A person's view of Vizzy's drafts: a coding agent's key (get_log, and its REST read) reads none (ADR-0034).
    isAgentRecordEnabled() && scope.actor.kind !== "coding_agent"
      ? logDrafts(scope, { from: dayFrom, to, workVizzy: isWorkVizzyEnabled() }, loading.then((l) => new Map(l.tasks.map((t) => [t.id, t]))), deps)
      : Promise.resolve(null),
  ]);
  const mine = mineOf(scope);
  const rows = read.rows.filter(mine).map((r) => shipForNow(rowForViewer(scope, r)));
  const derived = deriveDay(rows, shown, tz, readFrom);
  // The weekly retro's entry that day: one read by id, for an operator only (none for anyone else).
  const retro = await retroLogView(scope, rows, shown, deps);
  if (railRead) derived.rail = railDays(railRead.rows.filter(mine), today, tz);
  const tasks: LogDayView["tasks"] = {};
  for (const t of loaded.tasks) if (seesTask(scope, t)) tasks[t.id] = { ref: t.ref, title: t.title, status: t.status, brandId: t.brandId };
  // A task deleted since keeps its ref and title in its added row.
  for (const r of rows) {
    if (r.kind !== "change" || (r.field !== "added" && r.field !== "deleted") || tasks[r.taskId]) continue;
    const snap = (r.field === "added" ? r.after : r.before) as { ref?: unknown; title?: unknown; status?: unknown } | null;
    if (snap && typeof snap.ref === "number" && typeof snap.title === "string") tasks[r.taskId] = { ref: snap.ref, title: snap.title, status: (snap.status as WorkStatus) ?? "todo", brandId: r.brandId };
  }
  // Each approved plan by its title on the task, when the task was read; the Log falls back to its host.
  const planTitles: LogDayView["planTitles"] = {};
  // An outside page's decision names its step, so one page saved as both steps gives each its own title.
  const approved = new Set(derived.decisions.flatMap((d) => (d.decision.plan ? [planKeyOf(d.decision.plan.url, d.decision.plan.version, d.decision.plan.planId, d.decision.plan.step)] : [])));
  if (approved.size) {
    for (const t of loaded.tasks) {
      if (!seesTask(scope, t)) continue;
      for (const l of t.typedLinks) {
        if (l.kind !== "plan") continue;
        const key = planKeyOf(l.url, l.version, l.planId, l.step);
        if (approved.has(key)) planTitles[key] = l.title;
      }
    }
  }
  const down = new Set([...read.unanswered, ...loaded.unanswered, ...(railRead?.unanswered ?? []), ...(drafts?.down ?? [])]);
  return ok({
    ...derived,
    today: shown === today,
    timeZone: tz,
    tasks,
    planTitles,
    checks: checks.tasks,
    regionsDown: [...new Set([...down, ...checks.regionsDown.map((d) => d.region)])].map((r) => ({ region: r, name: REGION_CONFIGS[r].displayName })),
    // Each region's read stops at LOG_ROWS on its own: rows from several regions can add up past it with none cut.
    capped: read.full.length > 0,
    carry: shown === today && !read.unanswered.length ? carryable(scope, rows, today, readFrom).length : 0,
    drafts: drafts?.drafts ?? null,
    draftsAtLeast: drafts?.atLeast ?? false,
    retro,
  });
}

/**
 * Carry over on Today (plan section 8.3, the approved canvas): one tap logs today's entry for each
 * workstream still open from yesterday that nobody has logged today, by the person who tapped. Each
 * is an ordinary entry, with yesterday's state, task and links and the note "Carried over from
 * yesterday.", and yesterday's entry stays as it was, so the Log keeps both. Only today: the page's
 * day must be today in the session brand's time zone, so a past day stays read only and a page left
 * open past midnight carries nothing. Nothing is carried while a region doesn't answer, since an
 * entry kept there may already say the workstream is done. Tapped twice, or by two people at once,
 * each entry is written once (carriedEntryId). Answers the entries it wrote.
 */
export async function carryOver(scope: WorkScope, body: CarryBody, deps: WorkDeps = {}): Promise<WorkResult<{ carried: Array<WorkLogRowOf<"entry">> }>> {
  const now = nowOf(deps);
  const tz = scope.session.timeZone;
  const today = dayIn(now, tz);
  if (!isDay(body.day) || body.day > today) return refuse("day_bad");
  if (body.day < today) return refuse("carry_day_over");
  const { readFrom, from, to } = logWindow(today, tz);
  const read = await listWorkLog(scope.organisationId, { from, to, limit: LOG_ROWS }, deps);
  if (read.unanswered.length) return refuse("carry_regions_down");
  const open = carryable(scope, read.rows.filter(mineOf(scope)), today, readFrom);
  if (!open.length) return ok({ carried: [] });
  if ((await entriesToday(scope, today, deps)) + open.length > WORK_LIMITS.entriesPerDay) return refuse("entries_full");
  const at = now.toISOString();
  const written = await appendWorkLogOnce(
    open.map(({ f, region }) => ({
      id: carriedEntryId(scope.organisationId, f),
      organisationId: scope.organisationId,
      brandId: f.brandId,
      region,
      day: today,
      at,
      source: { who: { kind: "person" as const, id: scope.userId }, tool: CARRY_TOOL, session: null },
      kind: "entry" as const,
      taskId: f.taskId,
      workstream: f.workstream,
      state: f.state,
      note: CARRIED_NOTE,
      links: f.links,
    })),
    deps,
  );
  return ok({ carried: written as Array<WorkLogRowOf<"entry">> }, written.length ? 201 : 200);
}

/**
 * Log an entry for today: a workstream with its state, an optional note and links, and the task
 * it is about. Members log for their own brand; others for the brand they name, the session
 * brand, or the whole business. At most 500 entries a day from the organisation's people, and
 * apart from them 200 from its coding agents, so agents never use up people's. The row names who
 * wrote it from the scope's actor: a person, or a coding agent by its Work key. Saved from a draft
 * of Vizzy's, the row and the draft's move are written together (src/lib/work/drafts.ts); only a
 * person saves a draft. `ship` is the step a coding agent said the entry took (add_log_entry's step,
 * where and by, WORK_SHIP_PATH_ENABLED): refused while the switch is off, and never carried over.
 */
export async function addLogEntry(scope: WorkScope, body: LogEntryBody, deps: WorkDeps = {}, opts: { draft?: DraftedSave; tool?: string; ship?: EntryShip } = {}): Promise<WorkResult<{ row: WorkLogRowOf<"entry"> }>> {
  if (opts.ship && !isWorkShipPathEnabled()) return invalidInput([{ path: ["step"], message: "Unrecognized key" }]);
  const now = nowOf(deps);
  let place = placeForNew(scope, body.brandId === undefined ? scope.session.id : body.brandId);
  let taskId: string | null = null;
  if (body.ref !== undefined) {
    const { task } = await findWorkTaskByRef(scope.organisationId, body.ref, deps);
    if (!task || !seesTask(scope, task)) return refuse("not_found");
    taskId = task.id;
    place = { brandId: task.brandId, region: task.region };
  }
  if ("error" in place) return place;
  if (opts.draft && scope.actor.kind !== "person") return refuse("agent_not_allowed");
  const day = dayIn(now, scope.session.timeZone);
  const agent = scope.actor.kind === "coding_agent";
  if ((await entriesToday(scope, day, deps)) >= (agent ? WORK_LIMITS.agentEntriesPerDay : WORK_LIMITS.entriesPerDay)) return refuse(agent ? "agent_entries_full" : "entries_full");
  const write = writeOf(scope, now, opts.draft?.tool ?? opts.tool ?? "work_log");
  const entry = {
    organisationId: scope.organisationId,
    brandId: place.brandId,
    region: place.region,
    day,
    at: write.at,
    source: write.source,
    kind: "entry" as const,
    taskId,
    workstream: body.workstream,
    state: body.state,
    note: body.note ?? "",
    links: body.links ?? [],
    ...(opts.ship ? { ship: opts.ship } : {}),
  };
  if (opts.draft) {
    const saved = await saveDraftedWorkLog(scope.ctx, { ...entry, id: opts.draft.rowId }, opts.draft.accept, deps);
    if (!saved.ok) return draftRefusal(saved.error);
    return ok({ row: saved.row as WorkLogRowOf<"entry"> }, 201);
  }
  const [row] = await appendWorkLog([entry], deps, { viaKey: write.viaKey });
  return ok({ row: row as WorkLogRowOf<"entry"> }, 201);
}
