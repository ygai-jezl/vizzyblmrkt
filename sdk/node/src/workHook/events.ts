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
 * | Stop | `stop`, at most once a minute: turns, the head and branch, the commits since the start, and the chat's name when it changed |
 * | PreCompact | nothing: it prints the facts Work last answered |
 * | PostCompact | `compact`: Claude Code's summary, after the scan here |
 * | SessionEnd | `end`: the reason |
 */

export const EVENT_VERSION = 1;

export const HOOK_EVENTS = ["start", "stop", "precompact", "compact", "end", "flush"] as const;
export type HookEventName = (typeof HOOK_EVENTS)[number];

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
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | undefined => (typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : undefined);

/** The transcript file, when it is a full path to a `.jsonl` file: it is read here and never sent. */
function transcriptPathOf(v: unknown): string | null {
  const p = str(v);
  return p && path.isAbsolute(p) && p.endsWith(".jsonl") && !p.includes("\0") ? p : null;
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
  };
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

/** The stop. `title` is the chat's name, sent only when it changed since the last one Work took. */
export function stopEvent(agentSessionId: string, o: { turns: number; git: GitFacts; commits: Commit[] | null; title?: string | null }): Record<string, unknown> {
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
  };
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
