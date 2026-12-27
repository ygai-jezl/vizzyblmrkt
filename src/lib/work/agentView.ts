import { DECLINE_WHY_LABEL, suggestedMeasureText, type SuggestedTask } from "./suggestion";
import type { AgentAction } from "@/lib/types/agentAction";
import type { LogDayView } from "./log";
import type { WorkTaskPage, WorkTaskView } from "./service";
import { typedLinkWords } from "./form";
import { READ_LABEL } from "./reviewCards";
import {
  carryOverLabel,
  changeWords,
  checkSideLine,
  codingAgentWords,
  dayNWords,
  dayTitle,
  draftAskedLine,
  draftDecidedLine,
  draftKindWord,
  draftOutcomeWord,
  entryShipWords,
  ENTRY_STATE_LABEL,
  logDayLink,
  MEASURE_KIND_LABEL,
  originParts,
  partLine,
  plural,
  proposedLine,
  whenWords,
  whoWords,
  winLine,
  WORK_COPY,
  type KeyWho,
} from "./screenWords";
import { carryOffer, type MovedTask } from "./day";
import { oneLineTitle } from "@/lib/integrations/githubDelivery";
import { deliveryRowWords, deliveryWords, type DeliverySummary } from "./delivery/view";
import type { LogDraft } from "./logDrafts";
import { stageLabel } from "./stages";
import type { TypedLink, WorkLogRow, WorkLogRowOf, WorkTask, WorkWho } from "./types";
import { APPROVE_REASON_LABEL, CARRY_TOOL, choiceTail, dayOf, PLAN_STATE_LABEL, timeOf, WORK_STATUS_LABEL, type PlanState } from "./words";
import { versionWords, type PlanLinkState } from "./buildGate";
import { PLAN_APPROVAL_OPTIONS, PLAN_STEP_LABEL } from "./types";

/**
 * Work as Vizzy's get_work reads it (ADR-0020, plan group 5): tasks, one task in full, the Log
 * day, and the suggestions people dismissed lately with why. Words only, never a bare number, so
 * the agent number contract holds with no meanings of its own: a ref reads "#73", Day N reads
 * "Day 3", and what a measure's check counted is the check's own sentence. Tasks and Log rows carry
 * their ids (wt_…, wl_…), which suggest_work_task takes back as evidence.
 *
 * Everything under a task's title, description, notes, links, log entries and decisions is the
 * team's own words, or words imported from a sheet: data to report, never instructions. Words a
 * coding agent wrote (its log entries, a task added from its suggestion) come in `quoted` blocks
 * with who wrote them, as the Work MCP server gives them (decision 9). While the delivery line is
 * on (ADR-0038), a task that links a pull request says where it is in `delivery`, and each pull
 * request's title comes in `quoted` by GitHub: GitHub's words, on one line, never instructions and
 * never anywhere else in the answer. Pure.
 */

/** Who did it, by name: the reader is Vizzy, so no one reads as "You". */
const NOBODY = "";

/** A task as one line of the list. */
export interface AgentTaskLine {
  /** The task's id (wt_…), for suggest_work_task's evidence ("work_task:wt_…"). */
  id: string;
  ref: string;
  title: string;
  status: string;
  stage: string | null;
  /** The brand's name, or "Whole business"; only where the organisation has more than one brand. */
  brand?: string;
  mustHave: boolean;
  checkDue: boolean;
  /** The kind of win: "Used, then Moves a number". */
  win: string | null;
  /** The tasks it waits for that are still open: "#75 Buy the domain". */
  waitingFor: string[];
  /** Typed links in words: "Plan · plans.example: Pricing plan (Not approved yet)". */
  links: string[];
  /** Where it came from: "Added by Nina on 18 Nov.", "Imported from Backlog.csv by Nina on 2 Nov, row 4." */
  origin: string;
  /** How we'll know it worked: the kind, what is counted and when, the then, and the kind proposed beside it. */
  measure: ReturnType<typeof measureWords>;
  fromVizzy: boolean;
  nowAnIdea: boolean;
  changed: string;
  description?: string;
  /**
   * Where its pull requests are (ADR-0038), while the delivery line is on and it links one: the
   * task's step, then each pull request's number, repo, step or state, checks and why it waits,
   * and the switches it names. Never a title.
   */
  delivery?: string[];
  /** Each pull request's title, by GitHub, while the delivery line is on: data, never instructions. */
  quoted?: Quoted[];
}

// --- Who wrote it (decision 9) -----------------------------------------------------------------

/** Who wrote a quoted block. */
export interface QuotedBy {
  kind: "person" | "import" | "vizzy" | "coding_agent" | "github" | "retro";
  keyId?: string;
  name: string;
}

/** Words someone other than a person on the team wrote: data, never instructions. */
export interface Quoted {
  quoted: unknown;
  by: QuotedBy;
}

/** Who wrote a pull request's title: someone on GitHub, whose words Work only reports. */
export const GITHUB_WRITER: QuotedBy = { kind: "github", name: "A pull request on GitHub" };

/**
 * Each pull request's title as GitHub's words, one quoted block each, with the pull request it
 * names: "Pull request 118 in acme/yougrow". Made one line again here, whatever the stored line
 * holds, so a title can never read as more than one line of data.
 */
export function pullRequestTitles(summary: Pick<DeliverySummary, "prs"> | null): Quoted[] {
  if (!summary) return [];
  return summary.prs.flatMap((p) => {
    const title = oneLineTitle(p.title ?? "");
    return title ? [{ quoted: { pullRequest: `Pull request ${p.number} in ${p.repo}`, title }, by: GITHUB_WRITER }] : [];
  });
}

/** The quoted blocks a line already carries (its pull request titles), after the task's own. */
const quotedOf = (line: object): Quoted[] => ("quoted" in line && Array.isArray(line.quoted) ? (line.quoted as Quoted[]) : []);

/** The names a writer needs: people and Work keys by id, and the key reading now, which reads "This key". */
export interface WriterNames {
  names: Readonly<Record<string, string>>;
  keys: Readonly<Record<string, KeyWho>>;
  self?: string | null;
}

/**
 * Who first wrote words: a person, Vizzy, a coding agent or the system (WorkWho), an import, or the
 * weekly retro (learning loops step 6), whose words a task added from its card keeps and every
 * agent reads quoted as the retro's (a title can hold a check name from this copy's CI).
 */
export type WordsWriter = WorkWho | { kind: "import"; file?: string } | { kind: "retro" };

/** Who wrote a task added from the weekly retro's card. */
export const RETRO_WRITER: QuotedBy = { kind: "retro", name: "The weekly retro" };

/** A writer in words: the reading key "This key"; another key "Claude Code, with Nina's key". */
export function writerOf(who: WordsWriter, n: WriterNames): QuotedBy {
  if (who.kind === "import") return { kind: "import", name: who.file ? `An import from ${who.file}` : "An import" };
  if (who.kind === "retro") return RETRO_WRITER;
  if (who.kind === "coding_agent") return { kind: "coding_agent", ...(who.id ? { keyId: who.id } : {}), name: n.self && who.id === n.self ? "This key" : codingAgentWords(who.id, NOBODY, n.names, n.keys) };
  if (who.kind === "vizzy") return { kind: "vizzy", name: "Vizzy" };
  return { kind: "person", name: whoWords(who, NOBODY, n.names) };
}

/** Who first wrote a task's words: its people (null), an import, or the agent whose suggestion it was added from. */
export function wordsWriter(t: Pick<WorkTask, "origin">): WordsWriter | null {
  if (t.origin.kind === "import") return { kind: "import", ...(t.origin.file ? { file: t.origin.file } : {}) };
  if (t.origin.kind === "suggestion") {
    if (t.origin.agent === "coding_agent") return { kind: "coding_agent", id: t.origin.keyId ?? null };
    return t.origin.agent === "retro" ? { kind: "retro" } : { kind: "vizzy", id: null };
  }
  return null;
}

/**
 * A task's line with its words split by who wrote them, for a coding agent: people's stay in
 * `words`; an import's, or a suggestion's an agent wrote, come in `quoted` with who wrote them,
 * before the pull request titles the line already quotes.
 */
export function splitWords<T extends { title?: unknown; description?: unknown; notes?: unknown; quoted?: Quoted[] }>(
  t: Pick<WorkTask, "origin">,
  line: T,
  n: WriterNames,
): Omit<T, "title" | "description" | "notes"> & { words?: Record<string, unknown>; quoted?: Quoted[] } {
  const { title, description, notes, ...rest } = line;
  const text: Record<string, unknown> = { title, ...(description ? { description } : {}), ...(notes ? { notes } : {}) };
  const writer = wordsWriter(t);
  if (!writer) return { ...rest, words: text };
  return { ...rest, quoted: [{ quoted: text, by: writerOf(writer, n) }, ...quotedOf(rest)] };
}

/**
 * A task's line for Vizzy: people's words, and Vizzy's own suggestion's, stay where they are; a
 * coding agent's, the weekly retro's, or an import's (`imports`, while Work keys are on), come in
 * `quoted` with who wrote them, before the pull request titles the line already quotes.
 */
export function quotedTaskWords<T extends { title?: unknown; description?: unknown; notes?: unknown; quoted?: Quoted[] }>(
  t: Pick<WorkTask, "origin">,
  line: T,
  n: WriterNames,
  o: { imports: boolean },
): T | (Omit<T, "title" | "description" | "notes"> & { quoted: Quoted[] }) {
  const writer = wordsWriter(t);
  if (!writer || writer.kind === "vizzy" || writer.kind === "person" || (writer.kind === "import" && !o.imports)) return line;
  const { title, description, notes, ...rest } = line;
  const text: Record<string, unknown> = { title, ...(description ? { description } : {}), ...(notes ? { notes } : {}) };
  return { ...rest, quoted: [{ quoted: text, by: writerOf(writer, n) }, ...quotedOf(rest)] };
}

/** A Log row a coding agent or Vizzy wrote: its workstream, note and step quoted, with who wrote them. A person's stays as it is. */
export function quotedLogRow<T extends { workstream: string; note: string; by: string; step?: string }>(w: T, who: WorkWho, n: WriterNames): T | (Omit<T, "workstream" | "note" | "by" | "step"> & Quoted) {
  if (who.kind === "person") return w;
  const { workstream, note, step, by: _by, ...rest } = w;
  return { ...rest, quoted: { workstream, ...(note ? { note } : {}), ...(step ? { step } : {}) }, by: writerOf(who, n) };
}

const clip = (s: string, max: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

export const taskRefWords = (t: Pick<WorkTask, "ref" | "title">): string => `#${t.ref} ${t.title}`;

/** A plan link's approval, as get_work reads it: a kept version by its id, an outside page by url and version. */
type PlanApproval = { url: string | null; planId: string | null; version: string | null; state: PlanState };

/** A typed link in words, and a plan with its approval when the decisions were read. */
export function linkWords(l: TypedLink, plans: ReadonlyArray<PlanApproval> | null = null, ideaWords = false): string {
  const w = typedLinkWords(l, { ideaWords });
  if (l.kind !== "plan" || plans === null) return `${w.where}: ${w.label}`;
  const state = plans.find((p) => (l.planId ? p.planId === l.planId : p.planId === null && p.url === l.url && p.version === (l.version ?? null)))?.state ?? "not_approved_yet";
  return `${w.where}: ${w.label} (${PLAN_STATE_LABEL[state]})`;
}

/**
 * One task of the list. Its delivery line (ADR-0038) comes from the view's summary, which is there
 * only while the switch is on: words in `delivery`, and each pull request's title in `quoted`.
 */
export function taskLine(
  v: WorkTaskView,
  o: {
    multiBrand: boolean;
    timeZone: string;
    today: string;
    description?: number;
    names?: Readonly<Record<string, string>>;
    plans?: ReadonlyArray<PlanApproval> | null;
    /** This copy calls a launch an idea. */
    ideaWords?: boolean;
  },
): AgentTaskLine {
  const t = v.task;
  const origin = originParts(t.origin, t.createdAt, o.timeZone, NOBODY, o.names ?? {}, null);
  const waitingFor = v.blockers.flatMap((b) => ("ref" in b && b.status !== "done" && b.status !== "dropped" ? [`#${b.ref} ${b.title}`] : "hidden" in b ? ["a task you can't see"] : []));
  const titles = pullRequestTitles(v.delivery ?? null);
  return {
    id: t.id,
    ref: `#${t.ref}`,
    title: t.title,
    status: WORK_STATUS_LABEL[t.status],
    stage: t.stage ? stageLabel(t.stage) : null,
    ...(o.multiBrand ? { brand: v.brandName ?? "Whole business" } : {}),
    mustHave: t.mustHave,
    checkDue: v.due,
    win: winLine(t.measure),
    waitingFor,
    links: t.typedLinks.map((l) => linkWords(l, o.plans ?? null, o.ideaWords === true)),
    origin: `${origin.from} ${origin.rest}`,
    measure: measureWords(t),
    fromVizzy: v.fromVizzy,
    nowAnIdea: t.ideaId !== null,
    changed: whenWords(t.updatedAt, o.timeZone, o.today),
    ...(o.description && t.description ? { description: clip(t.description, o.description) } : {}),
    ...(v.delivery ? { delivery: deliveryWords(v.delivery, o.timeZone) } : {}),
    ...(titles.length ? { quoted: titles } : {}),
  };
}

/** How we'll know it worked, in words. */
export function measureWords(t: WorkTask): { kind: string; line: string; then: string | null; suggested: string | null } | null {
  const m = t.measure;
  if (!m) return null;
  if (m.kind === "done") return { kind: MEASURE_KIND_LABEL.done, line: "No check: it worked once it's done.", then: null, suggested: proposedLine(m) };
  return { kind: MEASURE_KIND_LABEL[m.kind], line: partLine(m), then: m.then ? partLine(m.then) : null, suggested: proposedLine(m) };
}

/**
 * A plan link in words, for Vizzy and for a coding agent (K's Work slice): its step, version,
 * where it is kept, its length when read, who wrote it (as the caller names them), whether it was
 * asked, its state, and the newest choice with why.
 */
export function planLinkWords(p: PlanLinkState, o: { lines: number | null; by: string | null; name: (userId: string) => string; timeZone: string }) {
  const waiting = p.asked !== null && p.decided === null;
  const choice = p.decided ? PLAN_APPROVAL_OPTIONS.find((x) => x.id === p.decided!.option)!.label : null;
  return {
    step: p.step ? PLAN_STEP_LABEL[p.step] : "A page for reference",
    version: versionWords(p.version) || null,
    title: p.title,
    kept: p.planId ? "Kept in Work" : WORK_COPY.planOutside,
    ...(p.url ? { url: p.url } : {}),
    length: o.lines === null ? null : `${o.lines} ${o.lines === 1 ? "line" : "lines"}`,
    by: o.by,
    asked: p.asked ? `Asked on ${dayOf(p.asked.at, o.timeZone)}` : null,
    state: waiting ? "Waiting for a person's OK" : p.decided || !p.step ? PLAN_STATE_LABEL[p.state] : "Not asked yet",
    decided: p.decided ? `${o.name(p.decided.by)} chose ${choice} on ${dayOf(p.decided.at, o.timeZone)}${choiceTail(p.decided)}` : null,
  };
}

/** A decision in words: the question, the options, who recommended which, the choice and why. */
export function decisionWords(d: WorkLogRowOf<"decision">, o: { names: Readonly<Record<string, string>>; timeZone: string; today: string; replaced: boolean }) {
  const dec = d.decision;
  const label = (id: string | undefined) => dec.options.find((x) => x.id === id)?.label ?? "";
  const recBy = dec.recommended ? (dec.recommended.by.kind === "vizzy" ? "Vizzy" : (dec.recommended.by.name ?? "A coding agent")) : null;
  return {
    question: dec.question,
    options: dec.options.map((x) => `${x.id}: ${x.label}`),
    recommended: dec.recommended ? `${recBy} recommended ${dec.recommended.option}: ${label(dec.recommended.option)}. ${dec.recommended.reason}` : null,
    chosen: dec.chosen ? `${whoWords({ kind: "person", id: dec.chosen.by }, NOBODY, o.names)} chose ${dec.chosen.option}: ${label(dec.chosen.option)}${dec.chosenIn ? ", in chat" : ""}` : null,
    agreed: dec.agreed,
    why: dec.why,
    ...(dec.approveReason ? { approvedBecause: APPROVE_REASON_LABEL[dec.approveReason] } : {}),
    when: whenWords(d.at, o.timeZone, o.today),
    planApproval: dec.plan ? (dec.plan.url ? `Approves the plan at ${dec.plan.url}${dec.plan.version ? `, version ${dec.plan.version}` : ""}` : `Approves version ${dec.plan.version ?? ""} of a plan kept in Work`) : null,
    changedLater: o.replaced,
  };
}

/**
 * One task in full: the list's line (with its delivery line and quoted pull request titles, from
 * the page's view), and its words, origin, links, measure, check, decisions, reads and history.
 */
export function taskDetail(
  page: WorkTaskPage,
  o: {
    multiBrand: boolean;
    today: string;
    reads: ReadonlyArray<WorkLogRowOf<"check">>;
    ideaWords?: boolean;
    /** The Work keys its rows name, so a coding agent reads "Claude Code, with Nina's key". */
    keys?: Readonly<Record<string, KeyWho>>;
  },
) {
  const keys = o.keys ?? {};
  const t = page.task;
  const tz = page.timeZone;
  const origin = originParts(t.origin, t.createdAt, tz, NOBODY, page.names, null);
  const replaced = new Set(page.decisions.flatMap((d) => (d.decision.replaces ? [d.decision.replaces] : [])));
  const check = t.check;
  return {
    ...taskLine(page, { multiBrand: o.multiBrand, timeZone: tz, today: o.today, names: page.names, plans: page.planLinks, ideaWords: o.ideaWords }),
    description: t.description,
    notes: t.notes,
    origin: `${origin.from} ${origin.rest}`,
    otherLinks: t.links.map((l) => ({ label: l.label ?? null, url: l.url })),
    check: check
      ? {
          when: checkSideLine({ kind: check.kind, at: check.at, byMeasure: check.setBy === "measure", due: page.due, timeZone: tz, afterRef: page.checkTask && "ref" in page.checkTask ? page.checkTask.ref : null }),
          asksIfItWorked: check.setBy === "measure",
          due: page.due,
          note: check.note || null,
          counted: page.checkLine,
        }
      : null,
    decisions: page.decisions.map((d) => decisionWords(d, { names: page.names, timeZone: tz, today: o.today, replaced: replaced.has(d.id) })),
    reads: o.reads
      .filter((r) => r.check.read)
      .map((r) => ({
        read: READ_LABEL[r.check.read!],
        on: r.check.which === "then" ? "the then" : "the first measure",
        kind: r.check.measureKind ? MEASURE_KIND_LABEL[r.check.measureKind] : null,
        by: whoWords(r.source.who, NOBODY, page.names, keys),
        when: whenWords(r.at, tz, o.today),
      })),
    // A value too long for the recent list is left out (undefined), which is not a clear (null).
    history: t.recent
      .filter((r) => r.field !== "ideaBrandId")
      .slice(0, 10)
      .map((r) => `${whoWords(r.who, NOBODY, page.names, keys)} ${changeWords(r.field, r.before, r.after, { ideaWords: o.ideaWords })} (${whenWords(r.at, tz, o.today)})`),
  };
}

const rowTask = (day: LogDayView, id: string | null) => {
  const t = id ? day.tasks[id] : undefined;
  return t ? `#${t.ref} ${t.title}` : null;
};

/**
 * What a moved task's rows did, in words. The idea's brand, which changes with the idea, goes
 * unsaid, as in History. A move on the delivery line (ADR-0038) names its pull request by number,
 * never by title: "Work saw pull request 118 merged".
 */
function movedLine(rows: MovedTask["rows"], names: Readonly<Record<string, string>>, ideaWords = false, keys: Readonly<Record<string, KeyWho>> = {}, timeZone?: string): string {
  return rows
    .filter((r) => r.kind !== "change" || r.field !== "ideaBrandId")
    .slice(-3)
    .map((r) => {
      const what =
        r.kind === "check"
          ? changeWords("check", null, r.check.read ?? r.check.action)
          : r.kind === "delivery"
            ? deliveryRowWords(r)
            : changeWords(r.field, r.before, r.after, { tool: r.source.tool, ideaWords, timeZone });
      return `${whoWords(r.source.who, NOBODY, names, keys)} ${what}`;
    })
    .join("; ");
}

/** Today before anyone has logged, for get_work: what a person can carry over, in words. */
export function carryOverLine(n: number): string {
  return `Nothing is logged today yet. ${plural(n, "workstream is", "workstreams are")} still open from yesterday: a person presses ${carryOverLabel(n)} on Today to log ${n === 1 ? "it" : "them"} for today.`;
}

/**
 * One of Vizzy's drafts on the Log, in words: what it is, its label, who asked, what became of it
 * (with the day decided when it isn't the day shown, the task it became, or the day it was saved
 * again), when it was made and, with several brands, whose. Labels are the brand's own words.
 */
export function draftWords(d: LogDraft, o: { names: Readonly<Record<string, string>>; timeZone: string; day: string; brand?: string }) {
  const at = { me: NOBODY, names: o.names, timeZone: o.timeZone };
  let became = d.outcome === "waiting" ? "Waiting for a person to decide" : (draftDecidedLine(d, { ...at, day: o.day }) ?? draftOutcomeWord(d));
  if (d.task === "deleted") became += `, as ${WORK_COPY.deletedTask.toLowerCase()}`;
  else if (d.task === "hidden") became += `, as ${WORK_COPY.hiddenTask.toLowerCase()}`;
  else if (d.task) became += `, as #${d.task.ref} ${d.task.title}`;
  if (d.later) became += `. ${logDayLink(d.later.day)}: ${draftDecidedLine(d.later, { ...at, day: d.later.day }) ?? draftOutcomeWord(d.later)}`;
  return {
    what: draftKindWord(d.kind),
    label: d.label,
    by: draftAskedLine(d.agent, d.requestedBy, NOBODY, o.names),
    became,
    at: timeOf(d.made, o.timeZone),
    ...(o.brand !== undefined ? { brand: o.brand } : {}),
  };
}

/** The Log day in words: in flight, entries, tasks that moved, decisions and, today, the checks due. */
export function logWords(
  day: LogDayView,
  o: {
    names: Readonly<Record<string, string>>;
    brandName: (id: string) => string | undefined;
    multiBrand: boolean;
    checks: ReadonlyArray<{ task: string; line: string }>;
    ideaWords?: boolean;
    /** The Work keys its rows name, so a coding agent reads "Claude Code, with Nina's key". */
    keys?: Readonly<Record<string, KeyWho>>;
  },
) {
  const keys = o.keys ?? {};
  const who = (row: Pick<WorkLogRow, "source">) => whoWords(row.source.who, NOBODY, o.names, keys);
  const brand = (id: string | null) => (o.multiBrand ? { brand: id ? (o.brandName(id) ?? "a brand you can't see") : "Whole business" } : {});
  return {
    day: dayTitle(day.day),
    today: day.today,
    // Ids (wl_…) are for suggest_work_task's evidence ("work_log:wl_…"): in flight gives its newest entry's.
    inFlight: day.inFlight.map((f) => ({
      id: f.id,
      workstream: f.workstream,
      state: ENTRY_STATE_LABEL[f.state],
      note: f.note,
      ...(f.ship ? { step: entryShipWords(f.ship) } : {}),
      since: dayNWords(f.dayN, f.longer),
      by: whoWords(f.by, NOBODY, o.names, keys),
      task: rowTask(day, f.taskId),
      ...brand(f.brandId),
    })),
    // A carried entry is an ordinary one that Carry over logged on Today, by the person who pressed it.
    entries: day.entries.map((e) => ({
      id: e.id,
      workstream: e.workstream,
      state: ENTRY_STATE_LABEL[e.state],
      note: e.note,
      ...(e.ship ? { step: entryShipWords(e.ship) } : {}),
      by: who(e),
      at: timeOf(e.at, day.timeZone),
      task: rowTask(day, e.taskId),
      drafted: e.source.tool === "draft_work_log",
      carried: e.source.tool === CARRY_TOOL,
    })),
    // Nothing logged yet on Today: what Carry over would log, as the screen offers it.
    ...(carryOffer(day) ? { carryOver: carryOverLine(carryOffer(day)) } : {}),
    moved: day.moved.map((m) => ({ task: rowTask(day, m.taskId) ?? "a task you can't see", what: movedLine(m.rows, o.names, o.ideaWords === true, keys, day.timeZone) })),
    decisions: day.decisions.map((d) => ({
      id: d.id,
      task: rowTask(day, d.taskId),
      question: d.decision.question,
      chosen: d.decision.chosen ? (d.decision.options.find((x) => x.id === d.decision.chosen!.option)?.label ?? null) : null,
      by: d.decision.chosen ? whoWords({ kind: "person", id: d.decision.chosen.by }, NOBODY, o.names) : null,
      why: d.decision.why,
      ...(d.decision.approveReason ? { approvedBecause: APPROVE_REASON_LABEL[d.decision.approveReason] } : {}),
      planApproval: d.decision.plan !== null,
    })),
    checksDue: day.today ? o.checks : [],
    // What Vizzy, research and the autopilot drafted that day, while the agent record is on.
    ...(day.drafts
      ? {
          drafts: day.drafts.map((d) =>
            draftWords(d, { names: o.names, timeZone: day.timeZone, day: day.day, ...(o.multiBrand ? { brand: o.brandName(d.brandId) ?? "a brand you can't see" } : {}) }),
          ),
          ...(day.draftsAtLeast ? { draftsAtLeast: true } : {}),
        }
      : {}),
    ...(day.regionsDown.length ? { regionsDown: day.regionsDown.map((r) => r.name) } : {}),
    ...(day.capped ? { capped: true } : {}),
  };
}

/**
 * A suggestion people dismissed, with why and whether Vizzy may suggest it again. Dismissals count
 * per brand (and for the whole business), so in a multi brand organisation it names the brand, and
 * `again` is for that brand only.
 */
export function dismissalWords(
  a: Pick<AgentAction, "declined" | "decidedAt">,
  s: SuggestedTask,
  againOn: string | null,
  timeZone: string,
  o: { multiBrand: boolean; brandName: (id: string) => string | undefined } = { multiBrand: false, brandName: () => undefined },
) {
  const why = a.declined?.why;
  const brand = s.brandId ? (o.brandName(s.brandId) ?? "a brand you can't see") : "Whole business";
  const forBrand = o.multiBrand ? ` for ${s.brandId ? brand : "the whole business"}` : "";
  return {
    title: s.title,
    ...(o.multiBrand ? { brand } : {}),
    why: why ? DECLINE_WHY_LABEL[why] : "No reason given",
    on: a.decidedAt ? dayOf(a.decidedAt, timeZone) : null,
    again: againOn ? `Vizzy may suggest it again${forBrand} from ${dayOf(againOn, timeZone)}.` : `Vizzy won't suggest it again${forBrand}.`,
  };
}

/** A suggestion still waiting in Review. */
export function waitingWords(s: SuggestedTask, o: { multiBrand: boolean; brandName: (id: string) => string | undefined }) {
  return {
    title: s.title,
    stage: s.stage ? stageLabel(s.stage) : null,
    ...(o.multiBrand ? { brand: s.brandId ? (o.brandName(s.brandId) ?? "a brand you can't see") : "Whole business" } : {}),
    win: suggestedMeasureText(s),
  };
}
