import { describe, expect, it, vi } from "vitest";
import { LIST_PAGE_BYTES, listClosedPulls, MAX_CHECK_NAME, readCheckNames, readStatusContexts, type ListReadOpts } from "./githubDelivery";

/**
 * The weekly retro's GitHub reads (learning loops step 6) against a fake GitHub: merged pull
 * requests and the names of checks that failed on their merge commits, with the delivery token.
 * Made up throughout: acme/app, its pull requests and checks.
 */

const T = Date.parse("2027-05-11T08:00:00Z");
const SINCE = "2027-04-30T00:00:00.000Z";
const SHA = "a".repeat(40);

type Answer = { status: number; body?: unknown; text?: string; headers?: Record<string, string> };

function github(route: (path: string) => Answer) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    const path = url.replace("https://api.github.com", "");
    calls.push(path);
    const a = route(path);
    const headers = { "x-ratelimit-remaining": "4000", "x-ratelimit-reset": String(T / 1000 + 3600), ...(a.headers ?? {}) };
    return new Response(a.text ?? JSON.stringify(a.body ?? {}), { status: a.status, headers });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const opts = (f: typeof fetch, over: Partial<ListReadOpts> = {}): ListReadOpts => ({ token: "ghs_delivery", fetch: f, now: () => T, ...over });

const REPO = { id: 7 };
/** A closed pull request as GitHub lists it, with the fields the retro must never keep. */
function pull(n: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: n,
    state: "closed",
    title: `Pull request ${n}`,
    body: "Secret plans in the description.",
    user: { login: "sam-example" },
    labels: [{ name: "private" }],
    created_at: "2027-05-05T09:00:00Z",
    merged_at: "2027-05-05T10:00:00Z",
    merge_commit_sha: "c".repeat(40),
    updated_at: "2027-05-05T10:00:00Z",
    head: { ref: `feat/thing-${n}`, sha: "b".repeat(40), repo: REPO },
    base: { ref: "main", repo: REPO },
    ...over,
  };
}

/** A full page of 100, updated on one day. */
const page = (from: number, updated: string) => Array.from({ length: 100 }, (_, i) => pull(from + i, { updated_at: updated }));

describe("listing closed pull requests", () => {
  it("keeps only what classifies a pull request, never its description, author or labels", async () => {
    const { f, calls } = github(() => ({ status: 200, body: [pull(512, { title: "fix(work): the\nlist" }), pull(513, { head: { ref: "feat/x", repo: { id: 99 } } })] }));
    const r = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 3 });
    expect(calls).toEqual(["/repos/acme/app/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1"]);
    expect(r).toEqual({
      kind: "ok",
      pages: 1,
      cut: null,
      belowReserve: false,
      slowDownUntil: null,
      pulls: [
        { number: 512, title: "fix(work): the list", headRef: "feat/thing-512", headInRepo: true, headSha: "b".repeat(40), base: "main", createdAt: "2027-05-05T09:00:00.000Z", mergedAt: "2027-05-05T10:00:00.000Z", mergeCommit: "c".repeat(40), updatedAt: "2027-05-05T10:00:00.000Z" },
        { number: 513, title: "Pull request 513", headRef: "feat/x", headInRepo: false, headSha: null, base: "main", createdAt: "2027-05-05T09:00:00.000Z", mergedAt: "2027-05-05T10:00:00.000Z", mergeCommit: "c".repeat(40), updatedAt: "2027-05-05T10:00:00.000Z" },
      ],
    });
    const kept = JSON.stringify(r);
    expect(kept).not.toContain("Secret plans");
    expect(kept).not.toContain("sam-example");
    expect(kept).not.toContain("private");
  });

  it("a pull request closed without merging has no merge commit, and a head gone with its fork is not this repo's", async () => {
    const { f } = github(() => ({ status: 200, body: [pull(9, { merged_at: null }), pull(10, { head: { ref: "patch-1", repo: null } })] }));
    const r = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 3 });
    expect(r.kind === "ok" && r.pulls.map((p) => [p.number, p.mergedAt, p.mergeCommit, p.headInRepo])).toEqual([
      [9, null, null, true],
      [10, "2027-05-05T10:00:00.000Z", "c".repeat(40), false],
    ]);
  });

  it("pages until the last one on a page was updated before the window", async () => {
    const { f, calls } = github((path) => {
      const n = Number(/&page=(\d+)/.exec(path)![1]);
      return { status: 200, body: page(n * 100, n === 1 ? "2027-05-08T00:00:00Z" : "2027-04-29T00:00:00Z") };
    });
    const r = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 3 });
    expect(calls).toHaveLength(2);
    expect(r.kind === "ok" && [r.pages, r.cut, r.pulls.length]).toEqual([2, null, 200]);
  });

  it("stops at its page cap and says the read is in part", async () => {
    const { f, calls } = github((path) => ({ status: 200, body: page(Number(/&page=(\d+)/.exec(path)![1]) * 100, "2027-05-08T00:00:00Z") }));
    const three = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 3 });
    expect(calls).toHaveLength(3);
    expect(three.kind === "ok" && [three.pages, three.cut]).toEqual([3, "pages"]);
    const five = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 5 });
    expect(five.kind === "ok" && [five.pages, five.cut]).toEqual([5, "pages"]);
  });

  it("drops a page past the byte cap and reads in part", async () => {
    const big = "x".repeat(200_000);
    const { f } = github((path) => (path.endsWith("page=1") ? { status: 200, body: page(100, "2027-05-08T00:00:00Z") } : { status: 200, body: [pull(1, { title: big })] }));
    const r = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 3, maxBytes: 150_000 });
    expect(r.kind === "ok" && [r.pages, r.cut, r.pulls.length]).toEqual([1, "size", 100]);
    // A first page past the cap is dropped whole.
    const first = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 3, maxBytes: 100 });
    expect(first).toEqual({ kind: "ok", pulls: [], pages: 0, cut: "size", belowReserve: false, slowDownUntil: null });
    expect(LIST_PAGE_BYTES).toBe(5 * 1024 * 1024);
  });

  it("ends in part after the first answer under the reserve, keeping that page", async () => {
    const { f, calls } = github((path) => ({ status: 200, body: page(Number(/&page=(\d+)/.exec(path)![1]) * 100, "2027-05-08T00:00:00Z"), headers: { "x-ratelimit-remaining": "999" } }));
    const r = await listClosedPulls("acme", "app", SINCE, { ...opts(f), maxPages: 3, reserve: 1000 });
    expect(calls).toHaveLength(1);
    expect(r.kind === "ok" && [r.pages, r.cut, r.belowReserve, r.pulls.length]).toEqual([1, "reserve", true, 100]);
    // A short last page under the reserve is the whole window, and still says so.
    const short = github(() => ({ status: 200, body: [pull(1)], headers: { "x-ratelimit-remaining": "999" } }));
    const whole = await listClosedPulls("acme", "app", SINCE, { ...opts(short.f), maxPages: 3, reserve: 1000 });
    expect(whole.kind === "ok" && [whole.cut, whole.belowReserve]).toEqual([null, true]);
  });

  it("a slow down on a later page ends the read in part; on the first page it is the answer", async () => {
    const limited = { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(T / 1000 + 600) } };
    const later = github((path) => (path.endsWith("page=1") ? { status: 200, body: page(100, "2027-05-08T00:00:00Z") } : limited));
    const r = await listClosedPulls("acme", "app", SINCE, { ...opts(later.f), maxPages: 3 });
    expect(r.kind === "ok" && [r.pages, r.cut]).toEqual([1, "slow_down"]);
    const first = github(() => ({ ...limited, status: 429 }));
    expect((await listClosedPulls("acme", "app", SINCE, { ...opts(first.f), maxPages: 3 })).kind).toBe("slow_down");
  });

  it("calls onUnauthorized on a 401, and starts no call past the deadline", async () => {
    const onUnauthorized = vi.fn();
    const { f } = github(() => ({ status: 401 }));
    expect(await listClosedPulls("acme", "app", SINCE, { ...opts(f, { onUnauthorized }), maxPages: 3 })).toEqual({ kind: "error", code: "github_pulls_failed:401" });
    expect(onUnauthorized).toHaveBeenCalledOnce();
    const late = github(() => ({ status: 200, body: [] }));
    expect(await listClosedPulls("acme", "app", SINCE, { ...opts(late.f, { deadline: T }), maxPages: 3 })).toEqual({ kind: "error", code: "github_pulls_failed:deadline" });
    expect(late.calls).toEqual([]);
  });

  it("refuses a repository path it didn't check, and a bad window", async () => {
    const { f, calls } = github(() => ({ status: 200, body: [] }));
    expect((await listClosedPulls("acme", "../app", SINCE, { ...opts(f), maxPages: 3 })).kind).toBe("error");
    expect((await listClosedPulls("acme", "app", "not a time", { ...opts(f), maxPages: 3 })).kind).toBe("error");
    expect(calls).toEqual([]);
  });
});

describe("reading the names of checks", () => {
  const runs = (list: Array<{ name: unknown; status?: string; conclusion: string | null }>) => ({
    total_count: list.length,
    check_runs: list.map((r) => ({ status: "completed", output: { title: "Secret output", text: "Secret log" }, ...r })),
  });

  it("keeps only the names of runs that ran, and which failed or timed out, once each, one line and capped", async () => {
    const { f, calls } = github(() => ({
      status: 200,
      body: runs([
        { name: "unit tests", conclusion: "failure" },
        { name: "unit tests", conclusion: "failure" },
        { name: "typecheck", conclusion: "timed_out" },
        { name: "lint", conclusion: "success" },
        { name: "smoke", conclusion: "cancelled" },
        { name: "build", status: "in_progress", conclusion: null },
        { name: "release build", conclusion: "skipped" },
        { name: "two\nlines", conclusion: "failure" },
        { name: "n".repeat(300), conclusion: "failure" },
        { name: 42, conclusion: "failure" },
      ]),
    }));
    const r = await readCheckNames("acme", "app", SHA, opts(f));
    expect(calls).toEqual([`/repos/acme/app/commits/${SHA}/check-runs?filter=latest&per_page=100`]);
    expect(r).toEqual({
      kind: "ok",
      failed: ["unit tests", "typecheck", "two lines", "n".repeat(MAX_CHECK_NAME)],
      ran: ["unit tests", "typecheck", "lint", "smoke", "build", "two lines", "n".repeat(MAX_CHECK_NAME)],
      total: 10,
      belowReserve: false,
      slowDownUntil: null,
    });
    expect(JSON.stringify(r)).not.toContain("Secret");
  });

  it("says when the answer is under the reserve, and refuses what isn't a commit", async () => {
    const { f, calls } = github(() => ({ status: 200, body: runs([]), headers: { "x-ratelimit-remaining": "500" } }));
    const r = await readCheckNames("acme", "app", SHA, opts(f, { reserve: 1000 }));
    expect(r.kind === "ok" && r.belowReserve).toBe(true);
    expect((await readCheckNames("acme", "app", "main", opts(f))).kind).toBe("error");
    expect(calls).toHaveLength(1);
  });

  it("an answer past the byte cap is an error, never a part of a list", async () => {
    const { f } = github(() => ({ status: 200, body: runs([{ name: "unit tests", conclusion: "failure" }]) }));
    expect(await readCheckNames("acme", "app", SHA, opts(f, { maxBytes: 10 }))).toEqual({ kind: "error", code: "github_check_names_failed:size" });
  });
});

describe("reading commit status contexts", () => {
  it("says whether the repository uses statuses, and keeps the contexts, and which failed or errored", async () => {
    const { f, calls } = github(() => ({
      status: 200,
      body: {
        state: "failure",
        total_count: 3,
        statuses: [
          { context: "ci/deploy-preview", state: "failure", description: "Secret", target_url: "https://ci.example.com/secret" },
          { context: "ci/docs", state: "error" },
          { context: "ci/lint", state: "success" },
        ],
      },
    }));
    const r = await readStatusContexts("acme", "app", SHA, opts(f));
    expect(calls).toEqual([`/repos/acme/app/commits/${SHA}/status?per_page=100`]);
    expect(r).toEqual({ kind: "ok", uses: true, failed: ["ci/deploy-preview", "ci/docs"], contexts: ["ci/deploy-preview", "ci/docs", "ci/lint"], belowReserve: false, slowDownUntil: null });
    expect(JSON.stringify(r)).not.toContain("Secret");
  });

  it("a commit with no statuses (GitHub answers pending) means the repository doesn't use them", async () => {
    const { f } = github(() => ({ status: 200, body: { state: "pending", total_count: 0, statuses: [] } }));
    expect(await readStatusContexts("acme", "app", SHA, opts(f))).toEqual({ kind: "ok", uses: false, failed: [], contexts: [], belowReserve: false, slowDownUntil: null });
  });
});
