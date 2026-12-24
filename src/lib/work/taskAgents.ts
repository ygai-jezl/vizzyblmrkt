import type { ChatChoice } from "./draft";
import { versionWords, type Gate, type PlanLinkState } from "./buildGate";
import { linesWords } from "./planView";
import { whoInline, whoWords, WORK_COPY, type KeyWho, type WorkTone } from "./screenWords";
import type { NotLinkedView, SessionRowView } from "./sessions/view";
import { PLAN_STEP_LABEL, type PlanStep, type WorkTask, type WorkWho } from "./types";
import { dayOf, PLAN_STATE_LABEL } from "./words";

/**
 * What Work's screens show about coding agents (K's Work slice, plan section 9 screens 2, 5, 6 and
 * 8, decision 23), as pure words and shapes for the server and the browser alike: the task page's
 * plan rows, Agent can build, Next for the agent and Copy for your coding agent, the list's chips,
 * and a task's Sessions. All of it shows only where the organisation builds software, so a bakery
 * or a plant shop sees Work exactly as before.
 */

/** A decision a coding agent drafted on a task, waiting for a person, as the task page offers it. */
export interface AgentDraft {
  id: string;
  rev: number;
  question: string;
  options: Array<{ id: "a" | "b" | "c" | "d"; label: string }>;
  recommended: { option: "a" | "b" | "c" | "d"; reason: string } | null;
  /** The app that drafted it: "Claude Code". */
  by: string;
  /** The choice its person made in chat (WORK_SIGNALS_ENABLED). */
  chat?: ChatChoice;
}

/** A plan version kept in Work, by its id: its length, what was chosen on the version before it, and its page. */
export interface KeptPlanFacts {
  lines: number | null;
  /** "On v1 you chose Change it: “Keep each export under 5 MB.”" */
  prior: string | null;
  /** Its title and version, as a decision on it names it: "Export notes plan, version 1". */
  title: string | null;
  /** Its plan page: /admin/work/76/plans/plan?v=1. */
  href: string | null;
}

/** What a task's screens know about coding agents (WORK_KEYS_ENABLED; NO_AGENTS while off). */
export interface TaskAgents {
  /** The organisation builds software (decision 23): a brand with a connected repo, or a live Work key. */
  buildsSoftware: boolean;
  /** Which app and person each Work key on the task's rows is, by key id, to name its agent. */
  keys: Record<string, KeyWho>;
  /** The task's plan versions kept in Work, by their id: the ones on its links and the ones its decisions answer. */
  plans: Record<string, KeptPlanFacts>;
  /** Decisions coding agents drafted on the task, waiting for a person: the task page only. */
  drafts: AgentDraft[];
  /** The task's coding sessions (decision S16), or null where it has none. */
  sessions: { rows: SessionRowView[]; more: number } | null;
}

export const NO_AGENTS: TaskAgents = { buildsSoftware: false, keys: {}, plans: {}, drafts: [], sessions: null };

/** What the task page gives a coding agent to start from: "Work on Work task 76: call get_task and follow next." */
export function copyForAgentLine(ref: number): string {
  return `Work on Work task ${ref}: call get_task and follow next.`;
}

/** Who ticked Agent can build, and when: "Ticked by you on 26 Nov." Nothing while the tick is on its way. */
export function agentTickLine(tick: WorkTask["agentCanBuild"], o: { me: string; names: Readonly<Record<string, string>>; timeZone: string }): string | null {
  if (!tick || !tick.by || !tick.at) return null;
  return `Ticked by ${whoInline({ kind: "person", id: tick.by }, o.me, o.names)} on ${dayOf(tick.at, o.timeZone)}.`;
}

// --- Plan rows -----------------------------------------------------------------------------------

/** What Approve the plan sends: a version kept in Work by its id, an outside page by its url. */
export type PlanApproves = { planId: string; version: string } | { url: string; version?: string; step?: PlanStep };

export interface PlanRowWords {
  /** For a plan an agent saved with a step: "Plan · v1 · Kept in Work · 38 lines · Claude Code, with your key". Null keeps the link's own words. */
  line: string | null;
  chip: { label: string; tone: WorkTone };
  /** On a later version kept in Work: what was chosen on the one before. */
  prior: string | null;
  /** An outside page, where the organisation builds software: it can change after an approval. */
  outside: string | null;
  approves: PlanApproves | null;
}

/**
 * A plan link's row under Connected to: its line, its approval chip ("Approved by you on 26 Nov",
 * "Waiting for you" to the key's own person once its agent asked, "Waiting for a person" to
 * everyone else), what Approve the plan sends, and for a later version what was chosen before.
 */
export function planRowWords(
  s: PlanLinkState,
  o: { me: string; names: Readonly<Record<string, string>>; keys: Readonly<Record<string, KeyWho>>; timeZone: string; kept: KeptPlanFacts | null; buildsSoftware: boolean },
): PlanRowWords {
  let line: string | null = null;
  if (s.step) {
    let host = "";
    try {
      host = s.url ? new URL(s.url).hostname.replace(/^www\./, "") : "";
    } catch {
      host = "";
    }
    const where = s.planId ? WORK_COPY.planKept : host || "Outside Work";
    const lines = s.planId && o.kept?.lines ? linesWords(o.kept.lines) : null;
    const by = s.by ? whoWords(s.by, o.me, o.names, o.keys) : null;
    line = [PLAN_STEP_LABEL[s.step], versionWords(s.version), where, lines, by].filter(Boolean).join(" · ");
  }
  let chip: PlanRowWords["chip"];
  if (s.decided && s.state === "approved") chip = { label: `Approved by ${whoInline({ kind: "person", id: s.decided.by }, o.me, o.names)} on ${dayOf(s.decided.at, o.timeZone)}`, tone: "green" };
  else if (s.state === "change_it") chip = { label: PLAN_STATE_LABEL.change_it, tone: "amber" };
  else if (s.state === "not_now") chip = { label: PLAN_STATE_LABEL.not_now, tone: "neutral" };
  else if (s.asked) chip = { label: askedOf(s.asked.by, o) === o.me ? WORK_COPY.planWaitingForYou : WORK_COPY.planWaitingForPerson, tone: "blue" };
  else chip = { label: PLAN_STATE_LABEL.not_approved_yet, tone: "neutral" };
  const approves: PlanApproves | null = s.planId && s.version ? { planId: s.planId, version: s.version } : s.url ? { url: s.url, ...(s.version ? { version: s.version } : {}), ...(s.step ? { step: s.step } : {}) } : null;
  return {
    line,
    chip,
    prior: s.planId ? (o.kept?.prior ?? null) : null,
    outside: o.buildsSoftware && s.url ? WORK_COPY.planOutside : null,
    approves,
  };
}

/** Whose OK an ask waits for: the person whose key's agent asked, or the person who asked. */
function askedOf(by: WorkWho, o: { keys: Readonly<Record<string, KeyWho>> }): string | null {
  if (by.kind === "coding_agent") return by.id && Object.hasOwn(o.keys, by.id) ? o.keys[by.id]!.userId : null;
  return by.kind === "person" ? by.id : null;
}

// --- The list ------------------------------------------------------------------------------------

/** A list row's chip from coding agents (screen 6): a plan waiting for a person's OK, or a task an agent may build. */
export type AgentChip = "plan_waiting" | "can_build";

export const AGENT_CHIP_LABEL: Record<AgentChip, string> = { plan_waiting: WORK_COPY.planWaiting, can_build: WORK_COPY.agentCanBuild };
export const AGENT_CHIP_TONE: Record<AgentChip, WorkTone> = { plan_waiting: "amber", can_build: "green" };

/** The chip for a task's build gate: Agent can build once it is open, Plan waiting while an asked plan waits. */
export function agentChipOf(g: Gate | null): AgentChip | null {
  if (!g) return null;
  if (g.open) return "can_build";
  return g.state === "wait_plan" || g.state === "wait_build_plan" ? "plan_waiting" : null;
}

/** Whether a task's gate can show a chip at all, so the list reads decisions only for these: an asked plan, or the tick. */
export function mayShowAgentChip(t: Pick<WorkTask, "agentCanBuild" | "typedLinks" | "status">): boolean {
  if (t.status === "done" || t.status === "dropped") return false;
  return Boolean(t.agentCanBuild) || t.typedLinks.some((l) => l.kind === "plan" && l.step !== undefined && l.asked !== undefined);
}

// --- The Log -------------------------------------------------------------------------------------

/** A session in flight's live line on Today, beside its workstream. */
export interface InFlightSession {
  line: string;
  summary: string | null;
  href: string;
}

export interface LogAgents {
  buildsSoftware: boolean;
  /** Which app and person each Work key on the day's rows is, by key id. */
  keys: Record<string, KeyWho>;
  /** Plan versions kept in Work that the day's decisions answer, by planKeyOf: their title and page. */
  planPages: Record<string, { title: string; href: string }>;
  /** Sessions in flight, by session id. */
  sessions: Record<string, InFlightSession>;
  /** Today only: sessions not linked to a task yet, for the people who open them. */
  notLinked: NotLinkedView | null;
}

export const NO_LOG_AGENTS: LogAgents = { buildsSoftware: false, keys: {}, planPages: {}, sessions: {}, notLinked: null };
