import {
  addWorkSessionNote,
  appendWorkLog,
  changeWorkSession,
  countWorkSessionsStarted,
  deleteWorkSession,
  findWorkSession,
  findWorkTaskByRef,
  getWorkKey,
  getWorkSession,
  getWorkSessionNote,
  getWorkTask,
  lastDaysBetween,
  listUnlinkedWorkSessions,
  listWorkSessionNotes,
  listWorkSessionsOfKey,
  listWorkSessionsOfTask,
  noteWorkTaskSessions,
  removeWorkSessionNoteText,
  deleteSessionTranscript,
  noteWorkKeyHook,
  transcriptStoreOf,
  type WorkWrite,
} from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import { isWorkRulesEnabled, isWorkSessionStatusEnabled, isWorkSessionTitlesEnabled, isWorkSignalsEnabled, isWorkTranscriptsEnabled } from "../flags";
import { reserveKeyDay } from "../keys/service";
import { isSessionApp, recordsSessions, WORK_KEY_LIMITS, type SessionApp, type WorkKey } from "../keys/types";
import { KEY_CALL_MESSAGES, type KeyCallRefusal } from "../keys/words";
import { ok, refuse, type WorkResult } from "../result";
import { dayIn } from "../schedule";
import { mapLimit, nowOf, seesTask, type CodingAgentActor, type WorkDeps, type WorkScope } from "../scope";
import { entriesToday, peopleOnly, writeOf } from "../service";
import { WORK_LIMITS, type EntryState, type WorkTask, type WorkWho } from "../types";
import { keptRules } from "../rules/service";
import { ruleLines, RULES_UNREAD_AGENT } from "../rules/words";
import { compactFacts, contextLines, type ContextTask, type LastSession } from "./context";
import { workSessionId } from "./ids";
import { scanNoteText } from "./lines";
import { addRemoved } from "./scan";
import { linkPlan, refFromBranch, startedNote, STREAM_NOTES, streamRow, unlinkPlan, withCommits, withPullRequest, type LinkTarget } from "./link";
import { transcriptAnswer, type TranscriptAnswer } from "./transcript";
import { BranchSchema, FolderSchema, WORK_SESSION_LIMITS, type HookEvent, type StartEvent, type WorkSession, type WorkSessionLinkHow, type WorkSessionNote, type WorkSessionStream } from "./types";
import { SESSION_AGENT_LINES, type SessionCan } from "./view";
import { opensSession } from "./who";

/**
 * Coding sessions (K's Work slice, decisions S1 to S17): the hook's events, how a session learns
 * its task and keeps its workstream on the Log, its notes, closing and removing it, and who sees
 * what. Everything here records; nothing opens a gate.
 *
 * Who sees what (decision S13), worked out live from the reader's Work scope, for people and for
 * agents alike (an agent reads as its person):
 * - Everyone who sees one of a session's tasks sees its line, summaries and notes.
 * - A session's person, its key brand's admins and the organisation's owners also see a session
 *   with no task, and are the only ones who open its transcript or remove it.
 *
 * Where it is kept: the region of the brand its key was made in, whatever region its tasks are in.
 * Its workstream's rows on the Log are kept beside each task, named by the task's ref and title,
 * or by its ref and region alone ("#88, in Europe") for a task in another region, so the session's
 * record copies none of that task's words (decision S2).
 */

// --- Who sees what -----------------------------------------------------------------------------

/** The session's person, its key brand's admins, and the organisation's owners (src/lib/work/sessions/who.ts). */
export { opensSession };

/** The session's tasks the reader sees, read live by id in each task's region. */
export async function visibleTasksOf(scope: WorkScope, s: Pick<WorkSession, "streams" | "organisationId">, deps: WorkDeps): Promise<WorkTask[]> {
  if (s.organisationId !== scope.organisationId) return [];
  const read = await mapLimit(s.streams, 5, (x) => getWorkTask(scope.organisationId, x.taskId, x.region, deps).catch(() => null));
  return read.filter((t): t is WorkTask => t !== null && seesTask(scope, t));
}

/** What the reader may do with a session they see. `onTask` is the task it is shown on, when it is. */
export function sessionCan(scope: WorkScope, s: WorkSession, o: { seesTask: boolean; onTask?: string | null }): SessionCan {
  const opens = opensSession(scope, s);
  const sees = opens || o.seesTask;
  const person = scope.actor.kind === "person";
  return {
    remove: person && opens,
    close: person && sees && s.state !== "closed",
    link: person && sees && s.taskIds.length < WORK_SESSION_LIMITS.tasks,
    unlink: person && sees && !!o.onTask && s.taskIds.includes(o.onTask),
    // Only while this copy keeps transcripts: off, none is read (WORK_TRANSCRIPTS_ENABLED).
    openTranscript: opens && isWorkTranscriptsEnabled(),
    removeNoteText: person && sees && scope.canDelete,
  };
}

/** A session by id as the reader sees it, with its visible tasks; null when they don't. */
async function seenSession(scope: WorkScope, id: string, deps: WorkDeps): Promise<{ session: WorkSession; tasks: WorkTask[] } | null> {
  const { session } = await findWorkSession(scope.organisationId, id, deps);
  if (!session) return null;
  const tasks = await visibleTasksOf(scope, session, deps);
  return opensSession(scope, session) || tasks.length ? { session, tasks } : null;
}

// --- The key path ------------------------------------------------------------------------------

/** What the key path gives a session's calls: the key's Work scope (the coding agent as actor), the key and its brand. */
export interface SessionCall {
  scope: WorkScope;
  key: WorkKey;
  brand: Tenant;
  deps: WorkDeps;
}

/** The scope with the coding agent naming this Work session, so the rows it writes carry it. */
export function withSession(scope: WorkScope, sessionId: string | null): WorkScope {
  if (scope.actor.kind !== "coding_agent" || !sessionId) return scope;
  const actor: CodingAgentActor = { ...scope.actor, session: sessionId };
  return { ...scope, actor };
}

/** A session counts as active now when it is active and was active in the last 2 hours (decision S5). */
export function isActiveNow(s: Pick<WorkSession, "state" | "lastAt">, now: Date): boolean {
  return s.state === "active" && now.getTime() - Date.parse(s.lastAt) <= WORK_SESSION_LIMITS.activeWindowMs;
}

/**
 * `guessed`: the call named none and Work picked the key's one chat working now. `unknown`: it
 * named one this key didn't record, and goes on with none. Both only with WORK_SIGNALS_ENABLED.
 */
export type CallSession = { ok: true; session: WorkSession | null; ambiguous: boolean; guessed?: true; unknown?: true } | { ok: false; error: "session_unknown" };

/**
 * A key's sessions active now: those last active today or yesterday, read a day at a time, then
 * the last 2 hours. A chat whose end never reached Work stays active on its record, so reading the
 * key's every active session by id would let those crowd out the one running now.
 */
async function activeSessionsOf(key: Pick<WorkKey, "id">, region: WorkSession["region"], now: Date, deps: WorkDeps): Promise<WorkSession[]> {
  const days = lastDaysBetween(new Date(now.getTime() - WORK_SESSION_LIMITS.activeWindowMs), now);
  return (await listWorkSessionsOfKey(key.id, region, { state: "active", days }, deps)).filter((s) => isActiveNow(s, now));
}

/**
 * The sessions a tool call that names none may be from: the key's active ones, and for an
 * Antigravity key also those paused in the last 2 hours. Antigravity runs no hook when its person
 * writes again, so its hook pauses the session at each stop (website builder slice 4), and the
 * conversation's later turns still come from it.
 */
async function callableSessionsOf(key: Pick<WorkKey, "id" | "app">, region: WorkSession["region"], now: Date, deps: WorkDeps): Promise<WorkSession[]> {
  const active = await activeSessionsOf(key, region, now, deps);
  if (key.app !== "antigravity") return active;
  const days = lastDaysBetween(new Date(now.getTime() - WORK_SESSION_LIMITS.activeWindowMs), now);
  const paused = (await listWorkSessionsOfKey(key.id, region, { state: "paused", days }, deps)).filter((s) => now.getTime() - Date.parse(s.lastAt) <= WORK_SESSION_LIMITS.activeWindowMs);
  return [...active, ...paused];
}

/**
 * Of several chats active now, the one a call must be from: the only one that can be mid turn,
 * heard from in the last 10 minutes (Work task 63). Every other chat has to be known to be still,
 * waiting for its person or stopped by an error. One that asked for a permission may have carried
 * on since, as no event says so, and one with no status may be doing anything, so either leaves
 * the call with no session. So does a second working chat, however long ago it was heard from.
 *
 * Still a guess: a chat that waits for its person can have an agent at work in the background, and
 * a status that failed to send is dropped. So the caller stamps its row with it and says so, but
 * never links a task or a pull request on it, which would stick to the wrong chat.
 */
export function oneWorkingChat(active: readonly WorkSession[], now: Date): WorkSession | null {
  const maybe = active.filter((s) => s.activity?.status !== "waiting" && s.activity?.status !== "failed");
  const only = maybe.length === 1 ? maybe[0]! : null;
  return only?.activity?.status === "working" && now.getTime() - Date.parse(only.lastAt) <= WORK_SESSION_LIMITS.workingFreshMs ? only : null;
}

/**
 * Which session a tool call is (decision S5): the one it names, which must be this key's; else
 * the key's only session active in the last 2 hours (for Antigravity, active or paused by its
 * hook); with two or more, none, and the answer asks for `session`. A key that records no sessions
 * has none.
 *
 * With WORK_SIGNALS_ENABLED, two or more give the one working now, when the chats' statuses are
 * kept (`oneWorkingChat`). And a session this key didn't record is no longer refused: the hook
 * adds its own chat's session to every call from 0.8.0, also when the Work tools use another key
 * or signed in, and an agent can't leave out what the hook puts back.
 */
export async function callSession(call: SessionCall, sent: string | null): Promise<CallSession> {
  const now = nowOf(call.deps);
  if (sent) {
    const s = recordsSessions(call.key) ? await getWorkSession(call.scope.organisationId, sent, call.brand.region, call.deps) : null;
    if (s && s.keyId === call.key.id) return { ok: true, session: s, ambiguous: false };
    return isWorkSignalsEnabled() ? { ok: true, session: null, ambiguous: false, unknown: true } : { ok: false, error: "session_unknown" };
  }
  if (!recordsSessions(call.key)) return { ok: true, session: null, ambiguous: false };
  const active = (await callableSessionsOf(call.key, call.brand.region, now, call.deps)).filter((s) => s.organisationId === call.scope.organisationId);
  if (active.length === 1) return { ok: true, session: active[0]!, ambiguous: false };
  const working = isWorkSignalsEnabled() && isWorkSessionStatusEnabled() ? oneWorkingChat(active, now) : null;
  return working ? { ok: true, session: working, ambiguous: false, guessed: true } : { ok: true, session: null, ambiguous: active.length > 1 };
}

// --- Workstream rows ---------------------------------------------------------------------------

/**
 * A session's workstream rows on the Log (decision S17): one row a stream, as the scope's actor
 * (the session's coding agent on the hook's and tools' writes, the person on theirs), with fixed
 * words. They count in the day's entries like any other (coding agents' 200, people's 500); past
 * the cap they are left out, and the session record still says where it stands.
 */
async function writeStreamRows(scope: WorkScope, session: Pick<WorkSession, "id" | "organisationId">, streams: readonly WorkSessionStream[], state: EntryState, note: string, deps: WorkDeps, tool: string): Promise<number> {
  if (!streams.length) return 0;
  const now = nowOf(deps);
  const write = writeOf(withSession(scope, session.id), now, tool);
  try {
    const cap = scope.actor.kind === "coding_agent" ? WORK_LIMITS.agentEntriesPerDay : WORK_LIMITS.entriesPerDay;
    if ((await entriesToday(scope, write.day, deps)) + streams.length > cap) {
      console.warn(JSON.stringify({ severity: "WARNING", message: "[work_sessions] workstream rows left out: the day's entries are full", sessionId: session.id }));
      return 0;
    }
    await appendWorkLog(
      streams.map((stream) => streamRow({ organisationId: session.organisationId, sessionId: session.id, stream, state, note, day: write.day, at: write.at, source: write.source })),
      deps,
      { viaKey: write.viaKey },
    );
    return streams.length;
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_sessions] workstream rows not written", sessionId: session.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return 0;
  }
}

/** The change row on a task for a session linked, unlinked or removed; a failure is logged, never thrown. */
async function noteOnTask(scope: WorkScope, stream: WorkSessionStream, sessionId: string, what: "linked" | "unlinked" | "removed", tool: string, deps: WorkDeps): Promise<void> {
  const write: WorkWrite = writeOf(withSession(scope, sessionId), nowOf(deps), tool);
  try {
    await noteWorkTaskSessions(scope.organisationId, stream.taskId, stream.region, { sessionId, what }, write, deps);
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_sessions] task change row not written", sessionId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}

const whoOf = (scope: WorkScope): WorkWho => (scope.actor.kind === "coding_agent" ? { kind: "coding_agent", id: scope.actor.keyId } : { kind: "person", id: scope.userId });

// --- Linking -----------------------------------------------------------------------------------

export type LinkOutcome = "linked" | "linked_already";

/**
 * Link a session to a task the scope sees: the session gains the task and its workstream, the
 * task gains a change row with the session's id, and while the session is active its workstream
 * is Doing on Today (Waiting while paused). A second open session on the task names its
 * workstream ", session 2".
 */
export async function linkSessionTo(scope: WorkScope, session: WorkSession, task: WorkTask, how: WorkSessionLinkHow, deps: WorkDeps, tool: string): Promise<WorkResult<{ outcome: LinkOutcome; session: WorkSession; stream: WorkSessionStream }>> {
  if (!seesTask(scope, task)) return refuse("not_found");
  const now = nowOf(deps);
  const others = (await listWorkSessionsOfTask(scope.organisationId, task.id, deps)).rows.filter((x) => x.id !== session.id && x.state !== "closed");
  const taken = others.flatMap((x) => x.streams.filter((st) => st.taskId === task.id).map((st) => st.workstream));
  const target: LinkTarget = { id: task.id, ref: task.ref, title: task.title, brandId: task.brandId, region: task.region };
  let planned: ReturnType<typeof linkPlan> | null = null;
  const r = await changeWorkSession(
    scope.organisationId,
    session.id,
    session.region,
    (cur) => {
      if (!cur) return null;
      planned = linkPlan(cur, target, { how, by: whoOf(scope), at: now.toISOString(), taken });
      if (!planned.ok || planned.already) return null;
      return { ...cur, ...planned.next, updatedAt: now.toISOString() };
    },
    deps,
  );
  const plan = planned as ReturnType<typeof linkPlan> | null;
  if (!plan) return refuse("session_missing");
  if (!plan.ok) return refuse("session_tasks_full");
  if (plan.already) return ok({ outcome: "linked_already", session: r.ok ? r.session : session, stream: plan.stream });
  if (!r.ok) return refuse("session_missing");
  await noteOnTask(scope, plan.stream, session.id, "linked", tool, deps);
  if (r.session.state !== "closed") await writeStreamRows(scope, r.session, [plan.stream], r.session.state === "active" ? "doing" : "waiting", r.session.state === "active" ? startedNote(r.session.app) : STREAM_NOTES.paused, deps, tool);
  return ok({ outcome: "linked", session: r.session, stream: plan.stream });
}

/** Link by the task's number (link_session, a write tool, or a person on Today). */
export async function linkSessionByRef(scope: WorkScope, session: WorkSession, ref: number, how: WorkSessionLinkHow, deps: WorkDeps, tool: string): Promise<WorkResult<{ outcome: LinkOutcome; session: WorkSession; stream: WorkSessionStream; task: WorkTask }>> {
  const { task } = await findWorkTaskByRef(scope.organisationId, ref, deps);
  if (!task || !seesTask(scope, task)) return refuse("not_found");
  const r = await linkSessionTo(scope, session, task, how, deps, tool);
  return r.ok ? ok({ ...r.value, task }) : r;
}

/** link_session with none: the session isn't task work, and nobody asks again. Refused while it is linked. */
export async function markNoTask(scope: WorkScope, session: WorkSession, deps: WorkDeps): Promise<WorkResult<{ session: WorkSession; already: boolean }>> {
  if (session.taskIds.length) return refuse("session_linked");
  if (session.noTask) return ok({ session, already: true });
  const at = nowOf(deps).toISOString();
  const r = await changeWorkSession(scope.organisationId, session.id, session.region, (cur) => (cur && !cur.taskIds.length ? { ...cur, noTask: { by: whoOf(scope), at }, linkedAny: true, updatedAt: at } : null), deps);
  if (!r.ok) return r.why === "unchanged" ? refuse("session_linked") : refuse("session_missing");
  return ok({ session: r.session, already: false });
}

/**
 * Whether a session has learned its task already (decision S4, "once"): it was linked at some time,
 * or marked as not task work. After that only a person, or link_session, links it again, so a
 * person's Unlink stays.
 */
export function learnedItsTask(s: Pick<WorkSession, "linked" | "noTask" | "taskIds">): boolean {
  return s.linked !== null || s.noTask !== null || s.taskIds.length > 0;
}

/**
 * The first save_plan, ask_plan_approval, link_pull_request, draft_decision or add_log_entry with
 * a task, from a session that never learned its task, links it (decision S4). Never fails the
 * write it follows: a failure is logged.
 */
export async function linkByTool(scope: WorkScope, session: WorkSession, ref: number, tool: string, deps: WorkDeps): Promise<void> {
  if (learnedItsTask(session)) return;
  try {
    await linkSessionByRef(scope, session, ref, "tool", deps, tool);
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_sessions] linking by a tool failed", sessionId: session.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}

/** A pull request a session linked with link_pull_request, kept on the session (at most 10). */
export async function notePullRequest(scope: WorkScope, session: WorkSession, pr: WorkSession["prs"][number], deps: WorkDeps): Promise<void> {
  try {
    await changeWorkSession(
      scope.organisationId,
      session.id,
      session.region,
      (cur) => {
        if (!cur) return null;
        const prs = withPullRequest(cur.prs, pr);
        return prs === cur.prs ? null : { ...cur, prs, updatedAt: nowOf(deps).toISOString() };
      },
      deps,
    );
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_sessions] pull request not kept on the session", sessionId: session.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}

// --- The hook's events -------------------------------------------------------------------------

export type SessionEventRefusal = Extract<KeyCallRefusal, "sessions_at_once" | "sessions_full_key" | "sessions_full_organisation" | "session_not_started">;

export interface SessionEventAnswer {
  session: string;
  task: { ref: number; title: string } | null;
  /** The lines the model reads first: printed by the hook at SessionStart, empty after the other events. */
  context: string;
  /** What PreCompact prints, for the summary to keep. */
  facts: string;
  /** Where the transcript stands: the part to send next and where it starts, or why none is kept. */
  transcript: TranscriptAnswer;
  /**
   * The hook may add this session to the chat's Work calls (from 0.8.0): this copy takes a call
   * whose session its key didn't record. Left out while WORK_SIGNALS_ENABLED is off, and by an
   * older copy, which would refuse such a call.
   */
  addSession?: true;
}

export type SessionEventResult = { ok: true; status: 200 | 201; value: SessionEventAnswer } | { ok: false; status: 404 | 409 | 429; error: SessionEventRefusal; message: string };

const refuseEvent = (error: SessionEventRefusal, status: 404 | 409 | 429): SessionEventResult => ({ ok: false, status, error, message: KEY_CALL_MESSAGES[error] });


/** A new session's record, as its first start makes it. */
function newSession(call: SessionCall, id: string, e: StartEvent, now: Date, day: string): WorkSession {
  const at = now.toISOString();
  // The app comes from the key, never the event. Only Claude Code runs in claude.ai's cloud.
  const app: SessionApp = isSessionApp(call.key.app) ? call.key.app : "claude_code";
  const cloud = app === "claude_code" && e.where === "cloud" && e.cloudId ? e.cloudId : null;
  return {
    id,
    organisationId: call.scope.organisationId,
    brandId: call.key.brandId,
    region: call.brand.region,
    keyId: call.key.id,
    userId: call.key.userId,
    app,
    agentSessionId: e.agentSessionId,
    where: cloud ? "cloud" : "local",
    cloudId: cloud,
    title: e.title ?? null,
    model: e.model ?? null,
    repo: e.repo ?? null,
    branch: e.branch ?? null,
    folder: e.folder ?? null,
    startHead: e.head ?? null,
    head: e.head ?? null,
    startedAt: at,
    lastAt: at,
    startDay: day,
    lastDay: day,
    endedAt: null,
    turns: 0,
    compactions: 0,
    state: "active",
    closed: null,
    taskIds: [],
    streams: [],
    linked: null,
    noTask: null,
    linkedAny: false,
    prs: [],
    commits: { n: 0, list: [] },
    notes: { n: 0, lastAt: null, closingId: null, summaryId: null },
    transcript: null,
    createdAt: at,
    updatedAt: at,
    source: { who: { kind: "coding_agent", id: call.key.id }, tool: "work_hook", session: id },
  };
}

/** The first task a session works on, as the key's person sees it, for its lines. */
async function firstTaskOf(scope: WorkScope, s: WorkSession, deps: WorkDeps): Promise<WorkTask | null> {
  for (const x of s.streams) {
    const t = await getWorkTask(scope.organisationId, x.taskId, x.region, deps).catch(() => null);
    if (t && seesTask(scope, t)) return t;
  }
  return null;
}

/** The task's newest closed session but this one, with its closing note's text. */
async function lastSessionOn(scope: WorkScope, task: WorkTask, notThis: string, deps: WorkDeps): Promise<LastSession | null> {
  const closed = (await listWorkSessionsOfTask(scope.organisationId, task.id, deps)).rows.filter((x) => x.id !== notThis && x.closed);
  const last = closed.sort((a, b) => b.closed!.at.localeCompare(a.closed!.at))[0];
  if (!last) return null;
  const note = last.notes.closingId ? await getWorkSessionNote(scope.organisationId, last.notes.closingId, last.region, deps).catch(() => null) : null;
  return { closedAt: last.closed!.at, note: note && !note.textRemoved ? note.text : null };
}

async function answerFor(call: SessionCall, scope: WorkScope, s: WorkSession, deps: WorkDeps, o: { context: boolean }): Promise<SessionEventAnswer> {
  const task = await firstTaskOf(scope, s, deps);
  const ctxTask: ContextTask | null = task ? { ref: task.ref, title: task.title } : null;
  const [last, rules] = await Promise.all([
    o.context && task ? lastSessionOn(scope, task, s.id, deps).catch(() => null) : null,
    // The rules the brand keeps for its coding agents (WORK_RULES_ENABLED): read as the chat starts, and again after each compaction.
    o.context && isWorkRulesEnabled() ? keptRules(scope, deps).then((r) => ruleLines(r.map((x) => x.words))).catch(() => RULES_UNREAD_AGENT) : "",
  ]);
  const tasks: ContextTask[] = [];
  for (const x of s.streams.slice(0, 3)) {
    const t = x.taskId === task?.id ? task : await getWorkTask(scope.organisationId, x.taskId, x.region, deps).catch(() => null);
    if (t && seesTask(scope, t)) tasks.push({ ref: t.ref, title: t.title });
  }
  return {
    session: s.id,
    task: ctxTask,
    context: o.context ? contextLines({ session: s, task: ctxTask, last, timeZone: scope.session.timeZone, rules }) : "",
    facts: compactFacts({ session: s, tasks }),
    transcript: await transcriptAnswer(call, s),
    ...(isWorkSignalsEnabled() ? { addSession: true as const } : {}),
  };
}

/** Link by the branch when the session never learned its task: a person's Unlink is never undone here. */
async function linkByBranch(scope: WorkScope, s: WorkSession, deps: WorkDeps): Promise<WorkSession> {
  if (learnedItsTask(s)) return s;
  const ref = refFromBranch(s.branch);
  if (ref === null) return s;
  const r = await linkSessionByRef(scope, s, ref, "branch", deps, "work_hook");
  return r.ok ? r.value.session : s;
}

/**
 * An event without the chat's name, while WORK_SESSION_TITLES_ENABLED is off: hook 0.6.1 reads
 * the name from the chat's transcript and sends it with a start and a stop, and a session keeps
 * none until the switch is on. Nothing is scanned that isn't kept.
 */
function withoutTitle(e: HookEvent): HookEvent {
  if ((e.event === "start" || e.event === "stop") && e.title !== undefined) {
    const { title: _title, ...rest } = e;
    return rest;
  }
  return e;
}

/**
 * A start's title, folder and branch, and a stop's title, branch and commit subjects, through the
 * server's scan (decision S11), as notes are: the hook scanned them already, and what it missed (an
 * older hook's table, or any other client of the key) is removed here, so a session never keeps an
 * address or a key (S3). A folder or branch the scan changed so that it no longer fits its shape
 * is left out.
 */
function scannedEvent(e: HookEvent): { event: HookEvent; caught: number } {
  let caught = 0;
  const line = (text: string, max: number) => {
    const r = scanNoteText(text, max);
    caught += r.serverCaught;
    return r.text;
  };
  const named = (text: string | undefined, schema: typeof FolderSchema, max: number): string | undefined => {
    if (text === undefined) return undefined;
    const kept = line(text, max);
    return schema.safeParse(kept).success ? kept : undefined;
  };
  if (e.event === "start") {
    const { folder, branch, ...rest } = e;
    const f = named(folder, FolderSchema, WORK_SESSION_LIMITS.folder);
    const b = named(branch, BranchSchema, WORK_SESSION_LIMITS.branch);
    const title = e.title !== undefined ? line(e.title, WORK_SESSION_LIMITS.title) : undefined;
    return { event: { ...rest, ...(title !== undefined ? { title } : {}), ...(f !== undefined ? { folder: f } : {}), ...(b !== undefined ? { branch: b } : {}) }, caught };
  }
  if (e.event === "stop") {
    const { branch, title: sentTitle, ...rest } = e;
    const b = named(branch, BranchSchema, WORK_SESSION_LIMITS.branch);
    const commits = e.commits?.length ? e.commits.map((c) => ({ ...c, subject: line(c.subject, WORK_SESSION_LIMITS.commitSubject) })) : e.commits;
    const title = sentTitle !== undefined ? line(sentTitle, WORK_SESSION_LIMITS.title) : undefined;
    return { event: { ...rest, ...(commits !== undefined ? { commits } : {}), ...(b !== undefined ? { branch: b } : {}), ...(title ? { title } : {}) }, caught };
  }
  return { event: e, caught };
}

/**
 * One of the hook's events (plan section 6b), through the key's scope with the coding agent as
 * actor. The key path (src/lib/work/keys/http.ts) has checked the key records sessions and may
 * write. Only a start makes a record; the others answer session_not_started without one.
 */
export async function sessionEvent(call: SessionCall, sent: HookEvent): Promise<SessionEventResult> {
  const { key, deps } = call;
  const now = nowOf(deps);
  const at = now.toISOString();
  const { event: e, caught } = scannedEvent(isWorkSessionTitlesEnabled() ? sent : withoutTitle(sent));
  // What the server caught shows on the key's person's Review, as for a compaction summary.
  if (caught > 0) await noteWorkKeyHook(key.id, { alert: "caught", at, scan: null }, deps.controlDb).catch(() => null);
  const tz = call.scope.session.timeZone;
  const day = dayIn(now, tz);
  const id = workSessionId(key.id, e.agentSessionId);
  const scope = withSession(call.scope, id);
  const region = call.brand.region;
  const org = scope.organisationId;
  // What the chat is doing now (hook 0.6.1): kept only while the switch is on, else taken and dropped.
  const statusOn = isWorkSessionStatusEnabled();

  if (e.event === "start") {
    const had = await getWorkSession(org, id, region, deps);
    if (!had) {
      const active = await activeSessionsOf(key, region, now, deps);
      if (active.length >= WORK_SESSION_LIMITS.activeAtOnce) return refuseEvent("sessions_at_once", 429);
      if ((await countWorkSessionsStarted(org, day, deps)).count >= WORK_SESSION_LIMITS.newPerOrganisationDay) return refuseEvent("sessions_full_organisation", 429);
      const day1 = await reserveKeyDay(key, "sessions", tz, deps);
      if (!day1.ok) return refuseEvent("sessions_full_key", 429);
    }
    let resumed = false;
    const r = await changeWorkSession(
      org,
      id,
      region,
      (cur) => {
        if (!cur) return newSession(call, id, e, now, day);
        resumed = cur.state !== "active";
        return {
          ...cur,
          state: "active",
          closed: null,
          endedAt: null,
          lastAt: at,
          lastDay: day,
          model: e.model ?? cur.model,
          title: e.title ?? cur.title,
          repo: e.repo ?? cur.repo,
          branch: e.branch ?? cur.branch,
          folder: e.folder ?? cur.folder,
          head: e.head ?? cur.head,
          // A resume starts with no status; a compaction mid turn keeps the one it had.
          ...(statusOn && e.source !== "compact" && cur.activity ? { activity: null } : {}),
          updatedAt: at,
        };
      },
      deps,
    );
    if (!r.ok) return refuseEvent("session_not_started", 404);
    let s = r.session;
    if (resumed && s.streams.length) await writeStreamRows(scope, s, s.streams, "doing", startedNote(s.app), deps, "work_hook");
    s = await linkByBranch(scope, s, deps);
    return { ok: true, status: r.before ? 200 : 201, value: await answerFor(call, scope, s, deps, { context: true }) };
  }

  const had = await getWorkSession(org, id, region, deps);
  if (!had) return refuseEvent("session_not_started", 404);

  if (e.event === "stop") {
    const r = await changeWorkSession(
      org,
      id,
      region,
      (cur) =>
        cur && {
          ...cur,
          lastAt: at,
          lastDay: day,
          turns: Math.max(cur.turns, e.turns ?? cur.turns + 1),
          head: e.head ?? cur.head,
          branch: e.branch ?? cur.branch,
          commits: e.commits?.length ? withCommits(cur.commits, e.commits) : cur.commits,
          title: e.title ?? cur.title,
          ...(statusOn && e.status ? { activity: { status: e.status, why: null, at } } : {}),
          updatedAt: at,
        },
      deps,
    );
    let s = r.ok ? r.session : had;
    s = await linkByBranch(scope, s, deps);
    return { ok: true, status: 200, value: await answerFor(call, scope, s, deps, { context: false }) };
  }

  if (e.event === "status") {
    if (!statusOn) return { ok: true, status: 200, value: await answerFor(call, scope, had, deps, { context: false }) };
    const r = await changeWorkSession(org, id, region, (cur) => cur && { ...cur, lastAt: at, lastDay: day, activity: { status: e.status, why: e.why ?? null, at }, updatedAt: at }, deps);
    return { ok: true, status: 200, value: await answerFor(call, scope, r.ok ? r.session : had, deps, { context: false }) };
  }

  if (e.event === "compact") {
    // The server's scan, after the hook's: what it finds the hook missed shows on the key's person's Review.
    const scanned = scanNoteText(e.summary, WORK_SESSION_LIMITS.compactionChars);
    const added = await addWorkSessionNote(
      org,
      id,
      region,
      { kind: "compaction", trigger: e.trigger, text: scanned.text, removed: scanned.removed, by: { kind: "coding_agent", id: key.id }, tool: "work_hook", at },
      (s) => ({ ...s, compactions: s.compactions + 1, lastAt: at, lastDay: day }),
      deps,
    );
    // A session full of notes still counts the compaction; the summary isn't kept.
    let s = added.ok ? added.session : had;
    if (!added.ok && added.why === "full") {
      const counted = await changeWorkSession(org, id, region, (cur) => cur && { ...cur, compactions: cur.compactions + 1, lastAt: at, lastDay: day, updatedAt: at }, deps);
      if (counted.ok) s = counted.session;
    }
    if (added.ok && scanned.serverCaught > 0) await noteWorkKeyHook(key.id, { alert: "caught", at, scan: null }, deps.controlDb).catch(() => null);
    return { ok: true, status: added.ok ? 201 : 200, value: await answerFor(call, scope, s, deps, { context: false }) };
  }

  // end
  let paused = false;
  const r = await changeWorkSession(
    org,
    id,
    region,
    (cur) => {
      if (!cur) return null;
      paused = cur.state === "active";
      return { ...cur, state: cur.state === "closed" ? "closed" : "paused", endedAt: at, lastAt: at, lastDay: day, updatedAt: at };
    },
    deps,
  );
  const s = r.ok ? r.session : had;
  if (paused && s.streams.length) await writeStreamRows(scope, s, s.streams, "waiting", STREAM_NOTES.paused, deps, "work_hook");
  return { ok: true, status: 200, value: await answerFor(call, scope, s, deps, { context: false }) };
}

// --- Notes -------------------------------------------------------------------------------------

/**
 * save_session_note: a progress or closing note from the session's coding agent, up to 4,000
 * characters. A closing note closes the session, and its workstreams go Done on Today. At most 50
 * agent notes a day a key and 200 notes a session. While WORK_SIGNALS_ENABLED is on it also keeps
 * what the chat found but didn't do; a closing note without it is kept all the same, and says so.
 */
export async function saveSessionNote(call: SessionCall, session: WorkSession, input: { kind: "progress" | "closing"; text: string; found?: string[] }): Promise<WorkResult<{ note: WorkSessionNote; session: WorkSession }> | { ok: false; status: 429; error: "notes_full_key"; message: string }> {
  const { deps } = call;
  const scope = withSession(call.scope, session.id);
  const reserved = await reserveKeyDay(call.key, "notes", scope.session.timeZone, deps);
  if (!reserved.ok) return { ok: false, status: 429, error: "notes_full_key", message: KEY_CALL_MESSAGES.notes_full_key };
  const now = nowOf(deps);
  const at = now.toISOString();
  const who: WorkWho = { kind: "coding_agent", id: call.key.id };
  let closedNow = false;
  // The server's scan: an agent's note never keeps a key, a password or an address it found.
  const scanned = scanNoteText(input.text, WORK_SESSION_LIMITS.noteChars);
  const lines = isWorkSignalsEnabled() ? input.found?.map((f) => scanNoteText(f, WORK_SESSION_LIMITS.foundChars)) : undefined;
  const removed = (lines ?? []).reduce((sum, l) => addRemoved(sum, l.removed), scanned.removed);
  const found = lines ? lines.map((l) => l.text) : isWorkSignalsEnabled() && input.kind === "closing" ? null : undefined;
  const r = await addWorkSessionNote(
    scope.organisationId,
    session.id,
    session.region,
    { kind: input.kind, trigger: null, text: scanned.text, removed, by: who, tool: "save_session_note", ...(found !== undefined ? { found } : {}), at },
    (s) => {
      if (input.kind !== "closing") return { ...s, lastAt: at, lastDay: dayIn(now, scope.session.timeZone) };
      closedNow = s.state !== "closed";
      return { ...s, state: "closed", closed: { by: who, at, why: "closing_note" }, lastAt: at, lastDay: dayIn(now, scope.session.timeZone) };
    },
    deps,
  );
  if (!r.ok) return refuse(r.why === "full" ? "session_notes_full" : "session_missing");
  if (closedNow && r.session.streams.length) await writeStreamRows(scope, r.session, r.session.streams, "done", STREAM_NOTES.closed, deps, "save_session_note");
  return ok({ note: r.note, session: r.session }, 201);
}

// --- What people do ----------------------------------------------------------------------------

/** A person links a session they see to a task they see (Today's Link to a task). */
export async function linkSessionByPerson(scope: WorkScope, sessionId: string, ref: number, deps: WorkDeps = {}): Promise<WorkResult<{ outcome: LinkOutcome; ref: number }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  const seen = await seenSession(scope, sessionId, deps);
  if (!seen) return refuse("session_missing");
  const r = await linkSessionByRef(scope, seen.session, ref, "person", deps, "work_session");
  return r.ok ? ok({ outcome: r.value.outcome, ref: r.value.task.ref }) : r;
}

/** A person unlinks a session from a task on the task: its workstream there goes Done ("Unlinked from this task"). */
export async function unlinkSessionByPerson(scope: WorkScope, sessionId: string, ref: number, deps: WorkDeps = {}): Promise<WorkResult<{ unlinked: true; ref: number }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  const { task } = await findWorkTaskByRef(scope.organisationId, ref, deps);
  if (!task || !seesTask(scope, task)) return refuse("not_found");
  const { session } = await findWorkSession(scope.organisationId, sessionId, deps);
  if (!session || !session.taskIds.includes(task.id)) return refuse("session_not_linked");
  const at = nowOf(deps).toISOString();
  let stream: WorkSessionStream | null = null;
  const r = await changeWorkSession(
    scope.organisationId,
    session.id,
    session.region,
    (cur) => {
      const plan = cur ? unlinkPlan(cur, task.id) : null;
      if (!cur || !plan) return null;
      stream = plan.stream;
      return { ...cur, ...plan.next, updatedAt: at };
    },
    deps,
  );
  const gone = stream as WorkSessionStream | null;
  if (!r.ok || !gone) return refuse("session_not_linked");
  await noteOnTask(scope, gone, session.id, "unlinked", "work_session", deps);
  if (r.session.state !== "closed") await writeStreamRows(scope, r.session, [gone], "done", STREAM_NOTES.unlinked, deps, "work_session");
  return ok({ unlinked: true as const, ref: task.ref });
}

/** A person closes a session they see (Today's Close): its workstreams go Done. */
export async function closeSessionByPerson(scope: WorkScope, sessionId: string, deps: WorkDeps = {}): Promise<WorkResult<{ closed: true }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  const seen = await seenSession(scope, sessionId, deps);
  if (!seen) return refuse("session_missing");
  if (seen.session.state === "closed") return refuse("session_closed");
  const at = nowOf(deps).toISOString();
  const r = await changeWorkSession(
    scope.organisationId,
    sessionId,
    seen.session.region,
    (cur) => (cur && cur.state !== "closed" ? { ...cur, state: "closed", closed: { by: { kind: "person", id: scope.userId }, at, why: "person" }, updatedAt: at } : null),
    deps,
  );
  if (!r.ok) return refuse(r.why === "unchanged" ? "session_closed" : "session_missing");
  if (r.session.streams.length) await writeStreamRows(scope, r.session, r.session.streams, "done", STREAM_NOTES.closed, deps, "work_session");
  return ok({ closed: true as const });
}

/**
 * Remove a session (decision S14): its transcript parts, its record and its notes go at once, and
 * each task it was linked to gets a change row with the session's id and no words. Its person, its
 * key brand's admins and the organisation's owners only. The parts go first, so a record is never
 * gone while its parts stay, and once more after, for a part that landed in between.
 */
export async function removeSession(scope: WorkScope, sessionId: string, deps: WorkDeps = {}): Promise<WorkResult<{ removed: true }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  const seen = await seenSession(scope, sessionId, deps);
  if (!seen) return refuse("session_missing");
  if (!opensSession(scope, seen.session)) return refuse("session_remove_forbidden");
  await transcriptStoreOf(deps).deleteSession(seen.session.region, sessionId);
  const r = await deleteWorkSession(scope.organisationId, sessionId, seen.session.region, deps);
  if (!r.ok) return refuse("session_missing");
  await deleteSessionTranscript(seen.session.region, sessionId, deps);
  for (const stream of r.session.streams) await noteOnTask(scope, stream, sessionId, "removed", "work_session", deps);
  if (r.session.state !== "closed") await writeStreamRows(scope, r.session, r.session.streams, "done", STREAM_NOTES.removed, deps, "work_session");
  return ok({ removed: true as const });
}

/** Remove a note's text (admins and owners who see the session), when it holds a key, a password or someone's personal details. */
export async function removeSessionNoteText(scope: WorkScope, sessionId: string, noteId: string, deps: WorkDeps = {}): Promise<WorkResult<{ note: Omit<WorkSessionNote, "text"> }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  if (!scope.canDelete) return refuse("session_note_text_admins");
  const seen = await seenSession(scope, sessionId, deps);
  if (!seen) return refuse("session_missing");
  const r = await removeWorkSessionNoteText(scope.organisationId, sessionId, noteId, seen.session.region, { by: scope.userId, at: nowOf(deps).toISOString() }, deps);
  if (!r.ok) return refuse(r.why === "removed" ? "session_note_text_removed" : "session_note_missing");
  const { text: _text, ...kept } = r.note;
  return ok({ note: kept });
}

// --- Reads -------------------------------------------------------------------------------------

/** A session with what its rows need: its key's name, its newest summary and its closing note. */
export interface SessionFacts {
  session: WorkSession;
  keyName: string | null;
  summary: WorkSessionNote | null;
  closing: WorkSessionNote | null;
}

/** The names of the keys sessions were made with, read live by id (never a hash or a secret). */
export async function keyNamesOf(keyIds: readonly string[], deps: WorkDeps): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await mapLimit([...new Set(keyIds)].slice(0, 30), 5, async (id) => {
    const k = await getWorkKey(id, deps.controlDb).catch(() => null);
    if (k) out[id] = k.name;
  });
  return out;
}

async function factsOf(scope: WorkScope, sessions: readonly WorkSession[], deps: WorkDeps): Promise<SessionFacts[]> {
  const names = await keyNamesOf(sessions.map((s) => s.keyId), deps);
  const note = (s: WorkSession, id: string | null) => (id ? getWorkSessionNote(scope.organisationId, id, s.region, deps).catch(() => null) : Promise.resolve(null));
  return mapLimit(sessions, 5, async (s) => ({ session: s, keyName: names[s.keyId] ?? null, summary: await note(s, s.notes.summaryId), closing: await note(s, s.notes.closingId) }));
}

/**
 * A task's sessions for a reader who sees the task (decision S16): the newest 10, open ones first,
 * each with its key's name, newest summary and closing note; and how many more there are.
 */
export async function sessionsOfTask(scope: WorkScope, task: WorkTask, deps: WorkDeps = {}): Promise<{ sessions: SessionFacts[]; more: number; regionsDown: string[] }> {
  if (!seesTask(scope, task)) return { sessions: [], more: 0, regionsDown: [] };
  const read = await listWorkSessionsOfTask(scope.organisationId, task.id, deps);
  const rows = [...read.rows].sort((a, b) => (a.state === "closed" ? 1 : 0) - (b.state === "closed" ? 1 : 0) || b.lastAt.localeCompare(a.lastAt));
  const head = rows.slice(0, WORK_SESSION_LIMITS.taskSessions);
  return { sessions: await factsOf(scope, head, deps), more: rows.length - head.length, regionsDown: read.unanswered };
}

/** One session for a reader who sees it, with every note, oldest first; null when they don't see it. */
export async function readSession(scope: WorkScope, sessionId: string, deps: WorkDeps = {}): Promise<{ facts: SessionFacts; notes: WorkSessionNote[]; tasks: WorkTask[]; can: SessionCan } | null> {
  const seen = await seenSession(scope, sessionId, deps);
  if (!seen) return null;
  const [facts] = await factsOf(scope, [seen.session], deps);
  const notes = (await listWorkSessionNotes(scope.organisationId, sessionId, seen.session.region, deps)).rows;
  return { facts: facts!, notes, tasks: seen.tasks, can: sessionCan(scope, seen.session, { seesTask: seen.tasks.length > 0 }) };
}

/**
 * Today's "Not linked to a task yet" (decision S17): open sessions with no task and not marked as
 * not task work, for the people who open them (they have no task to be seen by), newest first.
 */
export async function unlinkedSessions(scope: WorkScope, deps: WorkDeps = {}): Promise<Array<SessionFacts & { can: SessionCan }>> {
  // Kept as they are read, so a member's own sessions are never cut off by other people's.
  const read = await listUnlinkedWorkSessions(scope.organisationId, { now: nowOf(deps), limit: WORK_SESSION_LIMITS.unlinkedShown, keep: (s) => opensSession(scope, s) }, deps);
  const mine = read.rows.slice(0, WORK_SESSION_LIMITS.unlinkedShown);
  const facts = await factsOf(scope, mine, deps);
  return facts.map((f) => ({ ...f, can: sessionCan(scope, f.session, { seesTask: false }) }));
}

/**
 * The live lines of sessions in flight on Today, by session id (the Log's workstream rows carry
 * it): each read by id, kept only when the reader sees it. At most 30.
 */
export async function sessionsInFlight(scope: WorkScope, sessionIds: readonly string[], deps: WorkDeps = {}): Promise<Map<string, SessionFacts>> {
  const out = new Map<string, SessionFacts>();
  const found = await mapLimit([...new Set(sessionIds)].slice(0, 30), 5, (id) => seenSession(scope, id, deps).catch(() => null));
  const facts = await factsOf(
    scope,
    found.flatMap((f) => (f ? [f.session] : [])),
    deps,
  );
  for (const f of facts) out.set(f.session.id, f);
  return out;
}

/**
 * What whoami says about a key's sessions. `access` is the call's, read live: a key that may not
 * write back now (a Free brand's) records none, as the hook's events are refused (decision S15).
 */
export function keySessionWords(key: Pick<WorkKey, "app" | "access" | "sessions">, s: CallSession, access: "write" | "read_only" | "plan_read_only" = "write"): { records: string; session: string | null } {
  if (!recordsSessions(key) || access !== "write") {
    const why =
      !isSessionApp(key.app)
        ? KEY_CALL_MESSAGES.sessions_app
        : key.access !== "read_write"
          ? "A Read only key records none."
          : !key.sessions
            ? "Record coding sessions is off for this key."
            : KEY_CALL_MESSAGES.plan_read_only;
    return { records: `This key records no coding sessions. ${why}`, session: null };
  }
  const records =
    key.app === "antigravity"
      ? `This key records each Antigravity conversation its hook sees as a coding session, with its closing note, and no transcript. At most ${WORK_KEY_LIMITS.day.sessions} new sessions a day.`
      : `This key records each Claude Code chat its hook sees as a coding session, with its summaries and closing note. At most ${WORK_KEY_LIMITS.day.sessions} new sessions a day.`;
  if (!s.ok) return { records, session: null };
  if (s.guessed && s.session) return { records, session: SESSION_AGENT_LINES.guessed(s.session.id) };
  if (s.unknown) return { records, session: SESSION_AGENT_LINES.unknown };
  return { records, session: s.session ? `This call is session ${s.session.id}.` : s.ambiguous ? SESSION_AGENT_LINES.passSession : SESSION_AGENT_LINES.quietCall };
}
