import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as http from "node:http";
import * as https from "node:https";
import { compactEvent, endEvent, notificationStatus, parseAntigravityInput, parseHookInput, parseWorkToolCall, scannedSummary, scannedTitle, startEvent, statusEvent, stopEvent, toolOutput, type ChatStatus, type HookEventName, type HookInput } from "./events.js";
import { commitsBetween, gitFacts, type GitFacts } from "./git.js";
import { readKey, readSavedKey, runProgram, type Runner } from "./keychain.js";
import { SCAN_VERSION } from "./scan.js";
import { cleanUp, HOOK_VERSION, type HookApp, type HookEnv, listStates, mayAddSession, pathsFor, readConfig, readState, takeLock, takeNotice, unbound, updateState, type HookPaths, type PendingCompact, type SessionState, type TranscriptState } from "./state.js";
import { chatTitle } from "./title.js";
import { partDue, sendTranscript, unsentBytes, type HttpAnswer, type PartSender } from "./transcript.js";

/**
 * The Work hook's events (K's Work slice, plan section 6b and decision S8), as Claude Code runs
 * them. It never gets in the way: whatever fails, it exits 0 and prints nothing, except the lines
 * SessionStart and PreCompact are for, and the call PreToolUse hands back.
 *
 * - SessionStart (waits up to 10 seconds): starts or finds the session; prints the lines Work
 *   answers, which Claude Code adds to the model's context before the first prompt, or the one
 *   line that says why Work isn't recording. Then any transcript a chat left unsent goes, in the
 *   background.
 * - Stop (in the background): last active, turns, new commits and the chat's name when it changed,
 *   at most once a minute a chat; then the transcript's new lines, at most 4 parts.
 * - PreCompact (waits up to 5 seconds): prints the session's facts for the summary to keep. It
 *   sends nothing.
 * - PostCompact (in the background): Claude Code's summary, after the scan.
 * - SessionEnd (waits up to 5 seconds): the end and its reason; the rest of the transcript goes in
 *   the background, or with the next start on this computer.
 * - UserPromptSubmit, Notification and StopFailure (in the background): what the chat is doing now
 *   (working, waiting, needs you, failed), kept here and sent by a process of their own, so Claude
 *   Code never waits on them. They read no key and print nothing: what UserPromptSubmit prints goes
 *   into the model's context.
 * - PreToolUse, for Work's own tools only (waits up to 5 seconds, from 0.8.0): when a call names no
 *   session, prints it with this chat's added, so what the agent writes lands on the right chat
 *   however many are open. It reads no key, sends nothing and decides no permission.
 *
 * It sends only to this copy's `/api/v2/work/sessions/` routes, with the key as a Bearer header.
 */

export const START_TIMEOUT_MS = 6_000;
export const END_TIMEOUT_MS = 3_000;
export const ASYNC_TIMEOUT_MS = 15_000;
/** An Antigravity stop's send: short, so the end after it fits the event's 8 seconds (cli.ts). */
export const ANTIGRAVITY_STOP_TIMEOUT_MS = 4_000;
export const PART_TIMEOUT_MS = 60_000;
/** A stop goes to Work at most once a minute a chat. */
export const STOP_EVERY_MS = 60_000;
/** A status that waited longer than this to go is dropped: the chat has moved on. */
export const STATUS_STALE_MS = 5 * 60_000;
/** Compaction summaries a chat keeps to send again, at most. */
const PENDING_MAX = 3;
const RESPONSE_MAX = 1_000_000;

// --- HTTP ----------------------------------------------------------------------------------------

export type Requester = (o: { method: "GET" | "POST" | "PUT"; url: string; headers: Record<string, string>; body?: Buffer; timeoutMs: number }) => Promise<HttpAnswer>;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * A copy's address as its origin, or null: https, or http on this computer only (`npm run local`).
 * Never one with a user or password in it.
 */
export function copyOrigin(text: string | undefined | null): string | null {
  if (!text) return null;
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname))) return u.origin;
  return null;
}

const NO_ANSWER: HttpAnswer = { status: 0, body: null, retryAfter: null };

/** One request with Node's own http and https, never longer than `timeoutMs` in all. */
export const httpRequest: Requester = (o) =>
  new Promise((resolve) => {
    let u: URL;
    try {
      u = new URL(o.url);
    } catch {
      resolve(NO_ANSWER);
      return;
    }
    const mod = u.protocol === "https:" ? https : u.protocol === "http:" && LOOPBACK.has(u.hostname) ? http : null;
    if (!mod) {
      resolve(NO_ANSWER);
      return;
    }
    let settled = false;
    const done = (a: HttpAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(a);
    };
    const headers: Record<string, string> = { ...o.headers, "user-agent": `yougrow-work-hook/${HOOK_VERSION}`, accept: "application/json" };
    if (o.body) headers["content-length"] = String(o.body.length);
    const req = mod.request(u, { method: o.method, headers }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size <= RESPONSE_MAX) chunks.push(c);
      });
      res.on("end", () => {
        let body: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
        } catch {
          body = null;
        }
        const ra = Number(res.headers["retry-after"]);
        done({ status: res.statusCode ?? 0, body, retryAfter: Number.isFinite(ra) && ra > 0 ? ra : null });
      });
      res.on("error", () => done(NO_ANSWER));
    });
    const timer = setTimeout(() => {
      req.destroy();
      done(NO_ANSWER);
    }, o.timeoutMs);
    req.on("error", () => done(NO_ANSWER));
    req.end(o.body);
  });

// --- What a hook runs with -----------------------------------------------------------------------

export interface RunDeps {
  /** The app whose chats these are: Claude Code, or from 0.7.0 Antigravity. Its paths are its own. */
  app: HookApp;
  paths: HookPaths;
  env: HookEnv;
  now: () => number;
  readInput: () => Promise<string>;
  print: (text: string) => void;
  request: Requester;
  run: Runner;
  /** Send what chats left unsent, in a process of its own that Claude Code never waits for. */
  spawnFlush: () => void;
  /** Send the chats' new statuses, in a process of its own that Claude Code never waits for. */
  spawnStatus: () => void;
}

/** Where the hook sends, and with what key. The cloud's proxy adds the key when the session holds none. */
export interface Connection {
  url: string;
  key: string | null;
}

/**
 * The installed hook reads its copy from `~/.yougrow/work-hook.json` and its key from where
 * `install` saved it, never from the environment: a `YOUGROW_WORK_KEY` a Claude Code inherits from
 * its terminal may be another app's key. `work-hook run`, for a repo's committed hooks in cloud sessions,
 * reads both from the environment, and does nothing unless `YOUGROW_WORK_URL` is set, or when
 * this computer has the hook installed (which records its chats already).
 */
export async function connectionFor(mode: "installed" | "run", d: Pick<RunDeps, "paths" | "env" | "run">): Promise<Connection | null> {
  const config = readConfig(d.paths);
  if (mode === "installed") {
    if (!config) return null;
    const url = copyOrigin(config.url);
    const key = url ? await readSavedKey({ store: config.store, account: config.account }, { paths: d.paths, run: d.run }) : null;
    return url && key ? { url, key } : null;
  }
  if (config) return null;
  const url = copyOrigin(d.env.YOUGROW_WORK_URL);
  if (!url) return null;
  const key = await readKey({ store: "file", account: "", env: d.env }, { paths: d.paths, run: d.run });
  if (key) return { url, key };
  return d.env.CLAUDE_CODE_REMOTE === "true" ? { url, key: null } : null;
}

/** Which copy and key a chat's session goes through: the copy's address and a short hash of the key, never the key. */
export function bindingOf(c: Connection): string {
  return `${c.url} ${createHash("sha256").update(c.key ?? "").digest("hex").slice(0, 16)}`;
}

const eventsUrl = (c: Connection) => `${c.url}/api/v2/work/sessions/events`;
const headersOf = (c: Connection, more: Record<string, string>): Record<string, string> => (c.key ? { authorization: `Bearer ${c.key}`, ...more } : more);

function post(c: Connection, body: Record<string, unknown>, timeoutMs: number, d: Pick<RunDeps, "request">): Promise<HttpAnswer> {
  return d.request({ method: "POST", url: eventsUrl(c), headers: headersOf(c, { "content-type": "application/json" }), body: Buffer.from(JSON.stringify(body), "utf8"), timeoutMs });
}

export function partSender(c: Connection, d: Pick<RunDeps, "request">): PartSender {
  return (o) =>
    d.request({
      method: "PUT",
      url: `${c.url}/api/v2/work/sessions/${encodeURIComponent(o.session)}/transcript/${o.part}`,
      headers: headersOf(c, { "content-type": "application/gzip", "x-work-offset": String(o.offset), "x-work-scan": String(o.scan) }),
      body: o.body,
      timeoutMs: PART_TIMEOUT_MS,
    });
}

const ok = (a: HttpAnswer): a is HttpAnswer & { body: Record<string, unknown> } => (a.status === 200 || a.status === 201) && a.body !== null;
/** Work didn't answer, or asked to wait: worth sending again later. Any other refusal won't change by sending again. */
const retryable = (a: HttpAnswer) => a.status === 0 || a.status === 429 || a.status >= 500;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const whole = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** The transcript's state as Work's answer says it. */
export function transcriptOf(v: unknown): TranscriptState | null {
  if (!isObject(v)) return null;
  if (v.on === true) {
    const nextPart = whole(v.nextPart);
    const offset = whole(v.offset);
    if (nextPart === null || nextPart < 1 || offset === null) return null;
    return { on: true, nextPart, offset, minScan: whole(v.minScan) ?? 1 };
  }
  if (v.on === false) return { on: false, why: typeof v.why === "string" ? v.why.slice(0, 40) : "off", message: typeof v.message === "string" ? v.message.slice(0, 600) : "" };
  return null;
}

/**
 * Work's answer to an event, into the chat's state: its session, the facts PreCompact prints, and
 * where the transcript stands. The part to send next is Work's; where the hook reads from is the
 * further of Work's and its own, so lines a person removed with the session never go again. With
 * `binding`, the session is marked as going through that copy and key.
 */
export function withAnswer(s: SessionState, body: Record<string, unknown>, binding: string | null = null): SessionState {
  const session = typeof body.session === "string" && /^ws_[a-z2-7]{20}$/.test(body.session) ? body.session : s.session;
  const facts = typeof body.facts === "string" && body.facts ? body.facts.slice(0, 9_000) : s.facts;
  const t = transcriptOf(body.transcript);
  const next: SessionState = { ...s, session, addSession: body.addSession === true, facts, refused: null, ...(binding && session ? { boundTo: binding } : {}) };
  if (!t) return next;
  // Work refused a part for this hook's scan already: it stays off rather than send another Work would refuse.
  if (t.on && t.minScan > SCAN_VERSION && s.transcript?.on === false && s.transcript.why === "hook_old") return next;
  return t.on ? { ...next, transcript: t, nextPart: t.nextPart, offset: Math.max(s.offset, t.offset) } : { ...next, transcript: t };
}

const contextOf = (a: HttpAnswer): string | null => (a.body && typeof a.body.context === "string" && a.body.context.trim() ? a.body.context.trim().slice(0, 3_000) : null);
const errorOf = (a: HttpAnswer): string => (a.body && typeof a.body.error === "string" ? a.body.error.slice(0, 40) : `status_${a.status}`);
/**
 * Work doesn't know the chat's session through this key: another copy's or another key's, or one
 * removed in Work. Events name the chat (Work finds its session by key and chat), parts the session.
 */
const lost = (a: HttpAnswer): boolean => a.status === 404 && (errorOf(a) === "session_not_started" || errorOf(a) === "session_unknown");

// --- The events ----------------------------------------------------------------------------------

/**
 * Whether this hook records chats here, without reading the key: installed, or a repo's committed
 * hooks with YOUGROW_WORK_URL set on a computer without the installed hook.
 */
function recordsHere(mode: "installed" | "run", d: Pick<RunDeps, "paths" | "env">): boolean {
  const config = readConfig(d.paths);
  return mode === "installed" ? !!config && !!copyOrigin(config.url) : !config && !!copyOrigin(d.env.YOUGROW_WORK_URL);
}

const WORKING: ChatStatus = { status: "working", why: null };
const WAITING: ChatStatus = { status: "waiting", why: null };
const FAILED: ChatStatus = { status: "failed", why: null };

/**
 * What an Antigravity hook prints: one JSON object, always, as its hooks parse stdout strictly.
 * SessionStart's lines go in as a system message step (`injectSteps`), the way Claude Code reads
 * SessionStart's output; anything else prints `{}`.
 */
export function antigravityOutput(lines: string | null): string {
  return JSON.stringify(lines ? { injectSteps: [{ systemMessage: { systemMessage: lines } }] } : {});
}

/** The events Antigravity's hooks run: its SessionStart and its Stop. */
export const ANTIGRAVITY_EVENTS: readonly HookEventName[] = ["start", "stop"];

/**
 * One Antigravity event, installed only: its start, and its stop once the agent is fully idle
 * (a Stop while background work runs, or a subagent's conversation, sends nothing). Antigravity
 * never says a conversation closed, so each such stop also sends the end: the session waits for
 * its person, as a Claude Code chat does once it ends, and a later stop still adds its turns and
 * commits.
 */
async function runAntigravityEvent(event: HookEventName, d: RunDeps): Promise<void> {
  if (!ANTIGRAVITY_EVENTS.includes(event)) return;
  const c = await connectionFor("installed", d);
  if (!c) return;
  const input = parseAntigravityInput(await d.readInput());
  if (!input) return;
  if (event === "start") return await onStart(input, c, d);
  if (!input.fullyIdle) return;
  await onStop(input, c, d);
  await onEnd({ ...input, reason: "other" }, c, d);
}

/** Run one hook event. Never throws: Claude Code's chat goes on whatever happens here. */
export async function runHookEvent(event: HookEventName, mode: "installed" | "run", d: RunDeps): Promise<void> {
  try {
    if (d.app === "antigravity") return mode === "installed" ? await runAntigravityEvent(event, d) : undefined;
    if (event === "prompt" || event === "notify" || event === "failure") {
      // Claude Code runs these on every prompt and notification: no key is read and nothing is sent here.
      if (!recordsHere(mode, d)) return;
      const input = parseHookInput(await d.readInput());
      if (!input) return;
      const status = event === "prompt" ? WORKING : event === "failure" ? FAILED : notificationStatus(input.notificationType);
      // Of a subagent's own, only a permission or a question is the chat's: its person has to answer.
      return input.subagent && status?.status !== "needs_you" ? undefined : onStatus(input, status, d);
    }
    if (event === "tool") {
      if (recordsHere(mode, d)) onTool(await d.readInput(), d);
      return;
    }
    const c = await connectionFor(mode, d);
    if (!c) return;
    if (event === "flush") return await onFlush(c, d);
    if (event === "status") return await onSendStatus(c, d);
    const input = parseHookInput(await d.readInput());
    // A subagent summarises its own work under the chat's session id: that summary isn't the chat's.
    if (!input || input.subagent) return;
    if (event === "start") return await onStart(input, c, d);
    if (event === "stop") return await onStop(input, c, d);
    if (event === "precompact") return onPreCompact(input, d);
    if (event === "compact") return await onCompact(input, c, d);
    if (event === "end") return await onEnd(input, c, d);
  } catch {
    // Never in the way.
  }
}

const set = (d: Pick<RunDeps, "paths" | "now">, id: string, change: (s: SessionState) => SessionState) => updateState(d.paths, id, d.now(), change);

/**
 * A chat whose session went through another copy or another key (the hook was installed again
 * since) lets it go, so this event starts a new session where the hook sends now.
 */
function follow(c: Connection, d: Pick<RunDeps, "paths" | "now">, id: string): SessionState | null {
  const s = readState(d.paths, id);
  const here = bindingOf(c);
  if (!s?.session || !s.boundTo || s.boundTo === here) return s;
  return set(d, id, (cur) => (cur.session && cur.boundTo && cur.boundTo !== here ? unbound(cur) : cur));
}

/**
 * After Work said it doesn't know the chat's session. A state from an older hook never said where
 * its session went, so it lets it go and starts again here. A session started through this copy and
 * key was removed in Work, so the chat stays out until its next start.
 */
function letGo(d: Pick<RunDeps, "paths" | "now">, id: string): SessionState {
  return set(d, id, (cur) => (cur.boundTo ? { ...cur, session: null, refused: "session_gone", retryStart: null } : unbound(cur)));
}

/** Whether a chat has anything waiting to go: transcript lines or a summary. */
function waiting(s: SessionState): boolean {
  return s.pending.length > 0 || (s.transcript?.on === true && unsentBytes(s) > 0);
}

/** The chat's name, as read from the end of its transcript and scanned, and where it came from. */
export interface ChatName {
  /** As Claude Code wrote it: the events scan it. */
  raw: string;
  /** After the scan, as Work takes it. */
  text: string;
  from: "custom" | "ai";
}

/**
 * The chat's name to go with an event, read from the end of its transcript whether or not the
 * transcript is kept, or null when it has none yet. A name the person gave with /rename sticks:
 * once Work took one, Claude Code's own name never replaces it, only a newer /rename does.
 */
export function chatNameOf(s: Pick<SessionState, "agentSessionId" | "transcriptPath" | "titleFrom">): ChatName | null {
  const t = chatTitle(s.transcriptPath, s.agentSessionId);
  if (!t || (t.from === "ai" && s.titleFrom === "custom")) return null;
  const text = scannedTitle(t.text);
  return text ? { raw: t.text, text, from: t.from } : null;
}

/** The chat's name as Work took it, kept once Work answered. */
const tookName = (name: ChatName | null): Partial<SessionState> => (name ? { titleSent: name.text, titleFrom: name.from } : {});

async function onStart(input: HookInput, c: Connection, d: RunDeps): Promise<void> {
  follow(c, d, input.sessionId);
  const git: GitFacts = input.cwd ? await gitFacts(input.cwd, d.run) : {};
  // A resume, a compaction or a start after the hook was installed: the transcript names the chat already.
  const had = readState(d.paths, input.sessionId);
  const name = input.title ? null : chatNameOf({ agentSessionId: input.sessionId, transcriptPath: input.transcriptPath ?? had?.transcriptPath ?? null, titleFrom: had?.titleFrom ?? null });
  const body = startEvent(input, git, d.env, name?.raw);
  const a = await post(c, body, START_TIMEOUT_MS, d);
  set(d, input.sessionId, (cur) => {
    const base: SessionState = {
      ...cur,
      transcriptPath: input.transcriptPath ?? cur.transcriptPath,
      cwd: input.cwd ?? cur.cwd,
      startHead: cur.startHead ?? git.head ?? null,
      sentHead: cur.sentHead ?? git.head ?? null,
      lastPartAt: cur.lastPartAt ?? d.now(),
      // A start or a resume: the next status goes whatever went before.
      statusDue: null,
      statusSent: null,
    };
    if (ok(a)) return { ...withAnswer(base, a.body, bindingOf(c)), retryStart: null, ...tookName(name) };
    return { ...base, retryStart: retryable(a) ? body : null, refused: retryable(a) ? null : errorOf(a) };
  });
  const lines: string[] = [];
  const context = contextOf(a);
  if (context) lines.push(context);
  const notice = takeNotice(d.paths);
  if (notice) lines.push(notice);
  if (lines.length) d.print(d.app === "antigravity" ? antigravityOutput(lines.join("\n")) : lines.join("\n"));
  cleanUp(d.paths, d.now());
  // Antigravity's chats send no transcript or summary, so nothing waits to go.
  if (d.app !== "antigravity" && listStates(d.paths).some(waiting)) d.spawnFlush();
}

/**
 * A chat with no Work session yet, because Work didn't answer its start, or the hook was installed
 * while it ran: start it now, from a later event. A chat whose start Work refused stays as it is
 * until its next real start.
 */
async function ensureSession(input: HookInput, c: Connection, d: RunDeps, s: SessionState): Promise<SessionState> {
  if (s.session || s.refused) return s;
  const git: GitFacts = s.retryStart ? {} : input.cwd ? await gitFacts(input.cwd, d.run) : {};
  // A start sent again keeps what it said; the stop after it sends the name if it changed.
  const name = s.retryStart || input.title ? null : chatNameOf(s);
  const body = s.retryStart ?? startEvent({ ...input, source: "resume" }, git, d.env, name?.raw);
  const a = await post(c, body, d.app === "antigravity" ? ANTIGRAVITY_STOP_TIMEOUT_MS : ASYNC_TIMEOUT_MS, d);
  return set(d, s.agentSessionId, (cur) => {
    if (ok(a)) return { ...withAnswer(cur, a.body, bindingOf(c)), retryStart: null, startHead: cur.startHead ?? git.head ?? null, sentHead: cur.sentHead ?? git.head ?? null, ...tookName(name) };
    return { ...cur, retryStart: retryable(a) ? body : null, refused: retryable(a) ? null : errorOf(a) };
  });
}

/** Summaries whose send failed, oldest first. A refusal drops one; Work not answering keeps the rest for later. */
async function sendPending(c: Connection, d: RunDeps, id: string): Promise<void> {
  for (;;) {
    const s = readState(d.paths, id);
    const p = s?.pending[0];
    if (!s?.session || !p) return;
    const a = await post(c, compactEvent(id, { trigger: p.trigger, summary: p.summary }), ASYNC_TIMEOUT_MS, d);
    if (retryable(a)) return;
    // Kept for the session the chat starts next, unless it was removed.
    if (lost(a)) return void letGo(d, id);
    set(d, id, (cur) => ({ ...(ok(a) ? withAnswer(cur, a.body, bindingOf(c)) : cur), pending: cur.pending.filter((x) => x.at !== p.at) }));
  }
}

async function onStop(input: HookInput, c: Connection, d: RunDeps): Promise<void> {
  const id = input.sessionId;
  const now = d.now();
  // The turn is over: the chat waits for its person. Antigravity runs no hook when its person writes
  // again, so its chats send no status: a waiting one would stay while the agent works.
  let s = set(d, id, (cur) => ({ ...cur, turns: cur.turns + 1, transcriptPath: input.transcriptPath ?? cur.transcriptPath, cwd: input.cwd ?? cur.cwd, statusDue: d.app === "antigravity" ? null : { ...WAITING, at: now } }));
  // Antigravity's stops come only when its agent is fully idle and end the session each time, so
  // every one goes: none is left for a later stop to carry.
  if (d.app !== "antigravity" && s.lastStopAt !== null && now - s.lastStopAt < STOP_EVERY_MS) {
    // The stop isn't due: the status goes on its own.
    await sendStatus(c, d, id);
  } else {
    // Marked first, so a second Stop within the minute sends nothing.
    s = set(d, id, (cur) => ({ ...cur, lastStopAt: now }));
    s = follow(c, d, id) ?? s;
    const status = takeStatus(d, id, WAITING);
    // Twice at most: a chat from an older hook whose session Work doesn't know starts again here.
    for (let tries = 0; tries < 2; tries += 1) {
      s = await ensureSession(input, c, d, s);
      if (!s.session) break;
      await sendPending(c, d, id);
      s = readState(d.paths, id) ?? s;
      if (!s.session) continue;
      const cwd = s.cwd;
      const git: GitFacts = cwd ? await gitFacts(cwd, d.run) : {};
      const commits = cwd && git.head && s.startHead && git.head !== s.sentHead ? await commitsBetween(cwd, s.startHead, git.head, d.run) : null;
      // The chat's name and its status go only when they changed since the ones Work took.
      const name = chatNameOf(s);
      const title = name && name.text !== s.titleSent ? name.raw : null;
      const a = await post(c, stopEvent(id, { turns: s.turns, git, commits, title, status }), d.app === "antigravity" ? ANTIGRAVITY_STOP_TIMEOUT_MS : ASYNC_TIMEOUT_MS, d);
      if (ok(a)) {
        set(d, id, (cur) => ({ ...withAnswer(cur, a.body, bindingOf(c)), sentHead: commits !== null ? (git.head ?? cur.sentHead) : cur.sentHead, ...tookName(name), ...(status ? { statusSent: status } : {}) }));
        break;
      }
      if (!lost(a)) break;
      s = letGo(d, id);
    }
    // A notification that came in the meantime goes on its own.
    if (s.session) await sendStatus(c, d, id);
  }
  s = readState(d.paths, id) ?? s;
  if (d.app !== "antigravity" && s.session && partDue(s, d.now())) await sendTranscript({ paths: d.paths, agentSessionId: id, put: partSender(c, d), now: d.now, maxParts: 4, deadline: d.now() + 5 * 60_000 });
}

/** A Work call that names no session goes on with this chat's, when Work said it takes one, unless it is the same call again. */
function onTool(text: string, d: RunDeps): void {
  const call = parseWorkToolCall(text);
  if (!call) return;
  const s = readState(d.paths, call.sessionId);
  if (!s?.session || s.addSession !== true) return;
  const same = createHash("sha256").update(`${call.tool}\0${JSON.stringify(call.input)}`).digest("hex");
  if (mayAddSession(d.paths, call.sessionId, same, d.now())) d.print(toolOutput(call.input, s.session));
}

function onPreCompact(input: HookInput, d: RunDeps): void {
  const s = readState(d.paths, input.sessionId);
  if (s?.facts) d.print(s.facts);
}

async function onCompact(input: HookInput, c: Connection, d: RunDeps): Promise<void> {
  const summary = input.summary ? scannedSummary(input.summary) : null;
  if (!summary) return;
  const id = input.sessionId;
  const trigger = input.trigger ?? "auto";
  let s = follow(c, d, id) ?? set(d, id, (cur) => ({ ...cur, transcriptPath: input.transcriptPath ?? cur.transcriptPath, cwd: input.cwd ?? cur.cwd }));
  s = await ensureSession(input, c, d, s);
  if (!s.session) {
    if (!s.refused) keepPending(d, id, { trigger, summary, at: d.now() });
    return;
  }
  await sendPending(c, d, id);
  const a = await post(c, compactEvent(id, { trigger, summary }), ASYNC_TIMEOUT_MS, d);
  if (ok(a)) set(d, id, (cur) => withAnswer(cur, a.body, bindingOf(c)));
  else if (lost(a) && !letGo(d, id).refused) keepPending(d, id, { trigger, summary, at: d.now() });
  else if (retryable(a)) keepPending(d, id, { trigger, summary, at: d.now() });
}

function keepPending(d: RunDeps, id: string, p: PendingCompact): void {
  set(d, id, (cur) => ({ ...cur, pending: [...cur.pending, p].slice(-PENDING_MAX) }));
}

async function onEnd(input: HookInput, c: Connection, d: RunDeps): Promise<void> {
  const id = input.sessionId;
  // A chat whose session went through another copy or key has nothing to end here.
  const s = follow(c, d, id);
  if (!s?.session) return;
  // An ended chat has no status to send; a resume starts again.
  set(d, id, (cur) => ({ ...cur, statusDue: null, statusSent: null }));
  const a = await post(c, endEvent(id, input.reason), END_TIMEOUT_MS, d);
  const after = ok(a) ? set(d, id, (cur) => withAnswer(cur, a.body, bindingOf(c))) : lost(a) ? letGo(d, id) : s;
  if (d.app !== "antigravity" && waiting(after)) d.spawnFlush();
}

// --- What a chat is doing now -------------------------------------------------------------------

const sameStatus = (a: ChatStatus | null, b: ChatStatus | null): boolean => !!a && !!b && a.status === b.status && a.why === b.why;

/**
 * UserPromptSubmit, Notification and StopFailure: keep what the chat is doing now and start the
 * process that sends it. Only for a chat Work started; a type the hook leaves alone does nothing.
 */
function onStatus(input: HookInput, status: ChatStatus | null, d: RunDeps): void {
  if (!status) return;
  const s = readState(d.paths, input.sessionId);
  if (!s?.session) return;
  set(d, input.sessionId, (cur) => ({ ...cur, statusDue: { ...status, at: d.now() } }));
  d.spawnStatus();
}

/**
 * The chat's due status, taken off its state so no other sender sends it too: null when there is
 * none (or, with `only`, when it is another), when it waited too long, or when Work has it already.
 */
function takeStatus(d: RunDeps, id: string, only: ChatStatus | null = null): ChatStatus | null {
  const s = readState(d.paths, id);
  const due = s?.statusDue;
  if (!s || !due || (only && !sameStatus(due, only))) return null;
  set(d, id, (cur) => (cur.statusDue?.at === due.at ? { ...cur, statusDue: null } : cur));
  const status: ChatStatus = { status: due.status, why: due.why };
  return d.now() - due.at > STATUS_STALE_MS || sameStatus(status, s.statusSent) ? null : status;
}

/** One chat's due status, on its own. One Work doesn't take is dropped, not sent again. */
async function sendStatus(c: Connection, d: RunDeps, id: string): Promise<void> {
  if (!follow(c, d, id)?.session) return;
  const status = takeStatus(d, id);
  if (!status) return;
  const a = await post(c, statusEvent(id, status), ASYNC_TIMEOUT_MS, d);
  if (ok(a)) set(d, id, (cur) => ({ ...withAnswer(cur, a.body, bindingOf(c)), statusSent: status }));
  // The chat's next stop starts it again here, unless it was removed.
  else if (lost(a)) letGo(d, id);
}

/** The process UserPromptSubmit, Notification and StopFailure start: every chat's due status, newest chat first. */
async function onSendStatus(c: Connection, d: RunDeps): Promise<void> {
  const deadline = d.now() + 45_000;
  for (const s of listStates(d.paths)) {
    if (d.now() > deadline) break;
    if (s.session && s.statusDue) await sendStatus(c, d, s.agentSessionId);
  }
}

/** What chats left unsent, a chat at a time, with one flush on this computer at once. */
async function onFlush(c: Connection, d: RunDeps): Promise<void> {
  const release = takeLock(d.paths.flushLock, d.now());
  if (!release) return;
  try {
    const deadline = d.now() + 5 * 60_000;
    for (const s of listStates(d.paths)) {
      if (d.now() > deadline) break;
      const cur = follow(c, d, s.agentSessionId);
      if (!cur?.session || !waiting(cur)) continue;
      await sendPending(c, d, s.agentSessionId);
      await sendTranscript({ paths: d.paths, agentSessionId: s.agentSessionId, put: partSender(c, d), now: d.now, maxParts: 25, deadline });
    }
  } finally {
    release();
  }
}

// --- The real process ----------------------------------------------------------------------------

/** Claude Code's input on stdin, whole, at most 8 MB and 2 seconds. */
export function readStdin(maxBytes = 8 * 1024 * 1024, timeoutMs = 2_000): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (stdin.isTTY) {
      resolve("");
      return;
    }
    const chunks: Buffer[] = [];
    let n = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stdin.removeAllListeners("data");
      stdin.destroy();
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const timer = setTimeout(finish, timeoutMs);
    stdin.on("data", (chunk: Buffer) => {
      n += chunk.length;
      if (n > maxBytes) {
        chunks.length = 0;
        finish();
        return;
      }
      chunks.push(chunk);
    });
    stdin.on("end", finish);
    stdin.on("error", finish);
  });
}

/** The flush, or the status sender, as its own process, detached, so Claude Code never waits for it. */
export function spawnFlushProcess(mode: "installed" | "run", event: "flush" | "status" = "flush"): void {
  const script = process.argv[1];
  if (!script) return;
  try {
    const child = spawn(process.execPath, mode === "run" ? [script, "run", event] : [script, event], { detached: true, stdio: "ignore", windowsHide: true, env: process.env });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Sent with the next start instead.
  }
}

export function realRunDeps(mode: "installed" | "run", print: (text: string) => void, app: HookApp = "claude_code"): RunDeps {
  return {
    app,
    paths: pathsFor(undefined, app),
    env: process.env,
    now: Date.now,
    readInput: () => readStdin(),
    print,
    request: httpRequest,
    run: runProgram,
    // Antigravity's events send in their own process, within its hook's time: nothing runs after.
    spawnFlush: () => (app === "antigravity" ? undefined : spawnFlushProcess(mode)),
    spawnStatus: () => (app === "antigravity" ? undefined : spawnFlushProcess(mode, "status")),
  };
}
