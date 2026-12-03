// What a build of this copy knows about itself, for Work's delivery line (ADR-0038): the commit it
// was built from, its GitHub repo and branch, where those came from, and the switches the base
// apphosting.yaml lists. next.config.ts reads it once at build time and bakes the values in as
// BUILD_*, read on the server only (src/lib/work/delivery/copy.ts).
//
// The commit comes from `.build-commit` first (a deployment's own file, written by its sync or by
// npm run selfhost's local deploy, never committed to the public repo), else from git, else none.
// Pure apart from the default readers, Node built-ins only, nothing at import time, and it never
// throws.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { baseSwitches } from "../selfhost/envfile.mjs";

/** The file a deployment writes with the commit it built. */
export const BUILD_COMMIT_FILE = ".build-commit";

/**
 * The line a `.build-commit` written by `npm run selfhost`'s local source deploy starts with, so a
 * later upload knows the file is its own (an upload stopped with Ctrl-C leaves it behind) and
 * replaces it. parseBuildCommit reads only the repo, commit and branch lines.
 */
export const SELFHOST_BUILD_COMMIT_MARK = "# npm run selfhost wrote this for one upload, and replaces or removes it";

/** Whether a `.build-commit`'s text is one `npm run selfhost` wrote for an upload (its mark line). */
export function isSelfhostBuildCommit(text) {
  return typeof text === "string" && text.split(/\r?\n/).includes(SELFHOST_BUILD_COMMIT_MARK);
}

const SHA = /^[0-9a-f]{40}$/;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** A GitHub repo as owner/name, lower cased, or null. */
export function githubRepoName(value) {
  if (typeof value !== "string") return null;
  const parts = value.trim().split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") return null;
  return `${owner}/${name}`.toLowerCase();
}

/**
 * A git remote's GitHub repo as owner/name, lower cased, or null for any other host or an address
 * it can't read. `https://user:token@github.com/acme/yougrow.git` and
 * `git@github.com:acme/yougrow.git` both give acme/yougrow, with nothing before the host.
 * The shapes follow sdk/node/src/workHook/git.ts (repoOf).
 */
export function githubRepoOfRemote(remote) {
  if (typeof remote !== "string") return null;
  const url = remote.trim();
  if (!url || /[\s\x00-\x1f]/.test(url)) return null;
  let host;
  let path;
  const scp = /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+):(?!\/\/)(.+)$/.exec(url);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.protocol === "file:" || !u.hostname) return null;
    host = u.hostname;
    path = u.pathname;
  } else if (scp) {
    host = scp[1];
    path = scp[2];
  } else {
    return null;
  }
  const h = host.toLowerCase();
  if (h !== "github.com" && h !== "www.github.com") return null;
  return githubRepoName(path.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, ""));
}

/** A branch name git would accept (git check-ref-format, roughly), at most 200 characters, or null. */
export function branchName(value) {
  if (typeof value !== "string") return null;
  const b = value.trim();
  if (!b || b.length > 200 || b === "HEAD" || b === "@" || /[\s~^:?*[\\\x00-\x1f\x7f]/.test(b)) return null;
  if (b.includes("..") || b.includes("@{") || b.includes("//")) return null;
  if (/^[-/.]|[/.]$|\.lock$|\/\./.test(b)) return null;
  return b;
}

/** A full commit id, lower cased, or null. */
export function commitId(value) {
  if (typeof value !== "string") return null;
  const c = value.trim().toLowerCase();
  return SHA.test(c) ? c : null;
}

/**
 * `.build-commit`'s lines: `repo owner/name`, `commit <40 hex>` and an optional `branch <name>`.
 * Used only when its commit is a full commit id; an unreadable repo or branch is left out.
 */
export function parseBuildCommit(text) {
  if (typeof text !== "string") return null;
  const v = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(repo|commit|branch)\s+(\S+)\s*$/.exec(line);
    if (m && !(m[1] in v)) v[m[1]] = m[2];
  }
  const commit = commitId(v.commit);
  if (!commit) return null;
  return { commit, repo: githubRepoName(v.repo), branch: branchName(v.branch) };
}

/** `.build-commit`'s text for these values (repo and branch only when known). */
export function formatBuildCommit({ repo, commit, branch }) {
  const lines = [];
  if (githubRepoName(repo)) lines.push(`repo ${githubRepoName(repo)}`);
  lines.push(`commit ${commitId(commit)}`);
  if (branchName(branch)) lines.push(`branch ${branchName(branch)}`);
  return `${lines.join("\n")}\n`;
}

function defaultGit(root) {
  return (args) => {
    try {
      const r = spawnSync("git", ["-c", "core.fsmonitor=false", ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 5_000,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
      });
      return r.status === 0 ? String(r.stdout ?? "").trim() : null;
    } catch {
      return null;
    }
  };
}

/** The commit, repo and branch git says this folder is on, or null when git can't say. */
export function fromGit(git) {
  const safe = (args) => {
    try {
      const out = git(args);
      return typeof out === "string" ? out.trim() : null;
    } catch {
      return null;
    }
  };
  const commit = commitId(safe(["rev-parse", "HEAD"]));
  if (!commit) return null;
  return {
    commit,
    repo: githubRepoOfRemote(safe(["remote", "get-url", "origin"])),
    branch: branchName(safe(["rev-parse", "--abbrev-ref", "HEAD"])),
  };
}

/**
 * This build's values. `readFile` and `exists` take a path relative to `root`; `git` takes git's
 * arguments and gives its output, or null.
 * @param {{ root?: string, readFile?: (path: string) => string, exists?: (path: string) => boolean, git?: (args: string[]) => string | null }} [opts]
 * @returns {{ commit: string | null, repo: string | null, branch: string | null, from: "file" | "git" | "none", switches: string[], gitPresent: boolean }}
 */
export function buildValues(opts = {}) {
  const root = opts.root ?? process.cwd();
  const readFile = opts.readFile ?? ((p) => readFileSync(join(root, p), "utf8"));
  const exists = opts.exists ?? ((p) => existsSync(join(root, p)));
  const git = opts.git ?? defaultGit(root);
  const out = { commit: null, repo: null, branch: null, from: "none", switches: [], gitPresent: false };
  try {
    out.gitPresent = Boolean(exists(".git"));
  } catch {
    out.gitPresent = false;
  }
  try {
    out.switches = [...new Set(baseSwitches(readFile("apphosting.yaml")).map((s) => s.name))];
  } catch {
    out.switches = [];
  }
  let text = null;
  let file = null;
  try {
    text = readFile(BUILD_COMMIT_FILE);
    file = parseBuildCommit(text);
  } catch {
    file = null;
  }
  // npm run selfhost's file is for an upload without .git. Where git is there, one an upload that
  // was stopped left behind never wins over git.
  const leftover = file !== null && out.gitPresent && isSelfhostBuildCommit(text);
  if (file && !leftover) return { ...out, ...file, from: "file" };
  const fromRepo = fromGit(git);
  if (fromRepo) return { ...out, ...fromRepo, from: "git" };
  if (file) return { ...out, ...file, from: "file" };
  return out;
}
