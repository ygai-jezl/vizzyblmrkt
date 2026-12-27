import { DECLINE_WHY_LABEL } from "@/lib/work/screenWords";
import type { ShipPath } from "@/lib/work/shipPath/types";
import { shipTimeWords } from "@/lib/work/shipPath/words";
import { SET_BY_MEASURE, type WorkLogRow, type WorkLogRowOf, type WorkRead, type WorkTask, type WorkWho } from "@/lib/work/types";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { roundForAction } from "./pick";
import { isFixPull } from "./repo";
import { DRAFT_WAIT_DAYS, FIX_AFTER_DAYS, RETRO_IDS, RETRO_LIMITS, type RetroRef, type RetroSignal, type RetroWho } from "./types";
import { dayWords, fitLine, listWords, plural, refsWords, regionWords } from "./words";

/**
 * The weekly retro's Work signals (learning loops step 6, section 6 of the plan), pure: read from
 * the home organisation's Log rows for the closed week (every region, read lean), the tasks they
 * name (read by id), its unread checks, its task suggestions and its coding sessions.
 *
 * - `read_worse`, a card signal: a measure's check read Worse this week, on a task in the home
 *   brand's region, oldest first. A Worse read on a task that came from the retro's own follow up of
 *   a Worse read is listed, never suggested (follow ups of follow ups, plan section 4): the card's
 *   id is its key's (`read_worse:<original>`, in the home brand), found from the original the
 *   task's evidence names. A task from any other retro card is followed up like any other.
 * - Lines: a Worse read in another region (by ref and region only: text is copied only from the
 *   home brand's region), wins, the week's reads, checks unread more than 7 days after they came
 *   due, decisions where the recommended pick was overruled, plans sent back, task suggestions from
 *   Vizzy and coding agents, and coding sessions. With WORK_SIGNALS_ENABLED on, also the tasks
 *   whose fix merged within 3 days of a feature on the same task, from the pull requests their
 *   delivery line keeps, and coding agents' drafted decisions waiting more than 3 days. With
 *   WORK_SHIP_PATH_ENABLED on, also how long this copy's own code takes from a merge to its users
 *   and how many of its steps people take, from the path Work learned.
 *
 * People are kept as ids (`who`) and named when read.
 */

const DAY_MS = 86_400_000;
/** A check unread this long after it came due is listed. */
export const UNREAD_CHECK_DAYS = 7;
/** Wins listed a week, newest first. */
const WINS = 5;

const READ_WORDS = { better: "Better", same: "Same", worse: "Worse", too_soon: "Too soon to tell" } as const satisfies Record<WorkRead, string>;

/** A row's writer as the retro keeps it: a person or a Work key by id, or Vizzy; the system names nobody. */
export function whoOf(w: WorkWho): RetroWho | null {
  if (w.kind === "vizzy") return { kind: "vizzy", id: null };
  if ((w.kind === "person" || w.kind === "coding_agent") && w.id && RETRO_IDS.member.test(w.id)) return { kind: w.kind, id: w.id };
  return null;
}

const taskRef = (id: string): RetroRef => ({ kind: "work_task", ref: id });
const logRef = (id: string): RetroRef => ({ kind: "work_log", ref: id });

/**
 * Whether a task was added from the retro's own follow up of a Worse read: its card's id is round
 * r of `read_worse:<original>` in the home brand, for an original the task's evidence names.
 */
function fromRetroFollowUp(t: WorkTask, homeBrandId: string): boolean {
  const o = t.origin;
  if (o.kind !== "suggestion" || o.agent !== "retro") return false;
  return o.evidence.some((e) => e.kind === "work_task" && roundForAction(homeBrandId, `read_worse:${e.ref}`, o.agentActionId as AgentActionId) !== null);
}

export interface WorkWeekInput {
  /** The home brand's region: only its tasks' words are copied. */
  homeRegion: Region;
  /** The home brand, whose agent_actions hold the retro's cards. */
  homeBrandId: string;
  /** The home organisation's name, as the Log shows it ("Acme"). */
  orgName: string;
  /** The closed week's Log rows, every region, lean. */
  rows: readonly WorkLogRow[];
  /** The tasks those rows name, by id. A task not read leaves its rows out of words. */
  tasks: ReadonlyMap<string, WorkTask | null>;
  /** Brand names by id, for "Open it in Acme Europe". */
  brandNames: ReadonlyMap<string, string>;
  /** The organisation's tasks with a check (listWorkChecks); null when not read. */
  checks: readonly WorkTask[] | null;
  /** Task suggestions (`work_task.suggest`) at the home organisation's brands; null when not read. */
  suggestions: readonly AgentAction[] | null;
  /** Coding sessions started this week and those not linked to a task; null when not read. */
  sessions: { started: number; unlinked: number } | null;
  /** The two lines from Work's signals: left out, as with WORK_SIGNALS_ENABLED off, neither is made. */
  signals?: {
    /** Decisions coding agents drafted that wait now, by task; null when not read. */
    drafts: ReadonlyArray<{ taskId: string; ref: number; at: string }> | null;
  };
  /** How this copy's own repo ships, as Work learned it (WORK_SHIP_PATH_ENABLED): left out or null, no line is made. */
  ships?: ShipPath | null;
  /** The closed week, [from, to). */
  window: { from: string; to: string };
  now: Date;
}

type ReadRow = WorkLogRowOf<"check"> & { check: { read: WorkRead } };

function weekReads(rows: readonly WorkLogRow[]): ReadRow[] {
  return rows
    .filter((r): r is ReadRow => r.kind === "check" && r.check.action === "read" && r.check.which !== null && r.check.read !== null)
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

/** Where a task is open: its brand, else the brand it was added from. */
const brandOf = (t: WorkTask, names: ReadonlyMap<string, string>): string => names.get(t.brandId ?? t.addedFrom) ?? `its brand in ${regionWords(t.region)}`;

function readSignals(input: WorkWeekInput): RetroSignal[] {
  const reads = weekReads(input.rows);
  const worse = reads.filter((r) => r.check.read === "worse");
  const out: RetroSignal[] = [];
  for (const r of worse) {
    const t = input.tasks.get(r.taskId);
    if (!t) continue;
    const who = whoOf(r.source.who);
    const base = { family: "work" as const, who: who ? [who] : [], value: worse.length, cells: [], refs: [taskRef(t.id), logRef(r.id)] };
    const day = dayWords(r.day);
    if (t.region !== input.homeRegion) {
      out.push({ ...base, signal: "worse_elsewhere", key: `worse_elsewhere:${t.id}`, words: fitLine(`#${t.ref}, in ${regionWords(t.region)}, read Worse on ${day}. Open it in ${brandOf(t, input.brandNames)} to follow it up.`), fires: false });
    } else if (fromRetroFollowUp(t, input.homeBrandId)) {
      out.push({ ...base, signal: "read_worse", key: `read_worse:${t.id}`, words: fitLine(`#${t.ref} ${t.title} read Worse on ${day}. It came from the weekly retro, which follows it up.`), fires: false });
    } else {
      out.push({
        ...base,
        signal: "read_worse",
        key: `read_worse:${t.id}`,
        words: fitLine(`Follow up #${t.ref} ${t.title}: read Worse on ${day}.`),
        fires: true,
        card: { signal: "read_worse", task: { id: t.id, ref: t.ref, title: t.title, brandId: t.brandId, region: t.region }, day: r.day, measure: t.measure },
      });
    }
  }
  // Wins, newest first: a title only from the home brand's region.
  const wins = reads.filter((r) => r.check.read === "better").reverse();
  for (const r of wins.slice(0, WINS)) {
    const t = input.tasks.get(r.taskId);
    if (!t) continue;
    const words = t.region === input.homeRegion ? `Win: #${t.ref} ${t.title} read Better on ${dayWords(r.day)}.` : `Win: #${t.ref}, in ${regionWords(t.region)}, read Better on ${dayWords(r.day)}.`;
    const who = whoOf(r.source.who);
    out.push({ signal: "win", family: "work", key: `win:${t.id}`, words: fitLine(words), refs: [taskRef(t.id), logRef(r.id)], who: who ? [who] : [], value: wins.length, cells: [], fires: false });
  }
  if (reads.length) {
    const parts = (Object.keys(READ_WORDS) as WorkRead[]).flatMap((k) => {
      const of = reads.filter((r) => r.check.read === k);
      if (!of.length) return [];
      const away = new Map<Region, number>();
      for (const r of of) if (r.region !== input.homeRegion) away.set(r.region, (away.get(r.region) ?? 0) + 1);
      const where = [...away.entries()].map(([region, n]) => `${n} in ${regionWords(region)}`);
      return [`${READ_WORDS[k]} ${of.length}${where.length ? ` (${listWords(where)})` : ""}`];
    });
    out.push({ signal: "reads", family: "work", key: "reads", words: fitLine(`Reads this week: ${parts.join(", ")}.`), refs: [], who: [], value: reads.length, cells: [], fires: false });
  }
  return out;
}

function uncheckedLine(input: WorkWeekInput): RetroSignal[] {
  if (!input.checks) return [];
  const due = input.now.getTime() - UNREAD_CHECK_DAYS * DAY_MS;
  const late = input.checks
    .filter((t) => t.check?.setBy === SET_BY_MEASURE && t.check.at !== null && Date.parse(t.check.at) < due)
    .sort((a, b) => (a.check!.at ?? "").localeCompare(b.check!.at ?? "") || a.ref - b.ref);
  if (!late.length) return [];
  const named = late.slice(0, RETRO_LIMITS.refs);
  const more = late.length - named.length;
  return [
    {
      signal: "checks_unread",
      family: "work",
      key: "checks_unread",
      words: fitLine(`${plural(late.length, "check is", "checks are")} still unread more than ${UNREAD_CHECK_DAYS} days after ${late.length === 1 ? "it" : "they"} came due: ${refsWords(named.map((t) => t.ref))}${more ? ` and ${more} more` : ""}.`),
      refs: named.map((t) => taskRef(t.id)),
      who: [],
      value: late.length,
      cells: [],
      fires: false,
    },
  ];
}

function decisionLines(input: WorkWeekInput): RetroSignal[] {
  const rows = input.rows.filter((r): r is WorkLogRowOf<"decision"> => r.kind === "decision");
  // A changed mind is a new row replacing the first: count each decision once, as it stands.
  const replaced = new Set(rows.map((r) => r.decision.replaces).filter((id): id is string => id !== null));
  const current = rows.filter((r) => !replaced.has(r.id));
  const out: RetroSignal[] = [];
  const decisions = current.filter((r) => r.decision.plan === null);
  if (decisions.length) {
    const over = decisions.filter((r) => r.decision.agreed === false);
    const vizzy = over.filter((r) => r.decision.recommended?.by.kind === "vizzy").length;
    const agents = over.length - vizzy;
    const by = [vizzy ? `Vizzy's ${vizzy}` : null, agents ? `a coding agent's ${agents}` : null].filter((x): x is string => x !== null);
    const words = over.length
      ? `Decisions: ${decisions.length} recorded. The recommended pick was overruled in ${over.length}: ${listWords(by)}.`
      : `Decisions: ${decisions.length} recorded, none overruling a recommended pick.`;
    const who = over.flatMap((r) => (r.decision.chosen ? [{ kind: "person" as const, id: r.decision.chosen.by }] : [])).filter((w) => RETRO_IDS.member.test(w.id));
    out.push({
      signal: "decision_overruled",
      family: "work",
      key: "decision_overruled",
      words: fitLine(words),
      refs: over.slice(0, RETRO_LIMITS.refs).map((r) => logRef(r.id)),
      who: [...new Map(who.map((w) => [w.id, w])).values()].slice(0, RETRO_LIMITS.who),
      value: over.length,
      cells: [],
      fires: false,
    });
  }
  const plans = current.filter((r) => r.decision.plan !== null && r.decision.chosen !== null);
  if (plans.length) {
    const n = (o: string) => plans.filter((r) => r.decision.chosen!.option === o).length;
    const parts = [`${n("a")} approved`, `${n("b")} sent back with Change it`, ...(n("c") ? [`${n("c")} put off with Not now`] : [])];
    out.push({ signal: "plan_sent_back", family: "work", key: "plan_sent_back", words: fitLine(`Plans: ${listWords(parts)}.`), refs: plans.filter((r) => r.decision.chosen!.option === "b").slice(0, RETRO_LIMITS.refs).map((r) => logRef(r.id)), who: [], value: n("b"), cells: [], fires: false });
  }
  return out;
}

function suggestionLine(input: WorkWeekInput): RetroSignal[] {
  if (!input.suggestions) return [];
  const week = input.suggestions.filter((a) => a.createdAt >= input.window.from && a.createdAt < input.window.to);
  if (!week.length) return [];
  const part = (agent: "vizzy" | "coding_agent", name: string): string | null => {
    const of = week.filter((a) => a.agent === agent);
    if (!of.length) return null;
    const added = of.filter((a) => a.state === "acted");
    const edited = added.filter((a) => Array.isArray(a.result?.edited) && (a.result!.edited as unknown[]).length > 0).length;
    const dismissed = of.filter((a) => a.state === "declined" && a.declined?.reason === "dismissed");
    const why = Object.entries(DECLINE_WHY_LABEL)
      .map(([k, label]) => [label, dismissed.filter((a) => a.declined?.why === k).length] as const)
      .filter(([, n]) => n > 0)
      .map(([label, n]) => `${label} ${n}`);
    const expired = of.filter((a) => a.state === "declined" && a.declined?.reason !== "dismissed").length;
    const waiting = of.filter((a) => a.state === "proposed" || a.state === "approved").length;
    const bits = [
      `${of.length} made`,
      added.length ? `${added.length} added${edited ? ` (${edited} edited first)` : ""}` : null,
      dismissed.length ? `${dismissed.length} dismissed${why.length ? ` (${why.join(", ")})` : ""}` : null,
      expired ? `${expired} expired` : null,
      waiting ? `${waiting} waiting` : null,
    ].filter((x): x is string => x !== null);
    return `${name} ${bits.join(", ")}`;
  };
  const parts = [part("vizzy", "Vizzy"), part("coding_agent", "coding agents")].filter((x): x is string => x !== null);
  if (!parts.length) return [];
  return [{ signal: "task_suggestions", family: "work", key: "task_suggestions", words: fitLine(`Task suggestions at ${input.orgName}: ${parts.join("; ")}.`), refs: [], who: [], value: week.length, cells: [], fires: false }];
}

function sessionLine(input: WorkWeekInput): RetroSignal[] {
  const s = input.sessions;
  if (!s || (s.started === 0 && s.unlinked === 0)) return [];
  return [
    {
      signal: "sessions",
      family: "work",
      key: "sessions",
      words: fitLine(`Coding sessions: ${s.started} started this week; ${s.unlinked === 0 ? "every one linked to a task" : `${s.unlinked} not linked to a task`}.`),
      refs: [],
      who: [],
      value: s.unlinked,
      cells: [],
      fires: false,
    },
  ];
}

const tasksNamed = (refs: readonly number[]): string => {
  const named = refs.slice(0, RETRO_LIMITS.refs);
  const more = refs.length - named.length;
  return `${refsWords(named)}${more ? ` and ${more} more` : ""}`;
};

/**
 * Tasks where a fix merged within FIX_AFTER_DAYS of another pull request on the same task. A fix
 * counts in the week its merge was logged, which is the week its task is read: one merged late on
 * Sunday and seen on Monday counts once, the week after. A fix is known by its title, the only words
 * the delivery line keeps, and a pull request linked after it merged has no row, so it isn't counted.
 */
function fixLine(input: WorkWeekInput): RetroSignal[] {
  if (!input.signals) return [];
  const logged = new Set(input.rows.flatMap((r) => (r.kind === "delivery" && r.moment === "merged" && r.detail.pr ? [`${r.taskId} pr:${r.detail.pr.provider}:${r.detail.pr.repo.toLowerCase()}#${r.detail.pr.number}`] : [])));
  const hit = [...input.tasks.values()]
    .filter((t): t is WorkTask => {
      const merged = (t?.delivery?.prs ?? []).flatMap((p) => (p.mergedAt && p.title ? [{ at: Date.parse(p.mergedAt), fix: isFixPull({ title: p.title, headRef: null }), logged: logged.has(`${t!.id} ${p.key}`) }] : []));
      return merged.some((f) => f.fix && f.logged && merged.some((m) => !m.fix && m.at <= f.at && f.at - m.at <= FIX_AFTER_DAYS * DAY_MS));
    })
    .sort((a, b) => a.ref - b.ref);
  if (!hit.length) return [];
  const words = `Fixes after a merge: ${plural(hit.length, "task", "tasks")} had a fix merged within ${FIX_AFTER_DAYS} days of the change it fixes: ${tasksNamed(hit.map((t) => t.ref))}.`;
  return [{ signal: "fix_after_merge", family: "work", key: "fix_after_merge", words: fitLine(words), refs: hit.slice(0, RETRO_LIMITS.refs).map((t) => taskRef(t.id)), who: [], value: hit.length, cells: [], fires: false }];
}

/** Decisions coding agents drafted that nobody has recorded or dismissed for more than DRAFT_WAIT_DAYS. */
function waitingLine(input: WorkWeekInput): RetroSignal[] {
  const late = (input.signals?.drafts ?? []).filter((d) => input.now.getTime() - Date.parse(d.at) > DRAFT_WAIT_DAYS * DAY_MS);
  if (!late.length) return [];
  const tasks = [...new Map(late.map((d) => [d.taskId, d])).values()].sort((a, b) => a.ref - b.ref);
  const words = `Decisions waiting: ${late.length} drafted by coding agents ${late.length === 1 ? "has" : "have"} waited more than ${DRAFT_WAIT_DAYS} days in Review, on ${tasksNamed(tasks.map((d) => d.ref))}.`;
  return [{ signal: "decisions_waiting", family: "work", key: "decisions_waiting", words: fitLine(words), refs: tasks.slice(0, RETRO_LIMITS.refs).map((d) => taskRef(d.taskId)), who: [], value: late.length, cells: [], fires: false }];
}

/** How this copy's own code ships now: the middle time from a merge to its users, and how many of its steps people still take. */
function shipLine(input: WorkWeekInput): RetroSignal[] {
  if (!input.ships) return [];
  const { steps, toEnd } = input.ships;
  const people = steps.filter((s) => s.who === "person").length;
  const take = `people take ${people} of ${plural(steps.length, "step", "steps")}`;
  const words = toEnd ? `From merge to ${toEnd.branch ?? "users"}: median ${shipTimeWords(toEnd.hours)}, ${take}.` : `How this copy's code ships: ${take}.`;
  return [{ signal: "merge_to_users", family: "work", key: "merge_to_users", words: fitLine(words), refs: [], who: [], value: people, cells: [], fires: false }];
}

/** The Work signals and lines for the closed week. */
export function workSignals(input: WorkWeekInput): RetroSignal[] {
  return [...readSignals(input), ...uncheckedLine(input), ...decisionLines(input), ...waitingLine(input), ...fixLine(input), ...shipLine(input), ...suggestionLine(input), ...sessionLine(input)];
}
