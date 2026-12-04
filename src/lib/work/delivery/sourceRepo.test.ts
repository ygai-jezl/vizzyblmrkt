import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkStores } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetDeliveryCaches, DELIVERY_TOKEN_PERMISSIONS } from "@/lib/integrations/githubApp";
import type { Region } from "@/lib/types/tenant";
import type { BuildFacts } from "./copy";
import { readSourceRepo, SOURCE_REPO, type SourceRepoDeps, type SourceRepoInput } from "./sourceRepo";

/**
 * The weekly retro's read of this copy's repo (learning loops step 6) against fake databases and a
 * fake GitHub. Made up throughout: Acme runs the copy from acme/app, its brands Acme (US) and Acme
 * Europe; Hearth Bakery is a brand on its own. No real people, repos, installations or projects.
 */

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP = { appId: "12345", privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };
const NOW = new Date("2027-05-11T08:00:00.000Z");
const WEEK = { from: "2027-05-03T00:00:00.000Z", to: "2027-05-10T00:00:00.000Z" };
const T_CREATE = "2027-01-01T00:00:00.000Z";
const ORG = "org_acme";
const ACME = "ten_acme";
const ACME_EU = "ten_acme_eu";
const HEARTH = "ten_hearth";
const ALL_READS = { metadata: "read", contents: "read", pull_requests: "read", checks: "read", statuses: "read" };
const sha = (n: number) => n.toString(16).padStart(40, "0");
const FACTS: BuildFacts = { commit: null, repo: "acme/app", branch: "main", from: "file", switches: new Set() };

let control: FakeFirestore;
let stores: WorkStores;

interface FakeGitHub {
  appPerms: Record<string, string>;
  installs: Map<number, { login: string; perms: Record<string, string>; repos: number[] }>;
  pulls: Array<Record<string, unknown>>;
  /** Check runs and statuses by merge commit. */
  runs: Map<string, Array<{ name: string; conclusion: string }>>;
  statuses: Map<string, Array<{ context: string; state: string }>>;
  remaining: number;
  /** Answer this status to check run reads. */
  runsStatus: number;
  calls: string[];
  tokenBodies: unknown[];
}
let gh: FakeGitHub;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-ratelimit-remaining": String(gh.remaining), "x-ratelimit-reset": String(NOW.getTime() / 1000 + 3600) } });

const fakeFetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(String(input));
  const p = url.pathname;
  gh.calls.push(`${init?.method ?? "GET"} ${p}${url.search}`);
  if (p === "/app") return json({ id: 12345, permissions: gh.appPerms });
  let m = /^\/app\/installations\/(\d+)$/.exec(p);
  if (m) {
    const inst = gh.installs.get(Number(m[1]));
    return inst ? json({ account: { login: inst.login, type: "Organization" }, permissions: inst.perms }) : json({ message: "Not Found" }, 404);
  }
  m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(p);
  if (m) {
    const inst = gh.installs.get(Number(m[1]));
    const body = JSON.parse(String(init?.body ?? "{}")) as { repository_ids?: number[] };
    gh.tokenBodies.push(body);
    if (!inst || !body.repository_ids?.every((id) => inst.repos.includes(id))) return json({ message: "Unprocessable" }, 422);
    return json({ token: `tok-${m[1]}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() }, 201);
  }
  if (p === "/repos/acme/app/pulls") {
    const page = Number(url.searchParams.get("page"));
    return json(gh.pulls.slice((page - 1) * 100, page * 100));
  }
  m = /^\/repos\/acme\/app\/commits\/([0-9a-f]{40})\/(check-runs|status)$/.exec(p);
  if (m) {
    if (m[2] === "check-runs") {
      if (gh.runsStatus !== 200) return json({ message: "no" }, gh.runsStatus);
      const runs = gh.runs.get(m[1]!) ?? [];
      return json({ total_count: runs.length, check_runs: runs.map((r) => ({ ...r, status: "completed", output: { text: "Secret log" } })) });
    }
    const statuses = gh.statuses.get(m[1]!) ?? [];
    return json({ state: statuses.length ? "failure" : "pending", total_count: statuses.length, statuses });
  }
  return json({ message: "unexpected" }, 500);
}) as typeof fetch;

/** A pull request merged into a base, as GitHub lists it. */
function merged(n: number, over: Record<string, unknown> = {}, at = "2027-05-05T10:00:00Z"): Record<string, unknown> {
  return {
    number: n,
    title: `Pull request ${n}`,
    body: "Secret plans",
    user: { login: "sam-example" },
    merged_at: at,
    merge_commit_sha: sha(n),
    updated_at: at,
    head: { ref: `feat/x-${n}`, repo: { id: 101 } },
    base: { ref: "main", repo: { id: 101 } },
    ...over,
  };
}

function tenant(id: string, region: Region, organisationId: string | null, github: Record<string, unknown> | null) {
  control.seed("tenants", id, {
    tenantName: id.replace("ten_", ""),
    rootDomain: `${id.replace("ten_", "")}.example`,
    ownerId: "uid_nina",
    status: "active",
    region,
    allowedOrigins: [],
    createdAt: T_CREATE,
    updatedAt: T_CREATE,
    timeZone: "Europe/London",
    ...(organisationId ? { organisationId, orgPlan: "self_hosted" } : {}),
    ...(github ? { gitConnections: { github: { provider: "github", connectedAt: T_CREATE, ...github } } } : {}),
  });
}
const appConn = (installationId: number, repos: Array<{ id: number; fullPath: string }>) => ({ kind: "app", installationId, seenRepos: { repos, takenAt: T_CREATE } });

const input = (over: Partial<SourceRepoInput> = {}): SourceRepoInput => ({
  home: { organisationId: ORG, brandId: ACME },
  window: WEEK,
  firstRun: false,
  branch: null,
  passing: new Set(),
  statuses: { uses: false, at: "2027-05-01T00:00:00.000Z" },
  deadlineMs: Date.now() + 12_000,
  ...over,
});
const deps = (over: Partial<SourceRepoDeps> = {}): SourceRepoDeps => ({ stores, app: APP, fetch: fakeFetch, now: NOW, facts: FACTS, ...over });
const read = (i: Partial<SourceRepoInput> = {}, d: Partial<SourceRepoDeps> = {}) => readSourceRepo(input(i), deps(d));
const repoCalls = () => gh.calls.filter((c) => c.includes("/repos/"));

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  vi.stubEnv("LOOPS_SOURCE_REPO", "");
  __resetDeliveryCaches();
  control = new FakeFirestore();
  stores = { controlDb: control, regionDb: () => new FakeFirestore() };
  gh = {
    appPerms: ALL_READS,
    installs: new Map([[7, { login: "acme", perms: ALL_READS, repos: [101] }]]),
    pulls: [merged(512), merged(517, { title: "fix(work): the list" }), merged(520, { head: { ref: "revert-509-feat", repo: { id: 101 } } }), merged(509, {}, "2027-05-03T09:00:00Z")],
    runs: new Map([
      [sha(512), [{ name: "unit tests", conclusion: "failure" }, { name: "lint", conclusion: "success" }]],
      [sha(517), [{ name: "unit tests", conclusion: "failure" }]],
    ]),
    statuses: new Map(),
    remaining: 4000,
    runsStatus: 200,
    calls: [],
    tokenBodies: [],
  };
  tenant(ACME, "us", ORG, null);
  tenant(ACME_EU, "eu", ORG, appConn(7, [{ id: 101, fullPath: "acme/app" }]));
  tenant(HEARTH, "asia", null, appConn(9, [{ id: 201, fullPath: "acme/app" }]));
  control.seed("organisations", ORG, { name: "Acme", plan: "self_hosted", planSince: T_CREATE, brandIds: [ACME, ACME_EU], ownerIds: ["uid_nina"], createdBy: "uid_nina", createdAt: T_CREATE, updatedAt: T_CREATE });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("reading this copy's repo for the weekly retro", () => {
  it("reads through a brand of the home organisation whose App connection lists the repo, with a token for that one repo and never contents", async () => {
    const r = await read();
    expect(gh.tokenBodies).toEqual([{ repository_ids: [101], permissions: DELIVERY_TOKEN_PERMISSIONS }]);
    expect(JSON.stringify(gh.tokenBodies)).not.toContain("contents");
    expect(r.state).toBe("read");
    if (r.state !== "read") return;
    expect(r.repo).toBe("acme/app");
    expect(r.branch).toBe("main");
    expect(r.week?.merges.map((m) => m.number)).toEqual([520, 517, 512, 509]);
    expect(Object.fromEntries(r.checks.failed)).toEqual({ 509: [], 512: ["unit tests"], 517: ["unit tests"], 520: [] });
    expect(r.counted).toEqual({ merges: 4, of: 4 });
    expect(r.calls).toBe(gh.calls.length);
    // Only the classifying fields leave: never a description or an author.
    expect(JSON.stringify(r)).not.toMatch(/Secret|sam-example/);
  });

  it("never reads another organisation's brand, even one whose connection lists the repo", async () => {
    control.seed("tenants", ACME_EU, { ...control.raw("tenants", ACME_EU)!, gitConnections: null });
    const r = await read();
    expect(r).toMatchObject({ state: "not_set_up", why: "no_app", repo: "acme/app" });
    expect(gh.calls).toEqual([]);
  });

  it("says why when the repo isn't read: the delivery line off, no repo, not listed, the App's reads, the owner's acceptance", async () => {
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    expect(await read()).toMatchObject({ state: "off", why: "delivery_off" });
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    expect(await read({}, { facts: { ...FACTS, repo: null } })).toMatchObject({ state: "not_set_up", why: "no_own_repo" });
    vi.stubEnv("LOOPS_SOURCE_REPO", "gitlab.example.com/acme/group/app");
    expect(await read()).toMatchObject({ state: "not_set_up", why: "no_own_repo" });
    vi.stubEnv("LOOPS_SOURCE_REPO", "acme/other");
    expect(await read()).toMatchObject({ state: "not_set_up", why: "not_installed", repo: "acme/other" });
    vi.stubEnv("LOOPS_SOURCE_REPO", "");
    expect(await read({}, { app: null })).toMatchObject({ state: "not_set_up", why: "app_missing" });
    gh.appPerms = { metadata: "read", contents: "read" };
    expect(await read()).toMatchObject({ state: "not_set_up", why: "app_missing" });
    __resetDeliveryCaches();
    gh.appPerms = ALL_READS;
    gh.installs.set(7, { login: "acme", perms: { metadata: "read" }, repos: [101] });
    expect(await read()).toMatchObject({ state: "not_set_up", why: "permission", account: "acme" });
    expect(repoCalls()).toEqual([]);
  });

  it("never writes the connection's note, whatever the gate says", async () => {
    gh.installs.set(7, { login: "acme", perms: { metadata: "read" }, repos: [101] });
    const before = JSON.stringify(control.raw("tenants", ACME_EU));
    await read();
    expect(JSON.stringify(control.raw("tenants", ACME_EU))).toBe(before);
  });

  it("skips a merge whose checks the delivery line read as passing, and lists only back to 3 days before the week", async () => {
    const r = await read({ passing: new Set([512]) });
    expect(r.state === "read" && [r.counted, r.checks.skipped, [...r.checks.failed.keys()].sort()]).toEqual([{ merges: 4, of: 4 }, 1, [509, 517, 520]]);
    expect(repoCalls().filter((c) => c.includes(sha(512)))).toEqual([]);
    expect(repoCalls()[0]).toBe("GET /repos/acme/app/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1");
  });

  it("lists 4 weeks and up to 5 pages on the first run, 3 pages after", async () => {
    gh.pulls = Array.from({ length: 700 }, (_, i) => merged(1000 + i, {}, "2027-05-06T00:00:00Z"));
    gh.runs = new Map();
    const later = await read();
    expect(repoCalls().filter((c) => c.includes("/pulls")).length).toBe(SOURCE_REPO.pages);
    expect(later.state === "partial" && later.why).toBe("pages");
    gh.calls = [];
    await read({ firstRun: true });
    expect(repoCalls().filter((c) => c.includes("/pulls")).length).toBe(SOURCE_REPO.firstRunPages);
  });

  it("reads at most 40 merge commits and stays inside 72 calls", async () => {
    gh.pulls = Array.from({ length: 60 }, (_, i) => merged(2000 + i));
    gh.runs = new Map();
    const r = await read();
    expect(repoCalls().filter((c) => c.includes("check-runs")).length).toBe(SOURCE_REPO.checkReads);
    expect(r.state === "partial" && [r.why, r.counted]).toEqual(["calls", { merges: 40, of: 60 }]);
    expect(r.calls).toBeLessThanOrEqual(SOURCE_REPO.maxCalls);
  });

  it("stops at the first answer under the reserve, and reads in part", async () => {
    gh.remaining = 999;
    const r = await read();
    expect(r.state).toBe("partial");
    if (r.state !== "partial") return;
    expect(r.why).toBe("reserve");
    expect(repoCalls().filter((c) => c.includes("check-runs"))).toEqual([]);
    expect(r.counted).toEqual({ merges: 0, of: 4 });
  });

  it("reads commit statuses only on a repo that uses them, probing 3 merge commits every 4 weeks", async () => {
    gh.statuses.set(sha(520), [{ context: "ci/deploy-preview", state: "failure" }]);
    const probe = await read({ statuses: null });
    expect(probe.state === "read" && probe.statusesRead).toEqual({ uses: true, at: NOW.toISOString() });
    expect(repoCalls().filter((c) => c.endsWith("/status?per_page=100")).length).toBe(4);
    expect(probe.state === "read" && probe.checks.failed.get(520)).toEqual(["ci/deploy-preview"]);
    gh.calls = [];
    const fresh = await read({ statuses: { uses: false, at: "2027-05-01T00:00:00.000Z" } });
    expect(repoCalls().filter((c) => c.includes("/status"))).toEqual([]);
    expect(fresh.state === "read" && fresh.statusesRead).toBeNull();
    gh.calls = [];
    gh.statuses = new Map();
    await read({ statuses: { uses: false, at: "2027-04-01T00:00:00.000Z" } });
    expect(repoCalls().filter((c) => c.includes("/status")).length).toBe(SOURCE_REPO.statusProbe);
  });

  it("drops the token on a 401, so the next read mints a new one", async () => {
    gh.runsStatus = 401;
    const r = await read();
    expect(r.state).toBe("partial");
    const mints = () => gh.calls.filter((c) => c.endsWith("/access_tokens")).length;
    expect(mints()).toBe(1);
    gh.runsStatus = 200;
    await read();
    expect(mints()).toBe(2);
  });

  it("never throws: a database that fails reads as failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { ...stores, controlDb: { collection: () => { throw new Error("down"); } } } as unknown as WorkStores;
    const r = await read({}, { stores: broken });
    expect(r.state === "not_set_up" || r.state === "failed").toBe(true);
  });
});
