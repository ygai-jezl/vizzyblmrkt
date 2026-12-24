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
