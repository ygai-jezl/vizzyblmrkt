import { REGION_CONFIGS } from "@/lib/tenant/region";
import type { Region } from "@/lib/types/tenant";
import type { EntryState, SessionApp, WorkLogRowOf, WorkSource, WorkWho } from "../types";
import { WORK_SESSION_LIMITS, type WorkSession, type WorkSessionCommit, type WorkSessionLinkHow, type WorkSessionStream } from "./types";

/**
 * How a coding session learns its task and keeps its workstream on the Log (K's Work slice,
 * decisions S4 and S17). Pure.
 *
 * - The branch: `work-76` as a whole part of its name (`feat/work-76-export-notes`, `work-76`)
 *   names task 76. Nothing else in a branch name links, so `fix/issue-12` never lands on task 12,
 *   and `homework-12` names nothing.
 * - A session works on up to 10 tasks. Each has a workstream on the Log, named by the task's ref
 *   and title when it was linked ("#42 Order cut-off time on the website"). A task kept in another
 *   region than the session is named by its ref and region only ("#88, in Europe"), so the
 *   session's record, in its own region, holds none of the task's words (decision S2). A second
 *   session open on the same task at the same time gets ", session 2", so closing one never ends
 *   the other: the Log groups a workstream by its brand and name.
 * - A workstream's rows hold fixed words only, never a summary's.
 */

const BRANCH_REF = /(?:^|[^A-Za-z0-9])work-([1-9]\d{0,5})(?![A-Za-z0-9])/gi;

/** The task a branch names, or null when it names none or names two. */
export function refFromBranch(branch: string | null | undefined): number | null {
  if (!branch) return null;
  const refs = new Set([...branch.matchAll(BRANCH_REF)].map((m) => Number(m[1])));
  return refs.size === 1 ? [...refs][0]! : null;
}

/** The words a session's workstream rows carry: fixed, never a summary's. */
export const STREAM_NOTES = {
  started: "Started in Claude Code",
  startedAntigravity: "Started in Antigravity",
  paused: "Paused",
  closed: "Closed",
  unlinked: "Unlinked from this task",
  removed: "Removed",
  taskDeleted: "The task was deleted",
} as const;

/** The started note for a session's app. */
export function startedNote(app: SessionApp): string {
  return app === "antigravity" ? STREAM_NOTES.startedAntigravity : STREAM_NOTES.started;
}

/** The longest a workstream's name is (WORK_LIMITS.workstream). */
const STREAM_MAX = 80;

const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

/** A region in words: "the United States", "Europe", "Asia". */
export const regionName = (region: Region): string => (region === "us" ? "the United States" : (REGION_CONFIGS[region]?.displayName ?? region));

/**
 * The workstream's name for a session on a task: "#42 Order cut-off time on the website", or with
 * ", session 2" (3, ...) when an open session on the task already has that name. `taken` are the
 * names the task's other open sessions use for it. `home` is the session's region: a task kept in
 * another is named "#88, in Europe", with none of its words.
 */
export function streamName(task: { ref: number; title: string; region?: Region }, taken: readonly string[], home?: Region): string {
  const used = new Set(taken.map(keyOf));
  const away = home !== undefined && task.region !== undefined && task.region !== home;
  const base = away ? `#${task.ref}, in ${regionName(task.region!)}` : `#${task.ref} ${task.title.replace(/\s+/g, " ").trim()}`;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `, session ${n}`;
    const room = STREAM_MAX - suffix.length;
    const head = base.length <= room ? base : `${base.slice(0, room - 1).trimEnd()}…`;
    const name = `${head}${suffix}`;
    if (!used.has(keyOf(name))) return name;
  }
}

export interface LinkTarget {
  id: string;
  ref: number;
  title: string;
  brandId: string | null;
  region: WorkSessionStream["region"];
}

export type LinkPlan =
  | { ok: true; already: false; next: Pick<WorkSession, "taskIds" | "streams" | "linked" | "noTask" | "linkedAny">; stream: WorkSessionStream }
  | { ok: true; already: true; stream: WorkSessionStream }
  | { ok: false; why: "tasks_full" };

/**
 * Link a session to a task: its id and workstream join the session's, and the first link says
 * how. Linking clears "not task work". A task already linked is answered as it is. A task in
 * another region than the session's is named by its ref and region only.
 */
export function linkPlan(s: Pick<WorkSession, "taskIds" | "streams" | "linked" | "noTask" | "region">, task: LinkTarget, o: { how: WorkSessionLinkHow; by: WorkWho; at: string; taken: readonly string[] }): LinkPlan {
  const had = s.streams.find((x) => x.taskId === task.id);
  if (had) return { ok: true, already: true, stream: had };
  if (s.taskIds.length >= WORK_SESSION_LIMITS.tasks) return { ok: false, why: "tasks_full" };
  const stream: WorkSessionStream = { taskId: task.id, brandId: task.brandId, region: task.region, workstream: streamName(task, o.taken, s.region) };
  return {
    ok: true,
    already: false,
    stream,
    next: { taskIds: [...s.taskIds, task.id], streams: [...s.streams, stream], linked: s.linked ?? { how: o.how, at: o.at, by: o.by }, noTask: null, linkedAny: true },
  };
}

/** Unlink a task from a session. Null when it wasn't linked. */
export function unlinkPlan(s: Pick<WorkSession, "taskIds" | "streams" | "noTask">, taskId: string): { next: Pick<WorkSession, "taskIds" | "streams" | "linkedAny">; stream: WorkSessionStream } | null {
  const stream = s.streams.find((x) => x.taskId === taskId);
  if (!stream) return null;
  const taskIds = s.taskIds.filter((id) => id !== taskId);
  return { stream, next: { taskIds, streams: s.streams.filter((x) => x.taskId !== taskId), linkedAny: taskIds.length > 0 || s.noTask !== null } };
}

/** The session's commits with new ones added: the newest 50, each once, newest last. */
export function withCommits(had: WorkSession["commits"], commits: readonly WorkSessionCommit[]): WorkSession["commits"] {
  const seen = new Set(had.list.map((c) => c.sha));
  const fresh = commits.filter((c) => !seen.has(c.sha) && seen.add(c.sha));
  const list = [...had.list, ...fresh].slice(-WORK_SESSION_LIMITS.commits);
  return { n: had.n + fresh.length, list };
}

/** The session's pull requests with one more, each once, at most 10 (the first 10 stay). */
export function withPullRequest(prs: WorkSession["prs"], pr: WorkSession["prs"][number]): WorkSession["prs"] {
  if (prs.some((p) => p.provider === pr.provider && p.repo.toLowerCase() === pr.repo.toLowerCase() && p.number === pr.number)) return prs;
  return prs.length >= WORK_SESSION_LIMITS.prs ? prs : [...prs, pr];
}

/** A row of a session's workstream on the Log: Doing, Waiting or Done, with fixed words. */
export function streamRow(o: {
  organisationId: string;
  sessionId: string;
  stream: WorkSessionStream;
  state: EntryState;
  note: string;
  day: string;
  at: string;
  source: WorkSource;
}): Omit<WorkLogRowOf<"entry">, "id"> {
  return {
    organisationId: o.organisationId,
    brandId: o.stream.brandId,
    region: o.stream.region,
    day: o.day,
    at: o.at,
    source: o.source,
    kind: "entry",
    taskId: o.stream.taskId,
    workstream: o.stream.workstream,
    state: o.state,
    note: o.note,
    links: [],
    sessionId: o.sessionId,
  };
}
