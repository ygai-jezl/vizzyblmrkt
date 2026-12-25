import { addDaysToKey, wallTimeToUtc } from "@/lib/lifecycle/sendWindow";
import { appendRetroRow, findWorkLogRow, getTenantById, getWorkLogRow, getWorkTask, listTaskLog, RETRO_LOG_TOOL, retroRowId, type WorkStores } from "@/lib/tenant";
import { clearRetroHome, readRetroLane, updateRetroLane } from "@/lib/tenant/loopLane";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { buildFacts, ownRepo } from "@/lib/work/delivery/copy";
import type { ReadSourceRepo, SourceRepoDeps, SourceRepoRead } from "@/lib/work/delivery/sourceRepo";
import { isWorkDeliveryEnabled, isWorkEnabled, isWorkSignalsEnabled } from "@/lib/work/flags";
import { dayIn, lookStart, zoneOf } from "@/lib/work/schedule";
import type { WorkLogRow, WorkLogRowOf, WorkRead, WorkTask } from "@/lib/work/types";
import { isLoopsEnabled, isLoopsRetroOn } from "../flags";
import { lastClosedWeek } from "../fold";
import { readLoopsRowsById, readLoopsWeeks, type LoopsWeekRows } from "../loopsSection";
import { LOOP_RULES } from "../registry";
import { deliveryLine, deliveryWeek, followedTask, heldOffSignals, nextWatching, passingMerges, watchRows, type FollowedTask } from "./delivery";
import { cellsAt, followUp, followUps, type FollowInput, type RepoWeekCounts } from "./follow";
import { checkRetroHome, type RetroHome } from "./home";
import { learningSignals, type LearningRead } from "./learning";
import { candidates, entryLines, pickWeek, retroCardOf, RETRO_MAX_ROUNDS, roundForAction, type PickResult, type RetroCard } from "./pick";
import { registryWeek } from "./registry";
import { switchesWeek } from "./switches";
import { checkEpisodesBefore, checkKey, repoSignals, repoWeek } from "./repo";
import { retroScope } from "./scope";
import { readChecks, readHomeBrands, readRetroActions, readSessions, readTasks, readTaskSuggestions, readShips, readVizzyHome,
  readWaitingDrafts, readWorkWeek, RETRO_READS, RETRO_TASK_SHARES, type HomeBrand, type SoftRead } from "./sources";
import { buildCard } from "./task";
import {
  RETRO_LIMITS,
  RetroEntrySchema,
  type RetroCardSignal,
  type RetroCell,
  type RetroEntry,
  type RetroLaneDoc,
  type RetroRead,
  type RetroReadState,
  type RetroRepo,
  type RetroSignal,
  type RetroSource,
  type RetroWatch,
} from "./types";
import { vizzyHomeLine, vizzyHomeWeek } from "./vizzyHome";
import { workSignals } from "./work";
import { addWeeks, weekMonday, weekOf } from "./words";

/**
 * The weekly retro's run (learning loops step 6, LOOPS_RETRO_ENABLED, section 8 of the plan), called
 * first in the loops lane (src/lib/loops/tick.ts) on its own budget. Rules pick and templates word:
 * no model call, and nothing here calls GitHub or any other service; the repo is read through the
 * reader the tick route passes in (src/lib/work/delivery/sourceRepo.ts).
 *
 * Each lane run:
 * 1. Is it due? One read of `loop_lane/retro`: due when a home is set, the last closed ISO week has
 *    no entry yet, the week is ready (from Tuesday 08:00 in the home brand's time zone, and never
 *    before Tuesday 00:00 UTC, so every brand's heartbeat is in), and the tries allow it (an hour
 *    apart, 6 a UTC day; Run it now skips the hour). The week's entry read by its id: written
 *    already (a run cut off after writing it), so the document moves on and the run stops.
 * 2. The home checked again (checkRetroHome): any failure clears the home, its picks, last week,
 *    Run it now and tries, keeps why, and writes nothing.
 * 3. The sources read, each soft (src/lib/loops/retro/sources.ts and the reader passed in): a
 *    source that is off, not set up, slow or down leaves its lines out and the Read line says so.
 * 4. Signals from the pure readers, then the pick (pick.ts), its picks kept on the document first
 *    (`pending`), so a try after a cut off run reuses them for the same organisation and week only;
 *    one that can't read the retro's cards then fails, since it names the cards written from them.
 * 5. Written in order, each step idempotent: each card (proposeRetroSuggestion, its id the pick's),
 *    the entry (appendRetroRow, created only if its id is free), then the document (last week, and
 *    the picks, Run it now and tries cleared). A card held back (noFleetNumbers, or one Work's own
 *    checks refuse) becomes a line, and the run goes on.
 *
 * A run that doesn't finish (a deadline, or a write that failed) writes no entry: the next try
 * waits an hour, and Settings › Loops counts the UTC days in a row it failed. Logs carry codes and
 * counts, never words.
 */

/** The retro's own budget in a lane run, inside the tick's. */
export const RETRO_BUDGET_MS = 30_000;
/** The repo's read inside it. */
export const REPO_BUDGET_MS = 12_000;
/** Earlier entries read each run, by id: the ladder's 8 weeks, which also hold the outcomes, rests and the 2 week window. */
const ENTRY_WEEKS = 8;
/** Entries a run reads at most, the process check of a failing check's task included. */
const ENTRY_READS_MAX = LOOP_RULES.followWeeks + 4;
/** Task suggestions from Vizzy and coding agents are read for the closed week and the 30 days before. */
const SUGGESTION_DAYS = 37;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export interface RetroRunDeps {
  /** The control plane: `loop_lane`, the registry, the counts across brands. */
  controlDb?: FirestoreLike;
  /** Each region's database. */
  regionDb?: (region: Region) => FirestoreLike;
  now?: () => Date;
  clock?: () => number;
  /** This copy's repo read (readSourceRepo), passed in by the tick route; absent, the repo isn't read. */
  readSourceRepo?: ReadSourceRepo;
  /** Its own dependencies (tests). */
  sourceRepoDeps?: SourceRepoDeps;
  /** A person's verified address by user id (tests); Auth otherwise. */
  operatorLookup?: (uid: string) => Promise<string | null>;
}

export type RetroRunOutcome = "off" | "no_home" | "not_due" | "home_lost" | "written" | "found" | "failed";

export interface RetroRunResult {
  outcome: RetroRunOutcome;
  /** The closed week it was for, when it got that far. */
  week: string | null;
  lines: number;
  suggested: number;
  ms: number;
  /** GitHub calls the repo read made. */
  github: number;
  /** Why it failed or the home was lost: a code, never words. */
  reason?: string;
}

/** A run that can't finish, with its reason as a code. */
class RetroStop extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** The instant a closed week's retro may run from: Tuesday 08:00 in the home brand's time zone, and never before Tuesday 00:00 UTC. */
export function retroReadyAt(week: string, timeZone: string): string {
  const tuesday = addDaysToKey(weekMonday(week), 8);
  const floor = `${tuesday}T00:00:00.000Z`;
  const local = new Date(wallTimeToUtc(tuesday, 8, 0, zoneOf(timeZone))).toISOString();
  return local > floor ? local : floor;
}

/** The closed week [from, to), as instants, UTC as the ISO week is. */
export function weekWindow(week: string): { from: string; to: string } {
  return { from: `${weekMonday(week)}T00:00:00.000Z`, to: `${weekMonday(addWeeks(week, 1))}T00:00:00.000Z` };
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** Whether the document still names this very home: a home picked meanwhile is never written over. */
const sameHome = (doc: RetroLaneDoc, home: RetroHome) =>
  Boolean(doc.home && doc.home.organisationId === home.organisationId && doc.home.brandId === home.brandId && doc.home.setAt === home.setAt);

/** Why a run waits: the week written, not ready, or the tries. Null when it is due. */
export function notDueWhy(doc: RetroLaneDoc, week: string, now: Date): "written" | "early" | "tries" | "retry" | null {
  if (doc.lastWeek === week) return "written";
  if (now.toISOString() < `${addDaysToKey(weekMonday(week), 8)}T00:00:00.000Z`) return "early";
  if (doc.tries && doc.tries.day === utcDay(now) && doc.tries.count >= LOOP_RULES.triesPerDay) return "tries";
  if (doc.tries && !doc.due && now.toISOString() < doc.tries.nextAt) return "retry";
  return null;
}

/** The document after a try starts: one more try today, the next one an hour on (or the next UTC day after 6), and Run it now used up. */
function withTry(doc: RetroLaneDoc, now: Date): RetroLaneDoc {
  const day = utcDay(now);
  const count = (doc.tries?.day === day ? doc.tries.count : 0) + 1;
  const nextAt = count >= LOOP_RULES.triesPerDay ? `${addDaysToKey(day, 1)}T00:00:00.000Z` : new Date(now.getTime() + LOOP_RULES.retryHours * HOUR_MS).toISOString();
  const { due: _due, ...rest } = doc;
  return { ...rest, tries: { day, count, nextAt } };
}

/** The document once a week's entry is written, or found written: the week moves on, and the picks, Run it now and tries go. */
function withWeekDone(doc: RetroLaneDoc, week: string, now: Date, statuses: { uses: boolean; at: string } | null): RetroLaneDoc {
  const { pending: _p, due: _d, tries: _t, lastFailure: _f, ...rest } = doc;
  return { ...rest, lastWeek: week, lastRunAt: now.toISOString(), failedDays: 0, ...(statuses ? { statuses } : {}) };
}

/** The document after a run that didn't finish: UTC days in a row with a failure, and the last reason. */
function withFailure(doc: RetroLaneDoc, reason: string, now: Date): RetroLaneDoc {
  const today = utcDay(now);
  const before = doc.lastFailure ? doc.lastFailure.at.slice(0, 10) : null;
  const failedDays = before === today ? Math.max(1, doc.failedDays) : before === addDaysToKey(today, -1) ? Math.min(366, doc.failedDays + 1) : 1;
  return { ...doc, failedDays, lastFailure: { reason: /^[a-z][a-z_]{0,39}$/.test(reason) ? reason : "error", at: now.toISOString() } };
}

/** A soft read's state for the Read line. */
function stateOf<T>(r: SoftRead<T>): { state: RetroReadState; why?: string } {
  if (r.state === "off" || r.state === "failed") return { state: r.state, why: r.why };
  return { state: r.state };
}

/** The repo read's state for the Read line, with its reason code. */
function repoState(r: SourceRepoRead | null): { state: RetroReadState; why?: string } {
  if (!r) return isWorkDeliveryEnabled() ? { state: "not_set_up", why: "no_reader" } : { state: "off", why: "delivery_off" };
  if (r.state === "read") return { state: "read" };
  return r.why ? { state: r.state, why: r.why } : { state: r.state };
}

/** A cell across brands from a card's `fleet_cell` ref (`fh:<kind>:<week>|<path>`). */
function cellOfRef(ref: string): RetroCell | null {
  const [id, cell] = ref.split("|");
  return id && cell && /^fh:[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)?:\d{4}-W\d{2}$/.test(id) ? { id, cell } : null;
}

/** The task a key names, after its signal: `held_off:<taskId>` and `read_worse:<taskId>`. */
const taskOfKey = (key: string): string | null => {
  const [, id] = key.split(":");
  return id && /^wt_[a-z2-7]{20}$/.test(id) ? id : null;
};

type TaskKind = keyof typeof RETRO_TASK_SHARES;
/** The kinds in the order their reads are listed. */
const TASK_KINDS: readonly TaskKind[] = ["worse", "watching", "cards", "week"];
/** The order the shares are taken in: the tasks held_off watches first, so one another kind names costs that kind nothing. */
const SHARE_ORDER: readonly TaskKind[] = ["watching", "worse", "cards", "week"];
/**
 * The order what the shares leave goes in: the week's own rows are read this week or never, while
 * the cards' tasks are read on next week from where this run stops, so the cards come last.
 */
const SPARE_ORDER: readonly TaskKind[] = ["worse", "watching", "week", "cards"];

/**
 * The cards' tasks as the units a run reads whole: the task a card became, and for a held_off card
 * the original it holds off, whose fate its follow up reports, so the two are always read in the
 * same run. In order of the card's task id from the first after `after`, the last one the newest
 * earlier entry read, wrapping at the end: each run reads on from where the last stopped, so a card
 * present through a sweep is read once in it, whatever is added, gone or skipped meanwhile, and a
 * retry in the same week reads the same entry, so it starts where the first try did. A card not
 * added to Work has no task to follow up, so nothing to read.
 */
function cardUnits(cards: ReadonlyArray<Pick<RetroCard, "signal" | "key" | "taskId">>, after: string | null): string[][] {
  const byTask = new Map<string, string[]>();
  for (const c of cards) {
    if (!c.taskId) continue;
    const unit = byTask.get(c.taskId) ?? [c.taskId];
    const original = c.signal === "held_off" ? taskOfKey(c.key) : null;
    if (original && !unit.includes(original)) unit.push(original);
    byTask.set(c.taskId, unit);
  }
  const sorted = [...byTask.keys()].sort();
  const start = after === null ? 0 : sorted.findIndex((id) => id > after);
  return (start <= 0 ? sorted : [...sorted.slice(start), ...sorted.slice(0, start)]).map((id) => byTask.get(id)!);
}

/**
 * The tasks a run reads by id, each once, since readTasks reads only the first RETRO_READS.tasks:
 * those the week's Worse reads name (they give the first card), those `held_off` watches (in their
 * region once known) and then those the week merged or brought into this copy, which it starts
 * watching only when read this week, those the retro's own cards became with the originals its
 * held_off cards name (in the home region, the only one a card is made in), then those the week's
 * other checks and delivery moves name. Each kind takes up to its share (RETRO_TASK_SHARES) of new
 * reads, so months of cards never leave the week's own rows unread, and a task another kind reads
 * already costs it nothing. The tasks `held_off` watches come first in its share, which is the most
 * the entry keeps, so every one is read every run, and the rest of the share goes to the tasks
 * nextWatching would add next, in its order. The cards' tasks carry from week to week, so they are
 * read on from where the newest earlier entry stopped (`cardsAfter`, cardUnits), a card's tasks
 * whole or not at all; the week's own rows are new each week and keep their order. What the shares
 * leave unused goes in SPARE_ORDER, and whatever is left comes after, past the cap. `cards` is the
 * cards read in a row from where this run started them, by their task's id, for cardsAfterOf.
 */
export function taskReads(i: {
  cardsAfter: string | null;
  watching: readonly RetroWatch[];
  cards: ReadonlyArray<Pick<RetroCard, "signal" | "key" | "taskId">>;
  rows: readonly WorkLogRow[];
  homeRegion: Region;
}): { reads: Array<{ id: string; region?: Region }>; cards: string[] } {
  const regionOf = new Map<string, Region | undefined>();
  const seen = (id: string, region?: Region) => {
    if (!regionOf.has(id) || (region && !regionOf.get(id))) regionOf.set(id, region);
    return id;
  };
  const worse = new Set<string>();
  for (const r of i.rows) if (r.kind === "check" && r.taskId && r.check.action === "read" && r.check.read === "worse") worse.add(seen(r.taskId, r.region));
  const watching = new Set(i.watching.map((w) => seen(w.taskId, w.region)));
  for (const r of watchRows(i.rows)) watching.add(seen(r.taskId, r.region));
  const cards = cardUnits(i.cards, i.cardsAfter);
  for (const unit of cards) for (const id of unit) seen(id, i.homeRegion);
  const week = new Set<string>();
  for (const r of i.rows) if ((r.kind === "check" || r.kind === "delivery") && r.taskId && !worse.has(r.taskId)) week.add(seen(r.taskId, r.region));

  const units: Record<TaskKind, string[][]> = { worse: [...worse].map((id) => [id]), watching: [...watching].map((id) => [id]), cards, week: [...week].map((id) => [id]) };
  const chosen = new Set<string>();
  const next: Record<TaskKind, number> = { worse: 0, watching: 0, cards: 0, week: 0 };
  /** A kind's units in order while each fits in `room` new reads, and up to the first that doesn't. */
  const take = (k: TaskKind, room: number) => {
    for (let used = 0; next[k] < units[k].length; next[k]++) {
      const fresh = units[k][next[k]]!.filter((id) => !chosen.has(id));
      if (used + fresh.length > room) return;
      for (const id of fresh) chosen.add(id);
      used += fresh.length;
    }
  };
  for (const k of SHARE_ORDER) take(k, RETRO_TASK_SHARES[k]);
  for (const k of SPARE_ORDER) take(k, RETRO_READS.tasks - chosen.size);
  const listed = TASK_KINDS.flatMap((k) => units[k].flat());
  return {
    reads: [...new Set([...listed.filter((id) => chosen.has(id)), ...listed])].map((id) => {
      const region = regionOf.get(id);
      return region ? { id, region } : { id };
    }),
    cards: cards.slice(0, next.cards).map((unit) => unit[0]!),
  };
}

/**
 * Where the next run reads the cards' tasks on from (the entry's `cardsAfter`): after the last of
 * this run's read in a row, so one whose region didn't answer is read first next run. Unchanged
 * when none was read.
 */
export function cardsAfterOf(after: string | null, cards: readonly string[], read: (id: string) => boolean): string | null {
  let out = after;
  for (const id of cards) {
    if (!read(id)) break;
    out = id;
  }
  return out;
}

/**
 * The earlier entries a run reads, by week, newest first: whatever wasn't written is left out. Each
 * is read where it was written, which is the home brand's region unless the home moved within its
 * organisation: by id in every region (findWorkLogRow), or in the home region alone for `region`.
 * A region that doesn't answer stops the run (RetroStop "entries"), as a failed read in the home
 * region does: an entry left out would drop for good what it carries, so the try runs again an hour on.
 */
async function readEntries(organisationId: string, weeks: readonly string[], region: Region | "any", stores: WorkStores): Promise<Map<string, RetroEntry>> {
  const out = new Map<string, RetroEntry>();
  for (const week of weeks.slice(0, ENTRY_READS_MAX)) {
    const id = retroRowId(organisationId, week);
    let row: WorkLogRow | null;
    if (region === "any") {
      const found = await findWorkLogRow(organisationId, id, stores);
      if (!found.row && found.unanswered.length) throw new RetroStop("entries");
      row = found.row;
    } else row = await getWorkLogRow(organisationId, id, region, stores);
    if (row?.kind === "retro" && row.retro) out.set(week, row.retro);
  }
  return out;
}

/** The newest read of a task's measure, from its own check rows; null when none was read. */
async function newestRead(organisationId: string, t: WorkTask, stores: WorkStores): Promise<WorkRead | null> {
  const { rows } = await listTaskLog(organisationId, t.region, t.id, { kind: "check" }, stores);
  const reads = rows.filter((r): r is WorkLogRowOf<"check"> => r.kind === "check" && r.check.action === "read" && r.check.read !== null);
  return reads.sort((a, b) => b.at.localeCompare(a.at))[0]?.check.read ?? null;
}

/** The names of checks a key names, found in the entries' failing checks: a key is a hash of its name, never the name. */
function namesOfKeys(keys: readonly string[], entries: Iterable<RetroEntry>): Map<string, string> {
  const wanted = new Set(keys);
  const out = new Map<string, string>();
  for (const e of entries) {
    for (const c of e.repo?.checksFailing ?? []) {
      const key = `checks_failing:${checkKey(c.name)}`;
      if (wanted.has(key) && !out.has(key)) out.set(key, c.name);
    }
  }
  return out;
}

/** The task's own pull request in this copy's repo, and when it merged, for a failing check's process check. */
function ownPull(t: WorkTask, own: string | null): { pr: number | null; mergedAt: string | null } {
  if (!own) return { pr: null, mergedAt: null };
  const link = t.typedLinks.find((l): l is Extract<WorkTask["typedLinks"][number], { kind: "pull_request" }> => l.kind === "pull_request" && l.provider === "github" && l.repo.toLowerCase() === own);
  if (!link) return { pr: null, mergedAt: null };
  const summary = followedTask(t).summary;
  const p = summary?.prs.find((x) => x.number === link.number && x.repo.toLowerCase() === own);
  return { pr: link.number, mergedAt: p?.state === "merged" ? (p.mergedAt ?? null) : null };
}

/**
 * One lane run's retro: whether it is due, and if so the week's read, cards and entry. Never throws:
 * a run that can't finish logs `[loops] retro failed: <reason>` and moves its next try on.
 */
export async function runRetro(opts: { deadlineMs: number }, deps: RetroRunDeps = {}): Promise<RetroRunResult> {
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const now = (deps.now ?? (() => new Date()))();
  let github = 0;
  const result = (outcome: RetroRunOutcome, extra: Partial<RetroRunResult> = {}): RetroRunResult => ({ outcome, week: null, lines: 0, suggested: 0, ms: clock() - started, github, ...extra });
  if (!isLoopsRetroOn() || !isWorkEnabled()) return result("off");

  const db = deps.controlDb;
  let doc: RetroLaneDoc;
  try {
    doc = await readRetroLane(db);
  } catch {
    // Nothing can be kept without the document: the next lane run reads it again.
    console.warn("[loops] retro failed: lane_read");
    return result("failed", { reason: "lane_read" });
  }
  const home = doc.home;
  if (!home) return result("no_home");
  const week = lastClosedWeek(now);
  if (notDueWhy(doc, week, now)) return result("not_due", { week });

  const stores: WorkStores = { controlDb: db, regionDb: deps.regionDb };
  let tried = false;
  try {
    // The home brand's time zone places the week's start; a brand gone is a home lost, below.
    const brand0 = await getTenantById(home.brandId, db);
    if (brand0 && now.toISOString() < retroReadyAt(week, brand0.timeZone ?? "UTC")) return result("not_due", { week });

    // The try counts from here, so a run that never ends, or a store or Auth that doesn't answer,
    // still waits an hour for the next.
    await updateRetroLane((d) => (sameHome(d, home) ? withTry(d, now) : null), db);
    tried = true;
    const checked = await checkRetroHome(home, { controlDb: db, operatorLookup: deps.operatorLookup });
    if (!checked.ok) {
      await clearRetroHome(checked.lost, now.toISOString(), db, { setAt: home.setAt });
      console.log(`[loops] retro home lost: ${checked.lost}`);
      return result("home_lost", { week, reason: checked.lost });
    }
    const brand = checked.brand;
    const entryId = retroRowId(home.organisationId, week);

    // Written already: a run cut off after writing its entry, or a home since moved within its
    // organisation, so the entry is looked for in every region. The document moves on, and that is all.
    // Not found while a region didn't answer: it may be there, so the try fails rather than write it twice.
    const found = await findWorkLogRow(home.organisationId, entryId, stores);
    if (found.row) {
      await updateRetroLane((d) => (sameHome(d, home) ? withWeekDone(d, week, now, null) : null), db);
      return result("found", { week });
    }
    if (found.unanswered.length) throw new RetroStop("entry_read");

    const written = await weekRun({ home, doc, week, now, brand, organisation: checked.organisation, entryId, deadlineMs: opts.deadlineMs }, { ...deps, clock }, stores, (calls) => {
      github = calls;
    });
    await updateRetroLane((d) => (sameHome(d, home) ? withWeekDone(d, week, now, written.statuses) : null), db);
    const ms = clock() - started;
    console.log(`[loops] retro week=${week} lines=${written.lines} suggested=${written.suggested} ms=${ms} github=${github}`);
    return result(written.written ? "written" : "found", { week, lines: written.lines, suggested: written.suggested });
  } catch (err) {
    const reason = err instanceof RetroStop ? err.reason : "error";
    console.warn(`[loops] retro failed: ${reason}`);
    // A failure before the try was kept counts as one too, so the next waits an hour.
    await updateRetroLane((d) => (sameHome(d, home) ? withFailure(tried ? d : withTry(d, now), reason, now) : null), db).catch(() => undefined);
    return result("failed", { week, reason });
  }
}

interface WeekRunInput {
  home: RetroHome;
  doc: RetroLaneDoc;
  week: string;
  now: Date;
  brand: { id: string; tenantName: string; region: Region; timeZone?: string | null };
  organisation: { name: string; brandIds: string[] } | null;
  entryId: string;
  deadlineMs: number;
}

/** The week's read, cards and entry. Throws RetroStop when it can't finish. */
async function weekRun(i: WeekRunInput, deps: RetroRunDeps & { clock: () => number }, stores: WorkStores, onGithub: (calls: number) => void): Promise<{ written: boolean; lines: number; suggested: number; statuses: { uses: boolean; at: string } | null }> {
  const { home, week, now } = i;
  const org = home.organisationId;
  const region = i.brand.region;
  const tz = zoneOf(i.brand.timeZone ?? null);
  const window = weekWindow(week);
  const weekEnds = addDaysToKey(weekMonday(week), 6);
  const regionDb = (r: Region) => deps.regionDb?.(r);
  const beforeDeadline = (what: string) => {
    if (deps.clock() >= i.deadlineMs) throw new RetroStop(`deadline_${what}`);
  };

  // --- The home organisation, its brands and the scope cards are checked with ---------------------
  const brandsRead = await readHomeBrands(home, stores);
  if (brandsRead.state !== "read" && brandsRead.state !== "partial") throw new RetroStop("brands");
  const brands: HomeBrand[] = brandsRead.value;
  const homeBrand = brands.find((b) => b.id === home.brandId);
  if (!homeBrand) throw new RetroStop("brands");
  const scope = retroScope(home, i.organisation, brands);
  if (!scope) throw new RetroStop("scope");
  const orgName = i.organisation?.name ?? homeBrand.name;
  const brandNames = new Map(brands.map((b) => [b.id, b.name]));

  // --- Earlier entries, by id ---------------------------------------------------------------------
  const earlierWeeks = Array.from({ length: ENTRY_WEEKS }, (_, n) => addWeeks(week, -(n + 1)));
  const entries = await readEntries(org, earlierWeeks, "any", stores);
  // Last week's entry gives the repo's 2 week window only. What carries from week to week (the
  // tasks watched, the rests, the gap keys, the branch) comes from the newest earlier entry, so a
  // week with none (the switch off, the home picked again, every try failing) drops nothing.
  const last = entries.get(addWeeks(week, -1)) ?? null;
  const prior = [...entries.entries()].sort(([a], [b]) => b.localeCompare(a))[0]?.[1] ?? null;

  // --- The sources, each soft ---------------------------------------------------------------------
  const days = Array.from({ length: 7 }, (_, n) => addDaysToKey(weekMonday(week), n));
  const since = new Date(Date.parse(window.from) - (SUGGESTION_DAYS - 7) * DAY_MS).toISOString();
  const loopsOn = isLoopsEnabled();
  const own = ownRepo(buildFacts())?.toLowerCase() ?? null;
  const [fleetWeeks, workRead, checksRead, sessionsRead, suggestionsRead, vizzyRead, draftsRead, shipsRead] = await Promise.all([
    loopsOn
      ? readLoopsWeeks([week, addWeeks(week, -1)], deps.controlDb).then(
          (w): LoopsWeekRows[] | null => w,
          () => null,
        )
      : Promise.resolve(null),
    readWorkWeek(org, window, stores),
    readChecks(org, stores),
    readSessions(org, days, stores),
    readTaskSuggestions(brands, since, deps.regionDb),
    readVizzyHome(homeBrand, week, regionDb(region)),
    readWaitingDrafts(brands, now, deps.regionDb),
    readShips(org, own, stores),
  ]);
  beforeDeadline("sources");
  const rows: WorkLogRow[] = workRead.state === "read" || workRead.state === "partial" ? workRead.value.rows : [];

  // The retro's own cards of the last 12 weeks, by id: each entry carries its suggestions and outcomes.
  const pending = i.doc.pending && i.doc.pending.organisationId === org && i.doc.pending.week === week ? i.doc.pending : null;
  const cardIds = new Set<AgentActionId>();
  for (const e of entries.values()) {
    for (const s of e.suggested) cardIds.add(s.agentActionId as AgentActionId);
    for (const o of e.outcomes) cardIds.add(o.agentActionId as AgentActionId);
    // Cards whose task is still followed, which the 36 newest outcomes may no longer name.
    for (const id of e.following ?? []) cardIds.add(id as AgentActionId);
  }
  for (const p of pending?.picks ?? []) cardIds.add(p.actionId as AgentActionId);
  const actionsRead = await readRetroActions(homeBrand, [...cardIds], regionDb(region));
  // A retry holding picks names a card the cut off try wrote only from this read: without it the
  // pick would be proposed again, and one Work's checks refuse now would wait in Review with no
  // entry naming it. So the try fails, and runs again an hour on.
  if (pending?.picks.length && actionsRead.state !== "read" && actionsRead.state !== "partial") throw new RetroStop("cards");
  const actions: AgentAction[] = actionsRead.state === "read" || actionsRead.state === "partial" ? [...actionsRead.value.values()].filter((a): a is AgentAction => a !== null) : [];
  const cards: RetroCard[] = actions.map((a) => retroCardOf(a, now)).filter((c): c is RetroCard => c !== null && c.week < week);
  const actionOf = new Map(actions.map((a) => [a.id, a]));

  // --- Tasks, by id: the week's reads and delivery moves, those held off, and those cards became ---
  const toRead = taskReads({ cardsAfter: prior?.cardsAfter ?? null, watching: prior?.watching ?? [], cards, rows, homeRegion: region });
  const tasksRead = await readTasks(org, toRead.reads, stores);
  const tasks: Map<string, WorkTask | null> = tasksRead.state === "read" || tasksRead.state === "partial" ? tasksRead.value : new Map();
  const cardsAfter = cardsAfterOf(prior?.cardsAfter ?? null, toRead.cards, (id) => tasks.has(id));
  beforeDeadline("tasks");

  // --- Signals ------------------------------------------------------------------------------------
  const learning: LearningRead = fleetWeeks ? learningSignals(fleetWeeks) : { hasCounts: false, signals: [], loops: [], coverage: null };
  const work = workSignals({
    homeRegion: region,
    homeBrandId: home.brandId,
    orgName,
    rows,
    tasks,
    brandNames,
    checks: checksRead.state === "read" || checksRead.state === "partial" ? checksRead.value : null,
    suggestions: suggestionsRead.state === "read" || suggestionsRead.state === "partial" ? suggestionsRead.value : null,
    sessions: sessionsRead.state === "read" || sessionsRead.state === "partial" ? sessionsRead.value : null,
    ...(isWorkSignalsEnabled() ? { signals: { drafts: draftsRead.state === "read" || draftsRead.state === "partial" ? draftsRead.value : null } } : {}),
    ships: shipsRead.state === "read" || shipsRead.state === "partial" ? shipsRead.value : null,
    window,
    now,
  });
  const deliveryOn = isWorkDeliveryEnabled();
  const followed = new Map<string, FollowedTask | null>([...tasks].map(([id, t]) => [id, t ? followedTask(t) : null]));
  const delivery = deliveryOn ? deliveryWeek(rows, followed) : null;
  const watching = deliveryOn ? nextWatching(prior?.watching ?? [], rows, followed) : (prior?.watching ?? []);
  const held = deliveryOn ? heldOffSignals({ watching, tasks: followed, homeRegion: region, ownRepo: own, brandNames, now }) : [];
  const registry = registryWeek(utcDay(now), prior?.registry.gapKeys ?? null);

  // The repo, through the reader passed in, inside its own budget.
  const followedKeys = cards.filter((c) => c.signal === "checks_failing" && (c.outcome === "open" || c.outcome === "added" || c.outcome === "edited")).map((c) => c.key);
  const checkNames = namesOfKeys(followedKeys, entries.values());
  let repoRead: SourceRepoRead | null = null;
  let repo: RetroRepo | null = null;
  if (deps.readSourceRepo) {
    const firstRun = ![...entries.values()].some((e) => e.repo);
    repoRead = await deps.readSourceRepo(
      {
        home: { organisationId: org, brandId: home.brandId },
        window,
        firstRun,
        branch: i.doc.branch ?? null,
        passing: passingMerges(rows, own),
        statuses: i.doc.statuses ?? null,
        deadlineMs: Math.min(i.deadlineMs, deps.clock() + REPO_BUDGET_MS),
      },
      deps.sourceRepoDeps ?? { stores },
    );
    onGithub(repoRead.calls);
    if ((repoRead.state === "read" || repoRead.state === "partial") && repoRead.week) repo = repoWeek(repoRead.pulls, repoRead.week, repoRead.checks, [...checkNames.values()]);
  }
  const repoPath = repoRead && repoRead.repo ? repoRead.repo : null;
  const vizzy = vizzyRead.state === "read" || vizzyRead.state === "partial" ? vizzyHomeWeek(vizzyRead.value) : null;

  const workFailed = workRead.state === "failed" || workRead.state === "off";
  const all: RetroSignal[] = [
    ...work,
    ...(delivery ? [deliveryLine(delivery, orgName)] : []),
    ...held,
    ...(vizzy ? [vizzyHomeLine(vizzy, homeBrand.name)] : []),
    ...learning.signals,
    ...(repo && repoPath ? repoSignals({ repo, last: last?.repo ?? null, path: repoPath }) : []),
    ...registry.signals,
    ...switchesWeek(utcDay(now)),
  ].map((s) => (workFailed ? { ...s, fires: false } : s));

  // --- Rests and follow ups need cells read again by id ---------------------------------------------
  const cardCells = (c: RetroCard): RetroCell[] => (actionOf.get(c.id as AgentActionId)?.signals ?? []).flatMap((s) => (s.kind === "fleet_cell" ? [cellOfRef(s.ref)].filter((x): x is RetroCell => x !== null) : []));
  const followCards = cards.filter((c) => c.taskId && (c.outcome === "added" || c.outcome === "edited"));
  const cellIds = new Set<string>();
  for (const r of prior?.resting ?? []) for (const c of r.cells ?? []) cellIds.add(c.id);
  for (const c of followCards) for (const cell of cardCells(c)) for (const x of [cell, ...cellsAt([cell], week)]) cellIds.add(x.id);
  // A read that fails reads nothing: a follow up then says the counts weren't read, never a made up reading.
  let fleetRowsFailed = false;
  const fleetRows: ReadonlyMap<string, unknown> =
    loopsOn && cellIds.size
      ? await readLoopsRowsById([...cellIds], deps.controlDb).catch(() => {
          fleetRowsFailed = true;
          return new Map<string, unknown>();
        })
      : new Map<string, unknown>();

  // Which rests began when: the newest earlier week each kind rested in.
  const lastRested = new Map<RetroCardSignal, string>();
  for (const [w, e] of entries) for (const r of e.resting) if (!lastRested.has(r.signal) || lastRested.get(r.signal)! < w) lastRested.set(r.signal, w);
  // Tasks a card became whose follow up is over: dropped, or closed with no check left to read.
  const settled = new Set<string>();
  const settles = (t: WorkTask | null | undefined) => {
    if (t && (t.status === "dropped" || (t.closedAt && !t.check))) settled.add(t.id);
  };
  for (const c of followCards) settles(tasks.get(c.taskId!));

  // --- The pick -----------------------------------------------------------------------------------
  // The rounds a key has had come from the store, not only from the history the entries carry
  // (their 36 newest outcomes): a pick whose id is taken already is that key's earlier card, so it
  // joins the cards and the week is picked again, until every fresh pick is a free id. A card id
  // is the brand's, the key's and the round's only, so one another organisation's retro made in the
  // home brand (before the brand moved) is never this organisation's card: it holds nothing, gives
  // no outcome, and the key's next card takes the round after it (`floors`).
  const known = new Map<AgentActionId, AgentAction>(actions.map((a) => [a.id, a]));
  const free = new Set<AgentActionId>();
  const floors = new Map<string, number>();
  const pickNow = (): PickResult =>
    pickWeek({ week, now, organisationId: org, homeBrandId: home.brandId, signals: all, cards: [...known.values()], settled, rests: prior?.resting ?? [], restRows: fleetRows, lastRested, pending, floors });
  let pick = pickNow();
  for (let n = 0; !pending && n < RETRO_MAX_ROUNDS; n++) {
    const unseen = pick.picks.map((p) => p.actionId as AgentActionId).filter((id) => !known.has(id) && !free.has(id));
    if (!unseen.length) break;
    const found = await readRetroActions(homeBrand, unseen, regionDb(region));
    if (found.state !== "read" && found.state !== "partial") throw new RetroStop("cards");
    const keyOf = new Map(pick.picks.map((p) => [p.actionId as AgentActionId, p.key]));
    const earlier: AgentAction[] = [];
    let passed = false;
    for (const id of unseen) {
      const a = found.value.get(id);
      if (!a) {
        free.add(id);
        continue;
      }
      const key = keyOf.get(id);
      const round = key ? roundForAction(home.brandId, key, id) : null;
      const madeFor = (a.proposal as { retro?: { organisationId?: unknown } } | null)?.retro?.organisationId;
      if (key && round !== null && madeFor !== org) {
        floors.set(key, Math.max(floors.get(key) ?? 0, round + 1));
        passed = true;
        continue;
      }
      earlier.push(a);
    }
    if (!earlier.length && !passed) break;
    for (const a of earlier) {
      known.set(a.id, a);
      const c = retroCardOf(a, now);
      if (c?.taskId && (c.outcome === "added" || c.outcome === "edited")) settles(await getWorkTask(org, c.taskId, region, stores).catch(() => null));
    }
    pick = pickNow();
  }
  beforeDeadline("pick");
  // The picks are kept before any card is written, for this organisation and week only.
  if (!pending && pick.picks.length) {
    await updateRetroLane((d) => (sameHome(d, home) ? { ...d, pending: { organisationId: org, week, picks: pick.picks } } : null), deps.controlDb);
  }

  // --- The cards ----------------------------------------------------------------------------------
  const heldBack = new Set<string>();
  const suggested: RetroEntry["suggested"] = [];
  if (pick.picks.length) {
    const { proposeRetroSuggestion } = await import("@/lib/work/suggestions");
    const workDeps = { ...stores, now: () => now };
    const firing = candidates(all);
    /** A card this organisation's retro made for this very week, by its own title; null for any other. */
    const madeThisWeek = (a: AgentAction | undefined): string | null => {
      const made = a ? (a.proposal as { retro?: { week?: unknown; organisationId?: unknown }; task?: { title?: unknown } } | null) : null;
      return made?.retro?.week === week && made.retro.organisationId === org && typeof made.task?.title === "string" ? made.task.title : null;
    };
    for (const p of pick.picks) {
      beforeDeadline("cards");
      // A card a cut off try of this week wrote is this week's suggestion whatever this try reads:
      // it waits in Review, so the entry names it by the card's own title, and nothing is built or
      // proposed again (its signal may be gone, or Work's own checks may refuse it now).
      const already = pending ? madeThisWeek(actionOf.get(p.actionId as AgentActionId)) : null;
      if (already !== null) {
        suggested.push({ agentActionId: p.actionId, key: p.key, title: already });
        continue;
      }
      const signal = firing.find((s) => s.key === p.key) ?? all.find((s) => s.key === p.key);
      const round = roundForAction(home.brandId, p.key, p.actionId as AgentActionId);
      if (!signal || round === null) {
        heldBack.add(p.key);
        continue;
      }
      // Times before, not entries: one burst fires in entries of weeks in a row.
      const firedBefore = p.signal === "checks_failing" ? checkEpisodesBefore(week, new Set([...entries].filter(([, e]) => e.lines.some((l) => l.key === p.key && l.signal === "checks_failing")).map(([w]) => w))) : undefined;
      const propose = async (originalRefused: boolean) => {
        const built = buildCard(signal, { week, weekEnds, deliveryOn, ...(firedBefore !== undefined ? { firedBefore } : {}), ...(originalRefused ? { originalRefused } : {}) });
        if (!built.ok) return null;
        const r = await proposeRetroSuggestion(
          scope,
          { key: p.key, actionId: p.actionId as AgentActionId, round, task: built.task.task, retro: built.proposal, measureWords: built.task.measureWords, signals: built.task.signals },
          workDeps,
        );
        return { built, r };
      };
      let made = await propose(false);
      // Work's own check refused the original's measure for the follow up: Done is the win.
      if (made && !made.r.ok && p.signal === "read_worse" && made.built.task.task.measure) made = await propose(true);
      if (!made || !made.r.ok) {
        console.warn(`[loops] retro card held: ${p.signal}`);
        heldBack.add(p.key);
        continue;
      }
      // An id taken already is that card: this week's keeps its own title, and an earlier week's is
      // that card, not this week's, so it is listed.
      const title = made.r.value.outcome === "created" ? made.built.task.task.title : madeThisWeek(made.r.value.action);
      if (title === null) {
        heldBack.add(p.key);
        continue;
      }
      suggested.push({ agentActionId: p.actionId, key: p.key, title });
    }
  }

  // --- Follow ups ---------------------------------------------------------------------------------
  const deliveryLook = isWorkDeliveryEnabled();
  const needWeeks = new Set<string>();
  const followItems: Array<{ fu: ReturnType<typeof followUp>; due: string | null }> = [];
  const byWeek = new Map(entries);
  const repoCards = followCards.filter((c) => c.signal === "checks_failing");
  for (const c of repoCards) {
    const t = tasks.get(c.taskId!);
    const from = t ? (ownPull(t, own).mergedAt ?? t.closedAt) : null;
    if (!from) continue;
    for (let w = addWeeks(weekOf(from), -4); w < week && needWeeks.size < ENTRY_READS_MAX; w = addWeeks(w, 1)) if (!byWeek.has(w)) needWeeks.add(w);
  }
  if (needWeeks.size) for (const [w, e] of await readEntries(org, [...needWeeks], region, stores)) byWeek.set(w, e);
  // The cards whose task is still followed: open, done inside its window, or not read this week.
  const following: Array<{ id: AgentActionId; week: string }> = [];
  for (const c of followCards) {
    const t = tasks.get(c.taskId!);
    if (!t) {
      if (!tasks.has(c.taskId!)) following.push({ id: c.id, week: c.week });
      continue;
    }
    const summary = followedTask(t).summary;
    const onForUsersAt = t.delivery?.onForUsersObserved ? (t.delivery.onForUsersAt ?? null) : null;
    const checkDue = t.check?.at ?? null;
    const ownPr = summary?.prs.some((p) => p.provider === "github" && own !== null && p.repo.toLowerCase() === own) ?? false;
    const waitingForUsers = deliveryLook && ownPr && summary?.step !== "on_for_users" && !(checkDue && checkDue <= now.toISOString());
    const input: FollowInput = {
      card: { key: c.key, signal: c.signal, week: c.week },
      task: { id: t.id, ref: t.ref, title: t.region === region ? t.title : null, status: t.status, closedAt: t.closedAt },
      measureKind: t.measure?.kind ?? null,
      lookStart: lookStart(t, { delivery: deliveryLook }),
      onForUsersAt,
      waitingForUsers,
      work: { due: checkDue, read: c.signal === "read_worse" ? await newestRead(org, t, stores).catch(() => null) : null },
      week,
    };
    if (c.signal === "plan_stall" || c.signal === "learner_failing" || c.signal === "stamps_lost" || c.signal === "lane_behind") {
      const cells = cardCells(c);
      if (!loopsOn) input.fleetUnread = "off";
      else if (fleetRowsFailed) input.fleetUnread = "failed";
      else if (cells.length) input.fleet = { cells, rows: fleetRows };
    }
    if (c.signal === "held_off") {
      const original = taskOfKey(c.key);
      const o = original ? tasks.get(original) : null;
      if (o) input.original = { ref: o.ref, state: o.status === "dropped" ? "dropped" : followedTask(o).summary?.step === "on_for_users" ? "on" : "held" };
    }
    if (c.signal === "checks_failing") {
      const name = checkNames.get(c.key);
      const branch = repo?.branch ?? [...byWeek.entries()].sort(([a], [b]) => b.localeCompare(a)).find(([, e]) => e.repo)?.[1].repo?.branch ?? null;
      if (name && branch) {
        const weeks: RepoWeekCounts[] = [];
        for (const [w, e] of byWeek) if (e.repo && e.repo.branch === branch) weeks.push({ week: w, merged: e.repo.merged, failed: e.repo.checksFailing.find((x) => x.name === name)?.n ?? 0, fixes: e.repo.fixes, reverts: e.repo.reverts });
        if (repo && repo.branch === branch) weeks.push({ week, merged: repo.merged, failed: repo.checksFailing.find((x) => x.name === name)?.n ?? 0, fixes: repo.fixes, reverts: repo.reverts });
        const pull = ownPull(t, own);
        input.repo = { name, pr: pull.pr, mergedAt: pull.mergedAt, weeks };
      }
    }
    const fu = followUp(input);
    if (fu || (!t.closedAt && t.status !== "dropped")) following.push({ id: c.id, week: c.week });
    followItems.push({ fu, due: checkDue });
  }
  const follow = followUps(followItems);
  beforeDeadline("entry");

  // --- The entry ----------------------------------------------------------------------------------
  const unanswered = new Set<Region>([
    ...(workRead.state === "read" || workRead.state === "partial" ? workRead.unanswered : []),
    ...(tasksRead.state === "read" || tasksRead.state === "partial" ? tasksRead.unanswered : []),
    ...(checksRead.state === "read" || checksRead.state === "partial" ? checksRead.unanswered : []),
    ...(draftsRead.state === "read" || draftsRead.state === "partial" ? draftsRead.unanswered : []),
    ...(shipsRead.state === "read" || shipsRead.state === "partial" ? shipsRead.unanswered : []),
  ]);
  const suggestionsState: { state: RetroReadState; why?: string } =
    actionsRead.state === "failed" || suggestionsRead.state === "failed" || draftsRead.state === "failed"
      ? { state: "failed", why: "error" }
      : actionsRead.state === "partial" || draftsRead.state === "partial" || (suggestionsRead.state === "partial" && suggestionsRead.unanswered.length)
        ? { state: "partial" }
        : suggestionsRead.state === "partial"
          ? { state: "partial", why: "suggestions_cut" }
          : { state: "read" };
  const sources: Record<RetroSource, { state: RetroReadState; why?: string }> = {
    fleet: loopsOn ? (fleetWeeks ? { state: "read" } : { state: "failed", why: "error" }) : { state: "off", why: "loops_off" },
    // More tasks than a run reads: the Read line says Work was read in part.
    work: (workRead.state === "read" || workRead.state === "partial") && (tasksRead.state === "read" || tasksRead.state === "partial") && tasksRead.cut ? { state: "partial", why: "tasks_cut" } : stateOf(workRead),
    delivery: deliveryOn ? (workRead.state === "read" || workRead.state === "partial" ? { state: workRead.state } : { state: "failed", why: "error" }) : { state: "off", why: "delivery_off" },
    suggestions: suggestionsState,
    registry: { state: "read" },
    repo: repoState(repoRead),
    vizzy_home: stateOf(vizzyRead),
    vizzy_fleet: { state: "not_yet" },
  };
  const readBranch = repoRead && (repoRead.state === "read" || repoRead.state === "partial") ? repoRead.branch : null;
  const read: RetroRead = {
    sources,
    regionsMissing: [...unanswered],
    repo: repoPath ? { path: repoPath, branch: repo?.branch ?? readBranch } : null,
    counted: repoRead?.state === "partial" ? repoRead.counted : null,
    coverage: learning.coverage,
  };
  const lines = entryLines(pick.lines, heldBack);
  const draft: RetroEntry = {
    week,
    weekEnds,
    read,
    lines,
    suggested,
    outcomes: pick.outcomes,
    followUps: follow.followUps,
    followUpsMore: follow.more,
    resting: pick.resting.map((r) => r.rest).slice(0, RETRO_LIMITS.resting),
    watching,
    following: following
      .sort((a, b) => b.week.localeCompare(a.week) || a.id.localeCompare(b.id))
      .slice(0, RETRO_LIMITS.following)
      .map((x) => x.id),
    ...(cardsAfter ? { cardsAfter } : {}),
    ...(repo ? { repo } : {}),
    ...(delivery ? { delivery } : {}),
    ...(vizzy ? { vizzyHome: vizzy } : {}),
    ...(sessionsRead.state === "read" || sessionsRead.state === "partial" ? { sessions: sessionsRead.value } : {}),
    registry: registry.registry,
    loops: learning.loops,
    declineShare: pick.declineShare,
  };
  const entry = RetroEntrySchema.safeParse(draft);
  if (!entry.success) {
    console.warn(`[loops] retro entry invalid: ${entry.error.issues[0]?.path.join(".") ?? "unknown"}`);
    throw new RetroStop("entry_invalid");
  }
  const saved = await appendRetroRow(
    {
      id: i.entryId,
      organisationId: org,
      brandId: null,
      region,
      day: dayIn(now, tz),
      at: now.toISOString(),
      source: { who: { kind: "system", id: null }, tool: RETRO_LOG_TOOL, session: null },
      kind: "retro",
      retro: entry.data,
    },
    stores,
  );
  return {
    written: saved.written,
    lines: entry.data.lines.length,
    suggested: entry.data.suggested.length,
    statuses: repoRead && (repoRead.state === "read" || repoRead.state === "partial") ? repoRead.statusesRead : null,
  };
}
