import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { checkEpisodesBefore, checkKey, checkRung, classifyWeek, inferBranch, isFixPull, promotionHeads, repoSignals, repoWeek, repoWeekWords, revertOf, type RepoChecks, type RepoPull } from "./repo";
import { RETRO_KEY, RetroLineSchema, type RetroRepo } from "./types";

/**
 * The weekly retro's repo reading (learning loops step 6): classifying this copy's merged pull
 * requests, counting the week and the checks_failing signal. Made up throughout: acme/app, with
 * feature branches merged into dev and dev promoted into main.
 */

const WEEK = { from: "2027-05-03T00:00:00.000Z", to: "2027-05-10T00:00:00.000Z" };
const IN = "2027-05-05T10:00:00.000Z";

function pr(number: number, over: Partial<RepoPull> = {}): RepoPull {
  return { number, title: `Pull request ${number}`, headRef: `feat/x-${number}`, headInRepo: true, base: "main", mergedAt: IN, ...over };
}

const checks = (failed: Record<number, string[]>, over: Partial<RepoChecks> = {}): RepoChecks => ({ failed: new Map(Object.entries(failed).map(([k, v]) => [Number(k), v])), skipped: 0, statuses: false, ...over });

const house = (text: string) => [...dashesIn(text), ...aiTellsIn(text)];

describe("classifying a pull request", () => {
  it("knows a fix merge by its head or its title", () => {
    expect(isFixPull(pr(1, { headRef: "fix/login" }))).toBe(true);
    expect(isFixPull(pr(2, { headRef: "hotfix/cart" }))).toBe(true);
    expect(isFixPull(pr(3, { title: "fix(work): the list" }))).toBe(true);
    expect(isFixPull(pr(4, { title: "fix: a typo" }))).toBe(true);
    expect(isFixPull(pr(5, { title: "feat: fix nothing", headRef: "prefix/fix" }))).toBe(false);
    expect(isFixPull(pr(6, { title: "Fixes the build" }))).toBe(false);
  });

  it("knows a revert by its title or its revert-N- head, which names what it reverts", () => {
    expect(revertOf(pr(1, { headRef: "revert-512-feat/x" }))).toEqual({ reverted: 512 });
    expect(revertOf(pr(2, { title: 'Revert "Add the export"' }))).toEqual({ reverted: null });
    expect(revertOf(pr(3, { title: "Reverting nothing" }))).toBeNull();
  });

  it("counts a promotion apart: a head that is itself the base of merges", () => {
    const pulls = [pr(10, { base: "dev" }), pr(11, { base: "dev" }), pr(12, { headRef: "dev", base: "main" })];
    expect([...promotionHeads(pulls)]).toEqual(["dev"]);
    const main = classifyWeek(pulls, WEEK, "main");
    expect([main.promotions, main.merges.length]).toEqual([1, 0]);
    const dev = classifyWeek(pulls, WEEK, "dev");
    expect([dev.promotions, dev.merges.map((m) => m.number)]).toEqual([0, [11, 10]]);
  });

  it("counts a fork's pull request apart, never as a merge, fix or check signal", () => {
    const w = classifyWeek([pr(20, { headInRepo: false, headRef: "fix/typo" }), pr(21)], WEEK, "main");
    expect([w.fromForks, w.fixes, w.merges.map((m) => m.number)]).toEqual([1, 0, [21]]);
  });

  it("counts only merges inside the closed week, into the branch, once each", () => {
    const pulls = [pr(30, { mergedAt: "2027-05-02T23:59:59.000Z" }), pr(31, { mergedAt: WEEK.to }), pr(32, { mergedAt: null }), pr(33, { base: "dev" }), pr(34), pr(34)];
    expect(classifyWeek(pulls, WEEK, "main").merges.map((m) => m.number)).toEqual([34]);
  });

  it("infers the branch from the most common base of merges that aren't promotions, ties to the newest, and takes an operator's pick", () => {
    const pulls = [pr(1, { base: "dev" }), pr(2, { base: "dev" }), pr(3, { headRef: "dev", base: "main" }), pr(4, { headRef: "dev", base: "main" }), pr(5, { base: "main" })];
    expect(inferBranch(pulls)).toBe("dev");
    const tie = [pr(1, { base: "dev", mergedAt: "2027-05-04T00:00:00.000Z" }), pr(2, { base: "main", mergedAt: "2027-05-06T00:00:00.000Z" })];
    expect(inferBranch(tie)).toBe("main");
    expect(inferBranch(tie, "release")).toBe("release");
    expect(inferBranch([pr(1, { mergedAt: null })])).toBeNull();
    expect(inferBranch([pr(1, { headInRepo: false })])).toBeNull();
  });
});

describe("the repo's week", () => {
  it("keeps every merge a check failed on, with the 5 newest numbers", () => {
    const pulls = Array.from({ length: 8 }, (_, i) => pr(500 + i));
    const week = classifyWeek(pulls, WEEK, "main");
    const repo = repoWeek(pulls, week, checks(Object.fromEntries(pulls.map((p) => [p.number, ["unit tests"]]))));
    expect(repo.checksFailing).toEqual([{ name: "unit tests", n: 8, prs: [503, 504, 505, 506, 507] }]);
    expect([repo.merged, repo.checksRead]).toEqual([8, 8]);
  });

  it("keeps the top 5 names, plus a name a task follows with its count", () => {
    const pulls = Array.from({ length: 7 }, (_, i) => pr(600 + i));
    const failed: Record<number, string[]> = {};
    pulls.forEach((p, i) => (failed[p.number] = i === 6 ? ["e2e"] : [`check ${i}`, ...(i < 3 ? ["build"] : [])]));
    const repo = repoWeek(pulls, classifyWeek(pulls, WEEK, "main"), checks(failed), ["e2e", "typecheck"]);
    expect(repo.checksFailing.map((c) => [c.name, c.n])).toEqual([
      ["build", 3],
      ["check 0", 1],
      ["check 1", 1],
      ["check 2", 1],
      ["check 3", 1],
      ["e2e", 1],
      ["typecheck", 0],
    ]);
  });

  it("counts every revert and lists up to 5, each with what it reverts and how long after", () => {
    const originals = Array.from({ length: 7 }, (_, i) => pr(400 + i, { mergedAt: "2027-05-03T08:00:00.000Z" }));
    const reverts = Array.from({ length: 7 }, (_, i) => pr(410 + i, { headRef: `revert-${400 + i}-feat`, mergedAt: "2027-05-05T09:00:00.000Z" }));
    const pulls = [...originals, ...reverts, pr(420, { title: 'Revert "Something older"' })];
    const repo = repoWeek(pulls, classifyWeek(pulls, WEEK, "main"), checks({}));
    expect(repo.reverts).toBe(8);
    expect(repo.revertsListed).toEqual([410, 411, 412, 413, 414].map((n) => ({ pr: n, reverted: n - 10, days: 2 })));
  });

  it("says the week in words, in house style", () => {
    const repo: RetroRepo = {
      branch: "main",
      merged: 31,
      promotions: 0,
      fixes: 3,
      fromForks: 2,
      reverts: 1,
      revertsListed: [{ pr: 523, reverted: 509, days: 2 }],
      checksFailing: [],
      checksRead: 31,
      skipped: 0,
      statuses: false,
    };
    const words = repoWeekWords(repo, "acme/app");
    expect(words).toBe("acme/app, pull requests into main: 31 merged, no promotions, 3 fix merges, 1 revert (#523 reverted #509 2 days after it merged), 2 from forks.");
    expect(house(words)).toEqual([]);
  });
});

describe("the checks_failing signal", () => {
  const week = (name: string, n: number, prs: number[], branch = "main"): RetroRepo => ({
    branch,
    merged: 10,
    promotions: 0,
    fixes: 0,
    fromForks: 0,
    reverts: 0,
    revertsListed: [],
    checksFailing: n ? [{ name, n, prs }] : [],
    checksRead: 10,
    skipped: 0,
    statuses: false,
  });
  const cards = (repo: RetroRepo, last: RetroRepo | null = null) => repoSignals({ repo, last, path: "acme/app" }).filter((s) => s.signal === "checks_failing");

  it("fires at 3 merges in 2 weeks, not at 2, with last week's entry counted", () => {
    expect(cards(week("unit tests", 2, [512, 517]))).toEqual([]);
    expect(cards(week("unit tests", 3, [512, 517, 520]))).toHaveLength(1);
    expect(cards(week("unit tests", 2, [517, 520]), week("unit tests", 1, [512]))).toHaveLength(1);
    expect(cards(week("unit tests", 1, [520]), week("unit tests", 1, [512]))).toEqual([]);
    // Last week on another branch doesn't count.
    expect(cards(week("unit tests", 2, [517, 520]), week("unit tests", 1, [512], "dev"))).toEqual([]);
  });

  it("names the merges, keeps the count as its value, and lists one under the line", () => {
    const signals = repoSignals({ repo: week("unit tests", 2, [517, 520]), last: { ...week("unit tests", 1, [512]), checksFailing: [{ name: "unit tests", n: 1, prs: [512] }, { name: "lint", n: 1, prs: [511] }] }, path: "acme/app" });
    const card = signals.find((s) => s.signal === "checks_failing")!;
    expect(card).toMatchObject({ family: "repo", value: 3, fires: true, key: `checks_failing:${checkKey("unit tests")}` });
    expect(card.words).toBe('"unit tests" failed on the merge commits of 3 merges into main in 2 weeks: #512, #517 and #520.');
    expect(card.refs).toEqual([512, 517, 520].map((n) => ({ kind: "repo_pull", ref: `github:${n}` })));
    const under = signals.find((s) => s.signal === "checks_under")!;
    expect(under).toMatchObject({ fires: false, words: 'Checks that failed on merges into main, under 3 in 2 weeks: "lint" 1.' });
    for (const s of signals) {
      expect(RETRO_KEY.test(s.key), s.key).toBe(true);
      expect(RetroLineSchema.safeParse({ signal: s.signal, family: s.family, key: s.key, words: s.words, who: s.who, state: "listed", refs: s.refs }).success, s.signal).toBe(true);
      expect(house(s.words), s.words).toEqual([]);
    }
  });

  it("keys a check name without its words, the same whatever its case", () => {
    expect(checkKey("Unit Tests")).toBe(checkKey("unit tests"));
    expect(checkKey("unit tests")).toMatch(/^[0-9a-f]{16}$/);
    expect(checkKey("unit tests")).not.toBe(checkKey("typecheck"));
  });

  it("climbs the ladder: a note, then an AGENTS.md line or skill step, then a test", () => {
    expect([0, 1, 2, 5].map(checkRung)).toEqual([1, 2, 3, 3]);
  });

  it("counts earlier episodes, not entries: one burst fires in two entries in a row, since the window is 2 weeks", () => {
    const fired = (...weeks: string[]) => new Set(weeks);
    // One burst in W18 fired in the W18 and W19 entries: W22's is the second time, not the third.
    expect(checkEpisodesBefore("2027-W22", fired("2027-W18", "2027-W19"))).toBe(1);
    expect(checkRung(checkEpisodesBefore("2027-W22", fired("2027-W18", "2027-W19")))).toBe(2);
    // W19 carries on W18's burst: still the first time.
    expect(checkEpisodesBefore("2027-W19", fired("2027-W18"))).toBe(0);
    // Two bursts before: the third time.
    expect(checkEpisodesBefore("2027-W22", fired("2027-W14", "2027-W15", "2027-W18", "2027-W19"))).toBe(2);
    expect(checkEpisodesBefore("2027-W22", fired())).toBe(0);
  });
});
