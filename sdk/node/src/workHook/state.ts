import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ChatStatus } from "./events.js";

/**
 * What the Work hook keeps on the person's computer (K's Work slice, plan section 6b), all under
 * `~/.yougrow/`, readable only by them:
 *
 * - `work-hook.mjs`: the file Claude Code runs, written by `work-hook install`, and `hook/`, the
 *   hook's own modules it loads, copied from the package, so no event waits on npx or the
 *   network to start;
 * - `work-hook.json`: this copy's address and where the key is saved (never the key);
 * - `work-key`: the key, only where no keychain is there to keep it (keychain.ts);
 * - `notice.txt`: a line the next SessionStart prints once (the hook is out of date);
 * - `sessions/<Claude Code's session id>.json`: one a chat: its Work session id, how far it has
 *   sent the transcript, the next part, the scan's running state and the last send. Deleted 30
 *   days after the chat's last event.
 * - `sessions/<id>.<hash>.call`: from 0.8.0, one a Work call the hook added the session to: a hash of
 *   the call and the time, never the call itself. Deleted at the first start an hour later;
 * - From 0.7.0, the same for Antigravity, apart: `work-hook.antigravity.json`,
 *   `work-key.antigravity`, `notice.antigravity.txt` and `sessions-antigravity/`, so its key (an
 *   Antigravity key) and its conversations never mix with Claude Code's. The launcher and the
 *   modules are shared.
 *
 * Nothing here holds a transcript's words, except the scanned compaction summaries waiting to be
 * sent again after a failed send, and the chat's name as Work last took it, after the scan. A
 * chat's status is its kind and why only (`working`, `needs_you` and `permission`), never a
 * notification's words.
 */

/** The environment the hook reads: a few named variables, never all of it. */
export type HookEnv = Readonly<Record<string, string | undefined>>;

/** The package version this hook ships in; a part's answers and the update line name it. */
export const HOOK_VERSION = "0.8.0";
export const HOOK_PACKAGE = "@yougrowai/node";

const DAY_MS = 86_400_000;
/** A chat's state is deleted this long after its last event. */
export const STATE_KEEP_MS = 30 * DAY_MS;
/** A call's file is deleted this long after: well past SAME_CALL_MS. */
const CALL_KEEP_MS = 60 * 60_000;
/** A lock older than this was left by a hook that stopped; it is taken over. */
export const LOCK_STALE_MS = 10 * 60_000;

export interface HookPaths {
  home: string;
  dir: string;
  hookFile: string;
  /** The hook's modules, one folder a version. */
  hookRoot: string;
  config: string;
  keyFile: string;
  sessions: string;
  flushLock: string;
  notice: string;
  /**
   * The keychain service the key is saved under: Claude Code's `yougrow-work`, or from 0.7.0
   * `yougrow-work-antigravity`, so the two apps' keys for one copy, both under the copy's host,
   * never share an entry.
   */
  keyService: string;
}

/** The apps the hook records: Claude Code, and from 0.7.0 Antigravity. */
export const HOOK_APPS = ["claude_code", "antigravity"] as const;
export type HookApp = (typeof HOOK_APPS)[number];

export function pathsFor(home: string = os.homedir(), app: HookApp = "claude_code"): HookPaths {
  const dir = path.join(home, ".yougrow");
  const own = app === "antigravity" ? ".antigravity" : "";
  return {
    home,
    dir,
    hookFile: path.join(dir, "work-hook.mjs"),
    hookRoot: path.join(dir, "hook"),
    config: path.join(dir, `work-hook${own}.json`),
    keyFile: path.join(dir, `work-key${own}`),
    sessions: path.join(dir, app === "antigravity" ? "sessions-antigravity" : "sessions"),
    flushLock: path.join(dir, `flush${own}.lock`),
    notice: path.join(dir, `notice${own}.txt`),
    keyService: app === "antigravity" ? "yougrow-work-antigravity" : "yougrow-work",
  };
}

/**
 * Claude Code's own session id, the only thing a state file is named by: never a path. It starts
 * with a letter or a digit, as Work's own check does, so it never reads as a flag.
 */
export const AGENT_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

export type KeyStoreKind = "keychain" | "secret_service" | "file";

/** `~/.yougrow/work-hook.json`: this copy, and where the key is saved. */
export interface HookConfig {
  v: 1;
  /** This copy of YouGrow, as an origin: `https://app.hearth.example`. */
  url: string;
  store: KeyStoreKind;
  /** The account the key is saved under: the copy's host. */
  account: string;
  installedAt: string;
  version: string;
}

/** Where the transcript stands, as Work's last answer said it. */
export type TranscriptState = { on: true; nextPart: number; offset: number; minScan: number } | { on: false; why: string; message: string };

/** A compaction summary, scanned, whose send failed: sent again with the next event. */
export interface PendingCompact {
  trigger: "auto" | "manual";
  summary: string;
  at: number;
}

/** The start event as first sent, kept when Work didn't answer, so a later event can start the session. */
export type StartBody = Record<string, unknown>;

/** `~/.yougrow/sessions/<id>.json`: one chat. */
export interface SessionState {
  v: 1;
  agentSessionId: string;
  /** Work's session id, `ws_…`, once Work has answered a start. */
  session: string | null;
  /**
   * Whether the hook may add the session to this chat's Work calls, as Work's last answer said: a
   * copy that doesn't say so refuses a call whose session its key didn't record. A state file from
   * an older hook has none, and reads as false.
   */
  addSession: boolean;
  /** Claude Code's transcript file on this computer: read here, never sent. */
  transcriptPath: string | null;
  cwd: string | null;
  /** The commit the chat started on, and the last head the stop event sent. */
  startHead: string | null;
  sentHead: string | null;
  turns: number;
  startedAt: number;
  lastEventAt: number;
  /** When the last stop event went to Work: at most one a minute. */
  lastStopAt: number | null;
  /** What PreCompact prints, from Work's last answer. */
  facts: string | null;
  transcript: TranscriptState | null;
  /** How far into Claude Code's file the hook has read and sent (or left out). */
  offset: number;
  nextPart: number;
  /** The tool calls that read a secret file, waiting for their results. */
  scan: { secretCalls: Array<{ id: string; file: string }> };
  lastPartAt: number | null;
  /** Parts Work refused as not transcript lines, skipped so the hook never sends one again. */
  refusedParts: number;
  /** Why Work refused this chat's start, when sending it again won't change that: no later event sends until the next start. */
  refused: string | null;
  pending: PendingCompact[];
  /** The start Work never answered, sent again before the next event. */
  retryStart: StartBody | null;
  /**
   * The chat's name as Work last took it, after the scan, so an unchanged name isn't sent again;
   * and where it came from, so a name the person gave with /rename sticks. A state file from an
   * older hook has neither, and reads as null.
   */
  titleSent: string | null;
  titleFrom: "custom" | "ai" | null;
  /**
   * What the chat is doing now, waiting to go to Work (`at`: when it happened, on this computer's
   * clock), and the last status Work took, so the same one isn't sent twice. A status that
   * couldn't go is dropped: the next one carries the truth.
   */
  statusDue: (ChatStatus & { at: number }) | null;
  statusSent: ChatStatus | null;
  /**
   * Which copy and key Work's session was started through: the copy's address and a short hash of
   * the key, never the key. A chat whose hook moved to another copy, or another key, starts a new
   * session there at its next event. A state file from an older hook has none.
   */
  boundTo: string | null;
}

export function newSessionState(agentSessionId: string, now: number): SessionState {
  return {
    v: 1,
    agentSessionId,
    session: null,
    addSession: false,
    transcriptPath: null,
    cwd: null,
    startHead: null,
    sentHead: null,
    turns: 0,
    startedAt: now,
    lastEventAt: now,
    lastStopAt: null,
    facts: null,
    transcript: null,
    offset: 0,
    nextPart: 1,
    scan: { secretCalls: [] },
    lastPartAt: null,
    refusedParts: 0,
    refused: null,
    pending: [],
    retryStart: null,
    titleSent: null,
    titleFrom: null,
    statusDue: null,
    statusSent: null,
    boundTo: null,
  };
}

/**
 * A chat's state with its Work session let go, for a chat whose hook now sends to another copy or
 * key: it keeps the chat's own facts (its transcript file, folder, first commit, turns, waiting
 * summaries and status) and forgets what belonged to the old session, so the next event starts a
 * new one and its transcript goes again from the start.
 */
export function unbound(s: SessionState): SessionState {
  return {
    ...newSessionState(s.agentSessionId, s.startedAt),
    transcriptPath: s.transcriptPath,
    cwd: s.cwd,
    startHead: s.startHead,
    turns: s.turns,
    lastEventAt: s.lastEventAt,
    pending: s.pending,
    statusDue: s.statusDue,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A folder only its person can open. */
export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Windows keeps its own permissions.
  }
}

/** Write a file whole, readable only by its person: a reader never sees half of it. */
export function writeFileAtomic(file: string, data: string | Buffer, mode = 0o600): void {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, data, { mode });
  try {
    fs.chmodSync(tmp, mode);
  } catch {
    // Windows keeps its own permissions.
  }
  fs.renameSync(tmp, file);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function readConfig(paths: HookPaths): HookConfig | null {
  const c = readJson(paths.config);
  if (!isObject(c) || c.v !== 1 || typeof c.url !== "string" || typeof c.account !== "string") return null;
  if (c.store !== "keychain" && c.store !== "secret_service" && c.store !== "file") return null;
  return c as unknown as HookConfig;
}

export function writeConfig(paths: HookPaths, config: HookConfig): void {
  writeFileAtomic(paths.config, `${JSON.stringify(config, null, 2)}\n`);
}

export function stateFile(paths: HookPaths, agentSessionId: string): string {
  if (!AGENT_SESSION_ID.test(agentSessionId)) throw new Error("not a session id");
  return path.join(paths.sessions, `${agentSessionId}.json`);
}

export function readState(paths: HookPaths, agentSessionId: string): SessionState | null {
  if (!AGENT_SESSION_ID.test(agentSessionId)) return null;
  const s = readJson(stateFile(paths, agentSessionId));
  if (!isObject(s) || s.v !== 1 || s.agentSessionId !== agentSessionId) return null;
  const base = newSessionState(agentSessionId, typeof s.startedAt === "number" ? s.startedAt : 0);
  return { ...base, ...(s as Partial<SessionState>), scan: isObject(s.scan) && Array.isArray(s.scan.secretCalls) ? (s.scan as SessionState["scan"]) : base.scan, pending: Array.isArray(s.pending) ? (s.pending as PendingCompact[]) : [] };
}

/**
 * Change a chat's state: read the newest copy, change it, write it whole. The events change the
 * session's fields and the transcript upload its own, so reading just before each write keeps
 * both.
 */
export function updateState(paths: HookPaths, agentSessionId: string, now: number, change: (s: SessionState) => SessionState): SessionState {
  const cur = readState(paths, agentSessionId) ?? newSessionState(agentSessionId, now);
  const next = { ...change(cur), lastEventAt: now };
  writeFileAtomic(stateFile(paths, agentSessionId), `${JSON.stringify(next)}\n`);
  return next;
}

/**
 * The same call this soon after may be one refused with the session in it: it goes as the agent
 * made it. Counted from before Claude Code asks for a permission, so it leaves the person time.
 */
export const SAME_CALL_MS = 10 * 60_000;

/**
 * Whether the hook may add the session to this call. The hook can't tell which copy or key the
 * Work tools use. One that doesn't take the session refuses the call and says to leave it out, so
 * the agent's same call again is left alone, once. Each call added to is a file named by its
 * hash (`<id>.<hash>.call`) that holds the time, made only if it isn't there, so calls running at once never lose each
 * other's. When it can't be made, nothing is added: the retry must work.
 */
export function mayAddSession(paths: HookPaths, agentSessionId: string, call: string, now: number): boolean {
  if (!AGENT_SESSION_ID.test(agentSessionId) || !/^[0-9a-f]{16,64}$/.test(call)) return false;
  const file = path.join(paths.sessions, `${agentSessionId}.${call}.call`);
  try {
    const age = now - Number(fs.readFileSync(file, "utf8"));
    fs.unlinkSync(file);
    if (age >= 0 && age <= SAME_CALL_MS) return false;
  } catch {
    // The first time, or another process took it.
  }
  try {
    ensureDir(paths.sessions);
    fs.writeFileSync(file, String(now), { mode: 0o600, flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/** Every chat this computer has state for, newest first. */
export function listStates(paths: HookPaths): SessionState[] {
  let names: string[];
  try {
    names = fs.readdirSync(paths.sessions);
  } catch {
    return [];
  }
  const out: SessionState[] = [];
  for (const n of names) {
    const m = /^([A-Za-z0-9][A-Za-z0-9_-]{7,127})\.json$/.exec(n);
    if (!m) continue;
    const s = readState(paths, m[1]!);
    if (s) out.push(s);
  }
  return out.sort((a, b) => b.lastEventAt - a.lastEventAt);
}

/** Delete what a chat left once it has been quiet for 30 days: its state and any lock. */
export function cleanUp(paths: HookPaths, now: number, keepMs = STATE_KEEP_MS): number {
  let names: string[];
  try {
    names = fs.readdirSync(paths.sessions);
  } catch {
    return 0;
  }
  let n = 0;
  for (const name of names.slice(0, 2_000)) {
    if (!/^[A-Za-z0-9_-]{8,128}\.(?:json|lock|[0-9a-f]{16,64}\.call)$/.test(name) && !name.endsWith(".tmp")) continue;
    const file = path.join(paths.sessions, name);
    try {
      if (now - fs.statSync(file).mtimeMs > (name.endsWith(".call") ? Math.min(keepMs, CALL_KEEP_MS) : keepMs)) {
        fs.unlinkSync(file);
        n += 1;
      }
    } catch {
      // Gone already.
    }
  }
  return n;
}

// --- Locks ---------------------------------------------------------------------------------------

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string }).code === "EPERM";
  }
}

/**
 * Take a lock file, so two uploads of one chat never overlap. A lock left by a hook that stopped
 * (its process gone, or older than 10 minutes) is taken over. Answers a release, or null when
 * another hook holds it.
 */
export function takeLock(file: string, now: number, staleMs = LOCK_STALE_MS): (() => void) | null {
  ensureDir(path.dirname(file));
  const mine = JSON.stringify({ pid: process.pid, at: now });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(file, "wx", 0o600);
      fs.writeSync(fd, mine);
      fs.closeSync(fd);
      return () => {
        try {
          if (fs.readFileSync(file, "utf8") === mine) fs.unlinkSync(file);
        } catch {
          // Taken over or gone.
        }
      };
    } catch (err) {
      if ((err as { code?: string }).code !== "EEXIST") return null;
      const held = readJson(file);
      const pid = isObject(held) && typeof held.pid === "number" ? held.pid : null;
      const at = isObject(held) && typeof held.at === "number" ? held.at : 0;
      const stale = now - at > staleMs || (pid !== null && pid !== process.pid && !alive(pid));
      if (!stale) return null;
      try {
        fs.unlinkSync(file);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function lockFile(paths: HookPaths, agentSessionId: string): string {
  if (!AGENT_SESSION_ID.test(agentSessionId)) throw new Error("not a session id");
  return path.join(paths.sessions, `${agentSessionId}.lock`);
}

// --- The one line the next start prints ----------------------------------------------------------

/** Keep a line for the next SessionStart on this computer to print, once. */
export function keepNotice(paths: HookPaths, text: string): void {
  writeFileAtomic(paths.notice, `${text.replace(/[\r\n]+/g, " ").slice(0, 600)}\n`);
}

/** The line kept for this start, taken so no other start prints it again. */
export function takeNotice(paths: HookPaths): string | null {
  let text: string;
  try {
    text = fs.readFileSync(paths.notice, "utf8").trim();
    fs.unlinkSync(paths.notice);
  } catch {
    return null;
  }
  return text || null;
}
