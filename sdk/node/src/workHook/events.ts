import * as path from "node:path";
import { folderOf, type Commit, type GitFacts } from "./git.js";
import { scanText } from "./scan.js";
import { AGENT_SESSION_ID, type HookEnv } from "./state.js";

/**
 * The events the hook sends Work (K's Work slice, plan section 6b), built from what Claude Code
 * hands each hook on its standard input. Pure. They match HookEventSchema in the app's
 * src/lib/work/sessions/types.ts; a field that doesn't fit its shape is left out, never sent.
 *
 * | Claude Code's event | The hook sends |
 * |---|---|
 * | SessionStart | `start`: the ids, how it started, the model, the chat's name, where it runs, the repo, branch, head and folder |
 * | Stop | `stop`, at most once a minute: turns, the head and branch, the commits since the start, the chat's name when it changed, and `waiting`; between those, `status` `waiting` |
 * | PreCompact | nothing: it prints the facts Work last answered |
 * | PostCompact | `compact`: Claude Code's summary, after the scan here; never a subagent's own |
 * | SessionEnd | `end`: the reason |
 * | UserPromptSubmit | `status` `working`, from a process of its own; it prints nothing |
 * | Notification | `status`: `waiting` (idle), or `needs_you` (a permission or a question); never the notification's words |
 * | StopFailure | `status` `failed` |
 * | PreToolUse, Work's tools only | nothing: from 0.8.0 it prints the call with this chat's Work session added |
 *
 * A status goes only when it changed since the last one Work took.
 *
 * From 0.7.0, Antigravity's conversations too, through the YouGrow plugin's hooks.json
 * (`parseAntigravityInput`): its SessionStart sends `start`, and its Stop with the agent fully idle
 * sends `stop` then `end`, as Antigravity has no SessionEnd. A subagent's conversation (its
 * rootConversationId isn't its own) sends nothing: the conversation that started it is the session.
 * No transcript, summary, name or status: Antigravity's transcript format isn't documented.
 */

export const EVENT_VERSION = 1;

export const HOOK_EVENTS = ["start", "stop", "precompact", "compact", "end", "prompt", "notify", "failure", "tool", "flush", "status"] as const;
export type HookEventName = (typeof HOOK_EVENTS)[number];

/** What a chat is doing now, as Work keeps it: its kind, and why for a few. */
export const CHAT_STATUSES = ["working", "waiting", "needs_you", "failed"] as const;
export const CHAT_STATUS_WHYS = ["idle", "permission", "question"] as const;
export interface ChatStatus {
  status: (typeof CHAT_STATUSES)[number];
  why: (typeof CHAT_STATUS_WHYS)[number] | null;
}

/** Claude Code's notification types the hook sends a status for; every other type sends nothing. */
export const NOTIFICATION_STATUS: Readonly<Record<string, ChatStatus>> = {
  idle_prompt: { status: "waiting", why: "idle" },
  permission_prompt: { status: "needs_you", why: "permission" },
  elicitation_dialog: { status: "needs_you", why: "question" },
};

const MODEL = /^[A-Za-z0-9._:[\]/-]{1,60}$/;
const CLOUD_SESSION_ID = /^session_[A-Za-z0-9]{1,120}$/;
const START_SOURCES = ["startup", "resume", "clear", "compact", "fork"] as const;
const END_REASONS = ["clear", "resume", "logout", "prompt_input_exit", "other"] as const;
/** A chat's name, as Work keeps it. */
export const TITLE_MAX = 120;
/** A compaction summary's characters, as Work keeps them. */
export const SUMMARY_MAX = 40_000;
/** A compact event's body, at most, with its summary. */
export const COMPACT_BODY_MAX = 200_000;

/** What Claude Code hands a hook on its standard input: only the fields the hook reads. */
export interface HookInput {
  sessionId: string;
  transcriptPath: string | null;
  cwd: string | null;
  source?: (typeof START_SOURCES)[number];
  model?: string;
  title?: string;
  trigger?: "auto" | "manual";
  summary?: string;
  reason?: (typeof END_REASONS)[number];
  /** A Notification's type, such as `permission_prompt`: never its words. */
  notificationType?: string;
  /** The event is a subagent's own. It carries the chat's session id, and only its `agent_id` tells them apart. */
  subagent?: boolean;
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | undefined => (typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : undefined);

/** The transcript file, when it is a full path to a `.jsonl` file: it is read here and never sent. */
function transcriptPathOf(v: unknown): string | null {
  const p = str(v);
  return p && path.isAbsolute(p) && p.endsWith(".jsonl") && !p.includes("\0") ? p : null;
}

/** Antigravity's hook input, read as Claude Code's: what the hook reads, and whether the agent is fully idle. */
export interface AntigravityInput extends HookInput {
  fullyIdle: boolean;
}

/**
 * Antigravity's hook input (camelCase, antigravity.google/docs/hooks), or null when it isn't one
 * the hook can use: no conversation id of the right shape, or a subagent's conversation. Its
 * transcript path is never read. Where it works is its first workspace, else the agent's cwd.
 */
export function parseAntigravityInput(text: string): AntigravityInput | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const sessionId = str(o.conversationId);
  if (!sessionId || !AGENT_SESSION_ID.test(sessionId)) return null;
  const root = str(o.rootConversationId);
  if (root && root !== sessionId) return null;
  const workspace = Array.isArray(o.workspacePaths) ? o.workspacePaths.map(str).find((p) => p && path.isAbsolute(p) && !p.includes("\0")) : undefined;
  const cwd = workspace ?? str(o.cwd);
  const model = str(o.modelName);
  return {
    sessionId,
    transcriptPath: null,
    cwd: cwd && path.isAbsolute(cwd) && !cwd.includes("\0") ? cwd : null,
    source: "startup",
    model: model && MODEL.test(model) ? model : undefined,
    fullyIdle: o.fullyIdle === true,
  };
}

/** Claude Code's hook input, or null when it isn't one the hook can use. */
export function parseHookInput(text: string): HookInput | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const sessionId = str(o.session_id);
  if (!sessionId || !AGENT_SESSION_ID.test(sessionId)) return null;
  const model = typeof o.model === "string" ? o.model : o.model && typeof o.model === "object" ? str((o.model as Record<string, unknown>).id) : undefined;
  const cwd = str(o.cwd);
  return {
    sessionId,
    transcriptPath: transcriptPathOf(o.transcript_path),
    cwd: cwd && path.isAbsolute(cwd) ? cwd : null,
    source: oneOf(o.source, START_SOURCES),
    model: model && MODEL.test(model) ? model : undefined,
    title: str(o.session_title),
    trigger: oneOf(o.trigger, ["auto", "manual"] as const),
    summary: str(o.compact_summary),
    reason: oneOf(o.reason, END_REASONS) ?? (typeof o.reason === "string" ? "other" : undefined),
    notificationType: typeof o.notification_type === "string" && /^[a-z_]{1,40}$/.test(o.notification_type) ? o.notification_type : undefined,
    subagent: str(o.agent_id) ? true : undefined,
  };
}

/** Work's tools in Claude Code, under the name Work keys' lines give the server: the only calls the hook reads. */
export const WORK_TOOLS_MATCHER = "mcp__yougrow-work__.*";
const WORK_TOOL = /^mcp__yougrow-work__[A-Za-z0-9_-]{1,100}$/;

/** A Work tool's call as PreToolUse hands it over: the chat, and the tool's whole input. */
export interface WorkToolCall {
  sessionId: string;
  tool: string;
  input: Record<string, unknown>;
}

/** The call when it is one of Work's tools and names no session, else null: another tool's input is never looked at. */
export function parseWorkToolCall(text: string): WorkToolCall | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const sessionId = str(o.session_id);
  const tool = str(o.tool_name);
  if (!sessionId || !AGENT_SESSION_ID.test(sessionId) || !tool || !WORK_TOOL.test(tool)) return null;
  const input = o.tool_input;
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const given = (input as Record<string, unknown>).session;
  // Work reads an empty session as none. Anything else is the agent's own, and stays.
  return given === undefined || given === null || given === "" ? { sessionId, tool, input: input as Record<string, unknown> } : null;
}

/**
 * What PreToolUse prints to add the session. Claude Code replaces the whole input with
 * `updatedInput`, so every other field goes back as it came. It names no permission decision, so
 * the person's own permissions decide the call as they would have: `allow` would skip their prompt.
 */
export function toolOutput(input: Record<string, unknown>, session: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...input, session } } });
}

/** The status a Notification sends, or null for a type the hook leaves alone. */
export function notificationStatus(type: string | undefined): ChatStatus | null {
  return type && Object.hasOwn(NOTIFICATION_STATUS, type) ? NOTIFICATION_STATUS[type]! : null;
}

/** One line, scanned, at most `max` characters. */
function line(text: string, max: number): string | undefined {
  const one = scanText(text.replace(/\s+/g, " ").trim()).text;
  if (!one) return undefined;
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
}

/** A chat's name as it leaves the computer: one line, scanned, at most 120 characters. */
export function scannedTitle(text: string): string | undefined {
  return line(text, TITLE_MAX);
}

/** Where the chat runs: a cloud session names its claude.ai id, with `cse_` read as `session_`. */
export function whereOf(env: HookEnv): { where: "local" } | { where: "cloud"; cloudId: string } {
  if (env.CLAUDE_CODE_REMOTE !== "true") return { where: "local" };
  const id = (env.CLAUDE_CODE_REMOTE_SESSION_ID ?? "").replace(/^cse_/, "session_");
  return CLOUD_SESSION_ID.test(id) ? { where: "cloud", cloudId: id } : { where: "local" };
}

/** A cloud session's address on claude.ai, as the docs build it. */
export function cloudAddress(cloudId: string): string {
  return `https://claude.ai/code/${cloudId}`;
}

/**
 * The start. Its title is Claude Code's `session_title` when the input has one, else the chat's
 * name read from the transcript (`chatTitle`), when there is one yet.
 */
export function startEvent(input: HookInput, git: GitFacts, env: HookEnv, chatName?: string): Record<string, unknown> {
  const folder = input.cwd ? folderOf(input.cwd) : undefined;
  const title = (input.title ? line(input.title, TITLE_MAX) : undefined) ?? (chatName ? line(chatName, TITLE_MAX) : undefined);
  return {
    v: EVENT_VERSION,
    event: "start",
    agentSessionId: input.sessionId,
    source: input.source ?? "startup",
    ...(input.model ? { model: input.model } : {}),
    ...(title ? { title } : {}),
    ...whereOf(env),
    ...(git.repo ? { repo: git.repo } : {}),
    ...(git.branch ? { branch: git.branch } : {}),
    ...(git.head ? { head: git.head } : {}),
    ...(folder ? { folder } : {}),
  };
}

/**
 * The stop. `title` is the chat's name, and `status` the chat's status (`waiting`), each sent only
 * when it changed since the last one Work took.
 */
export function stopEvent(agentSessionId: string, o: { turns: number; git: GitFacts; commits: Commit[] | null; title?: string | null; status?: ChatStatus | null }): Record<string, unknown> {
  const title = o.title ? line(o.title, TITLE_MAX) : undefined;
  return {
    v: EVENT_VERSION,
    event: "stop",
    agentSessionId,
    turns: Math.max(0, Math.min(1_000_000, Math.floor(o.turns))),
    ...(o.git.head ? { head: o.git.head } : {}),
    ...(o.git.branch ? { branch: o.git.branch } : {}),
    ...(o.commits && o.commits.length ? { commits: o.commits } : {}),
    ...(title ? { title } : {}),
    ...(o.status ? { status: o.status.status } : {}),
  };
}

/** What the chat is doing now: its kind and why, nothing else. */
export function statusEvent(agentSessionId: string, st: ChatStatus): Record<string, unknown> {
  return { v: EVENT_VERSION, event: "status", agentSessionId, status: st.status, ...(st.why ? { why: st.why } : {}) };
}

/** A compaction summary as it leaves the computer: scanned, then cut to what Work keeps. */
export function scannedSummary(summary: string): string | null {
  const text = scanText(summary.trim()).text.trim();
  if (!text) return null;
  if (text.length <= SUMMARY_MAX) return text;
  let cut = text.slice(0, SUMMARY_MAX - 1);
  const code = cut.charCodeAt(cut.length - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** The compact event, its body under 200 KB: a summary dense with characters JSON escapes is cut further. */
export function compactEvent(agentSessionId: string, o: { trigger: "auto" | "manual"; summary: string }): Record<string, unknown> {
  let summary = o.summary;
  for (;;) {
    const body = { v: EVENT_VERSION, event: "compact", agentSessionId, trigger: o.trigger, summary };
    if (Buffer.byteLength(JSON.stringify(body)) <= COMPACT_BODY_MAX || summary.length < 100) return body;
    summary = `${summary.slice(0, Math.floor(summary.length * 0.8))}…`;
  }
}

export function endEvent(agentSessionId: string, reason: HookInput["reason"]): Record<string, unknown> {
  return { v: EVENT_VERSION, event: "end", agentSessionId, reason: reason ?? "other" };
}
