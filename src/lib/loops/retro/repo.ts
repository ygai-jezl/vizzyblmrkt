import { LOOP_RULES } from "../registry";
import { RETRO_LIMITS, type RetroRef, type RetroRepo, type RetroRung, type RetroSignal } from "./types";
import { addWeeks, fitLine, listWords, plural, quoted, refsWords } from "./words";

/**
 * The weekly retro's repo reading (learning loops step 6, section 5 of the plan), pure: it
 * classifies this copy's merged pull requests, counts the week, and finds the one repo signal that
 * can become a card, `checks_failing`. The pull requests come from the delivery token's reads
 * (src/lib/work/delivery/sourceRepo.ts), which never read code: no file paths, so fix merges are
 * counted, never matched to the files they fix.
 *
 * - A merge is a pull request merged into the branch in the closed week, its head in this repo.
 * - A fix merge has a `fix/` or `hotfix/` head, or a title starting "fix:" or "fix(".
 * - A revert has a title starting `Revert "` or a `revert-<N>-` head, which names the pull request it
 *   reverts.
 * - A promotion is a merge whose head is itself the base of merges in the window (dev into main):
 *   it counts as a promotion, never as a merge, a fix or a check signal.
 * - A head in another repo counts apart, as from a fork.
 *
 * Titles and head branches classify a pull request here and are never kept: the entry keeps
 * numbers, the branch and the names of checks that failed.
 */

/** What classifying needs of one closed pull request (ClosedPull in githubDelivery.ts has these fields). */
export interface RepoPull {
  number: number;
  title: string;
  headRef: string | null;
  headInRepo: boolean;
  base: string | null;
  mergedAt: string | null;
}

/** The closed week, [from, to), as instants. */
export interface RepoWindow {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
const inWindow = (at: string | null, w: RepoWindow): boolean => at !== null && at >= w.from && at < w.to;
const merged = (p: RepoPull): p is RepoPull & { mergedAt: string } => p.mergedAt !== null;

/** A fix merge: a `fix/` or `hotfix/` head, or a title starting "fix:" or "fix(". */
export function isFixPull(p: Pick<RepoPull, "title" | "headRef">): boolean {
  const head = (p.headRef ?? "").toLowerCase();
  const title = p.title.trimStart().toLowerCase();
  return head.startsWith("fix/") || head.startsWith("hotfix/") || title.startsWith("fix:") || title.startsWith("fix(");
}

/** A revert, and the pull request it names from a `revert-<N>-` head (null when only its title says so); null for no revert. */
export function revertOf(p: Pick<RepoPull, "title" | "headRef">): { reverted: number | null } | null {
  const head = /^revert-(\d{1,10})-/.exec(p.headRef ?? "");
  if (head) return { reverted: Number(head[1]) };
  return p.title.startsWith('Revert "') ? { reverted: null } : null;
}

/** Heads of this repo that are themselves the base of merges in the listing: their own merges are promotions. */
export function promotionHeads(pulls: readonly RepoPull[]): Set<string> {
  const bases = new Set(pulls.filter((p) => merged(p) && p.headInRepo && p.base).map((p) => p.base!));
  return new Set(pulls.filter((p) => merged(p) && p.headInRepo && p.headRef && bases.has(p.headRef)).map((p) => p.headRef!));
}

const isPromotion = (p: RepoPull, heads: ReadonlySet<string>): boolean => p.headInRepo && p.headRef !== null && heads.has(p.headRef);

/**
 * The branch the retro reads: an operator's pick, else the most common base of the listing's merges
 * from this repo that aren't promotions, ties to the newest merge's. Null when nothing merged.
 */
export function inferBranch(pulls: readonly RepoPull[], picked: string | null = null): string | null {
  if (picked) return picked;
  const heads = promotionHeads(pulls);
  const byBase = new Map<string, { n: number; newest: string }>();
  for (const p of pulls) {
    if (!merged(p) || !p.headInRepo || !p.base || isPromotion(p, heads)) continue;
    const was = byBase.get(p.base) ?? { n: 0, newest: "" };
    byBase.set(p.base, { n: was.n + 1, newest: p.mergedAt > was.newest ? p.mergedAt : was.newest });
  }
  const best = [...byBase.entries()].sort((a, b) => b[1].n - a[1].n || b[1].newest.localeCompare(a[1].newest) || a[0].localeCompare(b[0]))[0];
  return best ? best[0] : null;
}

/** The closed week's pull requests into the branch, classified. */
export interface RepoWeekPulls {
  branch: string;
  /** Merges into the branch from this repo that aren't promotions, newest first: the ones whose checks are read. */
  merges: Array<RepoPull & { mergedAt: string }>;
  promotions: number;
  fromForks: number;
  fixes: number;
  /** Each revert merge, with the pull request it names when its head does. */
  reverts: Array<{ pr: number; reverted: number | null; mergedAt: string }>;
}

/** Classify the closed week's merges into the branch. The listing may reach before the week (for the branch and promotions); only merges inside it count. */
export function classifyWeek(pulls: readonly RepoPull[], window: RepoWindow, branch: string): RepoWeekPulls {
  const heads = promotionHeads(pulls);
  const out: RepoWeekPulls = { branch, merges: [], promotions: 0, fromForks: 0, fixes: 0, reverts: [] };
  const seen = new Set<number>();
  for (const p of pulls) {
    if (!merged(p) || p.base !== branch || !inWindow(p.mergedAt, window) || seen.has(p.number)) continue;
    seen.add(p.number);
    if (isPromotion(p, heads)) out.promotions += 1;
    else if (!p.headInRepo) out.fromForks += 1;
    else {
      out.merges.push(p);
      if (isFixPull(p)) out.fixes += 1;
      const r = revertOf(p);
      if (r) out.reverts.push({ pr: p.number, reverted: r.reverted, mergedAt: p.mergedAt });
    }
  }
  out.merges.sort((a, b) => b.mergedAt.localeCompare(a.mergedAt) || b.number - a.number);
  return out;
}

/** What the checks read found: the names that failed on each merge read, by pull request number. */
export interface RepoChecks {
  /** Failed check and status names on each merge whose checks were read; a merge with none failed maps to []. */
  failed: ReadonlyMap<number, readonly string[]>;
  /** Merges skipped because the delivery line already read their merge checks as passing. */
  skipped: number;
  /** Whether the repo uses commit statuses, as last read. */
  statuses: boolean | null;
}

/** The newest numbers, shown in order: "#512, #517 and #520". */
const newestPrs = (prs: readonly number[]): number[] => [...new Set(prs)].sort((a, b) => a - b).slice(-RETRO_LIMITS.checkPrs);

/**
 * The repo's week as the entry keeps it: counts, reverts with what each reverts (listed only when
 * the reverted pull request's merge is in the listing), failing checks as {name, n, prs} for the
 * top 5 names plus every name a task follows (`followed`), and the branch.
 */
export function repoWeek(pulls: readonly RepoPull[], week: RepoWeekPulls, checks: RepoChecks, followed: readonly string[] = []): RetroRepo {
  const mergedAt = new Map(pulls.filter(merged).map((p) => [p.number, p.mergedAt]));
  const revertsListed = week.reverts
    .filter((r): r is typeof r & { reverted: number } => r.reverted !== null && mergedAt.has(r.reverted))
    .sort((a, b) => a.pr - b.pr)
    .slice(0, RETRO_LIMITS.revertsListed)
    .map((r) => ({ pr: r.pr, reverted: r.reverted, days: Math.max(0, Math.floor((Date.parse(r.mergedAt) - Date.parse(mergedAt.get(r.reverted)!)) / DAY_MS)) }));
  const byName = new Map<string, number[]>();
  for (const [pr, names] of checks.failed) for (const name of new Set(names)) byName.set(name, [...(byName.get(name) ?? []), pr]);
  const ranked = [...byName.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const keep = new Set(ranked.slice(0, 5).map(([name]) => name));
  for (const name of followed) keep.add(name);
  const checksFailing = [...keep]
    .map((name) => ({ name, n: byName.get(name)?.length ?? 0, prs: newestPrs(byName.get(name) ?? []) }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .slice(0, RETRO_LIMITS.checkNames);
  return {
    branch: week.branch,
    merged: week.merges.length,
    promotions: week.promotions,
    fixes: week.fixes,
    fromForks: week.fromForks,
    reverts: week.reverts.length,
    revertsListed,
    checksFailing,
    checksRead: checks.failed.size,
    skipped: checks.skipped,
    statuses: checks.statuses,
  };
}

/** A stable, wordless key part for a check name: 16 hex characters of two FNV-1a hashes of its lower case. */
export function checkKey(name: string): string {
  const s = name.trim().toLowerCase();
  const fnv = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  return `${fnv(0x811c9dc5)}${fnv(0x01000193)}`;
}

/** The step a checks_failing card suggests, from how many times in the last 8 weeks the same check fired before this week (checkEpisodesBefore). */
export function checkRung(firedBefore: number): RetroRung {
  return firedBefore <= 0 ? 1 : firedBefore === 1 ? 2 : 3;
}

/**
 * How many times a check fired before this week, from the weeks of the earlier entries it fired in:
 * the window is LOOP_RULES.repoWeeks closed weeks, so one burst of failures fires in entries of weeks
 * in a row. Each run of weeks in a row counts once, and the run this week carries on (last week
 * fired too) is this week's own, not an earlier time.
 */
export function checkEpisodesBefore(week: string, firedWeeks: ReadonlySet<string>): number {
  let n = 0;
  for (const w of firedWeeks) if (w < week && !firedWeeks.has(addWeeks(w, -1))) n += 1;
  if (firedWeeks.has(addWeeks(week, -1))) n -= 1;
  return Math.max(0, n);
}

const pullRefs = (prs: readonly number[]): RetroRef[] => newestPrs(prs).map((n) => ({ kind: "repo_pull", ref: `github:${n}` }));

/**
 * The repo's signals: a `checks_failing` card signal for each check name that failed on the merge
 * commits of LOOP_RULES.checksFailingMerges or more merges into the branch in the last
 * LOOP_RULES.repoWeeks closed weeks (this week's read plus last week's entry, on the same branch),
 * a `checks_under` line for the names under that, and the `repo_week` line. Each card signal's
 * value is the merges its check failed on: the home organisation's own count, so it is kept.
 */
export function repoSignals(input: { repo: RetroRepo; last: RetroRepo | null; path: string }): RetroSignal[] {
  const { repo, path } = input;
  const last = input.last && input.last.branch === repo.branch ? input.last : null;
  const out: RetroSignal[] = [];
  const names = new Set([...repo.checksFailing.map((c) => c.name), ...(last?.checksFailing.map((c) => c.name) ?? [])]);
  const under: Array<{ name: string; n: number }> = [];
  for (const name of [...names].sort()) {
    const now = repo.checksFailing.find((c) => c.name === name);
    const before = last?.checksFailing.find((c) => c.name === name);
    const n = (now?.n ?? 0) + (before?.n ?? 0);
    if (n === 0) continue;
    if (n < LOOP_RULES.checksFailingMerges) {
      under.push({ name, n });
      continue;
    }
    const prs = newestPrs([...(before?.prs ?? []), ...(now?.prs ?? [])]);
    out.push({
      signal: "checks_failing",
      family: "repo",
      key: `checks_failing:${checkKey(name)}`,
      words: fitLine(`${quoted(name)} failed on the merge commits of ${plural(n, "merge", "merges")} into ${repo.branch} in ${LOOP_RULES.repoWeeks} weeks: ${refsWords(prs)}${n > prs.length ? " and more" : ""}.`),
      refs: pullRefs(prs),
      who: [],
      value: n,
      cells: [],
      fires: true,
      card: { signal: "checks_failing", name, branch: repo.branch, prs, merges: n },
    });
  }
  out.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  if (under.length) {
    const named = under.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 5);
    out.push({
      signal: "checks_under",
      family: "repo",
      key: "checks_under",
      words: fitLine(`Checks that failed on merges into ${repo.branch}, under ${LOOP_RULES.checksFailingMerges} in ${LOOP_RULES.repoWeeks} weeks: ${listWords(named.map((c) => `${quoted(c.name)} ${c.n}`))}${under.length > named.length ? ` and ${under.length - named.length} more` : ""}.`),
      refs: [],
      who: [],
      value: Math.max(...under.map((c) => c.n)),
      cells: [],
      fires: false,
    });
  }
  out.push({ signal: "repo_week", family: "repo", key: "repo_week", words: repoWeekWords(repo, path), refs: pullRefs(repo.revertsListed.map((r) => r.pr)), who: [], value: repo.merged, cells: [], fires: false });
  return out;
}

/** "acme/app, pull requests into main: 31 merged, no promotions, 3 fix merges, 1 revert (#523 reverted #509 2 days after it merged), 2 from forks." */
export function repoWeekWords(repo: RetroRepo, path: string): string {
  const none = (n: number, one: string, many: string) => (n === 0 ? `no ${many}` : plural(n, one, many));
  const listed = repo.revertsListed.map((r) => `#${r.pr} reverted #${r.reverted} ${r.days === 0 ? "the day it merged" : `${plural(r.days, "day", "days")} after it merged`}`);
  const reverts = `${none(repo.reverts, "revert", "reverts")}${listed.length ? ` (${listWords(listed)})` : ""}`;
  return fitLine(
    `${path}, pull requests into ${repo.branch}: ${repo.merged} merged, ${none(repo.promotions, "promotion", "promotions")}, ${none(repo.fixes, "fix merge", "fix merges")}, ${reverts}, ${repo.fromForks} from forks.`,
  );
}
