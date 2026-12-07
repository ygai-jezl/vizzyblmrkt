import { kindView, orgsView, showsThings, type KindView, type OrgsView } from "../fleetView";
import { planLabel, type LoopsWeekRows } from "../loopsSection";
import { kindLabel, reasonWords } from "../reasonWords";
import { LOOP_RULES, LOOPS } from "../registry";
import { ROW_KINDS, rowLine, STAGES, STUCK_STEPS, type Stage, type StuckStep } from "../stages";
import { RETRO_LIMITS, type RetroCell, type RetroRead, type RetroRef, type RetroSignal } from "./types";
import { fitLine, listWords, orgsCount, orgsWords, percentWords, plural } from "./words";

/**
 * The weekly retro's learning signals (learning loops step 6, section 6 of the plan), pure: read
 * from the counts across brands (`fleet_cells`) of the closed week and the week before, which the
 * lane reads through the Loops section's reader and passes in. This file imports nothing from
 * src/lib/tenant/fleetCells.ts.
 *
 * - `plan_stall`: every organisation on a plan that reached Stamped or Signalled is stuck there,
 *   at least LOOP_RULES.stallAllStuck of them (the Loops section's amber), or at least half of
 *   those that reached the step, from LOOP_RULES.stallHalf.orgs stuck. A stall under that is a
 *   `stall_under` line.
 * - `learner_failing`: refusals with reason error in 2 closed weeks running, in at least
 *   LOOP_RULES.learnerFailing.orgs organisations each week.
 * - `stamps_lost`: stamp coverage under LOOP_RULES.stampsLost.coverage for a kind made in at least
 *   10 organisations (and saved in 10, the coverage's own floor). At or over it, a kind that learns
 *   gets a `kind_week` line.
 * - `lane_behind`: brands visited under 90% of those listed, or a fold behind, 2 weeks running.
 * - Lines: learned looks waiting for a check, Go back cards, and the Loops section's week in words.
 *
 * Every count of organisations in words goes through orgsWords, so one under 10 reads "fewer than
 * 10". A signal's `value` and `cells` keep the raw counts, in memory only: its number for the wake
 * rule, and the cells a rest reads again by id.
 */

const STEP: Record<Stage, string> = { stamped: "Stamped", signalled: "Signalled", learning: "Learning", checked: "Checked" };

type Tree = Record<string, unknown>;
const isObj = (v: unknown): v is Tree => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** A raw count at a path of a row's counts, 0 when missing. */
const rawAt = (n: unknown, ...path: string[]): number => {
  const v = path.reduce<unknown>((node, k) => (isObj(node) ? node[k] : undefined), n);
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
};

/** A row's id across brands, as fleetCellId builds it: `fh:<kind>:<week>` or `fh:_orgs:<week>`. */
const rowId = (row: string, week: string) => `fh:${row}:${week}`;
const cell = (row: string, week: string, path: string, n: number): RetroCell & { n: number } => ({ id: rowId(row, week), cell: path, n });
const cellRef = (c: RetroCell): RetroRef => ({ kind: "fleet_cell", ref: `${c.id}|${c.cell}` });
const lineRef = (row: string): RetroRef[] => (Object.hasOwn(LOOPS, row) ? [{ kind: "loop_line", ref: row }] : []);

/** The rows that learn, as the Loops section shows them first. */
const LEARNING_ROWS: readonly string[] = ROW_KINDS.filter((r) => rowLine(r).learns);

interface WeekViews {
  week: string;
  orgs: OrgsView;
  views: ReadonlyMap<string, KindView>;
  raw: LoopsWeekRows;
}

function viewsOf(w: LoopsWeekRows): WeekViews {
  return { week: w.week, orgs: orgsView(w.orgs), views: new Map(ROW_KINDS.map((r) => [r, kindView(w.rows.get(r))])), raw: w };
}

/** Whether a week has counts at all: organisations that reported, or brands the lane listed or visited, or its fold alarm. */
export function weekHasCounts(orgs: OrgsView): boolean {
  return orgs.orgs > 0 || orgs.listed > 0 || orgs.visited > 0 || orgs.foldBehindWeeks !== null;
}

/** The lane is behind: brands visited under 90% of those listed, or a fold behind. */
function laneBehind(orgs: OrgsView): boolean {
  return (orgs.listed > 0 && orgs.visited / orgs.listed < LOOP_RULES.laneBehind.visited) || orgs.foldBehindWeeks !== null;
}

function stallSignals(w: WeekViews): RetroSignal[] {
  const out: RetroSignal[] = [];
  for (const row of LEARNING_ROWS) {
    const kv = w.views.get(row)!;
    const label = kindLabel(row);
    for (const p of Object.keys(kv.plans).sort()) {
      const stall = kv.plans[p]!;
      for (const step of STUCK_STEPS) {
        const stuck = stall.stuck[step];
        if (stuck === 0) continue;
        const reached = stall.reached[step];
        const amber = stall.amber.includes(step);
        const half = stuck >= LOOP_RULES.stallHalf.orgs && reached > 0 && stuck / reached >= LOOP_RULES.stallHalf.share;
        const fires = (amber && stuck >= LOOP_RULES.stallAllStuck) || half;
        const next = STAGES[STAGES.indexOf(step) + 1]!;
        const top = stall.topReason[step];
        const signal = fires ? "plan_stall" : "stall_under";
        out.push({
          signal,
          family: "learning",
          key: `${signal}:${row}:${p}:${step}`,
          words: fitLine(`${label}, ${planLabel(p)}: ${stallWords(step, next, stuck, reached, amber, half)}${top ? ` Top reason: ${reasonWords(top, "inline")}.` : ""}`),
          refs: [cellRef(cell(row, w.week, `stuck.${step}.p.${p}`, stuck)), ...lineRef(row)],
          who: [],
          value: stuck,
          cells: [cell(row, w.week, `stuck.${step}.p.${p}`, stuck), cell(row, w.week, `st.${step}.p.${p}`, reached)],
          fires,
          // The task's facts: whether the cell was under 10 organisations, never how many.
          ...(fires ? { card: { signal: "plan_stall" as const, kind: row, plan: p, step, few: stuck < LOOP_RULES.cellOrgs } } : {}),
        });
      }
    }
  }
  return out;
}

/** A stall in words, every count of organisations floored. */
function stallWords(step: StuckStep, next: Stage, stuck: number, reached: number, amber: boolean, half: boolean): string {
  const at = STEP[step];
  if (amber) {
    const who = stuck >= LOOP_RULES.cellOrgs ? `all ${orgsWords(stuck)} that reached ${at} are` : `every organisation that reached ${at} is`;
    const few = stuck >= LOOP_RULES.cellOrgs ? "" : ` ${orgsWords(stuck)[0]!.toUpperCase()}${orgsWords(stuck).slice(1)}.`;
    return `${who} stuck there, none ${STEP[next]} for ${LOOP_RULES.stallDays} days.${few}`;
  }
  if (reached >= LOOP_RULES.cellOrgs) return `${orgsCount(stuck)} of the ${orgsWords(reached)} that reached ${at} ${stuck === 1 ? "is" : "are"} stuck there.`;
  return `${half || stuck / reached >= LOOP_RULES.stallHalf.share ? "half or more" : "some"} of the organisations that reached ${at} are stuck there, ${orgsWords(stuck)}.`;
}

function failingSignals(now: WeekViews, before: WeekViews | null): RetroSignal[] {
  if (!before) return [];
  const out: RetroSignal[] = [];
  for (const row of ROW_KINDS) {
    const errNow = now.views.get(row)!.refused.error ?? 0;
    const errBefore = before.views.get(row)!.refused.error ?? 0;
    if (errNow < LOOP_RULES.learnerFailing.orgs || errBefore < LOOP_RULES.learnerFailing.orgs) continue;
    const c = cell(row, now.week, "refused.error", errNow);
    out.push({
      signal: "learner_failing",
      family: "learning",
      key: `learner_failing:${row}`,
      words: fitLine(`${kindLabel(row)}: learning failed in ${orgsWords(errNow)} this week, and the week before, because ${reasonWords("error", "inline")}.`),
      refs: [cellRef(c), ...lineRef(row)],
      who: [],
      value: errNow,
      cells: [c, cell(row, before.week, "refused.error", errBefore)],
      fires: true,
      card: { signal: "learner_failing", kind: row, few: errNow < LOOP_RULES.cellOrgs },
    });
  }
  return out;
}

function stampSignals(w: WeekViews): RetroSignal[] {
  const out: RetroSignal[] = [];
  for (const row of ROW_KINDS) {
    const kv = w.views.get(row)!;
    const coverage = kv.things?.coverage ?? null;
    if (coverage === null || !showsThings(kv.covOrgs) || kv.madeOrgs < LOOP_RULES.stampsLost.orgs) continue;
    const n = w.raw.rows.get(row);
    const cells = [cell(row, w.week, "cov.stamped", rawAt(n, "cov", "stamped")), cell(row, w.week, "cov.unstamped", rawAt(n, "cov", "unstamped")), cell(row, w.week, "cov.lost", rawAt(n, "cov", "lost"))];
    const label = kindLabel(row);
    if (coverage < LOOP_RULES.stampsLost.coverage) {
      out.push({
        signal: "stamps_lost",
        family: "learning",
        key: `stamps_lost:${row}`,
        words: fitLine(`${label}: ${percentWords(coverage)} of saves kept their stamp this week, under ${percentWords(LOOP_RULES.stampsLost.coverage)}, in ${orgsWords(kv.covOrgs)}.`),
        refs: [...cells.map(cellRef), ...lineRef(row)].slice(0, RETRO_LIMITS.refs),
        who: [],
        value: 1 - coverage,
        cells,
        fires: true,
        card: { signal: "stamps_lost", kind: row },
      });
    } else if (LEARNING_ROWS.includes(row)) {
      out.push({ signal: "kind_week", family: "learning", key: `kind_week:${row}`, words: fitLine(`${label}: ${percentWords(coverage)} of saves kept their stamp this week.`), refs: lineRef(row), who: [], value: 1 - coverage, cells, fires: false });
    }
  }
  return out;
}

function laneSignal(now: WeekViews, before: WeekViews | null): RetroSignal[] {
  if (!before || !laneBehind(now.orgs) || !laneBehind(before.orgs)) return [];
  const o = now.orgs;
  const notVisited = o.listed > 0 ? Math.max(0, 1 - o.visited / o.listed) : 0;
  const share = o.listed > 0 && o.visited < o.listed && showsThings(o.orgs) ? ` The lane visited ${percentWords(o.visited / o.listed)} of listed brands this week.` : "";
  const fold = o.foldBehindWeeks !== null ? ` The oldest week not yet added up is ${o.foldBehindWeeks >= 10 ? "10 weeks or more" : plural(o.foldBehindWeeks, "week", "weeks")} behind.` : "";
  const cells = [cell("_orgs", now.week, "visited", o.visited), cell("_orgs", now.week, "listed", o.listed)];
  return [
    {
      signal: "lane_behind",
      family: "learning",
      key: "lane_behind",
      words: fitLine(`Learning runs are behind, 2 weeks running.${share}${fold}`),
      refs: cells.map(cellRef),
      who: [],
      value: notVisited,
      cells,
      fires: true,
      card: { signal: "lane_behind" },
    },
  ];
}

function waitingLines(w: WeekViews): RetroSignal[] {
  const out: RetroSignal[] = [];
  for (const row of LEARNING_ROWS) {
    if (!rowLine(row).checks) continue;
    const kv = w.views.get(row)!;
    const raw = rawAt(w.raw.rows.get(row), "wait", "orgs");
    if (raw === 0) continue;
    const label = kindLabel(row);
    const m = kv.waiting?.longestMonths ?? null;
    const words =
      kv.waiting && showsThings(kv.waiting.orgs)
        ? `${label}: ${orgsWords(kv.waiting.orgs)} have a learned look waiting for a first check${m === null ? "" : m >= 24 ? ", the longest 2 years or more" : m === 0 ? ", the longest under a month" : `, the longest ${plural(m, "month", "months")}`}.`
        : `${label}: learned looks are waiting for a first check in ${orgsWords(raw)}. The Loops section shows the count and the longest wait.`;
    out.push({ signal: "looks_waiting", family: "learning", key: `looks_waiting:${row}`, words: fitLine(words), refs: lineRef(row), who: [], value: raw, cells: [cell(row, w.week, "wait.orgs", raw)], fires: false });
  }
  return out;
}

function cardLines(w: WeekViews): RetroSignal[] {
  return LEARNING_ROWS.flatMap((row) => {
    const n = w.views.get(row)!.cardOrgs;
    if (n === 0) return [];
    return [{ signal: "go_back_cards", family: "learning", key: `go_back_cards:${row}`, words: fitLine(`${kindLabel(row)}: Go back cards in ${orgsWords(n)}.`), refs: lineRef(row), who: [], value: n, cells: [cell(row, w.week, "cards.orgs", n)], fires: false } satisfies RetroSignal];
  });
}

/** The Loops section's week in words, every count of organisations and brands floored: the entry's `loops`. */
function loopsWords(w: WeekViews): string[] {
  const o = w.orgs;
  const out: string[] = [];
  const big = showsThings(o.orgs);
  out.push(`Organisations that sent counts this week: ${orgsCount(o.orgs)}.`);
  if (o.listed > 0) out.push(big ? `Brands visited: ${o.visited} of ${o.listed}; ${o.reported} reported.` : o.reported >= o.listed ? "Every listed brand reported." : "Some listed brands haven't reported yet.");
  if (o.foldBehindWeeks !== null) out.push(`The oldest week not yet added up is ${o.foldBehindWeeks >= 10 ? "10 weeks or more" : plural(o.foldBehindWeeks, "week", "weeks")} behind.`);
  for (const row of LEARNING_ROWS) {
    const s = w.views.get(row)!.stages;
    if (s.stamped === 0) continue;
    const steps = STAGES.filter((st) => st !== "checked" || rowLine(row).checks).map((st) => `${STEP[st]} ${orgsCount(s[st])}`);
    out.push(`${kindLabel(row)}, organisations at each step: ${listWords(steps)}.`);
  }
  const reasons = Object.entries(o.refused)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([k, n]) => `${reasonWords(k, "inline")}, ${orgsWords(n)}`);
  if (reasons.length) out.push(`Why learners didn't learn: ${reasons.join("; ")}.`);
  return out.map((l) => fitLine(l)).slice(0, RETRO_LIMITS.loops);
}

/** What the learning read gives the retro: its signals and lines, the Loops section's week in words, and the Read line's coverage. */
export interface LearningRead {
  /** Whether the closed week has counts at all. */
  hasCounts: boolean;
  signals: RetroSignal[];
  loops: string[];
  coverage: RetroRead["coverage"];
}

/**
 * The learning signals from the closed week's rows and the week before's (`weeks`, newest first,
 * as readLoopsWeeks gives them). The Read line's brand count shows its numbers only from 10
 * organisations; under that it says only whether every listed brand reported.
 */
export function learningSignals(weeks: readonly LoopsWeekRows[]): LearningRead {
  const now = weeks[0] ? viewsOf(weeks[0]) : null;
  if (!now || !weekHasCounts(now.orgs)) return { hasCounts: false, signals: [], loops: [], coverage: null };
  const before = weeks[1] && weekHasCounts(orgsView(weeks[1].orgs)) ? viewsOf(weeks[1]) : null;
  const o = now.orgs;
  const all = o.reported >= o.listed;
  const signals = [...stallSignals(now), ...failingSignals(now, before), ...stampSignals(now), ...laneSignal(now, before), ...waitingLines(now), ...cardLines(now)];
  const loops = loopsWords(now);
  if (loops.length) signals.push({ signal: "loops_week", family: "learning", key: "loops_week", words: `The Loops section's week, in words (${plural(loops.length, "line", "lines")}).`, refs: [], who: [], value: loops.length, cells: [], fires: false });
  return { hasCounts: true, signals, loops, coverage: showsThings(o.orgs) ? { all, reported: o.reported, listed: o.listed } : { all } };
}
