import { describe, expect, it } from "vitest";
import {
  filePathsQuery,
  listMergedPullNotes,
  MAX_PULL_BODY,
  pullBodyText,
  readPullFilePaths,
  type ListReadOpts,
} from "./githubDelivery";

/**
 * What's new's GitHub reads (Work task 39) against a fake GitHub: merged pull requests with their
 * descriptions and labels, and the paths of the files each changed, asked of GraphQL for `path`
 * alone. Made up throughout: acme/app and its pull requests.
 */

const T = Date.parse("2027-01-11T08:00:00Z");
const SINCE = "2027-01-04T08:00:00.000Z";

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };

function github(route: (path: string, init?: RequestInit) => Answer) {
  const calls: Array<{ path: string; method: string; body: string | null }> = [];
  const f = (async (url: string, init?: RequestInit) => {
    const path = url.replace("https://api.github.com", "");
    calls.push({ path, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : null });
    const a = route(path, init);
    const headers = { "x-ratelimit-remaining": "4000", "x-ratelimit-reset": String(T / 1000 + 3600), ...(a.headers ?? {}) };
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status, headers });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const opts = (f: typeof fetch, over: Partial<ListReadOpts> = {}): ListReadOpts => ({ token: "ghs_delivery", fetch: f, now: () => T, ...over });

/** A closed pull request as GitHub lists it, with fields What's new must never keep. */
function pull(n: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: n,
    state: "closed",
    title: `Pull request ${n}`,
    body: "Adds export to CSV.\r\n\r\nRelease note: You can export people to a CSV file.",
    user: { login: "sam-example" },
    requested_reviewers: [{ login: "lee-example" }],
    labels: [{ name: "feature" }, { name: "feature" }, { name: "ui" }],
    merged_at: "2027-01-08T10:00:00Z",
    updated_at: "2027-01-08T10:00:00Z",
    head: { ref: `feat/thing-${n}`, repo: { id: 7 } },
    base: { ref: "main", repo: { id: 7, default_branch: "main" } },
    ...over,
  };
}

describe("listing merged pull requests for What's new", () => {
  it("keeps the number, title, description, labels, base and merge time, never the author or reviewers", async () => {
    const { f, calls } = github(() => ({ status: 200, body: [pull(41)] }));
    const r = await listMergedPullNotes("acme", "app", SINCE, { ...opts(f), maxPages: 3, base: null });
    expect(calls.map((c) => c.path)).toEqual(["/repos/acme/app/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1"]);
    expect(r).toEqual({
      kind: "ok",
      pages: 1,
      cut: null,
      belowReserve: false,
      slowDownUntil: null,
      pulls: [
        {
          number: 41,
          title: "Pull request 41",
          body: "Adds export to CSV.\n\nRelease note: You can export people to a CSV file.",
          labels: ["feature", "ui"],
          base: "main",
          mergedAt: "2027-01-08T10:00:00.000Z",
        },
      ],
    });
    expect(JSON.stringify(r)).not.toMatch(/sam-example|lee-example/);
  });

  it("leaves out pull requests closed unmerged, merged before the window, or into another branch", async () => {
    const { f } = github(() => ({
      status: 200,
      body: [
        pull(1),
        pull(2, { merged_at: null }),
        pull(3, { merged_at: "2027-01-01T00:00:00Z" }),
        pull(4, { base: { ref: "dev", repo: { default_branch: "main" } } }),
      ],
    }));
    const r = await listMergedPullNotes("acme", "app", SINCE, { ...opts(f), maxPages: 3, base: null });
    expect(r.kind === "ok" && r.pulls.map((p) => p.number)).toEqual([1]);
  });

  it("asks GitHub for the chosen branch, and keeps only merges into it", async () => {
    const { f, calls } = github(() => ({ status: 200, body: [pull(5, { base: { ref: "release/2027", repo: { default_branch: "main" } } }), pull(6)] }));
    const r = await listMergedPullNotes("acme", "app", SINCE, { ...opts(f), maxPages: 3, base: "release/2027" });
    expect(calls[0]!.path).toContain("&base=release%2F2027");
    expect(r.kind === "ok" && r.pulls.map((p) => p.number)).toEqual([5]);
  });

  it("refuses a repository name that could make another path, without calling GitHub", async () => {
    const { f, calls } = github(() => ({ status: 200, body: [] }));
    for (const [owner, repo] of [["acme", ".."], ["ac/me", "app"], ["acme", "app?x=1"]]) {
      expect(await listMergedPullNotes(owner!, repo!, SINCE, { ...opts(f), maxPages: 1, base: null })).toEqual({ kind: "error", code: "github_merged_refused" });
    }
    expect(calls).toEqual([]);
  });

  it("stops below the reserve, and says to slow down without a URL in its code", async () => {
    const full = Array.from({ length: 100 }, (_, i) => pull(100 + i));
    const low = github(() => ({ status: 200, body: full, headers: { "x-ratelimit-remaining": "500" } }));
    const r = await listMergedPullNotes("acme", "app", SINCE, { ...opts(low.f, { reserve: 1000 }), maxPages: 3, base: null });
    expect(r).toMatchObject({ kind: "ok", pages: 1, cut: "reserve", belowReserve: true });

    const limited = github(() => ({ status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(T / 1000 + 600) } }));
    const s = await listMergedPullNotes("acme", "app", SINCE, { ...opts(limited.f), maxPages: 3, base: null });
    expect(s).toMatchObject({ kind: "slow_down", code: "github_merged_failed:403" });
    expect(JSON.stringify(s)).not.toContain("acme");
  });

  it("cuts a long description and takes out control and direction characters, keeping line breaks", () => {
    expect(pullBodyText("a\u202eb\u0007c\r\nd")).toBe("a b c\nd");
    expect(pullBodyText("x".repeat(MAX_PULL_BODY + 50))).toHaveLength(MAX_PULL_BODY);
    expect(pullBodyText(null)).toBe("");
  });
});

describe("reading the paths of the files a pull request changed", () => {
  it("asks GraphQL for each pull request's file paths and count, and nothing else", async () => {
    const { f, calls } = github(() => ({
      status: 200,
      body: {
        data: {
          repository: {
            p41: { files: { totalCount: 2, nodes: [{ path: "src/app/export/page.tsx" }, { path: "src/lib/export/csv.ts" }] } },
            p42: null,
          },
        },
      },
    }));
    const r = await readPullFilePaths("acme", "app", [41, 42, 41], opts(f));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: "/graphql", method: "POST" });
    const sent = JSON.parse(calls[0]!.body!) as { query: string; variables: unknown };
    expect(sent.variables).toEqual({ owner: "acme", name: "app" });
    expect(sent.query).toBe(filePathsQuery([41, 42]));
    // Only paths and counts are asked for: no patch, additions, contents or author.
    expect(sent.query.replace(/p\d+: pullRequest\(number: \d+\)/g, "")).not.toMatch(/patch|additions|deletions|content|author|body|text/i);
    expect(r.kind === "ok" && [...r.files.entries()]).toEqual([[41, { paths: ["src/app/export/page.tsx", "src/lib/export/csv.ts"], total: 2 }]]);
  });

  it("refuses more than 30 pull requests, or a number that isn't one, without calling GitHub", async () => {
    const { f, calls } = github(() => ({ status: 200, body: {} }));
    expect(await readPullFilePaths("acme", "app", Array.from({ length: 31 }, (_, i) => i + 1), opts(f))).toEqual({ kind: "error", code: "github_files_refused" });
    expect(await readPullFilePaths("acme", "app", [1.5], opts(f))).toEqual({ kind: "error", code: "github_files_refused" });
    expect(await readPullFilePaths("acme", "app", [], opts(f))).toEqual({ kind: "error", code: "github_files_refused" });
    expect(calls).toEqual([]);
  });

  it("reads GitHub's rate limit answer as a slow down, and a missing repository as not found", async () => {
    const limited = github(() => ({ status: 200, body: { data: null, errors: [{ type: "RATE_LIMITED" }] } }));
    expect(await readPullFilePaths("acme", "app", [1], opts(limited.f))).toMatchObject({ kind: "slow_down", code: "github_files_failed:rate" });
    const gone = github(() => ({ status: 200, body: { data: { repository: null } } }));
    expect(await readPullFilePaths("acme", "app", [1], opts(gone.f))).toEqual({ kind: "not_found", code: "github_files_failed:404" });
  });
});
