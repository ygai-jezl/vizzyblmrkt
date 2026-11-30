import { createHash } from "node:crypto";
import { MAX_SEEN_REPOS, type GitSeenRepos } from "@/lib/types/tenant";
import type { InstallationRepo } from "./githubApp";

/**
 * The repositories a linked GitHub App install may be read for (GITHUB_APP_LINK_ENABLED, ADR-0030,
 * addendum of 2026-11-30). The whole-install check is made when an install is linked; this list keeps
 * what the install had then, so a repository added to it later is held back for every brand on it until
 * an admin who sees all of it links it again (or comes back from adding it on GitHub, and passes the
 * check). Removed repositories drop out: GitHub no longer lists them, and the scraper's token for one
 * is refused.
 *
 * The list is matched by GitHub's repository id, which survives a rename; the path is kept beside it
 * for the knowledge scraper (workers/knowledge-scraper/src/gitToken.ts), which reads it straight from
 * the tenant document.
 */

export type Listing = { repos: InstallationRepo[]; truncated: boolean; total: number };

/**
 * A short digest of exactly which repositories a listing holds (their sorted ids, and how many the install
 * covers). A card signs it when the whole-install check passes, and a save compares it with the listing it
 * is about to store: one repository removed and another added keeps the count but changes the digest.
 */
export function repoSetDigest(list: Pick<Listing, "repos" | "total">): string {
  const ids = list.repos.map((r) => r.id).sort((a, b) => a - b);
  return createHash("sha256").update(`${list.total}|${ids.join(",")}`).digest("base64url").slice(0, 22);
}

/** The list a link keeps from the install's repositories now. Past 500 it keeps the first 500 GitHub listed. */
export function seenFromListing(list: Listing, takenBy: string | undefined, now = new Date()): GitSeenRepos {
  const repos = list.repos.slice(0, MAX_SEEN_REPOS).map((r) => ({ id: r.id, fullPath: r.fullName.toLowerCase() }));
  const capped = list.truncated || list.total > repos.length;
  return {
    repos,
    ...(capped ? { capped: true } : {}),
    takenAt: now.toISOString(),
    ...(takenBy ? { takenBy } : {}),
  };
}

/**
 * The install's repositories this brand may read, and how many on the install are held back: added
 * since the list was kept, or past the first 500. Repositories removed on GitHub simply aren't listed.
 */
export function limitToSeen(list: Listing, seen: GitSeenRepos): { repos: InstallationRepo[]; heldBack: number } {
  const ids = new Set(seen.repos.map((r) => r.id));
  const repos = list.repos.filter((r) => ids.has(r.id));
  return { repos, heldBack: Math.max(0, list.total - repos.length) };
}
