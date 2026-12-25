import { stampedRefs } from "@/lib/work/delivery/stamp";

/**
 * Work's delivery line (ADR-0038): the GitHub reads, with a delivery token from mintDeliveryToken
 * (githubApp.ts), which reads pull requests, checks, commit statuses and metadata for one repository
 * and never code. Pure: fetch, the clock and the deadline are injected, and nothing is kept here.
 *
 * - Every request sends If-None-Match with the caller's ETag, and a 304 reads as unchanged.
 * - A pull request's description is read only for its `Work task:` refs and then dropped; its
 *   author, comments and files are never read.
 * - Rate limits: a 403 or 429 that GitHub marks as one (no requests left, or Retry-After), or a
 *   429 with a reset, reads as slow_down with the time to try again. An answer with under 100
 *   requests left still reads, and says when to slow down.
 * - Errors and their codes never carry a URL or a repository path, such as `github_pull_failed:404`.
 *   A call the caller's own deadline cut short (or never started) ends `:deadline`, apart from
 *   GitHub not answering within 10 seconds (`:timeout`): see isDeadlineCut.
 * - A commit compare (compareCommits) reads a public repository's history with the same token, which
 *   has no code permission: GitHub answers it for public repositories only. For a private one it
 *   refuses, and the line reads compare_off, a compare that can't say: a repository never compared
 *   stops at Merged, and code a compare placed keeps where it was. The compare's body is read as a
 *   stream, at most 64 KB, until its status and two counts are found, then cancelled; it is never
 *   logged or kept.
 * - The weekly retro (learning loops step 6) reads this copy's own repo with the same token, never
 *   code: listClosedPulls (a pull request's number, base, merge time and merge commit, with its
 *   title and head branch only to classify it), readCheckNames and readStatusContexts (only the
 *   names of checks, and which failed). Each body is read to LIST_PAGE_BYTES at most, and an answer
 *   with fewer requests left than the caller's reserve ends its read, so the delivery line keeps its
 *   share. How you ship (Work task 63, WORK_SHIP_PATH_ENABLED) reads each repo a team's tasks ship
 *   from the same way: when its pull requests opened and merged, the names of its checks, which
 *   merges a promotion held (listPullCommits: the ids of a pull request's commits, never a message,
 *   an author or a file) and which branches have one open now, and since when (listOpenPulls).
 * - What's new from pull requests (Work task 39, ADR-0038 addendum of 2026-12-18) reads a product's
 *   own repositories with the same token, never code: listMergedPullNotes (a merged pull request's
 *   number, title, labels, base, merge time and description, the description cut to
 *   MAX_PULL_BODY) and readPullFilePaths (the paths of the files a pull request changed, through
 *   GitHub's GraphQL API, which is asked for `path` alone, so no diff or file content is ever sent).
 *   Never an author, reviewer, comment or diff. The draft uses them once and keeps at most 240
 *   cleaned characters of evidence for each pull request.
 */

type Fetch = typeof fetch;

const API = "https://api.github.com";
const HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "YouGrow-Delivery",
};

/** Requests left below which the reader says to slow down. */
export const SLOW_DOWN_BELOW = 100;
/** A pull request title is kept to this many characters, on one line. */
export const MAX_TITLE = 200;
const MAX_BASE = 100;
const MAX_ETAG = 200;
const MIN_WAIT_MS = 60_000;

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;

/** A failure's code says the caller's own deadline stopped the call, not GitHub. */
export function isDeadlineCut(code: string): boolean {
  return code.endsWith(":deadline") || code === "github_delivery_deadline";
}

export interface DeliveryReadOpts {
  /** A delivery token from mintDeliveryToken. */
  token: string;
  fetch?: Fetch;
  /** Milliseconds since the epoch past which no call starts or runs on. */
  deadline?: number;
  now?: () => number;
  /** Called on any 401, so the caller drops the token it keeps (forgetDeliveryToken). */
  onUnauthorized?: () => void;
}

/** A read that didn't give a value. */
export type DeliveryReadFailure =
  | { kind: "not_found"; code: string }
  | { kind: "slow_down"; until: string; code: string }
  | { kind: "error"; code: string };

/** A read: its value with the ETag to send next time, unchanged since that ETag, or why not. */
export type DeliveryRead<T> =
  | { kind: "ok"; value: T; etag: string | null; slowDownUntil: string | null }
  | { kind: "unchanged"; slowDownUntil: string | null }
  | DeliveryReadFailure;

export type PullState = "draft" | "open" | "merged" | "closed";

/** What the line keeps from one pull request read. Never the description, author or files. */
export interface PullReading {
  state: PullState;
  merged: boolean;
  mergedAt: string | null;
  /** The merge commit, only once merged. */
  mergeCommit: string | null;
  headSha: string | null;
  base: string | null;
  /** Whether the repository is private, as the pull request's base says; null when it doesn't. */
  repoPrivate: boolean | null;
  /** At most MAX_TITLE characters on one line, with control characters taken out. */
  title: string;
  /** The task refs the description's `Work task:` lines name (stamp.ts). */
  stampedRefs: number[];
}

export type ChecksState = "none" | "running" | "waiting" | "passing" | "failing";

/** One commit's checks, counted: check runs, plus the combined status when it has any. */
export interface ChecksReading {
  state: ChecksState;
  passed: number;
  failed: number;
  running: number;
  total: number;
  /** A check suite whose workflows wait for someone to approve them on GitHub. */
  waiting: boolean;
}

export interface ChecksEtags {
  runs?: string | null;
  suites?: string | null;
  status?: string | null;
}

/** A checks read: the counts with the ETags to send next time, unchanged, or why not. */
export type ChecksRead =
  | { kind: "ok"; value: ChecksReading; etags: ChecksEtags; slowDownUntil: string | null }
  | { kind: "unchanged"; slowDownUntil: string | null }
  | DeliveryReadFailure;

/**
 * One line, no control or separator characters, cut to `max` characters as the store counts them
 * (UTF-16 units, as a string's length), without splitting a character: an emoji counts two.
 */
export function oneLineTitle(v: unknown, max = MAX_TITLE): string {
  if (typeof v !== "string") return "";
  const clean = v
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= max) return clean;
  let out = "";
  for (const point of clean) {
    if (out.length + point.length > max) break;
    out += point;
  }
  return out.trimEnd();
}

const etagOf = (res: Response): string | null => {
  const e = res.headers.get("etag");
  return e && e.length <= MAX_ETAG ? e : null;
};

const isoOf = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const shaOf = (v: unknown): string | null => (typeof v === "string" && SHA.test(v) ? v : null);

/** When to try again from GitHub's rate headers, or null when the answer isn't a rate limit. */
function rateLimitedUntil(res: Response, now: number): string | null {
  if (res.status !== 403 && res.status !== 429) return null;
  const retryAfter = Number(res.headers.get("retry-after"));
  const remaining = res.headers.get("x-ratelimit-remaining");
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  let at: number | null = null;
  if (Number.isFinite(retryAfter) && retryAfter > 0) at = now + retryAfter * 1000;
  else if ((remaining === "0" || res.status === 429) && Number.isFinite(reset) && reset > 0) at = reset * 1000;
  else if (res.status === 429) at = now;
  if (at === null) return null;
  return new Date(Math.max(at, now + MIN_WAIT_MS)).toISOString();
}

/** When to slow down from an answer that went through with few requests left, or null. */
function lowRateUntil(res: Response, now: number): string | null {
  const remaining = Number(res.headers.get("x-ratelimit-remaining") ?? NaN);
  if (!Number.isFinite(remaining) || remaining >= SLOW_DOWN_BELOW) return null;
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  const at = Number.isFinite(reset) && reset > 0 ? reset * 1000 : now + 15 * 60_000;
  return new Date(Math.max(at, now + MIN_WAIT_MS)).toISOString();
}

type Raw = { kind: "ok"; res: Response; body: unknown } | { kind: "unchanged"; res: Response } | DeliveryReadFailure;

/** One GET, classified. `what` names the read in codes, such as `pull`. */
async function get(path: string, etag: string | null | undefined, what: string, opts: DeliveryReadOpts): Promise<Raw> {
  const now = opts.now ?? Date.now;
  const left = opts.deadline === undefined ? 10_000 : Math.min(10_000, opts.deadline - now());
  if (left <= 0) return { kind: "error", code: `github_${what}_failed:deadline` };
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(`${API}${path}`, {
      headers: { ...HEADERS, Authorization: `Bearer ${opts.token}`, ...(etag ? { "If-None-Match": etag } : {}) },
      signal: AbortSignal.timeout(left),
    });
  } catch (e) {
    return { kind: "error", code: `github_${what}_failed:${failureOf(e, left)}` };
  }
  if (res.status === 304) return { kind: "unchanged", res };
  const until = rateLimitedUntil(res, now());
  if (until) return { kind: "slow_down", until, code: `github_${what}_failed:${res.status}` };
  if (res.status === 401) opts.onUnauthorized?.();
  if (res.status === 404) return { kind: "not_found", code: `github_${what}_failed:404` };
  if (!res.ok) return { kind: "error", code: `github_${what}_failed:${res.status}` };
  const body = await res.json().catch(() => undefined);
  if (body === undefined) return { kind: "error", code: `github_${what}_failed:body` };
  return { kind: "ok", res, body };
}

/** Why a fetch threw: the caller's deadline (the call was given less than 10 s), GitHub's 10 s, or the network. */
function failureOf(e: unknown, left: number): "deadline" | "timeout" | "network" {
  const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
  if (!timedOut) return "network";
  return left < 10_000 ? "deadline" : "timeout";
}

function repoPath(owner: string, repo: string): string | null {
  if (!OWNER.test(owner) || !NAME.test(repo) || repo === "." || repo === "..") return null;
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

/** The pull request's state from GitHub's state, merged_at and draft. */
function pullStateOf(b: { state?: unknown; merged?: unknown; merged_at?: unknown; draft?: unknown }): PullState | null {
  const merged = b.merged === true || (typeof b.merged_at === "string" && b.merged_at !== "");
  if (b.state === "closed") return merged ? "merged" : "closed";
  if (b.state === "open") return b.draft === true ? "draft" : "open";
  return null;
}

/** Read one pull request. The description is read for its `Work task:` refs, then dropped. */
export async function readPull(owner: string, repo: string, number: number, etag: string | null | undefined, opts: DeliveryReadOpts): Promise<DeliveryRead<PullReading>> {
  const base = repoPath(owner, repo);
  if (!base || !Number.isInteger(number) || number <= 0) return { kind: "error", code: "github_pull_refused" };
  const r = await get(`${base}/pulls/${number}`, etag, "pull", opts);
  const now = (opts.now ?? Date.now)();
  if (r.kind === "unchanged") return { kind: "unchanged", slowDownUntil: lowRateUntil(r.res, now) };
  if (r.kind !== "ok") return r;
  const b = (r.body ?? {}) as {
    state?: unknown;
    draft?: unknown;
    merged?: unknown;
    merged_at?: unknown;
    merge_commit_sha?: unknown;
    title?: unknown;
    body?: unknown;
    head?: { sha?: unknown } | null;
    base?: { ref?: unknown; repo?: { private?: unknown } | null } | null;
  };
  const state = pullStateOf(b);
  if (!state) return { kind: "error", code: "github_pull_failed:shape" };
  const merged = state === "merged";
  const baseRef = typeof b.base?.ref === "string" && b.base.ref.length <= MAX_BASE ? b.base.ref : null;
  const value: PullReading = {
    state,
    merged,
    mergedAt: merged ? isoOf(b.merged_at) : null,
    mergeCommit: merged ? shaOf(b.merge_commit_sha) : null,
    headSha: shaOf(b.head?.sha),
    base: baseRef,
    repoPrivate: typeof b.base?.repo?.private === "boolean" ? b.base.repo.private : null,
    title: oneLineTitle(b.title),
    stampedRefs: stampedRefs(typeof b.body === "string" ? b.body : null),
  };
  return { kind: "ok", value, etag: etagOf(r.res), slowDownUntil: lowRateUntil(r.res, now) };
}

type RunCounts = { passed: number; failed: number; running: number; waiting: number; total: number };
type StatusCounts = { passed: number; failed: number; running: number; total: number };

const PASSED = new Set(["success", "neutral", "skipped"]);
const FAILED = new Set(["failure", "timed_out", "cancelled", "startup_failure"]);

function countRuns(body: unknown): RunCounts {
  const b = (body ?? {}) as { total_count?: unknown; check_runs?: Array<{ status?: unknown; conclusion?: unknown }> };
  const runs = Array.isArray(b.check_runs) ? b.check_runs : [];
  const c: RunCounts = { passed: 0, failed: 0, running: 0, waiting: 0, total: 0 };
  for (const run of runs) {
    if (run.status === "completed") {
      if (typeof run.conclusion === "string" && PASSED.has(run.conclusion)) c.passed += 1;
      else if (typeof run.conclusion === "string" && FAILED.has(run.conclusion)) c.failed += 1;
      else if (run.conclusion === "action_required") c.waiting += 1;
    } else if (run.status === "waiting") c.waiting += 1;
    else c.running += 1;
  }
  // Past the first 100 runs GitHub lists, the total still counts them; the state reads the first 100.
  c.total = typeof b.total_count === "number" && b.total_count >= runs.length ? b.total_count : runs.length;
  return c;
}

/** Whether any suite waits for someone to approve its workflows. Suites with no runs are ignored. */
function suitesWaiting(body: unknown): boolean {
  const b = (body ?? {}) as { check_suites?: Array<{ conclusion?: unknown }> };
  return (Array.isArray(b.check_suites) ? b.check_suites : []).some((s) => s.conclusion === "action_required");
}

function countStatus(body: unknown): StatusCounts {
  const b = (body ?? {}) as { total_count?: unknown; statuses?: Array<{ state?: unknown }> };
  const statuses = Array.isArray(b.statuses) ? b.statuses : [];
  // GitHub answers `pending` for a commit with no statuses at all: those count for nothing.
  if (typeof b.total_count !== "number" || b.total_count <= 0) return { passed: 0, failed: 0, running: 0, total: 0 };
  const c: StatusCounts = { passed: 0, failed: 0, running: 0, total: statuses.length };
  for (const s of statuses) {
    if (s.state === "success") c.passed += 1;
    else if (s.state === "failure" || s.state === "error") c.failed += 1;
    else c.running += 1;
  }
  return c;
}

/** The commit's checks from the counted parts. */
export function checksOf(runs: RunCounts, status: StatusCounts, suitesWait: boolean): ChecksReading {
  const passed = runs.passed + status.passed;
  const failed = runs.failed + status.failed;
  const running = runs.running + status.running;
  const waiting = suitesWait || runs.waiting > 0;
  const total = runs.total + status.total;
  const state: ChecksState = failed > 0 ? "failing" : running > 0 ? "running" : waiting ? "waiting" : passed > 0 ? "passing" : "none";
  return { state, passed, failed, running, total, waiting };
}

/**
 * Read one commit's checks: its check runs (100 a page, counted through total_count), its combined
 * status (counted only when it has any), and its check suites, read only to find workflows waiting
 * for someone to approve them. Unchanged when every part answers 304; a part that answers 304 while
 * another changed is read again without its ETag, so the counts are whole.
 */
export async function readCommitChecks(owner: string, repo: string, sha: string, etags: ChecksEtags, opts: DeliveryReadOpts): Promise<ChecksRead> {
  const base = repoPath(owner, repo);
  if (!base || !SHA.test(sha)) return { kind: "error", code: "github_checks_refused" };
  const parts = [
    { name: "runs", what: "check_runs", path: `${base}/commits/${sha}/check-runs?per_page=100` },
    { name: "suites", what: "check_suites", path: `${base}/commits/${sha}/check-suites?per_page=100` },
    { name: "status", what: "status", path: `${base}/commits/${sha}/status?per_page=100` },
  ] as const;
  const first: Array<Extract<Raw, { kind: "ok" | "unchanged" }>> = [];
  for (const part of parts) {
    const r = await get(part.path, etags[part.name], part.what, opts);
    if (r.kind !== "ok" && r.kind !== "unchanged") return r;
    first.push(r);
  }
  let latest = first[first.length - 1]!.res;
  if (first.every((r) => r.kind === "unchanged")) return { kind: "unchanged", slowDownUntil: lowRateUntil(latest, (opts.now ?? Date.now)()) };
  const bodies: unknown[] = [];
  const next: ChecksEtags = {};
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    let r: Raw = first[i]!;
    if (r.kind === "unchanged") {
      r = await get(part.path, null, part.what, opts);
      if (r.kind === "unchanged") return { kind: "error", code: `github_${part.what}_failed:304` };
      if (r.kind !== "ok") return r;
      latest = r.res;
    }
    bodies.push(r.body);
    next[part.name] = etagOf(r.res);
  }
  const value = checksOf(countRuns(bodies[0]), countStatus(bodies[2]), suitesWaiting(bodies[1]));
  return { kind: "ok", value, etags: next, slowDownUntil: lowRateUntil(latest, (opts.now ?? Date.now)()) };
}

// ---------------------------------------------------------------------------
// Comparing two commits: is a merge commit in the commit this copy runs?
// ---------------------------------------------------------------------------

/** How much of a compare's body is read, at most. */
export const COMPARE_CAP_BYTES = 64 * 1024;

export type CompareStatus = "ahead" | "identical" | "behind" | "diverged";
const COMPARE_STATUSES: readonly string[] = ["ahead", "identical", "behind", "diverged"];

/** All the line keeps from a compare: its status and the two counts. */
export interface CompareReading {
  status: CompareStatus;
  aheadBy: number;
  behindBy: number;
}

export type CompareRead =
  | { kind: "ok"; value: CompareReading; slowDownUntil: string | null }
  /** GitHub doesn't know a commit (404), or the status wasn't found within the cap. */
  | { kind: "unknown"; why: "commit_not_on_github" | "unreadable"; code: string }
  /** GitHub refused the compare without code access: a private repository. */
  | { kind: "compare_off"; code: string }
  | { kind: "slow_down"; until: string; code: string }
  | { kind: "error"; code: string };

const WANTED = new Set(["status", "ahead_by", "behind_by"]);

/**
 * The top-level `status`, `ahead_by` and `behind_by` of a JSON text that may be cut short: only keys
 * of the outermost object count, so the same names inside a commit or a file never do, and a value
 * cut off at the end is left out. Exported for tests.
 */
export function compareFields(text: string): Partial<Record<"status" | "ahead_by" | "behind_by", string | number>> {
  const out: Partial<Record<"status" | "ahead_by" | "behind_by", string | number>> = {};
  let depth = 0;
  let i = 0;
  const n = text.length;
  /** The index just past the string that starts at `at` (a quote), or -1 when it is cut off. */
  const stringEnd = (at: number): number => {
    for (let j = at + 1; j < n; j += 1) {
      if (text[j] === "\\") j += 1;
      else if (text[j] === '"') return j + 1;
    }
    return -1;
  };
  const skipSpace = (at: number): number => {
    let j = at;
    while (j < n && /\s/.test(text[j]!)) j += 1;
    return j;
  };
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      const end = stringEnd(i);
      if (end < 0) break;
      const key = text.slice(i + 1, end - 1);
      i = end;
      if (depth !== 1 || !WANTED.has(key)) continue;
      let k = skipSpace(i);
      if (text[k] !== ":") continue;
      k = skipSpace(k + 1);
      if (text[k] === '"') {
        const vEnd = stringEnd(k);
        if (vEnd < 0) break;
        out[key as "status"] = text.slice(k + 1, vEnd - 1);
        i = vEnd;
      } else {
        const m = /^\d{1,9}/.exec(text.slice(k, k + 12));
        // A number at the very end may be cut off: it counts only once something follows it.
        if (m && k + m[0].length < n) out[key as "ahead_by"] = Number(m[0]);
        i = k + (m ? m[0].length : 0);
      }
      continue;
    }
    if (c === "{" || c === "[") depth += 1;
    else if (c === "}" || c === "]") depth -= 1;
    i += 1;
  }
  return out;
}

const complete = (f: ReturnType<typeof compareFields>): CompareReading | null =>
  typeof f.status === "string" && COMPARE_STATUSES.includes(f.status) && typeof f.ahead_by === "number" && typeof f.behind_by === "number"
    ? { status: f.status as CompareStatus, aheadBy: f.ahead_by, behindBy: f.behind_by }
    : null;

/**
 * Compare `base` with `head` (GET /repos/{owner}/{repo}/compare/{base}...{head}, one commit a page)
 * with a delivery token, which has no code permission. GitHub answers for a public repository; for
 * a private one it refuses (403) and this reads compare_off. The body is read as a stream and
 * cancelled as soon as the status and both counts are found, or at 64 KB, whichever comes first:
 * not found within the cap reads unknown. Only the status and the two counts leave here.
 */
export async function compareCommits(owner: string, repo: string, base: string, head: string, opts: DeliveryReadOpts): Promise<CompareRead> {
  const path = repoPath(owner, repo);
  if (!path || !SHA.test(base) || !SHA.test(head)) return { kind: "error", code: "github_compare_refused" };
  const now = opts.now ?? Date.now;
  const left = opts.deadline === undefined ? 10_000 : Math.min(10_000, opts.deadline - now());
  if (left <= 0) return { kind: "error", code: "github_compare_failed:deadline" };
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(`${API}${path}/compare/${base}...${head}?per_page=1`, {
      headers: { ...HEADERS, Authorization: `Bearer ${opts.token}` },
      signal: AbortSignal.timeout(left),
    });
  } catch (e) {
    return { kind: "error", code: `github_compare_failed:${failureOf(e, left)}` };
  }
  const drop = () => res.body?.cancel().catch(() => {});
  if (!res.ok) {
    await drop();
    const until = rateLimitedUntil(res, now());
    if (until) return { kind: "slow_down", until, code: `github_compare_failed:${res.status}` };
    if (res.status === 401) {
      opts.onUnauthorized?.();
      return { kind: "error", code: "github_compare_failed:401" };
    }
    if (res.status === 403) return { kind: "compare_off", code: "github_compare_failed:403" };
    if (res.status === 404 || res.status === 422) return { kind: "unknown", why: "commit_not_on_github", code: `github_compare_failed:${res.status}` };
    return { kind: "error", code: `github_compare_failed:${res.status}` };
  }
  const reader = res.body?.getReader();
  if (!reader) return { kind: "unknown", why: "unreadable", code: "github_compare_failed:body" };
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  let value: CompareReading | null = null;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const room = COMPARE_CAP_BYTES - bytes;
      const part = chunk.value.byteLength > room ? chunk.value.subarray(0, room) : chunk.value;
      bytes += part.byteLength;
      text += decoder.decode(part, { stream: true });
      value = complete(compareFields(text));
      if (value || bytes >= COMPARE_CAP_BYTES) break;
    }
  } catch (e) {
    const why = failureOf(e, left);
    return { kind: "error", code: `github_compare_failed:${why === "network" ? "body" : why}` };
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!value) return { kind: "unknown", why: "unreadable", code: "github_compare_failed:cap" };
  return { kind: "ok", value, slowDownUntil: lowRateUntil(res, now()) };
}

/** Where a merge commit stands against this copy's commit, from a compare of the two. */
export type CompareHere =
  | { state: "here" | "not_yet" }
  | { state: "unknown"; why?: "commit_not_on_github" | "compare_off" };

/**
 * A compare of the merge commit (base) with this copy's commit (head) as the line reads it: here when
 * the copy's commit has the merge commit (ahead or identical), not yet when it doesn't, and unknown
 * when GitHub can't say, with compare_off for a private repository. null for a read to try again
 * (slow down, or an error), which keeps what the line had.
 */
export function compareHere(read: CompareRead): CompareHere | null {
  switch (read.kind) {
    case "ok":
      return { state: read.value.status === "ahead" || read.value.status === "identical" ? "here" : "not_yet" };
    case "compare_off":
      return { state: "unknown", why: "compare_off" };
    case "unknown":
      return read.why === "commit_not_on_github" ? { state: "unknown", why: "commit_not_on_github" } : { state: "unknown" };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// The weekly retro's reads (learning loops step 6): merged pull requests and the names of checks
// that failed on their merge commits, with the same delivery token (never contents, ADR-0030).
// ---------------------------------------------------------------------------

/** One page's body is read to at most this many bytes; past it the page is dropped and the read is in part. */
export const LIST_PAGE_BYTES = 5 * 1024 * 1024;
/** A check name or status context is kept to this many characters, on one line. */
export const MAX_CHECK_NAME = 100;
const MAX_HEAD_REF = 200;
const HEAD_REF = /^[A-Za-z0-9._/-]{1,200}$/;

export interface ListReadOpts extends DeliveryReadOpts {
  /**
   * The installation's requests to leave for everything else: an answer that says fewer are left
   * ends the read after it (`belowReserve`, or a list's cut `reserve`), so the caller never starves
   * the delivery line.
   */
  reserve?: number;
  /** The most bytes one answer's body is read to (LIST_PAGE_BYTES by default). */
  maxBytes?: number;
}

/**
 * What the retro and How you ship take from one closed pull request: enough to classify it, nothing else. Never its
 * description, author, labels, reviewers or files. The title and head branch are only for telling a
 * fix, a revert or a promotion apart, and are never kept by the retro.
 */
export interface ClosedPull {
  number: number;
  /** One line, at most MAX_TITLE characters. */
  title: string;
  /** The head branch, or null when it isn't a plain branch name. */
  headRef: string | null;
  /** Whether the head branch is in this repository: false for a fork, or one whose fork is gone. */
  headInRepo: boolean;
  /** Its newest commit, which GitHub ran its checks on. */
  headSha: string | null;
  base: string | null;
  createdAt: string | null;
  mergedAt: string | null;
  mergeCommit: string | null;
  updatedAt: string | null;
}

/** Why a list read stopped before its window ended: its page cap, a page past the byte cap, the reserve, GitHub asking to slow down, the deadline, or an error. */
export type ListCut = "pages" | "size" | "reserve" | "slow_down" | "deadline" | "error";

export type ClosedPullsRead =
  | {
      kind: "ok";
      pulls: ClosedPull[];
      pages: number;
      cut: ListCut | null;
      /** The last answer said fewer requests are left than the reserve: the caller reads no more this run. */
      belowReserve: boolean;
      slowDownUntil: string | null;
    }
  | DeliveryReadFailure;

export type CheckNamesRead =
  | {
      kind: "ok";
      /** Names of check runs that concluded failure or timed_out, each once, one line, at most MAX_CHECK_NAME characters. */
      failed: string[];
      /** Names of every check run that ran or is running on the commit, the same way: a run GitHub skipped there isn't one. */
      ran: string[];
      /** Check runs GitHub lists for the commit. */
      total: number;
      belowReserve: boolean;
      slowDownUntil: string | null;
    }
  | DeliveryReadFailure;

export type StatusContextsRead =
  | {
      kind: "ok";
      /** Whether the commit has any commit status at all: a repository that uses them. */
      uses: boolean;
      /** Contexts whose state is failure or error, each once, one line, at most MAX_CHECK_NAME characters. */
      failed: string[];
      /** Every context on the commit, the same way. */
      contexts: string[];
      belowReserve: boolean;
      slowDownUntil: string | null;
    }
  | DeliveryReadFailure;

type CappedRaw = { kind: "ok"; res: Response; body: unknown } | { kind: "too_big"; res: Response } | DeliveryReadFailure;

/**
 * One GET (or, with `post`, one POST of that JSON) whose body is read as text up to `maxBytes`; past
 * that the body is cancelled and dropped. No ETag.
 */
async function getCapped(path: string, what: string, opts: ListReadOpts, post?: string): Promise<CappedRaw> {
  const now = opts.now ?? Date.now;
  const left = opts.deadline === undefined ? 10_000 : Math.min(10_000, opts.deadline - now());
  if (left <= 0) return { kind: "error", code: `github_${what}_failed:deadline` };
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(`${API}${path}`, {
      ...(post === undefined ? {} : { method: "POST", body: post }),
      headers: { ...HEADERS, Authorization: `Bearer ${opts.token}`, ...(post === undefined ? {} : { "Content-Type": "application/json" }) },
      signal: AbortSignal.timeout(left),
    });
  } catch (e) {
    return { kind: "error", code: `github_${what}_failed:${failureOf(e, left)}` };
  }
  const drop = () => res.body?.cancel().catch(() => {});
  if (!res.ok) {
    await drop();
    const until = rateLimitedUntil(res, now());
    if (until) return { kind: "slow_down", until, code: `github_${what}_failed:${res.status}` };
    if (res.status === 401) opts.onUnauthorized?.();
    if (res.status === 404) return { kind: "not_found", code: `github_${what}_failed:404` };
    return { kind: "error", code: `github_${what}_failed:${res.status}` };
  }
  const max = opts.maxBytes ?? LIST_PAGE_BYTES;
  const reader = res.body?.getReader();
  if (!reader) return { kind: "error", code: `github_${what}_failed:body` };
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > max) return { kind: "too_big", res };
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } catch (e) {
    const why = failureOf(e, left);
    return { kind: "error", code: `github_${what}_failed:${why === "network" ? "body" : why}` };
  } finally {
    await reader.cancel().catch(() => {});
  }
  try {
    return { kind: "ok", res, body: JSON.parse(text) as unknown };
  } catch {
    return { kind: "error", code: `github_${what}_failed:body` };
  }
}

/** Whether an answer says fewer requests are left in the hour than the caller's reserve. */
function belowReserve(res: Response, reserve: number | undefined): boolean {
  if (!reserve) return false;
  const remaining = Number(res.headers.get("x-ratelimit-remaining") ?? NaN);
  return Number.isFinite(remaining) && remaining < reserve;
}

const cutOf = (f: DeliveryReadFailure): ListCut => (f.kind === "slow_down" ? "slow_down" : isDeadlineCut(f.code) ? "deadline" : "error");

/** One pull request from GitHub's list, or null when it doesn't read as one. Only these fields leave. */
function listedPullOf(v: unknown): ClosedPull | null {
  const b = (v ?? {}) as {
    number?: unknown;
    title?: unknown;
    created_at?: unknown;
    merged_at?: unknown;
    merge_commit_sha?: unknown;
    updated_at?: unknown;
    head?: { ref?: unknown; sha?: unknown; repo?: { id?: unknown } | null } | null;
    base?: { ref?: unknown; repo?: { id?: unknown } | null } | null;
  };
  if (typeof b.number !== "number" || !Number.isInteger(b.number) || b.number <= 0) return null;
  const mergedAt = isoOf(b.merged_at);
  const headRef = typeof b.head?.ref === "string" && b.head.ref.length <= MAX_HEAD_REF && HEAD_REF.test(b.head.ref) ? b.head.ref : null;
  const headRepo = b.head?.repo?.id;
  const baseRepo = b.base?.repo?.id;
  return {
    number: b.number,
    title: oneLineTitle(b.title),
    headRef,
    headInRepo: typeof headRepo === "number" && headRepo === baseRepo,
    headSha: shaOf(b.head?.sha),
    base: typeof b.base?.ref === "string" && b.base.ref.length <= MAX_BASE ? b.base.ref : null,
    createdAt: isoOf(b.created_at),
    mergedAt,
    mergeCommit: mergedAt ? shaOf(b.merge_commit_sha) : null,
    updatedAt: isoOf(b.updated_at),
  };
}

/**
 * The repository's closed pull requests, most recently updated first (GET .../pulls?state=closed
 * &sort=updated&direction=desc, 100 a page), until the last on a page was updated before `since`, a
 * page comes back short, or `maxPages` are read. Each page's body is read to LIST_PAGE_BYTES at most:
 * past that the page is dropped and the read ends in part (`size`). An answer under the reserve ends
 * it after that page (`reserve`); a slow down, an error or the deadline on a later page ends it in
 * part with the pages read; on the first page they are the answer. Only ClosedPull's fields leave.
 */
export async function listClosedPulls(owner: string, repo: string, since: string, opts: ListReadOpts & { maxPages: number }): Promise<ClosedPullsRead> {
  const base = repoPath(owner, repo);
  const sinceMs = Date.parse(since);
  if (!base || !Number.isFinite(sinceMs) || !Number.isInteger(opts.maxPages) || opts.maxPages < 1) return { kind: "error", code: "github_pulls_refused" };
  const pulls: ClosedPull[] = [];
  let cut: ListCut | null = null;
  let last: Response | null = null;
  let pages = 0;
  let low = false;
  for (let page = 1; page <= opts.maxPages; page += 1) {
    const r = await getCapped(`${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`, "pulls", opts);
    if (r.kind === "not_found" || r.kind === "slow_down" || r.kind === "error") {
      if (page === 1) return r;
      cut = cutOf(r);
      break;
    }
    last = r.res;
    if (r.kind === "too_big") {
      cut = "size";
      break;
    }
    pages += 1;
    const items = Array.isArray(r.body) ? r.body : [];
    for (const item of items) {
      const p = listedPullOf(item);
      if (p) pulls.push(p);
    }
    const oldest = items.length ? isoOf((items[items.length - 1] as { updated_at?: unknown } | null)?.updated_at) : null;
    const done = items.length < 100 || (oldest !== null && Date.parse(oldest) < sinceMs);
    if (belowReserve(r.res, opts.reserve)) {
      low = true;
      if (!done) cut = "reserve";
      break;
    }
    if (done) break;
    if (page === opts.maxPages) cut = "pages";
  }
  return { kind: "ok", pulls, pages, cut, belowReserve: low, slowDownUntil: last ? lowRateUntil(last, (opts.now ?? Date.now)()) : null };
}

/** The most commits GitHub lists for one pull request: past it, the oldest are left out. */
export const PULL_COMMITS_MAX = 250;

export type PullCommitsRead =
  | {
      kind: "ok";
      /** Their ids, each once. */
      commits: string[];
      /** False when GitHub listed as many as it ever does, so the oldest may be missing. */
      whole: boolean;
      belowReserve: boolean;
      slowDownUntil: string | null;
    }
  | DeliveryReadFailure;

/**
 * The ids of one pull request's commits (GET .../pulls/{number}/commits, 100 a page, at most
 * PULL_COMMITS_MAX), which GitHub keeps after it merged. It asks for no more than reading pull
 * requests does. Only the ids leave: never a message, an author or a file. A page that isn't read
 * fails the read, since a part of the list says nothing of the rest: so does an answer under the
 * reserve with pages still to come, as a slow down.
 */
export async function listPullCommits(owner: string, repo: string, number: number, opts: ListReadOpts): Promise<PullCommitsRead> {
  const base = repoPath(owner, repo);
  if (!base || !Number.isInteger(number) || number <= 0) return { kind: "error", code: "github_commits_refused" };
  const commits = new Set<string>();
  let listed = 0;
  for (let page = 1; ; page += 1) {
    const r = await getCapped(`${base}/pulls/${number}/commits?per_page=100&page=${page}`, "commits", opts);
    if (r.kind === "too_big") return { kind: "error", code: "github_commits_failed:size" };
    if (r.kind !== "ok") return r;
    if (!Array.isArray(r.body)) return { kind: "error", code: "github_commits_failed:shape" };
    listed += r.body.length;
    for (const item of r.body) {
      const sha = shaOf((item as { sha?: unknown } | null)?.sha);
      if (sha) commits.add(sha);
    }
    const now = (opts.now ?? Date.now)();
    const [low, until] = [belowReserve(r.res, opts.reserve), lowRateUntil(r.res, now)];
    if (r.body.length < 100 || page * 100 >= PULL_COMMITS_MAX) return { kind: "ok", commits: [...commits], whole: listed < PULL_COMMITS_MAX, belowReserve: low, slowDownUntil: until };
    if (low) return { kind: "slow_down", until: until ?? new Date(now + MIN_WAIT_MS).toISOString(), code: "github_commits_failed:reserve" };
  }
}

/** One pull request open now: the branch it is from, its newest commit, and when it was opened. */
export type OpenPull = Pick<ClosedPull, "headRef" | "headInRepo" | "headSha" | "createdAt">;
export type OpenPullsRead = { kind: "ok"; pulls: OpenPull[]; belowReserve: boolean; slowDownUntil: string | null } | DeliveryReadFailure;

/** The repository's open pull requests, the 100 most recently updated (GET .../pulls?state=open). Only OpenPull's fields leave. */
export async function listOpenPulls(owner: string, repo: string, opts: ListReadOpts): Promise<OpenPullsRead> {
  const base = repoPath(owner, repo);
  if (!base) return { kind: "error", code: "github_open_pulls_refused" };
  const r = await getCapped(`${base}/pulls?state=open&sort=updated&direction=desc&per_page=100`, "open_pulls", opts);
  if (r.kind === "too_big") return { kind: "error", code: "github_open_pulls_failed:size" };
  if (r.kind !== "ok") return r;
  if (!Array.isArray(r.body)) return { kind: "error", code: "github_open_pulls_failed:shape" };
  const pulls = r.body.flatMap((item): OpenPull[] => {
    const p = listedPullOf(item);
    return p ? [{ headRef: p.headRef, headInRepo: p.headInRepo, headSha: p.headSha, createdAt: p.createdAt }] : [];
  });
  return { kind: "ok", pulls, belowReserve: belowReserve(r.res, opts.reserve), slowDownUntil: lowRateUntil(r.res, (opts.now ?? Date.now)()) };
}

/** Names from a list, each once, one line and capped, empty ones left out. */
function namesOf(values: unknown[]): string[] {
  const out = new Set<string>();
  for (const v of values) {
    const name = oneLineTitle(v, MAX_CHECK_NAME);
    if (name) out.add(name);
  }
  return [...out];
}

/**
 * The names of a commit's check runs (GET .../commits/{sha}/check-runs?filter=latest, the first
 * 100): the ones that failed, whose conclusion is failure or timed_out, and every one that ran.
 * Only the names leave, one line and at most MAX_CHECK_NAME characters each: never a run's output,
 * text or annotations.
 */
export async function readCheckNames(owner: string, repo: string, sha: string, opts: ListReadOpts): Promise<CheckNamesRead> {
  const base = repoPath(owner, repo);
  if (!base || !SHA.test(sha)) return { kind: "error", code: "github_check_names_refused" };
  const r = await getCapped(`${base}/commits/${sha}/check-runs?filter=latest&per_page=100`, "check_names", opts);
  if (r.kind === "too_big") return { kind: "error", code: "github_check_names_failed:size" };
  if (r.kind !== "ok") return r;
  const b = (r.body ?? {}) as { total_count?: unknown; check_runs?: Array<{ name?: unknown; status?: unknown; conclusion?: unknown } | null> };
  const runs = Array.isArray(b.check_runs) ? b.check_runs : [];
  const failed = namesOf(runs.filter((run) => run?.status === "completed" && (run.conclusion === "failure" || run.conclusion === "timed_out")).map((run) => run!.name));
  const ran = namesOf(runs.filter((run) => run && run.conclusion !== "skipped").map((run) => run!.name));
  const total = typeof b.total_count === "number" && b.total_count >= runs.length ? b.total_count : runs.length;
  return { kind: "ok", failed, ran, total, belowReserve: belowReserve(r.res, opts.reserve), slowDownUntil: lowRateUntil(r.res, (opts.now ?? Date.now)()) };
}

/**
 * A commit's combined status (GET .../commits/{sha}/status, the first 100): whether the repository
 * uses commit statuses at all, the contexts whose state is failure or error, and every context.
 * Only the context names leave, one line and capped: never a description or a target URL.
 */
export async function readStatusContexts(owner: string, repo: string, sha: string, opts: ListReadOpts): Promise<StatusContextsRead> {
  const base = repoPath(owner, repo);
  if (!base || !SHA.test(sha)) return { kind: "error", code: "github_status_refused" };
  const r = await getCapped(`${base}/commits/${sha}/status?per_page=100`, "status", opts);
  if (r.kind === "too_big") return { kind: "error", code: "github_status_failed:size" };
  if (r.kind !== "ok") return r;
  const b = (r.body ?? {}) as { total_count?: unknown; statuses?: Array<{ context?: unknown; state?: unknown } | null> };
  const statuses = Array.isArray(b.statuses) ? b.statuses : [];
  const uses = typeof b.total_count === "number" && b.total_count > 0;
  const failed = uses ? namesOf(statuses.filter((s) => s?.state === "failure" || s?.state === "error").map((s) => s!.context)) : [];
  const contexts = uses ? namesOf(statuses.map((s) => s?.context)) : [];
  return { kind: "ok", uses, failed, contexts, belowReserve: belowReserve(r.res, opts.reserve), slowDownUntil: lowRateUntil(r.res, (opts.now ?? Date.now)()) };
}

// ---------------------------------------------------------------------------
// What's new from pull requests (Work task 39): a product's merged pull requests and the paths of
// the files each changed, with the same delivery token (never contents, ADR-0038 addendum).
// ---------------------------------------------------------------------------

/** A pull request's description is cut to this many characters. */
export const MAX_PULL_BODY = 8_000;
/** Labels kept for one pull request, and the characters each keeps. */
export const MAX_PULL_LABELS = 20;
const MAX_LABEL = 50;
/** A changed file's path is kept to this many characters. */
export const MAX_FILE_PATH = 300;
/** Pull requests one file paths read asks about, at most. */
export const FILE_PATHS_AT_ONCE = 30;
/** Paths read for one pull request, at most (GitHub's first 100). */
export const FILE_PATHS_EACH = 100;

/**
 * What What's new takes from one merged pull request. Never its author, reviewers, comments, commits
 * or diff. The description is cut to MAX_PULL_BODY and only the draft reads it.
 */
export interface MergedPullNote {
  number: number;
  /** One line, at most MAX_TITLE characters. */
  title: string;
  /** The description as plain text, line breaks kept, cut to MAX_PULL_BODY. Empty when there is none. */
  body: string;
  labels: string[];
  /** The branch it merged into. */
  base: string;
  mergedAt: string;
}

export type MergedPullNotesRead =
  | {
      kind: "ok";
      pulls: MergedPullNote[];
      pages: number;
      cut: ListCut | null;
      belowReserve: boolean;
      slowDownUntil: string | null;
    }
  | DeliveryReadFailure;

/** A description as plain text: control and direction characters out, line breaks kept, cut to MAX_PULL_BODY. */
export function pullBodyText(v: unknown): string {
  if (typeof v !== "string") return "";
  const clean = v
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim();
  if (clean.length <= MAX_PULL_BODY) return clean;
  let out = "";
  for (const point of clean) {
    if (out.length + point.length > MAX_PULL_BODY) break;
    out += point;
  }
  return out.trimEnd();
}

/** One merged pull request into `base` (or the repository's default branch when base is null), or null. */
function mergedPullNoteOf(v: unknown, base: string | null): MergedPullNote | null {
  const b = (v ?? {}) as {
    number?: unknown;
    title?: unknown;
    body?: unknown;
    merged_at?: unknown;
    labels?: unknown;
    base?: { ref?: unknown; repo?: { default_branch?: unknown } | null } | null;
  };
  if (typeof b.number !== "number" || !Number.isInteger(b.number) || b.number <= 0) return null;
  const mergedAt = isoOf(b.merged_at);
  if (!mergedAt) return null;
  const ref = typeof b.base?.ref === "string" && b.base.ref.length <= MAX_BASE ? b.base.ref : null;
  const wanted = base ?? (typeof b.base?.repo?.default_branch === "string" ? b.base.repo.default_branch : null);
  if (!ref || !wanted || ref !== wanted) return null;
  const labels: string[] = [];
  for (const l of Array.isArray(b.labels) ? b.labels : []) {
    const name = oneLineTitle((l as { name?: unknown } | null)?.name, MAX_LABEL);
    if (name && !labels.includes(name)) labels.push(name);
    if (labels.length >= MAX_PULL_LABELS) break;
  }
  return { number: b.number, title: oneLineTitle(b.title), body: pullBodyText(b.body), labels, base: ref, mergedAt };
}

/**
 * The repository's pull requests merged into `base` (null: its default branch) since `since`, from
 * its closed pull requests most recently updated first (100 a page), until the last on a page was
 * updated before `since`, a page comes back short, or `maxPages` are read. Pages, sizes, the reserve,
 * slow downs and the deadline end it as listClosedPulls does. Only MergedPullNote's fields leave.
 */
export async function listMergedPullNotes(
  owner: string,
  repo: string,
  since: string,
  opts: ListReadOpts & { maxPages: number; base: string | null },
): Promise<MergedPullNotesRead> {
  const path = repoPath(owner, repo);
  const sinceMs = Date.parse(since);
  if (!path || !Number.isFinite(sinceMs) || !Number.isInteger(opts.maxPages) || opts.maxPages < 1) return { kind: "error", code: "github_merged_refused" };
  const baseQuery = opts.base ? `&base=${encodeURIComponent(opts.base)}` : "";
  const pulls: MergedPullNote[] = [];
  let cut: ListCut | null = null;
  let last: Response | null = null;
  let pages = 0;
  let low = false;
  for (let page = 1; page <= opts.maxPages; page += 1) {
    const r = await getCapped(`${path}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}${baseQuery}`, "merged", opts);
    if (r.kind === "not_found" || r.kind === "slow_down" || r.kind === "error") {
      if (page === 1) return r;
      cut = cutOf(r);
      break;
    }
    last = r.res;
    if (r.kind === "too_big") {
      cut = "size";
      break;
    }
    pages += 1;
    const items = Array.isArray(r.body) ? r.body : [];
    for (const item of items) {
      const p = mergedPullNoteOf(item, opts.base);
      if (p && Date.parse(p.mergedAt) >= sinceMs) pulls.push(p);
    }
    const oldest = items.length ? isoOf((items[items.length - 1] as { updated_at?: unknown } | null)?.updated_at) : null;
    const done = items.length < 100 || (oldest !== null && Date.parse(oldest) < sinceMs);
    if (belowReserve(r.res, opts.reserve)) {
      low = true;
      if (!done) cut = "reserve";
      break;
    }
    if (done) break;
    if (page === opts.maxPages) cut = "pages";
  }
  pulls.sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : b.number - a.number));
  return { kind: "ok", pulls, pages, cut, belowReserve: low, slowDownUntil: last ? lowRateUntil(last, (opts.now ?? Date.now)()) : null };
}

/** The paths of the files one pull request changed, and how many it changed in all. */
export interface PullFilePaths {
  paths: string[];
  /** Files GitHub counts for it: more than `paths` holds when it changed over FILE_PATHS_EACH. */
  total: number;
}

export type PullFilePathsRead =
  | { kind: "ok"; files: Map<number, PullFilePaths>; belowReserve: boolean; slowDownUntil: string | null }
  | DeliveryReadFailure;

/** The GraphQL query: for each pull request, its files' `path` and their count. Nothing else is asked for. */
export function filePathsQuery(numbers: number[]): string {
  const parts = numbers.map((n) => `p${n}: pullRequest(number: ${n}) { files(first: ${FILE_PATHS_EACH}) { totalCount nodes { path } } }`);
  return `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${parts.join(" ")} } }`;
}

/**
 * The paths of the files each of up to FILE_PATHS_AT_ONCE pull requests changed, in one call to
 * GitHub's GraphQL API that asks for `path` alone (its REST list sends each file's diff, so it isn't
 * used). A pull request GitHub doesn't find is left out. Paths are one line, at most MAX_FILE_PATH.
 */
export async function readPullFilePaths(owner: string, repo: string, numbers: number[], opts: ListReadOpts): Promise<PullFilePathsRead> {
  const unique = [...new Set(numbers)];
  if (!repoPath(owner, repo) || !unique.length || unique.length > FILE_PATHS_AT_ONCE || !unique.every((n) => Number.isInteger(n) && n > 0)) {
    return { kind: "error", code: "github_files_refused" };
  }
  const post = JSON.stringify({ query: filePathsQuery(unique), variables: { owner, name: repo } });
  const r = await getCapped("/graphql", "files", opts, post);
  if (r.kind === "too_big") return { kind: "error", code: "github_files_failed:size" };
  if (r.kind !== "ok") return r;
  const b = (r.body ?? {}) as { data?: { repository?: Record<string, unknown> | null } | null; errors?: Array<{ type?: unknown } | null> };
  const errors = Array.isArray(b.errors) ? b.errors : [];
  const now = (opts.now ?? Date.now)();
  if (errors.some((e) => e?.type === "RATE_LIMITED")) {
    return { kind: "slow_down", until: lowRateUntil(r.res, now) ?? new Date(now + 15 * 60_000).toISOString(), code: "github_files_failed:rate" };
  }
  const repository = b.data?.repository;
  if (!repository) return errors.length ? { kind: "error", code: "github_files_failed:graphql" } : { kind: "not_found", code: "github_files_failed:404" };
  const files = new Map<number, PullFilePaths>();
  for (const n of unique) {
    const node = repository[`p${n}`] as { files?: { totalCount?: unknown; nodes?: unknown } | null } | null | undefined;
    if (!node?.files) continue;
    const paths: string[] = [];
    for (const f of Array.isArray(node.files.nodes) ? node.files.nodes : []) {
      const path = oneLineTitle((f as { path?: unknown } | null)?.path, MAX_FILE_PATH);
      if (path) paths.push(path);
    }
    const total = typeof node.files.totalCount === "number" && node.files.totalCount >= paths.length ? node.files.totalCount : paths.length;
    files.set(n, { paths, total });
  }
  return { kind: "ok", files, belowReserve: belowReserve(r.res, opts.reserve), slowDownUntil: lowRateUntil(r.res, now) };
}
