import { describe, expect, it } from "vitest";
import { at, MadeUpRepo, pr, pull, say, task } from "../testing/shipPath";
import { shipPath } from "./path";
import { branchesOf, carriedOn, readPulls, toRead, withPulls, type ShipListed, type ShipPull } from "./promotions";

/** What carried work on through a repo's branches, from made-up repos whose pull requests list the commits their branches really held. */

const repo = () => new MadeUpRepo();
/** What carried some merges on, each step as "#pull request from > into". */
const on = (pulls: readonly ShipPull[], ...ns: number[]) => {
  const carried = carriedOn(pulls);
  const all = ns.map((n) => carried(n).map((p) => `#${p.pr} ${p.from} > ${p.into}`));
  return ns.length === 1 ? all[0]! : all;
};
const promoted = (t: { facts: Array<{ kind: string; pr?: number; head: string | null; where: string | null }> }) => t.facts.filter((f) => f.kind === "promoted").map((f) => `#${f.pr} ${f.head} > ${f.where}`);

describe("the branches work merges into", () => {
  it("are the busiest first, each with its newest merges first, without a piece of work others are stacked on or a release", () => {
    const pulls = [
      pull(1, "feat/a", "dev", at(1)),
      pull(2, "feat/b", "dev", at(3)),
      pull(3, "feat/c", "dev", at(2)),
      pull(4, "dev", "main", at(4)),
      pull(5, "feat/on-top", "feat/a", at(0.5)),
      pull(6, "feat/d", "dev", null),
      pull(7, "fix/before-release", "release/1.4", at(5)),
      pull(8, "fix/conflict", "promote/dev-2026-11-02", at(5)),
      pull(9, "feat/part-2", "claude/new-editor", at(6)),
      pull(10, "feat/part-3", "feature-billing", at(7)),
      pull(11, "part-4", "DEV-123", at(8)),
      pull(12, "dev", "canary", at(9)),
    ];
    expect(branchesOf(pulls)).toEqual([
      { branch: "dev", merges: [2, 3, 1] },
      { branch: "canary", merges: [12] },
      { branch: "main", merges: [4] },
    ]);
  });
});

describe("the pull requests whose commits are read", () => {
  const listed = (number: number, headRef: string | null, base: string, over: Partial<ShipListed> = {}): ShipListed => ({ number, headRef, headInRepo: true, base, createdAt: at(number - 0.5), mergedAt: at(number), mergeCommit: null, ...over });
  const work = [listed(1, "feat/a", "dev"), listed(2, "feat/b", "dev")];
  const read = (heads: string[], into = "main") => toRead([...work, ...heads.map((h, i) => listed(10 + i, h, into))]).map((p) => [heads[p.number - 10], p.likely]);

  it("are the likely ones first, by any word in their branch's name, and then the rest, each the newest first", () => {
    const likely = ["dev", "dev-to-main", "promote/2026-12-24", "release/1.4", "release-1.4", "sync_dev", "2026-12-24", "v1.4.2", "deploy-production-2026-12-24", "claude/promote-dev-to-main-01HxQ2", "nina/dev-to-main", "chore/promote-dev", "claude/main-nav-redesign"];
    const rest = ["feat/login", "claude/new-editor", "new-editor", "DEV-123", "DEV-123-login", "TEST-9-fix"];
    const never = ["dependabot/npm_and_yarn/main-2", "renovate/stable", "release-please--branches--main", "changeset-release/main"];
    expect(read([...never, ...likely, ...rest])).toEqual([...[...likely].reverse().map((h) => [h, true]), ...[...rest].reverse().map((h) => [h, false])]);
  });

  it("go into a branch with a usual name that isn't the first, and come from the repo itself", () => {
    for (const into of ["main", "staging", "production", "prod-eu", "test-eu", "env/staging", "env/dev"]) expect(read(["dev"], into), into).toEqual([["dev", true]]);
    for (const into of ["dev", "develop", "main-ui", "new-editor", "customer-a", "nina/editor"]) expect(read(["main"], into), into).toEqual([]);
    expect(toRead([...work, listed(10, "dev", "main", { headInRepo: false }), listed(11, null, "main"), listed(12, "dev", "main", { mergedAt: null })])).toEqual([]);
    // Something merged into a branch with an odd name makes it one that could carry it on, unless the name says it is work.
    expect(toRead([...work, listed(3, "feat/c", "blue"), listed(4, "feat/d", "nina/editor"), listed(10, "blue", "production"), listed(11, "nina/editor", "main")]).map((p) => [p.number, p.likely])).toEqual([[10, true], [11, false]]);
  });

  it("are none where everything merges into one branch, or into pieces of work", () => {
    const alone = [listed(1, "dev-ui", "main"), listed(2, "release/1.4", "main"), listed(3, "feat/on-top", "nina/editor")];
    expect(toRead(alone)).toEqual([]);
    // A release that took a fix of its own is a second one.
    expect(toRead([listed(1, "feat/a", "main"), listed(2, "fix/b", "release/1.4"), listed(3, "release/1.4", "main")]).map((p) => p.number)).toEqual([3, 1]);
  });
});

describe("what a pull request carried", () => {
  it("is what its branch held, whatever the branch is called: the branch itself, a copy, or a release", () => {
    for (const head of ["dev", "dev-to-main", "promote/2026-12-24-dev", "promote/dev-2026-12-24-pm", "release/1.4", "release/2026-12-24-dev", "claude/promote-dev-to-main-01HxQ2", "nina/dev-to-main", "2026-12-24"]) {
      const r = repo().work(1, "dev").work(2, "dev");
      if (head !== "dev") r.cut(head, "dev");
      expect(on(r.merge(10, head, "main").pulls(), 1, 2), head).toEqual([["#10 dev > main"], ["#10 dev > main"]]);
    }
  });

  it("is the first that brought it to each branch, through every stop", () => {
    const r = repo().work(1, "dev").merge(10, "dev", "staging").work(2, "dev").merge(11, "staging", "main").merge(12, "dev", "staging").merge(13, "staging", "main").merge(14, "main", "production");
    expect(on(r.pulls(), 1, 2)).toEqual([
      ["#10 dev > staging", "#11 staging > main", "#14 main > production"],
      ["#12 dev > staging", "#13 staging > main", "#14 main > production"],
    ]);
    // In whatever order GitHub lists them.
    expect(on(r.pulls({ listed: [...r.listed].reverse() }), 1)).toEqual(on(r.pulls(), 1));
    // Into two places in production, neither is further on than the other, even when one is usually first.
    const regions = repo().work(1, "main").merge(10, "main", "prod-eu").merge(11, "main", "prod-us").work(2, "main").merge(12, "main", "prod-eu").merge(13, "main", "prod-us").work(3, "main").merge(14, "main", "prod-us").merge(15, "main", "prod-eu");
    expect(on(regions.pulls(), 1, 3)).toEqual([
      ["#10 main > prod-eu", "#11 main > prod-us"],
      ["#14 main > prod-us", "#15 main > prod-eu"],
    ]);
  });

  it("isn't what merged after the copy was cut, however long it stayed open", () => {
    const r = repo().work(1, "dev").cut("dev-2026-12-24", "dev").work(2, "dev").work(3, "dev").merge(10, "dev-2026-12-24", "main");
    expect(on(r.pulls(), 1, 2, 3)).toEqual([["#10 dev > main"], [], []]);
    expect(on(r.merge(11, "dev-2026-12-24", "staging").cut("promote-dev", "dev").merge(12, "promote-dev", "main").pulls(), 1, 2)).toEqual([["#10 dev > main", "#11 dev > staging"], ["#12 dev > main"]]);
  });

  it("isn't what a patch release, a cherry-pick or a revert is named after", () => {
    const patch = repo().work(1, "develop").cut("release/1.4.0", "develop").merge(10, "release/1.4.0", "main").work(2, "develop").cut("release/1.4.1", "main").work(3, "release/1.4.1").merge(11, "release/1.4.1", "main");
    expect(on(patch.pulls(), 1, 2, 3)).toEqual([["#10 develop > main"], [], ["#11 release/1.4.1 > main"]]);
    for (const head of ["cherry-pick/dev-to-main-12", "release/1.4-fix-login", "revert-10-dev"]) {
      const r = repo().work(1, "dev").cut(head, "main").push(head).merge(10, head, "main");
      expect(on(r.pulls(), 1), head).toEqual([]);
    }
  });

  it("is the branch the work came from: the nearest one that was in it", () => {
    // Qa stands beside develop, and the release was cut from develop.
    const beside = repo().work(1, "develop").merge(10, "develop", "qa").work(2, "develop").cut("release/1.4", "develop").merge(11, "release/1.4", "main");
    expect(on(beside.pulls(), 1, 2)).toEqual([["#10 develop > qa", "#11 develop > main"], ["#11 develop > main"]]);
    // Here it was cut from qa.
    const through = repo().work(1, "develop").merge(10, "develop", "qa").work(2, "develop").cut("release/1.4", "qa").merge(11, "release/1.4", "main");
    expect(on(through.pulls(), 1, 2)).toEqual([["#10 develop > qa", "#11 qa > main"], []]);
  });

  it("is that branch by its own name when it was merged itself, whatever brought the work to it", () => {
    // Dev went into staging by hand, with no pull request.
    const byHand = repo().work(1, "dev").cut("staging", "dev").merge(10, "staging", "main");
    expect(on(byHand.pulls(), 1)).toEqual(["#10 staging > main"]);
  });

  it("is a stop with a name of the team's own, where dev was merged into that, and never dev itself", () => {
    const stop = () => repo().work(1, "develop").merge(10, "develop", "homolog");
    expect(on(stop().merge(11, "homolog", "main").pulls(), 1)).toEqual(["#11 homolog > main"]);
    // A release cut from it doesn't say so by its name, so nothing is said.
    expect(on(stop().cut("release/1.4", "homolog").merge(11, "release/1.4", "main").pulls(), 1)).toEqual([]);
    const twice = repo();
    for (const w of [1, 2]) twice.work(w, "main").merge(w * 10, "main", "pilot").merge(w * 10 + 1, "pilot", "production");
    expect(on(twice.pulls(), 1, 2)).toEqual([["#11 pilot > production"], ["#21 pilot > production"]]);
    // What merged into develop after that isn't on it.
    expect(on(stop().work(2, "develop").merge(11, "homolog", "main").pulls(), 2)).toEqual([]);
  });

  it("is dev, for a piece of work that got there with another it was stacked on", () => {
    const r = repo().cut("feat/a", "dev").push("feat/a").work(1, "feat/a", "feat/b").merge(2, "feat/a", "dev").cut("promote/1", "dev").merge(10, "promote/1", "main");
    expect(on(r.pulls(), 1, 2)).toEqual([["#10 dev > main"], ["#10 dev > main"]]);
  });

  it("isn't what its own branch had put there already, or had from there", () => {
    // A hotfix merged into main and then into dev, by a pull request each: dev's next promotion takes it nowhere new.
    const both = repo().work(1, "dev").work(2, "main", "hotfix/a").merge(3, "hotfix/a", "dev").merge(10, "dev", "main");
    expect(on(both.pulls(), 1, 2, 3)).toEqual([["#10 dev > main"], [], []]);
    // The other way round, a branch tried on staging first goes on from there.
    const tried = repo().work(1, "dev").merge(2, "feat/1", "staging").merge(10, "dev", "staging").merge(11, "staging", "main");
    expect(on(tried.pulls(), 1)).toEqual(["#11 staging > main"]);
    // Main merged back into dev brings what main had.
    const back = repo().work(1, "dev").work(2, "main", "hotfix/a").merge(3, "main", "dev").merge(10, "dev", "main");
    expect(on(back.pulls(), 1, 3)).toEqual([["#10 dev > main"], []]);
    // Dev itself is merged again and again, each time with other work.
    const again = repo().work(1, "dev").merge(10, "dev", "main").work(2, "dev").merge(11, "dev", "staging").merge(12, "staging", "main");
    expect(on(again.pulls(), 11)).toEqual(["#12 staging > main"]);
    // Two forks' branches have no name here, so they aren't the same one.
    const forks = repo().work(1, "main", "patch-1", { fork: true }).work(2, "dev", "patch-1", { fork: true }).merge(10, "dev", "main");
    expect(on(forks.pulls(), 2)).toEqual(["#10 dev > main"]);
  });

  it("is dev's work too, when a hotfix was cut from dev and merged past staging", () => {
    const r = repo().work(1, "dev").merge(10, "dev", "staging").work(2, "dev").cut("hotfix/login", "dev").push("hotfix/login").merge(11, "hotfix/login", "main").merge(12, "dev", "staging").merge(13, "staging", "main");
    expect(on(r.pulls(), 1, 2)).toEqual([["#10 dev > staging", "#11 dev > main"], ["#11 dev > main"]]);
  });

  it("isn't what a branch brought back, when no pull request says how the work had got to it", () => {
    // Dev went into production by hand. Its hotfix goes back into main, and takes dev's work with it.
    const r = repo().work(1, "dev").cut("production", "dev").work(2, "production", "hotfix/a").merge(10, "production", "main");
    expect(on(r.pulls(), 1, 2)).toEqual([[], []]);
  });

  it("is the fixes merged into the copy or the release too", () => {
    for (const copy of ["release/1.4", "promote/dev-2026-12-24", "claude/promote-dev-to-main-01HxQ2", "dev-to-main"]) {
      const r = repo().work(1, "dev").work(2, "dev").cut(copy, "dev").work(5, copy, "fix/conflict").merge(10, copy, "main");
      expect(on(r.pulls(), 1, 5), copy).toEqual([["#10 dev > main"], [`#10 ${copy} > main`]]);
    }
  });

  it("is the same when merges are squashed: a branch squashed on lists its old commits again, and the first counts", () => {
    const squash = { squash: true };
    const r = repo().work(1, "dev", "feat/1", squash).merge(10, "dev", "main", squash).work(2, "dev", "feat/2", squash).merge(11, "dev", "main", squash).merge(12, "main", "production", squash);
    const pulls = r.pulls();
    expect(pulls.find((p) => p.number === 11)!.held).toEqual([1, 2]);
    expect(on(pulls, 1, 2)).toEqual([
      ["#10 dev > main", "#12 main > production"],
      ["#11 dev > main", "#12 main > production"],
    ]);
  });

  it("is every merge before the newest it lists, when it has more commits than GitHub lists", () => {
    const r = repo().work(1, "dev").work(2, "dev").merge(9, "main", "dev").work(3, "dev").merge(10, "dev", "main").work(4, "dev");
    expect(r.pulls({ cap: 2 }).find((p) => p.number === 10)!.held).toEqual([1, 2, 9, 3]);
    expect(on(r.pulls({ cap: 2 }), 1, 3, 4)).toEqual([["#10 dev > main"], ["#10 dev > main"], []]);
    // Before the newest into each branch: main was brought into this copy after dev moved on.
    const copy = repo().work(1, "dev").work(2, "dev").work(3, "dev").cut("promote/dev-1", "dev").work(4, "dev").work(5, "main", "hotfix/a").merge(9, "main", "promote/dev-1").merge(10, "promote/dev-1", "staging");
    expect(copy.pulls({ cap: 6 }).find((p) => p.number === 10)!.held).toEqual([1, 2, 3, 5, 9]);
    // Listed whole, a merge that isn't there was in main already.
    expect(r.pulls().find((p) => p.number === 10)!.held).toEqual([1, 2, 9, 3]);
    const listed = r.listed.filter((p) => p.number !== 9);
    expect(readPulls(listed, new Map([[10, { ids: [listed[2]!.mergeCommit!], whole: true }]])).find((p) => p.number === 10)!.held).toEqual([3]);
  });

  it("is nothing when its commits weren't read, or everything merges into one branch", () => {
    const r = repo().work(1, "dev").merge(10, "dev", "main");
    expect(on(r.pulls().map((p) => ({ ...p, held: null })), 1)).toEqual([]);
    expect(on(repo().work(1, "main").work(2, "main", "dev-ui").pulls(), 1)).toEqual([]);
    expect(on(r.pulls(), 99)).toEqual([]);
  });
});

describe("which way is on", () => {
  /** Weeks of work into the first branch, each promoted, with a hotfix into the last one brought back after it. */
  const weeks = (first: string, last: string, extra: (r: MadeUpRepo, w: number) => unknown = () => {}) => {
    const r = repo();
    for (const w of [1, 2, 3]) {
      for (const k of [1, 2, 3]) r.work(w * 100 + k, first);
      r.merge(w * 100 + 10, first, last).work(w * 100 + 20, last, `hotfix/w${w}`);
      extra(r, w);
      r.merge(w * 100 + 30, last, first);
    }
    return r;
  };

  it("is what the names of the two branches say, however often the later one is brought back", () => {
    for (const [first, last] of [["dev", "main"], ["develop", "release"], ["dev", "staging"], ["main", "production"], ["main", "stable"], ["main", "env/production"], ["master", "deploy"], ["staging", "production"], ["next", "live"]] as const) {
      expect(on(weeks(first, last).pulls(), 101, 203, 120, 220), `${first} > ${last}`).toEqual([[`#110 ${first} > ${last}`], [`#210 ${first} > ${last}`], [], []]);
    }
  });

  it("is the way more work went between main and staging, which can come either way round", () => {
    // A tool's updates into the last branch come back with it, and there are more of them than of work.
    const updates = (last: string) => (r: MadeUpRepo, w: number) => [1, 2, 3, 4, 5].forEach((k) => r.work(w * 100 + 40 + k, last, `dependabot/npm/x-${w}-${k}`));
    expect(on(weeks("staging", "main", updates("main")).pulls(), 101, 120, 141)).toEqual([["#110 staging > main"], [], []]);
    const round = weeks("main", "staging", (r, w) => (updates("staging")(r, w), r.merge(w * 100 + 50, "staging", "production")));
    expect(on(round.pulls(), 101, 120, 141)).toEqual([["#110 main > staging", "#150 staging > production"], ["#150 staging > production"], ["#150 staging > production"]]);
    // One that wasn't read counts as work only where its name says it is: these were promotions.
    const pulls = repo().work(1, "staging", "login-page").work(2, "staging", "billing").work(3, "staging", "nina/main-nav").work(4, "staging").merge(10, "staging", "main").pulls();
    const unread = (head: string, base: string) => [21, 22, 23].map((n) => pull(n, `${head}-${n}`, base, at(n)));
    expect(on([...pulls, ...unread("staging-to-main", "main")], 1)).toEqual(["#10 staging > main"]);
    for (const name of ["claude/main-nav", "login-page"]) expect(on([...pulls, ...unread(name, "main")], 1), name).toEqual([]);
    // Into dev, whatever its name.
    const four = repo().work(1, "staging").merge(10, "staging", "main").work(2, "main", "hotfix/a").pulls();
    expect(on(four, 1)).toEqual([]);
    expect(on([...four, ...unread("main-nav", "dev")], 1)).toEqual(["#10 staging > main"]);
    // A copy that carried others isn't a piece of work, however often one is merged.
    const copies = repo();
    for (const n of [1, 2, 3]) copies.work(n, "staging").cut(`staging-to-main-${n}`, "staging").merge(10 + n, `staging-to-main-${n}`, "main");
    expect(on(copies.pulls(), 1, 3)).toEqual([["#11 staging > main"], ["#13 staging > main"]]);
    // Nor is a release, whatever it was cut from.
    const patches = repo();
    for (const n of [1, 2, 3, 4]) patches.work(n, "staging");
    patches.merge(10, "staging", "main");
    for (const n of [1, 2, 3]) patches.cut(`release/1.4.${n}`, "main").push(`release/1.4.${n}`).merge(20 + n, `release/1.4.${n}`, "main");
    expect(on(patches.pulls(), 1)).toEqual(["#10 staging > main"]);
    // So is work from forks.
    const forks = repo();
    for (const n of [1, 2, 3, 4]) forks.work(n, "staging", `feat/${n}`, { fork: true });
    forks.merge(10, "staging", "main").work(5, "main", "hotfix/a", { fork: true }).merge(11, "main", "staging");
    expect(on(forks.pulls(), 1, 5)).toEqual([["#10 staging > main"], []]);
    // A fork's own main is no branch here.
    expect(readPulls([{ number: 1, headRef: "main", headInRepo: false, base: "main", createdAt: null, mergedAt: at(1), mergeCommit: null }], new Map())[0]).toMatchObject({ headRef: null, held: null });
  });

  it("is staging's still where each piece is cut from main and holds what staging last sent there", () => {
    const r = repo();
    for (const n of [1, 2, 3]) r.cut(`feat/${n}`, "main").push(`feat/${n}`).merge(n, `feat/${n}`, "staging").merge(10 + n, "staging", "main");
    expect(on(r.work(20, "main", "hotfix/a").pulls(), 1, 3, 20)).toEqual([["#11 staging > main"], ["#13 staging > main"], []]);
  });

  it("is through a stop put in later as soon as it is there, whatever went straight to main before", () => {
    const alone = repo();
    for (const n of [1, 2, 3, 4]) alone.work(n, "main");
    alone.cut("staging", "main").work(5, "staging").work(6, "staging").merge(10, "staging", "main");
    expect(on(alone.pulls(), 5, 6)).toEqual([["#10 staging > main"], ["#10 staging > main"]]);
    // What merges straight into main since says it isn't the way.
    expect(on(alone.work(7, "main").work(8, "main").pulls(), 5)).toEqual([]);
    const between = repo();
    for (const n of [1, 2, 3]) between.work(n, "dev").merge(10 + n, "dev", "main");
    between.cut("staging", "main").work(4, "dev").merge(14, "dev", "staging").merge(15, "staging", "main");
    expect(on(between.pulls(), 3, 4)).toEqual([["#13 dev > main"], ["#14 dev > staging", "#15 staging > main"]]);
    // Main can be the one put in later, before a `release` that dev went straight into.
    const trunk = repo();
    for (const n of [1, 2, 3]) trunk.work(n, "dev").merge(10 + n, "dev", "release");
    trunk.cut("main", "release").work(4, "dev").merge(14, "dev", "main").merge(15, "main", "release");
    expect(on(trunk.pulls(), 3, 4)).toEqual([["#13 dev > release"], ["#14 dev > main", "#15 main > release"]]);
    // A `release` is as likely to come after main: the first one says nothing of the work before it.
    const release = repo().work(1, "main").work(2, "main").work(3, "main").cut("release", "main").work(4, "release", "fix/a").work(5, "release", "fix/b").merge(10, "release", "main");
    expect(on(release.pulls(), 4, 5)).toEqual([[], []]);
  });

  it("is from main to a stop such as staging only where that goes on to production, itself or through others", () => {
    // Nothing goes on from staging, or from a demo: main is merged into it to be tried there.
    for (const stop of ["staging", "demo", "next"]) expect(on(weeks("main", stop).pulls(), 101, 120), stop).toEqual([[], []]);
    // Nor where main goes on to production by itself.
    const beside = weeks("main", "staging", (r, w) => r.merge(w * 100 + 40, "main", "production"));
    expect(on(beside.pulls(), 101)).toEqual(["#140 main > production"]);
    const two = weeks("main", "test", (r, w) => r.merge(w * 100 + 40, "test", "staging").merge(w * 100 + 41, "staging", "production"));
    expect(on(two.pulls(), 101)).toEqual(["#110 main > test", "#140 test > staging", "#141 staging > production"]);
    // Staging that goes on to production comes after main, however many of its fixes go back before they get there.
    const fixes = repo();
    for (const w of [1, 2, 3]) {
      fixes.work(w * 100 + 1, "main").merge(w * 100 + 10, "main", "staging");
      for (const k of [1, 2, 3, 4]) fixes.work(w * 100 + 20 + k, "staging", `fix/${w}-${k}`);
      fixes.merge(w * 100 + 30, "staging", "main").merge(w * 100 + 40, "staging", "production");
    }
    expect(on(fixes.pulls(), 121, 224)).toEqual([["#140 staging > production"], ["#240 staging > production"]]);
  });

  it("is told by dev where there is one, however many hotfixes come back and however little of it was read", () => {
    const r = repo();
    for (const w of [1, 2, 3]) {
      r.work(w * 100 + 1, "dev").merge(w * 100 + 10, "dev", "staging").merge(w * 100 + 11, "staging", "main");
      for (const k of [1, 2, 3, 4]) r.work(w * 100 + 20 + k, "main", `hotfix/${w}-${k}`);
      r.merge(w * 100 + 30, "main", "staging");
    }
    expect(on(r.pulls(), 101, 121)).toEqual([["#110 dev > staging", "#111 staging > main"], []]);
    // From the last week alone too, which holds four hotfixes into main and one piece of work into dev.
    for (let n = 0; n <= r.listed.length - 8; n++) expect(on(r.pulls({ listed: r.listed.slice(n) }), 301, 321), `without the first ${n}`).toEqual([["#310 dev > staging", "#311 staging > main"], []]);
    // One from dev itself says so by its name, read or not.
    expect(on(r.pulls().map((p) => (p.headRef === "dev" ? { ...p, held: null } : p)), 101)).toEqual(["#111 staging > main"]);
    // A copy of dev says it by the work it held.
    const copies = repo();
    for (const w of [1, 2, 3]) {
      copies.work(w * 100 + 1, "dev").cut(`promote/${w}`, "dev").merge(w * 100 + 10, `promote/${w}`, "staging").merge(w * 100 + 11, "staging", "main");
      for (const k of [1, 2, 3, 4]) copies.work(w * 100 + 20 + k, "main", `hotfix/${w}-${k}`);
      copies.merge(w * 100 + 30, "main", "staging");
    }
    expect(on(copies.pulls(), 101, 121)).toEqual([["#110 dev > staging", "#111 staging > main"], []]);
  });

  it("isn't told by a dev that main is sent to, and that gets no work of its own", () => {
    // Users get staging by a tag, and its hotfixes go back into main.
    const r = repo();
    for (const w of [1, 2, 3]) r.work(w * 100 + 1, "main").merge(w * 100 + 10, "main", "dev").merge(w * 100 + 11, "dev", "staging").work(w * 100 + 20, "staging", `hotfix/${w}`).merge(w * 100 + 30, "staging", "main");
    expect(on(r.pulls(), 101, 120)).toEqual([["#111 dev > staging"], []]);
  });

  it("is through a release branch that comes before main, and on to one that comes after it", () => {
    const before = repo();
    for (const w of [1, 2, 3]) before.work(w * 100 + 1, "develop").merge(w * 100 + 10, "develop", "release").merge(w * 100 + 11, "release", "main").work(w * 100 + 20, "main", `hotfix/${w}`).merge(w * 100 + 30, "main", "release");
    expect(on(before.pulls(), 101, 120)).toEqual([["#110 develop > release", "#111 release > main"], []]);
    // From its first week too, when nothing has gone from develop since the first merge into main.
    expect(on(before.pulls({ listed: before.listed.slice(0, 5) }), 101, 120)).toEqual([["#110 develop > release", "#111 release > main"], []]);
    const after = repo();
    for (const w of [1, 2, 3]) after.work(w * 100 + 1, "develop").merge(w * 100 + 10, "develop", "main").merge(w * 100 + 11, "main", "release").work(w * 100 + 20, "release", `hotfix/${w}`).merge(w * 100 + 30, "release", "main");
    expect(on(after.pulls(), 101, 120)).toEqual([["#110 develop > main", "#111 main > release"], []]);
  });

  it("is through places named env/dev, env/staging and env/prod, even when every merge is squashed", () => {
    const squash = { squash: true };
    const r = repo();
    for (const w of [1, 2]) r.work(w, "main", `feat/${w}`, squash).merge(w * 10, "main", "env/dev", squash).merge(w * 10 + 1, "env/dev", "env/staging", squash).merge(w * 10 + 2, "env/staging", "env/prod", squash);
    expect(on(r.pulls(), 1, 2)).toEqual([
      ["#10 main > env/dev", "#11 env/dev > env/staging", "#12 env/staging > env/prod"],
      ["#20 main > env/dev", "#21 env/dev > env/staging", "#22 env/staging > env/prod"],
    ]);
  });

  it("isn't told by a branch that gets as much work of its own", () => {
    // Each branch merged into staging and then into main, and main brought back into staging.
    const twice = repo();
    for (const n of [1, 2, 3]) twice.cut(`feat/${n}`, "main").push(`feat/${n}`).merge(n, `feat/${n}`, "staging").merge(10 + n, `feat/${n}`, "main");
    expect(on(twice.merge(20, "main", "staging").pulls(), 1, 11)).toEqual([[], []]);
    // Two of six, and then one more into main.
    const third = repo().work(1, "staging").work(2, "staging").work(3, "staging").work(4, "staging").work(5, "main").work(6, "main").merge(10, "staging", "main");
    expect(on(third.pulls(), 1)).toEqual(["#10 staging > main"]);
    expect(on(third.work(7, "main").pulls(), 1)).toEqual([]);
    // Work is work whatever it is called.
    expect(on(repo().work(1, "staging", "login-page").work(2, "staging", "billing").work(3, "staging", "search").work(4, "main", "hotfix/a").merge(10, "staging", "main").pulls(), 1)).toEqual(["#10 staging > main"]);
    // Pieces of work stacked on one another are work, whatever word is in their names.
    const stacks = repo();
    for (const n of [1, 2, 3, 4]) stacks.work(n, "staging");
    stacks.merge(10, "staging", "main");
    for (const n of [1, 2, 3]) stacks.cut(`nina/part-${n}`, "main").work(20 + n, `nina/part-${n}`).cut(`claude/main-nav-${n}`, `nina/part-${n}`).merge(30 + n, `claude/main-nav-${n}`, "main");
    expect(on(stacks.pulls(), 1)).toEqual([]);
    // Nor by one more from a fork than the other way.
    const forks = repo();
    for (const n of [1, 2, 3]) forks.work(n, "staging", `feat/${n}`, { fork: true });
    for (const n of [4, 5]) forks.work(n, "main", `hotfix/${n}`, { fork: true });
    expect(on(forks.merge(10, "staging", "main").pulls(), 1)).toEqual([]);
    // As many each way, however much goes into dev.
    const tie = repo();
    for (const n of [1, 2, 3, 4, 5, 6]) tie.work(n, "dev");
    expect(on(tie.work(7, "staging").work(8, "main").merge(10, "staging", "main").merge(11, "main", "staging").pulls(), 7, 8)).toEqual([[], []]);
    // A long piece of work doesn't make main look quiet.
    const busy = repo().work(1, "main").cut("release/1.4", "main").work(2, "release/1.4", "fix/b").merge(10, "release/1.4", "main");
    for (const n of [3, 4, 5, 6]) busy.work(n, "new-editor");
    expect(on(busy.pulls(), 2)).toEqual([]);
  });

  it("is never back to staging, even where staging's own work is pushed straight to it", () => {
    const r = repo().work(1, "main", "hotfix/a").push("staging", 5).merge(10, "staging", "main").merge(11, "main", "staging").work(2, "main", "hotfix/b").merge(12, "main", "staging");
    expect(on(r.pulls(), 1, 2)).toEqual([[], []]);
  });

  it("isn't back to a branch before the one work has got to", () => {
    // A hotfix into production goes back into main, and round again through staging.
    const flow = repo().work(1, "main").merge(10, "main", "staging").merge(11, "staging", "production").work(2, "production", "hotfix/a").merge(12, "production", "main").work(3, "main").merge(13, "main", "staging").merge(14, "staging", "production");
    expect(on(flow.pulls(), 1, 2, 3)).toEqual([["#10 main > staging", "#11 staging > production"], [], ["#13 main > staging", "#14 staging > production"]]);
    // A fix on staging goes back into main, where dev is the first of four.
    const four = repo().work(1, "dev").work(2, "dev").merge(10, "dev", "main").merge(11, "main", "staging").work(3, "staging", "fix/a").merge(12, "staging", "main").merge(13, "staging", "production");
    expect(on(four.pulls(), 1, 3)).toEqual([["#10 dev > main", "#11 main > staging", "#13 staging > production"], ["#13 staging > production"]]);
    // A release goes into main, and its fix back into the staging it was cut from.
    const release = repo().work(1, "dev").work(4, "dev").merge(10, "dev", "staging").cut("release/1.4", "staging").work(2, "release/1.4", "fix/a").merge(11, "release/1.4", "main").merge(12, "release/1.4", "staging");
    expect(on(release.pulls(), 1, 2)).toEqual([["#10 dev > staging", "#11 staging > main"], ["#11 release/1.4 > main"]]);
  });

  it("is through a branch with an odd name only into production, once it has gone on twice", () => {
    const r = repo().work(1, "blue").merge(10, "blue", "production");
    expect(on(r.pulls(), 1)).toEqual([]);
    expect(on(r.work(2, "blue").merge(11, "blue", "production").pulls(), 1, 2)).toEqual([["#10 blue > production"], ["#11 blue > production"]]);
    // Never one that says it is a piece of work.
    const long = "claude/main-nav";
    expect(on(repo().work(1, "main").work(2, long).merge(10, long, "production").work(3, long).merge(11, long, "production").pulls(), 2, 3)).toEqual([[], []]);
    // Into main it may be a long piece of work, merged in parts, however little else merges straight into main.
    const parts = repo().work(1, "main").work(2, "new-editor").merge(10, "new-editor", "main").work(3, "new-editor").work(4, "new-editor").merge(11, "new-editor", "main").merge(12, "main", "stable");
    expect(on(parts.pulls(), 1, 2)).toEqual([["#12 main > stable"], ["#12 main > stable"]]);
    const beside = repo();
    for (const n of [1, 2, 3, 4, 5, 6]) beside.work(n, "dev");
    expect(on(beside.merge(10, "dev", "main").work(7, "new-editor").merge(11, "new-editor", "main").work(8, "new-editor").merge(12, "new-editor", "main").pulls(), 1, 7, 8)).toEqual([["#10 dev > main"], [], []]);
  });
});

describe("a task with what GitHub's pull requests add", () => {
  it("says when each of its own was opened, and what carried each on", () => {
    const pulls = repo().work(1, "dev").merge(20, "dev", "main").work(2, "dev").merge(21, "dev", "main").pulls();
    const t = withPulls(task(1, [...pr(1, "dev", at(1)), ...pr(2, "dev", at(3))]), pulls);
    expect(t.facts.filter((f) => f.kind === "promoted").map((f) => [f.pr, f.where, f.head, f.at, f.from])).toEqual([
      [20, "main", "dev", at(2), "github"],
      [21, "main", "dev", at(4), "github"],
    ]);
    expect(t.facts.filter((f) => f.kind === "pull_request").map((f) => [f.pr, f.at])).toEqual([
      [1, at(0.5)],
      [2, at(2.5)],
    ]);
  });

  it("says nothing new of a merge from before what was read: one that wasn't may have carried it", () => {
    const pulls = repo().work(1, "dev").work(2, "dev").merge(20, "dev", "main").pulls();
    const both = task(1, [...pr(1, "dev", at(1)), ...pr(2, "dev", at(2))]);
    expect(promoted(withPulls(both, pulls, at(2)))).toEqual(["#20 dev > main"]);
    expect(promoted(withPulls(both, pulls, at(2.5)))).toEqual([]);
    expect(promoted(withPulls(task(1, pr(1, "dev", at(1))), pulls, at(2)))).toEqual([]);
    // What an earlier run read of it stays.
    expect(promoted(withPulls(withPulls(both, pulls), pulls, at(2.5)))).toEqual(["#20 dev > main"]);
  });

  it("keeps what an earlier run read while this one can't say, and takes back what it can", () => {
    const pulls = repo().work(1, "dev").merge(20, "dev", "main").pulls();
    const t = withPulls(task(1, pr(1, "dev", at(1))), pulls);
    const unread = pulls.map((p) => ({ ...p, held: null }));
    const otherwise = pulls.map((p) => (p.number === 20 ? { ...p, held: [] } : p));
    for (const [later, says] of [[pulls, 1], [unread, 1], [[], 1], [otherwise.filter((p) => p.number !== 1), 1], [otherwise, 0]] as const) expect(promoted(withPulls(t, later))).toHaveLength(says);
  });

  it("lets go of what carried a pull request that is no longer the task's", () => {
    const r = repo().work(1, "dev").merge(20, "dev", "main").work(2, "dev");
    const first = withPulls(task(1, pr(1, "dev", at(1))), r.pulls());
    const relinked = { ...first, facts: [...pr(2, "dev", at(3)), ...first.facts.filter((f) => f.from === "github")] };
    for (const pulls of [r.pulls(), []]) expect(promoted(withPulls(relinked, pulls))).toEqual([]);
    expect(promoted(withPulls({ ...first, facts: first.facts.filter((f) => f.from === "github") }, r.pulls()))).toEqual([]);
  });

  it("counts a promotion once when a task links the promotion itself too", () => {
    const pulls = repo().work(1, "dev").merge(20, "dev", "main").work(2, "dev").merge(21, "dev", "main").pulls();
    const tasks = [1, 2].map((n) => withPulls(task(n, [...pr(n, "dev", at(n * 2 - 1)), ...pr(19 + n, "main", at(n * 2))]), pulls));
    expect(say(shipPath(tasks)).map(([what, , seen]) => [what, seen])).toEqual([
      ["pull_request", "2/2"],
      ["merged > dev", "2/2"],
      ["promoted dev > main", "2/2"],
    ]);
  });
});
