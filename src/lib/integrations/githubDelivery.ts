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
