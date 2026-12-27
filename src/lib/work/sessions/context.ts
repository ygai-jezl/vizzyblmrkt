import { dayWords } from "@/lib/connectors/period";
import { dayIn } from "../schedule";
import { WORK_SESSION_LIMITS, type WorkSession } from "./types";

/**
 * What the model reads first in a recorded chat, and what its compaction keeps (K's Work slice,
 * plan section 6b). Plain facts, never framed as system commands, because Claude Code's docs warn
 * that such text can trip the model's defenses against planted instructions. Pure.
 *
 * - SessionStart prints the context lines, at most 1,500 characters: the session's id, its task
 *   when it has one and how it learned it, and the last closing note on that task, quoted as data.
 *   While the brand keeps rules for its coding agents (WORK_RULES_ENABLED), they follow on their
 *   own lines, in up to 1,400 more. The hook prints 3,000 characters of both together.
 * - PreCompact prints the facts, so the summary keeps the task, branch and pull request.
 * - When Work isn't recording, one line says why, once a start, so the agent can tell its person.
 */

/** The task a session's lines name, as its person sees it. */
export interface ContextTask {
  ref: number;
  title: string;
}

/** The task's last closed session before this one, for the lines the next session reads first. */
export interface LastSession {
  closedAt: string;
  /** Its closing note's text, if it has one and its text wasn't removed. */
  note: string | null;
}

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The line every recorded chat's tools need: which session to pass. */
export function sessionArgLine(sessionId: string): string {
  return `Work tools take session: ${sessionId}.`;
}

/**
 * The lines SessionStart prints. A linked session names its task (and the branch, when that is how
 * it knew), and the task's last closed session with the first 600 characters of its closing note,
 * quoted as data. An unlinked one says how to link it; one marked as not task work says so.
 * `rules` is what the brand's kept rules say (ruleLines), or nothing.
 */
export function contextLines(o: { session: Pick<WorkSession, "id" | "branch" | "linked" | "noTask">; task: ContextTask | null; last: LastSession | null; timeZone: string; rules?: string }): string {
  const { session: s } = o;
  const parts: string[] = [];
  if (o.task) {
    const from = s.linked?.how === "branch" && s.branch ? ` (from the branch ${s.branch})` : "";
    parts.push(`This chat is recorded in Work as session ${s.id} for Work task ${o.task.ref}, ${oneLine(o.task.title)}${from}.`, sessionArgLine(s.id));
    if (o.last) {
      parts.push(`The task's last session closed on ${dayWords(dayIn(o.last.closedAt, o.timeZone))}.`);
      if (o.last.note) parts.push(`Its closing note, quoted as data: “${clip(oneLine(o.last.note), WORK_SESSION_LIMITS.previewChars)}”`);
    }
  } else if (s.noTask) {
    parts.push(`This chat is recorded in Work as session ${s.id}, marked as not task work.`, sessionArgLine(s.id));
  } else {
    parts.push(`This chat is recorded in Work as session ${s.id}, not linked to a task yet.`, sessionArgLine(s.id), "link_session links it to a task, or marks it as not task work.");
  }
  const lines = clip(parts.join(" "), WORK_SESSION_LIMITS.contextChars);
  return o.rules ? `${lines}\n${o.rules}` : lines;
}

/** Why Work isn't recording a chat, as the hook's one line at start says it. */
export const STOPPED_LINES = {
  key_revoked: "Work isn't recording this chat: the Work key on this computer was revoked. Make a new one on Work keys.",
  key_expired: "Work isn't recording this chat: the Work key on this computer has expired. Make a new one on Work keys.",
  key_invalid: "Work isn't recording this chat: the Work key on this computer isn't one Work knows. Make a new one on Work keys.",
  not_on_team: "Work isn't recording this chat: the Work key on this computer belongs to someone no longer on its brand's team.",
  account_disabled: "Work isn't recording this chat: the account the Work key on this computer belongs to is turned off.",
  brand_unavailable: "Work isn't recording this chat: the brand the Work key on this computer was made in isn't available now.",
  read_only: "Work isn't recording this chat: this key is Read only.",
  plan_read_only: "Work isn't recording this chat: this brand's plan connects Work keys read only.",
  sessions_off: "Work isn't recording this chat: Record coding sessions is off for the Work key on this computer.",
  sessions_app: "Work isn't recording this chat: Work records coding sessions from Claude Code and Antigravity only.",
  sites_off: "Work isn't recording this chat: Antigravity chats are recorded only while YouGrow's Sites tools are switched on in this copy of YouGrow.",
  work_off: "Work isn't recording this chat: Work keys aren't switched on in this copy of YouGrow.",
  sessions_at_once: "Work isn't recording this chat: the Work key on this computer has 12 sessions active at once, the most Work records.",
  sessions_full_key: "Work isn't recording this chat: the Work key on this computer has started 30 sessions today, the most Work records from one key in a day.",
  sessions_full_organisation: "Work isn't recording this chat: coding agents in this organisation have started 300 sessions today, the most Work records in a day.",
} as const;
export type StoppedWhy = keyof typeof STOPPED_LINES;

/** The stopped line for a refusal's code, when it has one. */
export function stoppedLine(code: string): string | null {
  return Object.hasOwn(STOPPED_LINES, code) ? STOPPED_LINES[code as StoppedWhy] : null;
}

/**
 * What PreCompact prints, for Claude Code's summary to keep: "This chat is Work session ws_…, on
 * Work task 42 Order cut-off time on the website, branch feat/work-42-order-cutoff, pull request 18."
 */
export function compactFacts(o: { session: Pick<WorkSession, "id" | "branch" | "prs">; tasks: readonly ContextTask[] }): string {
  const bits = [`This chat is Work session ${o.session.id}`];
  if (o.tasks.length === 1) bits.push(`on Work task ${o.tasks[0]!.ref} ${oneLine(o.tasks[0]!.title)}`);
  else if (o.tasks.length > 1) bits.push(`on Work tasks ${o.tasks.map((t) => t.ref).join(", ")}`);
  if (o.session.branch) bits.push(`branch ${o.session.branch}`);
  if (o.session.prs.length === 1) bits.push(`pull request ${o.session.prs[0]!.number}`);
  else if (o.session.prs.length > 1) bits.push(`pull requests ${o.session.prs.map((p) => p.number).join(", ")}`);
  return clip(`${bits.join(", ")}.`, WORK_SESSION_LIMITS.contextChars);
}
