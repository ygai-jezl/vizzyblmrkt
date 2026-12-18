import { describe, expect, it, vi } from "vitest";
import type { DeliveryGate, DeliveryToken, GitHubAppConfig } from "@/lib/integrations/githubApp";
import type { WhatsNewSettings } from "@/lib/types/whatsNew";
import { READ_LIMITS, readProductPulls, readWindow, type ReadDeps } from "./read";

/**
 * What's new's read of one product (Work task 39) against a fake GitHub and a fake App gate and
 * token. Made up throughout: the brand's install 42, acme/app (7) and acme/site (8).
 */

const T = Date.parse("2027-01-11T08:00:00Z");
const DAY = 86_400_000;

const tenant = {
  gitConnections: {
    github: {
      provider: "github" as const,
      kind: "app" as const,
      installationId: 42,
      connectedAt: "2026-12-01T00:00:00Z",
      seenRepos: { repos: [{ id: 7, fullPath: "acme/app" }, { id: 8, fullPath: "acme/site" }], takenAt: "2026-12-01T00:00:00Z" },
    },
  },
};

const settings = (over: Partial<WhatsNewSettings> = {}): WhatsNewSettings => ({
  enabled: true,
  repos: [{ id: 7, fullPath: "acme/app" }],
  branch: null,
  skipLabels: [],
  heading: null,
  ...over,
});

function pull(n: number, mergedAt = "2027-01-08T10:00:00Z", title = `feat: thing ${n}`) {
  return { number: n, title, body: "", labels: [], merged_at: mergedAt, updated_at: mergedAt, base: { ref: "main", repo: { default_branch: "main" } } };
}

function fakeGithub(lists: Record<string, unknown[]>, opts: { remaining?: string; listStatus?: number } = {}) {
  const calls: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const path = url.replace("https://api.github.com", "");
    calls.push(path);
    const headers = { "x-ratelimit-remaining": opts.remaining ?? "4000", "x-ratelimit-reset": String(T / 1000 + 3600) };
    if (path === "/graphql") {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      const numbers = [...query.matchAll(/p(\d+): pullRequest/g)].map((m) => Number(m[1]));
      const repository = Object.fromEntries(numbers.map((n) => [`p${n}`, { files: { totalCount: 1, nodes: [{ path: `src/thing-${n}.ts` }] } }]));
      return new Response(JSON.stringify({ data: { repository } }), { status: 200, headers });
    }
    const repo = path.split("/").slice(2, 4).join("/");
    if (opts.listStatus) return new Response("{}", { status: opts.listStatus, headers });
    return new Response(JSON.stringify(lists[repo] ?? []), { status: 200, headers });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const cfg = { appId: "1", privateKey: "k", slug: "yougrow-test", clientId: "c" } as unknown as GitHubAppConfig;

function deps(f: typeof fetch, over: Partial<ReadDeps> = {}): ReadDeps {
  return {
    fetch: f,
    now: () => T,
    config: () => cfg,
    gate: vi.fn(async (): Promise<DeliveryGate> => ({ ok: true, account: "acme" })),
    token: vi.fn(async (_i: number, repoId: number): Promise<DeliveryToken> => ({ ok: true, token: `ghs_${repoId}` })),
    ...over,
  };
}

const everyPull = () => true;

describe("reading a product's merged pull requests", () => {
  it("reads each repository through the brand's App install, and file paths only for the pull requests asked about", async () => {
    const { f, calls } = fakeGithub({ "acme/app": [pull(1), pull(2, "2027-01-09T10:00:00Z")], "acme/site": [pull(3)] });
    const d = deps(f);
    const r = await readProductPulls(
      { settings: settings({ repos: [{ id: 7, fullPath: "acme/app" }, { id: 8, fullPath: "acme/site" }] }), tenant, since: null, needsFiles: (p) => p.number !== 3 },
      d,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(d.gate).toHaveBeenCalledTimes(1);
    expect(d.token).toHaveBeenCalledTimes(2);
    expect(r.window).toEqual({ from: new Date(T - 7 * DAY).toISOString(), to: new Date(T).toISOString() });
    expect(r.pulls.map((p) => [p.repo, p.number, p.url, p.files?.paths ?? null])).toEqual([
      ["acme/app", 2, "https://github.com/acme/app/pull/2", ["src/thing-2.ts"]],
      ["acme/app", 1, "https://github.com/acme/app/pull/1", ["src/thing-1.ts"]],
      ["acme/site", 3, "https://github.com/acme/site/pull/3", null],
    ]);
    expect(r.repos).toEqual([
      { repo: "acme/app", found: 2, cut: null },
      { repo: "acme/site", found: 1, cut: null },
    ]);
    expect(calls.filter((c) => c === "/graphql")).toHaveLength(1);
    expect(r.filesLeft).toBe(0);
  });

  it("says why when there is nothing to read", async () => {
    const { f, calls } = fakeGithub({});
    const ask = (s: WhatsNewSettings | null, t: unknown = tenant, d: ReadDeps = deps(f)) =>
      readProductPulls({ settings: s, tenant: t as typeof tenant, since: null, needsFiles: everyPull }, d);
    expect(await ask(null)).toEqual({ ok: false, why: "off" });
    expect(await ask(settings({ enabled: false }))).toEqual({ ok: false, why: "off" });
    expect(await ask(settings({ repos: [] }))).toEqual({ ok: false, why: "no_repos" });
    expect(await ask(settings(), {})).toEqual({ ok: false, why: "no_app" });
    expect(await ask(settings(), { gitConnections: { github: { provider: "github", kind: "oauth" } } })).toEqual({ ok: false, why: "classic" });
    expect(await ask(settings(), tenant, deps(f, { config: () => null }))).toMatchObject({ ok: false, why: "app_missing" });
    expect(await ask(settings(), tenant, deps(f, { gate: async () => ({ ok: false, why: "permission", code: "github_installation_missing_reads", account: "acme" }) }))).toEqual({
      ok: false,
      why: "permission",
      code: "github_installation_missing_reads",
    });
    expect(calls).toEqual([]);
  });

  it("skips a repository taken off the install since it was picked, and reads the rest", async () => {
    const { f } = fakeGithub({ "acme/app": [pull(1)] });
    const r = await readProductPulls(
      { settings: settings({ repos: [{ id: 9, fullPath: "acme/gone" }, { id: 7, fullPath: "acme/app" }] }), tenant, since: null, needsFiles: everyPull },
      deps(f),
    );
    expect(r.ok && r.repos).toEqual([
      { repo: "acme/gone", found: 0, cut: "not_installed" },
      { repo: "acme/app", found: 1, cut: null },
    ]);
  });

  it("says slow down when GitHub does, rather than that nothing merged", async () => {
    const { f } = fakeGithub({}, { listStatus: 429 });
    expect(await readProductPulls({ settings: settings(), tenant, since: null, needsFiles: everyPull }, deps(f))).toEqual({ ok: false, why: "slow_down" });
  });

  it("reads no file paths once the install's hour is below the reserve", async () => {
    const { f, calls } = fakeGithub({ "acme/app": [pull(1)] }, { remaining: "900" });
    const r = await readProductPulls({ settings: settings(), tenant, since: null, needsFiles: everyPull }, deps(f));
    expect(r.ok && r.filesLeft).toBe(1);
    expect(calls).not.toContain("/graphql");
  });

  it("reads file paths for at most 40 pull requests", async () => {
    const many = Array.from({ length: 45 }, (_, i) => pull(i + 1));
    const { f } = fakeGithub({ "acme/app": many });
    const r = await readProductPulls({ settings: settings(), tenant, since: null, needsFiles: everyPull }, deps(f));
    expect(r.ok && r.pulls.filter((p) => p.files).length).toBe(READ_LIMITS.fileReads);
    expect(r.ok && r.filesLeft).toBe(5);
  });
});

describe("the window read", () => {
  it("starts 7 days back the first time, at the last section otherwise, and never more than 31 days back", () => {
    expect(readWindow(null, T).from).toBe(new Date(T - 7 * DAY).toISOString());
    expect(readWindow(new Date(T - 3 * DAY).toISOString(), T).from).toBe(new Date(T - 3 * DAY).toISOString());
    expect(readWindow(new Date(T - 90 * DAY).toISOString(), T).from).toBe(new Date(T - 31 * DAY).toISOString());
    expect(readWindow("not a date", T).from).toBe(new Date(T - 7 * DAY).toISOString());
  });
});
