import { factKey, newestFacts } from "./path";
import type { ShipFact, ShipTask } from "./types";

/**
 * How work is carried on from the branch it merged into, worked out from a repo's merged pull
 * requests (Work task 63). Pure. It looks at the names of branches and when each merge was, and
 * keeps those: never a title, an author or a file.
 */

/** What promotions need of one closed pull request (ClosedPull in githubDelivery.ts has these fields). */
export interface ShipPull {
  number: number;
  headRef: string | null;
  headInRepo: boolean;
  base: string | null;
  createdAt: string | null;
  mergedAt: string | null;
}

/** One merge that carried a branch on into another. */
export interface ShipPromotion {
  pr: number;
  from: string;
  into: string;
  at: string;
  /** What the branch held at this time went with it: its merge, or when a copy of it was cut to be merged. */
  cut: string;
}

/** A head named for one piece of work, whatever words follow. */
const WORK_HEAD = /^(?:feat|feature|features|fix|bugfix|hotfix|chore|docs?|refactor|tests?|ci|build|perf|style|revert|dependabot|renovate)[/_-]/i;
/** A head cut to carry a branch on. */
const PROMOTION_HEAD = /^(?:promote|promotion|release|releases|deploy)\//i;
/** What a copy of a branch adds to its name: a date, a number, a letter, or what it is for ("sync-main", "dev-to-main-2"). */
const COPY_WORD = /^(?:\d+|[a-z]|promote|promotion|releases?|deploy|sync|merge|back|update|into|to|from)$/;
/** Branches work ends on, by their usual names. */
const LAST_BRANCH = /^(?:main|master|prod|production|live)$/i;

const wordsOf = (branch: string): string[] => branch.toLowerCase().split(/[/_.-]+/).filter(Boolean);

/** Whether a head is a copy of this branch cut to merge into `base`: "claude/main-nav-redesign" is a piece of work that only shares a word with main. */
function copies(head: string, branch: string, base: string): boolean {
  const words = wordsOf(head);
  const own = wordsOf(branch);
  const at = words.findIndex((_, i) => own.every((w, j) => words[i + j] === w));
  if (at < 0) return false;
  const into = new Set(wordsOf(base));
  return PROMOTION_HEAD.test(head) || [...words.slice(0, at), ...words.slice(at + own.length)].every((w) => COPY_WORD.test(w) || into.has(w));
}

/**
 * The merges that carried a branch on: its own head merged into another branch (dev into main), a
 * copy of it cut to be merged (promote/dev-2026-12-24), or a release/ or promote/ head, which
 * carries the branch most work merges into, and its own fixes too once some were merged into it
 * (release/1.4). Where two branches merge into each other, one way is a branch brought up to date
 * (main back into dev) and is left out: two of three say which way work goes, the way with more
 * merges, the one away from the branch more work merges into, and the one into main or production.
 */
export function promotionsOf(pulls: readonly ShipPull[]): ShipPromotion[] {
  const merges = new Map<number, ShipPull & { headRef: string; base: string; mergedAt: string }>();
  for (const p of pulls) {
    if (p.mergedAt === null || p.base === null || p.headRef === null || !p.headInRepo || p.base === p.headRef) continue;
    merges.set(p.number, { ...p, headRef: p.headRef, base: p.base, mergedAt: p.mergedAt });
  }
  const bases = new Set([...merges.values()].map((p) => p.base));
  const named = (p: { headRef: string; base: string }): string | null => {
    // A stacked feature branch is the base of the ones on top of it, and still a piece of work.
    if (WORK_HEAD.test(p.headRef)) return null;
    if (bases.has(p.headRef)) return p.headRef;
    return [...bases].filter((b) => b !== p.base && copies(p.headRef, b, p.base)).sort((a, b) => b.length - a.length || a.localeCompare(b))[0] ?? null;
  };
  /** Merges of work itself into each branch. */
  const work = new Map<string, number>();
  for (const p of merges.values()) if (!named(p) && !PROMOTION_HEAD.test(p.headRef)) work.set(p.base, (work.get(p.base) ?? 0) + 1);
  const busiest = (not: string): string | null => [...work].filter(([b]) => b !== not && !PROMOTION_HEAD.test(b)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

  const out: ShipPromotion[] = [];
  const pairs = new Map<string, number>();
  const pair = (from: string, into: string) => `${from} ${into}`;
  for (const p of merges.values()) {
    const own = named(p);
    const carried = PROMOTION_HEAD.test(p.headRef) && (own === null || own === p.headRef) ? busiest(p.base) : null;
    for (const from of new Set([own, carried])) {
      if (from === null) continue;
      out.push({ pr: p.number, from, into: p.base, at: p.mergedAt, cut: from === p.headRef ? p.mergedAt : (p.createdAt ?? p.mergedAt) });
      pairs.set(pair(from, p.base), (pairs.get(pair(from, p.base)) ?? 0) + 1);
    }
  }
  return out
    .filter((p) => {
      const back = pairs.get(pair(p.into, p.from)) ?? 0;
      if (back === 0) return true;
      const there = pairs.get(pair(p.from, p.into))!;
      const last = Number(LAST_BRANCH.test(p.into)) - Number(LAST_BRANCH.test(p.from));
      const votes = Math.sign(there - back) + Math.sign((work.get(p.from) ?? 0) - (work.get(p.into) ?? 0)) + last;
      return votes > 0 || (votes === 0 && there >= back);
    })
    .sort((a, b) => a.at.localeCompare(b.at) || a.pr - b.pr);
}

/** Hops a merge is followed for: dev into staging into main is two. */
const MAX_HOPS = 3;

/** The promotions that carried one merge on: the first from its branch into each other after it, and on from there. */
function carriedBy(merge: { where: string; at: string }, promotions: readonly ShipPromotion[]): ShipPromotion[] {
  const out: ShipPromotion[] = [];
  const reached = new Set([merge.where]);
  let front = [{ branch: merge.where, at: merge.at }];
  for (let hop = 0; hop < MAX_HOPS && front.length > 0; hop++) {
    const next: typeof front = [];
    for (const f of front) {
      for (const p of promotions) {
        if (p.from !== f.branch || reached.has(p.into) || p.cut < f.at) continue;
        reached.add(p.into);
        out.push(p);
        next.push({ branch: p.into, at: p.at });
      }
    }
    front = next;
  }
  return out;
}

/**
 * The branches a repo's work merges into, busiest first, with each one's merges, newest first: the
 * ones whose checks can be told apart. A branch stacked on another piece of work isn't one.
 */
export function branchesOf(pulls: readonly ShipPull[]): Array<{ branch: string; merges: number[] }> {
  const byBase = new Map<string, Array<{ n: number; at: string }>>();
  for (const p of pulls) {
    if (p.mergedAt === null || p.base === null || WORK_HEAD.test(p.base)) continue;
    byBase.set(p.base, [...(byBase.get(p.base) ?? []), { n: p.number, at: p.mergedAt }]);
  }
  return [...byBase]
    .map(([branch, merges]) => ({ branch, merges: merges.sort((a, b) => b.at.localeCompare(a.at)).map((m) => m.n) }))
    .sort((a, b) => b.merges.length - a.merges.length || a.branch.localeCompare(b.branch));
}

/**
 * A task with what GitHub's pull requests add: when each of its own was opened, and the promotions
 * that carried its merges on. `from` is when the listing starts, null for a whole one: a merge from
 * before it may have been carried on by a promotion the listing doesn't hold, so nothing is said.
 */
export function withPulls(task: ShipTask, pulls: readonly ShipPull[], from: string | null = null, promotions: readonly ShipPromotion[] = promotionsOf(pulls)): ShipTask {
  const opened = new Map(pulls.map((p) => [p.number, p.createdAt]));
  const carries = new Set(promotions.map((p) => p.pr));
  // A merge once read as a promotion can turn out to bring a branch up to date: the listing takes it back.
  const known = task.facts.filter((f) => f.from !== "github" || f.pr === undefined || carries.has(f.pr) || !opened.has(f.pr));
  const facts = new Map(known.map((f) => [factKey(f), f.kind === "pull_request" && f.pr !== undefined && f.at === null ? { ...f, at: opened.get(f.pr) ?? null } : f]));
  for (const f of task.facts) {
    if (f.kind !== "merged" || f.from !== "delivery" || f.where === null || f.at === null || (from !== null && f.at < from)) continue;
    for (const p of carriedBy({ where: f.where, at: f.at }, promotions)) {
      const step: ShipFact = { kind: "promoted", where: p.into, head: p.from, at: p.at, by: null, from: "github", pr: p.pr };
      facts.set(factKey(step), step);
    }
  }
  return { ...task, facts: newestFacts([...facts.values()]) };
}
