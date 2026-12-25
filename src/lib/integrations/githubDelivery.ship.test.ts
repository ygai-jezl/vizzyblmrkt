import { describe, expect, it } from "vitest";
import { listOpenPulls, listPullCommits, PULL_COMMITS_MAX, type ListReadOpts } from "./githubDelivery";

/**
 * How you ship's two own GitHub reads (Work task 63) against a fake GitHub, with the delivery token:
 * the ids of a pull request's commits, and the pull requests open now. Made up throughout: acme/app.
 */

const T = Date.parse("2027-05-11T08:00:00Z");
const sha = (n: number) => n.toString(16).padStart(40, "0");

type Answer = { status?: number; body?: unknown; left?: number };
/** A fake GitHub that answers each call in turn, the last answer standing for every call after. */
function github(...answers: Answer[]) {
  const calls: string[] = [];
  const fetch = (async (url: string) => {
    const a = answers[Math.min(calls.length, answers.length - 1)]!;
    calls.push(url.replace("https://api.github.com", ""));
    return new Response(JSON.stringify(a.body ?? []), { status: a.status ?? 200, headers: { "x-ratelimit-remaining": String(a.left ?? 4000), "x-ratelimit-reset": String(T / 1000 + 3600) } });
  }) as unknown as typeof globalThis.fetch;
  const opts: ListReadOpts = { token: "ghs_delivery", fetch, now: () => T, reserve: 1000 };
  return { calls, opts };
}

/** Commits as GitHub lists them, with what must never leave. */
const commits = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ sha: sha(from + i), commit: { message: "Secret plans", author: { name: "Sam", email: "sam@example.com" } }, author: { login: "sam-example" }, files: [{ filename: "secret.ts" }] }));

describe("listing a pull request's commits", () => {
  it("gives their ids, and never a message, an author or a file", async () => {
    const { calls, opts } = github({ body: commits(1, 2) });
    expect(await listPullCommits("acme", "app", 512, opts)).toEqual({ kind: "ok", commits: [sha(1), sha(2)], whole: true, belowReserve: false, slowDownUntil: null });
    expect(calls).toEqual(["/repos/acme/app/pulls/512/commits?per_page=100&page=1"]);
  });

  it("reads every page GitHub has, and says when that may not be all of them", async () => {
    const read = async (...pages: number[]) => {
      const { calls, opts } = github(...pages.map((n, i) => ({ body: commits(1 + i * 100, n) })));
      const r = await listPullCommits("acme", "app", 512, opts);
      return [r.kind === "ok" && r.commits.length, r.kind === "ok" && r.whole, calls.length];
    };
    expect(await read(100, 0)).toEqual([100, true, 2]);
    expect(await read(100, 100, 49)).toEqual([249, true, 3]);
    expect(await read(100, 100, 50)).toEqual([PULL_COMMITS_MAX, false, 3]);
    expect(await read(100, 100, 100)).toEqual([300, false, 3]);
  });

  it("fails whole when a page isn't read: a part says nothing of the rest", async () => {
    const after = (a: Answer) => github({ body: commits(1, 100) }, a);
    expect(await listPullCommits("acme", "app", 512, after({ status: 500 }).opts)).toEqual({ kind: "error", code: "github_commits_failed:500" });
    expect(await listPullCommits("acme", "app", 512, after({ status: 404 }).opts)).toEqual({ kind: "not_found", code: "github_commits_failed:404" });
    expect(await listPullCommits("acme", "app", 512, after({ status: 429 }).opts)).toMatchObject({ kind: "slow_down", code: "github_commits_failed:429" });
    expect(await listPullCommits("acme", "app", 512, after({ body: { message: "no list" } }).opts)).toEqual({ kind: "error", code: "github_commits_failed:shape" });
    expect(await listPullCommits("acme", "app", 512, { ...after({ body: commits(101, 5) }).opts, maxBytes: 25_000 })).toMatchObject({ kind: "ok" });
    expect(await listPullCommits("acme", "app", 512, { ...after({}).opts, maxBytes: 5_000 })).toEqual({ kind: "error", code: "github_commits_failed:size" });
    expect(await listPullCommits("acme", "app", 512, { ...after({}).opts, deadline: T })).toEqual({ kind: "error", code: "github_commits_failed:deadline" });
  });

  it("asks for no more pages under the reserve, so the delivery line keeps its share", async () => {
    const more = github({ body: commits(1, 100), left: 999 });
    expect(await listPullCommits("acme", "app", 512, more.opts)).toEqual({ kind: "slow_down", until: "2027-05-11T08:01:00.000Z", code: "github_commits_failed:reserve" });
    expect(more.calls).toHaveLength(1);
    // With nothing more to read, what it has is all there is.
    expect(await listPullCommits("acme", "app", 512, github({ body: commits(1, 2), left: 999 }).opts)).toMatchObject({ kind: "ok", whole: true, belowReserve: true });
  });

  it("asks for nothing it can't name", async () => {
    const { calls, opts } = github({});
    for (const [owner, repo, n] of [["acme/x", "app", 1], ["acme", "..", 1], ["acme", "app", 0], ["acme", "app", 1.5]] as const) expect(await listPullCommits(owner, repo, n, opts)).toEqual({ kind: "error", code: "github_commits_refused" });
    expect(calls).toEqual([]);
  });
});

describe("listing the pull requests open now", () => {
  const open = (over: Record<string, unknown> = {}) => ({
    number: 7,
    title: "Secret title",
    body: "Secret plans",
    user: { login: "sam-example" },
    created_at: "2027-05-05T09:00:00Z",
    merged_at: null,
    updated_at: "2027-05-06T09:00:00Z",
    head: { ref: "dev", sha: sha(9), repo: { id: 7 } },
    base: { ref: "main", repo: { id: 7 } },
    ...over,
  });

  it("gives the branch each is from, its newest commit and when it was opened, and nothing else", async () => {
    const { calls, opts } = github({ body: [open(), open({ number: 8, head: { ref: "patch-1", sha: sha(8), repo: null } }), { number: "no" }] });
    expect(await listOpenPulls("acme", "app", opts)).toEqual({
      kind: "ok",
      pulls: [
        { headRef: "dev", headInRepo: true, headSha: sha(9), createdAt: "2027-05-05T09:00:00.000Z" },
        { headRef: "patch-1", headInRepo: false, headSha: sha(8), createdAt: "2027-05-05T09:00:00.000Z" },
      ],
      belowReserve: false,
      slowDownUntil: null,
    });
    expect(calls).toEqual(["/repos/acme/app/pulls?state=open&sort=updated&direction=desc&per_page=100"]);
  });

  it("says when it wasn't read", async () => {
    expect(await listOpenPulls("acme", "app", github({ status: 500 }).opts)).toEqual({ kind: "error", code: "github_open_pulls_failed:500" });
    expect(await listOpenPulls("acme", "app", github({ body: {} }).opts)).toEqual({ kind: "error", code: "github_open_pulls_failed:shape" });
    expect(await listOpenPulls("acme", "app", { ...github({ body: [open()] }).opts, maxBytes: 10 })).toEqual({ kind: "error", code: "github_open_pulls_failed:size" });
    expect(await listOpenPulls("acme", "app", github({ body: [], left: 999 }).opts)).toMatchObject({ kind: "ok", belowReserve: true });
    const refused = github({});
    expect(await listOpenPulls("acme", "../x", refused.opts)).toEqual({ kind: "error", code: "github_open_pulls_refused" });
    expect(refused.calls).toEqual([]);
  });
});
