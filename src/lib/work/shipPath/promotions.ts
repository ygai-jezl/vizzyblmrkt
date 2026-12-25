import { factKey, newestFacts } from "./path";
import type { ShipFact, ShipTask } from "./types";

/**
 * How work goes on from the branch it merged into, from a repo's merged pull requests (Work task
 * 63). Pure.
 *
 * What a pull request carried is read, never guessed: its commits say which merges its branch held,
 * so work merged into dev went on to main with the first pull request into main that held its merge.
 * Names say which pull requests to read first (toRead) and, with the way the repo's other work went,
 * which branch comes after which (carriedOn), as a hotfix brought back from production into main
 * isn't a promotion. What none of these says is left out: a promotion that is missing misleads less
 * than one that never happened.
 */

/** A closed pull request as GitHub lists it (ClosedPull in githubDelivery.ts has these fields). */
export interface ShipListed {
  number: number;
  headRef: string | null;
  headInRepo: boolean;
  base: string | null;
  createdAt: string | null;
  mergedAt: string | null;
  /** The commit its merge made on the branch it went into, whichever way it was merged. */
  mergeCommit: string | null;
}

/** What promotions need of one closed pull request. */
export interface ShipPull {
  number: number;
  /** The branch it merged, or null for one in a fork or with a name that isn't plain. */
  headRef: string | null;
  base: string | null;
  createdAt: string | null;
  mergedAt: string | null;
  /** The listed pull requests whose merges were among its commits, so its branch held their work. Null when its commits weren't read. */
  held: number[] | null;
}

/** One merge that carried another on, into one more branch. */
export interface ShipPromotion {
  pr: number;
  /** The branch it merged or, for a copy or a release cut from one, the last branch the work had got to. */
  from: string;
  into: string;
  at: string;
}

// --- What a branch's name says -------------------------------------------------------------------

/** The branches work goes through, by their usual names: alone, or with what they are before them ("env/production") and, for a place, a region after ("prod-eu"). */
const usual = (names: string, after = "") => new RegExp(`^(?:(?:env|environments?|deploy)/)?(?:${names})${after}$`, "i");
const REGION = "(?:[_-][a-z]{2})?";
const DEV = "dev|devel|develop|development|integration";
/** Where work starts. As one place of several ("env/dev") it is a stop that work is sent to. */
const FIRST = new RegExp(`^(?:${DEV})$`, "i");
const TRUNK = usual("main|master|trunk");
const BETWEEN = usual(`${DEV}|next|nightly|edge|(?:test|testing|qa|uat|sit|stg|stage|staging|pre-?prod|pre-?production|acceptance|preview|demo|sandbox|canary|alpha|beta)${REGION}`);
const LAST = usual("prd|prod|production|live|releases?|stable|deploy|deployment|publish|gh-pages", REGION);
/** Production in most repos, and in some a stop between dev and main. */
const RELEASE = usual("releases?");
const isUsual = (branch: string): boolean => [FIRST, TRUNK, BETWEEN, LAST].some((r) => r.test(branch));

/** Cut to carry others on: "release/1.4", "promote/dev-2026-12-24". */
const CUT = /^(?:promote|promotion|releases?|rc)[/_-]/i;
/** Named for one piece of work, whatever words follow. */
const WORK = /^(?:feat|feature|features|fix|bugfix|hotfix|chore|docs?|refactor|tests?|ci|build|perf|style|revert)[/_-]/i;
/** Named for a ticket: "DEV-123" is no copy of dev. */
const TICKET = /^[A-Z][A-Z\d]+-\d+(?![\d.])/;
/** A branch for one piece of work: named for it, or under a person's, an agent's or a tool's name ("claude/new-editor"). */
const isWork = (branch: string): boolean => !isUsual(branch) && !CUT.test(branch) && (WORK.test(branch) || TICKET.test(branch) || (branch.includes("/") && !/^(?:env|environments?|deploy)\//i.test(branch)));
/** A tool's own pull requests: updates and version numbers, which nobody planned. */
const BOT = /^(?:dependabot|renovate|greenkeeper|snyk|whitesource|imgbot|all-contributors|pre-commit-ci|release-please|changeset-release)\b/i;

const CARRY = /^(?:promote|promotion|releases?|rc|sync|merge|ship)$/i;
/** Whether a name could be a branch that carries others on: a usual one, a number or a date alone, or one with such a word in it. "claude/main-nav" only costs the read that finds it carries nothing. */
const mayCarry = (head: string): boolean => !TICKET.test(head) && (isUsual(head) || /^v?\d[\d._-]*$/i.test(head) || head.split(/[/_.-]+/).some((w) => CARRY.test(w) || isUsual(w)));

// --- What to read, and what it says ---------------------------------------------------------------

/** One pull request whose commits are worth reading. */
export interface ShipWanted {
  number: number;
  at: string;
  /** Whether it may well have carried others, by its branch's name or by what merged into it: while it isn't read, an older merge may have gone on with it. */
  likely: boolean;
}

/**
 * The pull requests whose commits may say what went on to another branch, the likely ones first and
 * then the rest, each the newest first: merged into a branch with a usual name that isn't the first
 * (with an odd one, a place work goes on to looks no different from a long piece of work brought up
 * to date). The rest are pieces of work by their names, and now and then one held more than its own:
 * a hotfix cut from dev takes all of dev into main. None where everything merges into one branch.
 */
export function toRead(pulls: readonly ShipListed[]): ShipWanted[] {
  const merges = pulls.flatMap((p) => (p.mergedAt === null || p.base === null ? [] : [{ ...p, base: p.base, at: p.mergedAt }]));
  const places = new Set(merges.map((p) => p.base).filter((b) => !isWork(b)));
  if (places.size < 2) return [];
  return merges
    .flatMap(({ number, headRef: head, headInRepo, base, at }) => {
      if (head === null || !headInRepo || BOT.test(head) || !isUsual(base) || FIRST.test(base)) return [];
      return [{ number, at, likely: mayCarry(head) || places.has(head) }];
    })
    .sort((a, b) => Number(b.likely) - Number(a.likely) || b.at.localeCompare(a.at) || b.number - a.number);
}

/**
 * What a pull request's commits say its branch held. GitHub leaves out the oldest of more than 250
 * (`whole` false), and a branch that holds a merge holds every one into that branch before it.
 */
function heldBy(pulls: readonly ShipListed[], commits: { ids: readonly string[]; whole: boolean }): number[] {
  const ids = new Set(commits.ids);
  const listed = pulls.filter((p) => p.mergeCommit !== null && ids.has(p.mergeCommit));
  if (commits.whole) return listed.map((p) => p.number);
  const newest = new Map<string | null, string>();
  for (const p of listed) if (p.mergedAt! > (newest.get(p.base) ?? "")) newest.set(p.base, p.mergedAt!);
  return pulls.filter((p) => p.mergedAt !== null && p.mergedAt <= (newest.get(p.base) ?? "")).map((p) => p.number);
}

/** The listed pull requests, each with what its commits say where they were read. */
export function readPulls(pulls: readonly ShipListed[], commits: ReadonlyMap<number, { ids: readonly string[]; whole: boolean }>): ShipPull[] {
  return pulls.map(({ number, headRef, headInRepo, base, createdAt, mergedAt }) => {
    const own = commits.get(number);
    return { number, headRef: headInRepo ? headRef : null, base, createdAt, mergedAt, held: own ? heldBy(pulls, own) : null };
  });
}

/**
 * The branches a repo's work merges into, busiest first, with each one's merges, newest first: the
 * ones whose checks can be told apart. A piece of work others are stacked on, or a release, isn't one.
 */
export function branchesOf(pulls: readonly ShipPull[]): Array<{ branch: string; merges: number[] }> {
  const byBase = new Map<string, Array<{ n: number; at: string }>>();
  for (const p of pulls) {
    if (p.mergedAt === null || p.base === null || isWork(p.base) || CUT.test(p.base)) continue;
    byBase.set(p.base, [...(byBase.get(p.base) ?? []), { n: p.number, at: p.mergedAt }]);
  }
  return [...byBase]
    .map(([branch, merges]) => ({ branch, merges: merges.sort((a, b) => b.at.localeCompare(a.at)).map((m) => m.n) }))
    .sort((a, b) => b.merges.length - a.merges.length || a.branch.localeCompare(b.branch));
}

// --- The merges that carried one on ---------------------------------------------------------------

/** What carried one pull request's merge on, oldest first: the first merge into each further branch that held it. */
export type ShipCarried = (pr: number) => ShipPromotion[];

/** What carried each merge on, from a repo's pull requests. A merge that brought a branch back, rather than on, is left out. */
export function carriedOn(pulls: readonly ShipPull[]): ShipCarried {
  const merges = pulls
    .flatMap((p) => (p.mergedAt === null || p.base === null ? [] : [{ number: p.number, head: p.headRef, base: p.base, at: p.mergedAt, held: p.held && new Set(p.held) }]))
    .sort((a, b) => a.at.localeCompare(b.at) || a.number - b.number);
  type Merge = (typeof merges)[number];
  const byNumber = new Map(merges.map((p) => [p.number, p]));

  /**
   * Every branch one merge got to after its own, each by the first pull request into it that held the
   * merge. `last` is the branch that one merged or, for a copy, the last branch the merge had got to;
   * `got` is every branch the merge was on by then, `last` too: what held a merge had it, even where
   * no pull request says how it got there.
   *
   * Two kinds of pull request took the work to a branch without being named for it, so a later one
   * isn't named in their place: the same branch's own, as a hotfix is merged into main and into dev,
   * and one that wasn't read, which took all that was on the branch it merged. Those into a stop with
   * a name of the team's own never are.
   */
  const reached = (own: Merge): Array<{ by: Merge; last: string; got: string[] }> => {
    const got = [{ branch: own.base, pr: own.number }];
    const out: Array<{ by: Merge; last: string; got: string[] }> = [];
    for (const by of merges) {
      // Main merged back into dev brings dev only what main has.
      if (by.base === own.head || got.some((g) => g.branch === by.base)) continue;
      const same = own.head !== null && !isUsual(own.head) && by.head === own.head;
      const unread = by.held === null && by.at > own.at && got.some((g) => g.branch === by.head);
      if (same || unread) {
        got.push({ branch: by.base, pr: by.number });
        continue;
      }
      const nearest = got.findLast((g) => by.held?.has(g.pr));
      if (!nearest) continue;
      const last = by.head !== null && isUsual(by.head) ? by.head : nearest.branch;
      if (!got.some((g) => g.branch === last)) got.push({ branch: last, pr: 0 });
      out.push({ by, last, got: got.map((g) => g.branch) });
      got.push({ branch: by.base, pr: by.number });
    }
    return out;
  };

  /** Whether a merge brought work that others had merged into another branch. A piece cut from main and merged into staging holds staging's own promotions to main too, which say nothing of it. */
  const carriesOthers = (p: Merge): boolean =>
    [...(p.held ?? [])].some((n) => {
      const o = byNumber.get(n);
      return o !== undefined && o.base !== p.head && o.head !== p.base && !isWork(o.base);
    });
  /** The merges that brought work of their own. One that wasn't read may have carried others instead: into dev it is nearly always work, and so it is where its name says so or says nothing of carrying. */
  const work = merges.filter((p) => {
    if (p.head === null) return true;
    if (isUsual(p.head) || CUT.test(p.head) || BOT.test(p.head)) return false;
    return p.held === null ? FIRST.test(p.base) || isWork(p.head) || !mayCarry(p.head) : !carriesOthers(p);
  });

  /** The branches each one was merged straight into, and the pull requests that brought dev straight to each. A dev that gets no work of its own is a place the rest is sent to. */
  const next = new Map<string, Set<string>>();
  const fromDev = new Map<string, Set<Merge>>();
  const starts = new Set(work.map((p) => p.base));
  const straight = (from: string, by: Merge) => {
    next.set(from, (next.get(from) ?? new Set<string>()).add(by.base));
    if (FIRST.test(from) && starts.has(from)) fromDev.set(by.base, (fromDev.get(by.base) ?? new Set<Merge>()).add(by));
  };
  /** How much work got to one branch first and another later, and the pull requests that brought it to the second. */
  const went = new Map<string, { work: number; prs: Set<number> }>();
  for (const p of merges) if (p.head !== null && isUsual(p.head)) straight(p.head, p);
  for (const p of work) {
    for (const { by, last, got } of reached(p)) {
      straight(last, by);
      for (const first of got) {
        const w = went.get(`${first} ${by.base}`) ?? { work: 0, prs: new Set<number>() };
        went.set(`${first} ${by.base}`, { work: w.work + 1, prs: w.prs.add(by.number) });
      }
    }
  }

  /** Branches that carried others' work on, whatever they are called: copies cut to be merged. */
  const copies = new Set(merges.flatMap((p) => (p.head !== null && carriesOthers(p) ? [p.head] : [])));
  const isKnown = (branch: string): boolean => isUsual(branch) || CUT.test(branch) || copies.has(branch);
  const known = work.filter((p) => isKnown(p.base));

  /** When something first merged into each branch: what went past it before that had no other way to go. */
  const began = new Map<string, string>();
  for (const p of merges) if (!began.has(p.base)) began.set(p.base, p.at);
  const devInto = (branch: string, since = ""): number => [...(fromDev.get(branch) ?? [])].filter((p) => p.at >= since).length;

  /**
   * Which of two branches work gets to first, where their names don't say (main and staging can stand
   * either way round): the one dev is merged straight into more often, since both were there or, where
   * that is even, ever. Where that is even too, the one more work got to first, when the other gets at
   * most a third of the work by itself, since the first was there if it is a stop such as staging.
   */
  const isFirst = (a: string, b: string): boolean => {
    const byDev = isUsual(a) && isUsual(b) ? devInto(a, began.get(b)) - devInto(b, began.get(a)) || devInto(a) - devInto(b) : 0;
    if (byDev !== 0) return byDev > 0;
    const told = known.filter((p) => !BETWEEN.test(a) || p.at >= (began.get(a) ?? ""));
    return (went.get(`${a} ${b}`)?.work ?? 0) > (went.get(`${b} ${a}`)?.work ?? 0) && told.filter((p) => p.base === b).length * 3 <= told.length;
  };
  const branches = [...new Set(merges.flatMap((p) => (p.head === null ? [p.base] : [p.base, p.head])))];
  /** A `release` that work gets to before main: a stop on the way, and not production. */
  const stops = new Set(branches.filter((b) => RELEASE.test(b) && branches.some((t) => TRUNK.test(t) && isFirst(b, t))));
  /** Where a branch stands by its name: dev first, production last, and any other between. */
  const stand = (branch: string): number => (FIRST.test(branch) ? 1 : LAST.test(branch) && !stops.has(branch) ? 3 : 2);
  /** Whether a branch goes on to production, itself or through others, without going through `not`. */
  const goesOut = (branch: string, not: string, seen = new Set([not])): boolean =>
    [...(next.get(branch) ?? [])].some((n) => !seen.has(n) && (stand(n) === 3 || goesOut(n, not, seen.add(n))));

  /**
   * Whether work goes from one branch on to the other, rather than being brought back. The names say
   * so for dev and for production, and isFirst for the rest. Main and a stop such as staging need one
   * thing more: where staging goes on to production by itself it comes after main, and where it
   * doesn't, main is merged into it to be tried there, which brings no one's work nearer to users. A
   * branch with an odd name goes on to production alone, with two pull requests or more: with one, or
   * into main, it is as likely a long piece of work.
   */
  const goesOn = (from: string, into: string): boolean => {
    if (!isKnown(from)) return stand(from) < stand(into) && !isWork(from) && (went.get(`${from} ${into}`)?.prs.size ?? 0) > 1;
    if (stand(from) !== stand(into)) return stand(from) < stand(into);
    if (TRUNK.test(into) && goesOut(from, into)) return false;
    return isFirst(from, into) && (!TRUNK.test(from) || goesOut(into, from));
  };

  return (pr) => {
    const own = byNumber.get(pr);
    if (!own) return [];
    return reached(own).flatMap(({ by, last, got }): ShipPromotion[] => {
      // A hotfix that was in production isn't promoted to staging when it comes round again. One place in production is no further on than another.
      const back = stand(by.base) !== 3 && got.some((branch) => goesOn(by.base, branch));
      return back || !goesOn(last, by.base) ? [] : [{ pr: by.number, from: last, into: by.base, at: by.at }];
    });
  };
}

/**
 * A task with what GitHub's pull requests add: when each of its own was opened, and the promotions
 * that carried its merges on. `from` is how far back those were read, null for all of them: a merge
 * from before it may have gone on with one that wasn't, so only what an earlier run read of it stays.
 */
export function withPulls(task: ShipTask, pulls: readonly ShipPull[], from: string | null = null, carried: ShipCarried = carriedOn(pulls)): ShipTask {
  const listed = new Map(pulls.map((p) => [p.number, p]));
  const merges = task.facts.flatMap((f) => (f.kind === "merged" && f.from === "delivery" && f.at !== null && f.pr !== undefined ? [{ pr: f.pr, at: f.at }] : []));
  const before = new Map(task.facts.filter((f) => f.from === "github").map((f) => [factKey(f), f]));

  const now = new Map<string, ShipFact>();
  for (const m of merges) {
    for (const p of carried(m.pr)) {
      const step: ShipFact = { kind: "promoted", where: p.into, head: p.from, at: p.at, by: null, from: "github", pr: p.pr };
      if (from === null || m.at >= from || before.has(factKey(step))) now.set(factKey(step), step);
    }
  }
  /** One an earlier run read stays while this one can't say: its commits weren't read now, or a merge it may have carried isn't listed. It goes with the pull request it carried, when that is no longer the task's. */
  const stays = (f: ShipFact): boolean => {
    const since = merges.filter((m) => m.at <= f.at!);
    return since.length > 0 && (!listed.get(f.pr!)?.held || since.some((m) => !listed.has(m.pr)));
  };
  const facts = new Map<string, ShipFact>();
  for (const f of task.facts) {
    if (f.from === "github" && !stays(f)) continue;
    facts.set(factKey(f), f.kind === "pull_request" && f.pr !== undefined && f.at === null ? { ...f, at: listed.get(f.pr)?.createdAt ?? null } : f);
  }
  for (const [k, f] of now) facts.set(k, f);
  return { ...task, facts: newestFacts([...facts.values()]) };
}
