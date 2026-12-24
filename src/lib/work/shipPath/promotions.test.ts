import { describe, expect, it } from "vitest";
import { at, pr, pull, say, task } from "../testing/shipPath";
import { shipPath } from "./path";
import { branchesOf, promotionsOf, withPulls, type ShipPull } from "./promotions";

/** The branches work is carried on through, from a repo's merged pull requests. Made up throughout. */

describe("the branches work merges into", () => {
  it("are the busiest first, each with its newest merges first, without one stacked on another piece of work", () => {
    const pulls = [pull(1, "feat/a", "dev", at(1)), pull(2, "feat/b", "dev", at(3)), pull(3, "feat/c", "dev", at(2)), pull(4, "dev", "main", at(4)), pull(5, "feat/on-top", "feat/a", at(0.5)), pull(6, "feat/d", "dev", null)];
    expect(branchesOf(pulls)).toEqual([
      { branch: "dev", merges: [2, 3, 1] },
      { branch: "main", merges: [4] },
    ]);
  });
});

describe("promotions", () => {
  const names = (pulls: ShipPull[]) => promotionsOf(pulls).map((p) => `${p.pr} ${p.from} > ${p.into}`);
  const work = [pull(1, "feat/a", "dev", at(1)), pull(2, "fix/b", "dev", at(2)), pull(3, "feat/c", "dev", at(3))];

  it("are the branch itself, a copy cut from it, or a release branch", () => {
    expect(names([...work, pull(10, "dev", "main", at(4)), pull(11, "promote/dev-2026-11-02-b", "main", at(5)), pull(12, "release/1.4", "main", at(6)), pull(13, "dev-to-main", "main", at(7))])).toEqual([
      "10 dev > main",
      "11 dev > main",
      "12 dev > main",
      "13 dev > main",
    ]);
  });

  it("follow a branch through every stop", () => {
    expect(names([...work, pull(10, "dev", "staging", at(4)), pull(11, "staging", "production", at(5))])).toEqual(["10 dev > staging", "11 staging > production"]);
  });

  it("leave out work, a fork, a branch brought back up to date, and a pull request that never merged", () => {
    const pulls = [
      ...work,
      pull(10, "dev", "main", at(4)),
      pull(11, "dev", "main", at(8)),
      // Main brought back into dev, by itself and by a copy.
      pull(12, "main", "dev", at(5)),
      pull(13, "sync-main", "dev", at(5.5)),
      // A stacked branch is a base and still work; so is a name with a branch's word in it.
      pull(14, "feat/on-top", "feat/a", at(0.5)),
      pull(15, "feat/dev-tools", "main", at(6)),
      pull(16, "dev", "main", at(7), null, false),
      pull(17, "dev", "main", null),
    ];
    expect(names(pulls)).toEqual(["10 dev > main", "11 dev > main"]);
  });

  it("are never a piece of work with a branch's word in its name, whatever a coding agent calls it", () => {
    const heads = ["claude/main-nav-redesign-1a2b", "cursor/fix-main-layout-9f3c", "codex/main-page-copy", "copilot/dev-server-port"];
    const agents = heads.map((h, i) => pull(100 + i, h, "dev", at(10 + i), at(9 + i)));
    expect(names([...agents, pull(10, "dev", "main", at(20)), pull(11, "sam/dev-tools-crash", "main", at(21))])).toEqual(["10 dev > main"]);
    // Nor before the first promotion, when that fix is main's only merge.
    expect(names([...work, pull(11, "sam/dev-tools-crash", "main", at(21))])).toEqual([]);
    // A copy says only the branch, where it goes, and a date, a number or what it is for.
    const copy = ["dev-to-main", "sync/dev", "promote-dev-2", "merge-dev-into-main", "dev_2026_11_02_b"];
    expect(names([...work, pull(10, "dev", "main", at(20)), ...copy.map((h, i) => pull(20 + i, h, "main", at(30 + i)))])).toEqual(["10 dev > main", ...copy.map((_, i) => `${20 + i} dev > main`)]);
  });

  it("run towards main even when it is brought back more often than work goes there", () => {
    // Each week: one release, main brought back after it, a hotfix, and main brought back again.
    const weeks = [0, 1, 2].flatMap((w) => [
      ...[1, 2, 3, 4].map((k) => pull(100 + w * 10 + k, `feat/w${w}-${k}`, "dev", at(w * 168 + k * 10))),
      pull(200 + w, "dev", "main", at(w * 168 + 60)),
      pull(300 + w, "main", "dev", at(w * 168 + 61)),
      pull(400 + w, `hotfix/w${w}`, "main", at(w * 168 + 100)),
      pull(500 + w, "main", "dev", at(w * 168 + 101)),
    ]);
    expect(names(weeks)).toEqual(["200 dev > main", "201 dev > main", "202 dev > main"]);
    // A trunk called main, carried on to production, with one fix brought back from there.
    const trunk = [...[1, 2, 3].map((n) => pull(n, `feat/${n}`, "main", at(n))), pull(10, "main", "production", at(5)), pull(11, "main", "production", at(9)), pull(12, "hotfix/a", "production", at(6)), pull(13, "production", "main", at(7))];
    expect(names(trunk)).toEqual(["10 main > production", "11 main > production"]);
  });

  it("carry the branch work merges into on a release branch, whether or not fixes were merged into that too", () => {
    const flow = (fix: boolean) => [
      ...[1, 2, 3].map((n) => pull(n, `feat/${n}`, "develop", at(n * 10), at(n * 10 - 1))),
      ...(fix ? [pull(7, "fix/before-release", "release/1.4", at(45), at(44))] : []),
      pull(10, "release/1.4", "main", at(50), at(40)),
      pull(11, "release/1.4", "develop", at(51), at(50.5)),
    ];
    const carried = (pulls: ShipPull[], t: ReturnType<typeof task>) => withPulls(t, pulls).facts.filter((f) => f.kind === "promoted").map((f) => `${f.pr} ${f.where}`);
    for (const fix of [false, true]) {
      expect(names(flow(fix)).filter((n) => n.endsWith("> main") && n.includes("develop")), String(fix)).toEqual(["10 develop > main"]);
      expect(carried(flow(fix), task(1, pr(1, "develop", at(10)))), String(fix)).toEqual(["10 main"]);
    }
    // The fix went out with the release it was merged into, and back into develop with it.
    expect(carried(flow(true), task(7, pr(7, "release/1.4", at(45))))).toEqual(["10 main", "11 develop"]);
  });

  it("that go both ways as often run from the branch most work merges into", () => {
    // Git flow: each release branch merges into main and back into develop.
    const pulls = [pull(1, "feat/a", "develop", at(1)), pull(2, "feat/b", "develop", at(2)), pull(3, "hotfix/c", "main", at(3)), pull(10, "release/1.4", "main", at(4)), pull(11, "release/1.4", "develop", at(4.1))];
    expect(names(pulls)).toEqual(["10 develop > main"]);
  });

  it("don't exist when everything merges into one branch", () => {
    expect(names([pull(1, "feat/a", "main", at(1)), pull(2, "tidy", "main", at(2)), pull(3, "release-please--branches--main", "main", at(3))])).toEqual([]);
  });

  it("carry a merge only when it was in before the branch was cut, and each pull request finds its own", () => {
    const pulls = [
      pull(1, "feat/a", "dev", at(10), at(9)),
      pull(2, "feat/b", "dev", at(11.8), at(11)),
      pull(3, "feat/c", "dev", at(5), at(4)),
      pull(20, "promote/dev-1", "main", at(12), at(11.5)),
      pull(21, "promote/dev-2", "main", at(20), at(19)),
      pull(22, "promote/dev-3", "main", at(30), at(29)),
    ];
    const facts = withPulls(task(1, [...pr(1, "dev", at(10)), ...pr(2, "dev", at(11.8))]), pulls).facts;
    expect(facts.filter((f) => f.kind === "promoted").map((f) => [f.pr, f.where, f.head, f.at])).toEqual([
      [20, "main", "dev", at(12)],
      [21, "main", "dev", at(20)],
    ]);
    expect(facts.filter((f) => f.kind === "pull_request").map((f) => [f.pr, f.at])).toEqual([
      [1, at(9)],
      [2, at(11)],
    ]);
  });

  it("say nothing about a merge from before the listing starts: the promotion that carried it may not be in it", () => {
    const pulls = [pull(1, "feat/a", "dev", at(10)), pull(2, "feat/b", "dev", at(20)), pull(21, "promote/dev-2", "main", at(22), at(21))];
    const t = task(1, [...pr(1, "dev", at(10)), ...pr(2, "dev", at(20))]);
    const promoted = (from: string | null) => withPulls(t, pulls, from).facts.filter((f) => f.kind === "promoted").length;
    expect(promoted(at(15))).toBe(1);
    expect(promoted(at(20.5))).toBe(0);
    expect(withPulls(task(1, pr(1, "dev", at(10))), pulls, at(15)).facts.some((f) => f.kind === "promoted")).toBe(false);
  });

  it("are taken back when more of the listing shows a branch brought up to date", () => {
    // The first merge between the two branches looks like the way work goes; the next ones say it isn't.
    const hotfix = pull(1, "hotfix/a", "main", at(1));
    const back = pull(10, "main", "dev", at(2));
    const first = withPulls(task(1, pr(1, "main", at(1))), [hotfix, back]);
    expect(first.facts.filter((f) => f.kind === "promoted").map((f) => [f.pr, f.where])).toEqual([[10, "dev"]]);
    const pulls = [hotfix, back, pull(2, "feat/b", "dev", at(3)), pull(3, "feat/c", "dev", at(4)), pull(11, "dev", "main", at(5)), pull(12, "dev", "main", at(6))];
    expect(withPulls(first, pulls).facts.map((f) => `${f.kind} ${f.pr}`)).toEqual(["pull_request 1", "merged 1"]);
    // A listing that doesn't hold that pull request says nothing about it.
    expect(withPulls(first, pulls.slice(2), at(2.5)).facts.map((f) => `${f.kind} ${f.pr}`)).toEqual(["pull_request 1", "merged 1", "promoted 10"]);
  });

  it("aren't one more merge when a task links the promotion itself", () => {
    const pulls = [pull(1, "feat/a", "dev", at(10)), pull(2, "feat/b", "dev", at(20)), pull(20, "promote/dev-1", "main", at(12), at(11)), pull(21, "promote/dev-2", "main", at(22), at(21))];
    const tasks = [1, 2].map((n) => withPulls(task(n, [...pr(n, "dev", at(n * 10)), ...pr(19 + n, "main", at(n * 10 + 2))]), pulls));
    expect(say(shipPath(tasks)).map(([what, , seen]) => [what, seen])).toEqual([
      ["pull_request", "2/2"],
      ["merged > dev", "2/2"],
      ["promoted dev > main", "2/2"],
    ]);
  });
});
