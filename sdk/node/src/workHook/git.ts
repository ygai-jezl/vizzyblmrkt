import * as path from "node:path";
import type { Runner } from "./keychain.js";
import { scanText } from "./scan.js";

/**
 * What the hook reads from the chat's folder with git (K's Work slice, plan section 6b): the repo
 * as `owner/name` from `origin` (never its address, so never a user or password in it), the
 * branch, the head commit, the folder's own name (never its path), and the commits since the chat
 * started, each its id and first line. The branch, the folder's name and each first line go
 * through the scan (decision S11). git runs with no shell, a short timeout, no prompt and no
 * fsmonitor, and without the key in its environment.
 */

const BRANCH = /^[^\s~^:?*[\\\x00-\x1f\x7f]{1,200}$/;
const SHA = /^[0-9a-f]{7,64}$/;
const REPO_NAME = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,9}$/;
const FOLDER = /^[^/\\\x00-\x1f\x7f]{1,80}$/;
/** The newest commits a stop sends, as Work keeps them. */
export const COMMITS_SENT = 50;
const SUBJECT_MAX = 120;

export interface SessionRepo {
  provider: "github" | "gitlab" | "other";
  name: string;
}

export interface GitFacts {
  repo?: SessionRepo;
  branch?: string;
  head?: string;
}

export interface Commit {
  sha: string;
  subject: string;
}

/**
 * A remote's address as `owner/name` and its host's kind, or null for a folder on this computer or
 * an address it can't read. `https://user:pass@github.com/hearth/orders-site.git`,
 * `git@github.com:hearth/orders-site.git` and `ssh://git@gitlab.com/hearth/shop/site.git` all
 * give their path, with nothing before the host.
 */
export function repoOf(remote: string): SessionRepo | null {
  const url = remote.trim();
  if (!url || /[\s\x00-\x1f]/.test(url)) return null;
  let host: string;
  let repoPath: string;
  const scp = /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+):(?!\/\/)(.+)$/.exec(url);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.protocol === "file:" || !u.hostname) return null;
    host = u.hostname;
    repoPath = u.pathname;
  } else if (scp && !/^[A-Za-z]:$/.test(`${scp[1]}:`)) {
    host = scp[1]!;
    repoPath = scp[2]!;
  } else {
    return null;
  }
  const name = repoPath.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  if (!REPO_NAME.test(name) || name.length > 200) return null;
  const h = host.toLowerCase();
  const provider = h === "github.com" || h === "www.github.com" ? "github" : h === "gitlab.com" || h === "www.gitlab.com" ? "gitlab" : "other";
  return { provider, name };
}

/**
 * A folder's name or a branch through the scan, as Work keeps it: an address or a key in it is
 * replaced, and a name the scan changed so that it no longer fits its shape is left out.
 */
function scannedName(name: string, shape: RegExp): string | undefined {
  if (!shape.test(name)) return undefined;
  const kept = scanText(name).text;
  return shape.test(kept) ? kept : undefined;
}

/** The folder's own name, never its path, scanned: a synced drive's folder can hold an email address. */
export function folderOf(cwd: string): string | undefined {
  const name = path.basename(cwd);
  return name ? scannedName(name, FOLDER) : undefined;
}

/** One line, scanned, at most 120 characters: a commit's first line as Work keeps it. */
export function subjectOf(text: string): string {
  const line = scanText(text.replace(/[\r\n\t]+/g, " ").trim()).text;
  return line.length <= SUBJECT_MAX ? line : `${line.slice(0, SUBJECT_MAX - 1)}…`;
}

async function git(run: Runner, cwd: string, args: string[], timeoutMs: number): Promise<string | null> {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
  const r = await run("git", ["-c", "core.fsmonitor=false", ...args], { cwd, timeoutMs, env }).catch(() => ({ code: 1, stdout: "" }));
  return r.code === 0 ? r.stdout : null;
}

/** The repo, branch and head of the chat's folder, as far as git answers in time. */
export async function gitFacts(cwd: string, run: Runner, timeoutMs = 1_500): Promise<GitFacts> {
  const [remote, branch, head] = await Promise.all([
    git(run, cwd, ["remote", "get-url", "origin"], timeoutMs),
    git(run, cwd, ["rev-parse", "--abbrev-ref", "HEAD"], timeoutMs),
    git(run, cwd, ["rev-parse", "HEAD"], timeoutMs),
  ]);
  const out: GitFacts = {};
  const repo = remote ? repoOf(remote) : null;
  if (repo) out.repo = repo;
  const b = branch?.trim();
  const scanned = b && b !== "HEAD" ? scannedName(b, BRANCH) : undefined;
  if (scanned) out.branch = scanned;
  const h = head?.trim();
  if (h && SHA.test(h)) out.head = h;
  return out;
}

/**
 * The commits after `from` up to `to`, oldest first, the newest 50 at most; null when git can't
 * tell. `git log` prints newest first, so its list is turned round: Work keeps a session's commits
 * in the order they were made, newest last.
 */
export async function commitsBetween(cwd: string, from: string, to: string, run: Runner, timeoutMs = 2_000): Promise<Commit[] | null> {
  if (!SHA.test(from) || !SHA.test(to)) return null;
  if (from === to) return [];
  const out = await git(run, cwd, ["log", `--max-count=${COMMITS_SENT}`, "--format=%H%x1f%s", `${from}..${to}`], timeoutMs);
  if (out === null) return null;
  const commits: Commit[] = [];
  for (const line of out.split("\n")) {
    const [sha, subject] = line.split("\x1f");
    if (!sha || !SHA.test(sha)) continue;
    commits.push({ sha, subject: subjectOf(subject ?? "") });
  }
  return commits.reverse();
}
