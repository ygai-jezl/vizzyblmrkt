import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkTask, deferWorkDeliveries, TenantValidationError, WORK_LOG, WORK_TASKS, type WorkStores } from "@/lib/tenant";
import { setStopped } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetDeliveryCaches } from "@/lib/integrations/githubApp";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA, ORG, taskId } from "../testing/fixtures";
import type { TypedLink, WorkTask } from "../types";
import type { BuildFacts } from "./copy";
import { DELIVERY_LANE, isDeliveryTick, needsSeed, readTaskNow, runDeliveryLane, Shares, switchHeldBack, type DeliveryLaneDeps } from "./lane";

/**
 * Work's delivery lane (ADR-0038) against fake databases and a fake GitHub. Made up throughout:
 * Lumen's brands share the repo acme/yougrow (this copy's own), Hearth Bakery is a brand on its
 * own with hearth/ovens. No real people, repos, installations or projects.
 */

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP = { appId: "12345", privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };

const NOW = new Date("2026-12-01T12:08:00.000Z");
const T_CREATE = "2026-12-01T11:00:00.000Z";
const MIB = 1024 * 1024;
const HEAD = "b".repeat(40);
const MERGE = "a".repeat(40);
const COPY = "c".repeat(40);
const HEARTH = "ten_hearth";
const HEARTH_ORG = "org_ten_hearth";
const ALL_READS = { metadata: "read", contents: "read", pull_requests: "read", checks: "read", statuses: "read" };

const PR = (number = 118, repo = "acme/yougrow"): TypedLink => ({ kind: "pull_request", provider: "github", repo, number });

let control: FakeFirestore;
let dbs: Record<Region, FakeFirestore>;
let stores: WorkStores;

/** A fake GitHub: the App, its installations, the pull requests and their checks. Records each call as "METHOD path". */
interface FakeGitHub {
  appPerms: Record<string, string>;
  installs: Map<number, { login: string; perms: Record<string, string>; repos: number[] }>;
  pulls: Map<string, Record<string, unknown>>;
  checkRuns: Map<string, Array<{ status: string; conclusion: string | null }>>;
  compare: (base: string, head: string) => { status: string; ahead_by: number; behind_by: number } | number;
  calls: string[];
  delayMs: number;
  inFlight: number;
  maxInFlight: number;
}
let gh: FakeGitHub;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const fakeFetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  gh.calls.push(`${method} ${url.pathname}`);
  gh.inFlight += 1;
  gh.maxInFlight = Math.max(gh.maxInFlight, gh.inFlight);
  try {
    if (gh.delayMs) await new Promise((r) => setTimeout(r, gh.delayMs));
    const p = url.pathname;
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
      if (!inst || !body.repository_ids?.every((id) => inst.repos.includes(id))) return json({ message: "Unprocessable" }, 422);
      return json({ token: `tok-${m[1]}-${body.repository_ids.join(",")}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() }, 201);
    }
    m = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/.exec(p);
    if (m) {
      const pull = gh.pulls.get(`${m[1]}/${m[2]}#${m[3]}`);
      return pull ? json(pull, 200, { etag: `W/"${m[3]}"` }) : json({ message: "Not Found" }, 404);
    }
    m = /^\/repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/(check-runs|check-suites|status)$/.exec(p);
    if (m) {
      const runs = gh.checkRuns.get(m[1]!) ?? [];
      if (m[2] === "check-runs") return json({ total_count: runs.length, check_runs: runs });
      if (m[2] === "check-suites") return json({ total_count: 0, check_suites: [] });
      return json({ state: "pending", total_count: 0, statuses: [] });
    }
    m = /^\/repos\/[^/]+\/[^/]+\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(p);
    if (m) {
      const r = gh.compare(m[1]!, m[2]!);
      return typeof r === "number" ? json({ message: "no" }, r) : json({ ...r, commits: [], files: [] });
    }
    return json({ message: "unexpected" }, 500);
  } finally {
    gh.inFlight -= 1;
  }
}) as typeof fetch;

const openPull = (title = "Shared notebooks", ref = 1) => ({ state: "open", draft: false, merged: false, merged_at: null, merge_commit_sha: null, title, body: `Work task: ${ref}`, head: { sha: HEAD }, base: { ref: "main", repo: { private: false } } });
const mergedPull = () => ({ ...openPull(), state: "closed", merged: true, merged_at: "2026-12-01T10:00:00.000Z", merge_commit_sha: MERGE });

function tenant(id: string, region: Region, organisationId: string | null, github: Record<string, unknown> | null, extra: Record<string, unknown> = {}) {
  control.seed("tenants", id, {
    tenantName: id.replace("ten_", ""),
    rootDomain: `${id.replace("ten_", "")}.example`,
    ownerId: NINA,
    status: "active",
    region,
    allowedOrigins: [],
    createdAt: T_CREATE,
    updatedAt: T_CREATE,
    timeZone: "Europe/London",
    ...(organisationId ? { organisationId, orgPlan: "self_hosted" } : {}),
    ...(github ? { gitConnections: { github: { provider: "github", connectedAt: T_CREATE, ...github } } } : {}),
    ...extra,
  });
}
const app = (installationId: number, repos: Array<{ id: number; fullPath: string }>, extra: Record<string, unknown> = {}) => ({ kind: "app", installationId, seenRepos: { repos, takenAt: T_CREATE }, ...extra });
function org(id: string, brandIds: string[]) {
  control.seed("organisations", id, { name: id, plan: "self_hosted", planSince: T_CREATE, brandIds, ownerIds: [NINA], createdBy: NINA, createdAt: T_CREATE, updatedAt: T_CREATE });
}

let ref = 0;
async function addTask(over: Partial<WorkTask> = {}, watch = true): Promise<WorkTask> {
  ref += 1;
  const input = aTask({ id: taskId(), ref, typedLinks: [PR()], ...over });
  return (await createWorkTask(input, aWrite({ at: T_CREATE, day: "2026-12-01" }), stores, { watchDelivery: watch })).task;
}

const stored = (t: Pick<WorkTask, "id" | "region">) => dbs[t.region].raw(WORK_TASKS, t.id)! as unknown as WorkTask;
const FACTS: BuildFacts = { commit: COPY, repo: "acme/yougrow", branch: "main", from: "file", switches: new Set(["SHARED_NOTEBOOKS_ENABLED"]) };

function deps(over: Partial<DeliveryLaneDeps> = {}): DeliveryLaneDeps {
  return {
    ...stores,
    now: () => NOW,
    anyTick: true,
    memory: () => ({ rss: 100 * MIB }),
    memoryLimit: () => null,
    regions: ["us", "eu", "asia"],
    fetch: fakeFetch,
    app: APP,
    facts: FACTS,
    readEnv: (name) => (name === "SHARED_NOTEBOOKS_ENABLED" ? "true" : undefined),
    copyId: "local",
    heldBack: () => false,
    ...over,
  };
}
const lane = (over: Partial<DeliveryLaneDeps> = {}) => runDeliveryLane({ deadlineMs: Date.now() + 15_000 }, deps(over));
const repoCalls = () => gh.calls.filter((c) => c.includes("/repos/"));

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  vi.stubEnv("LOOPS_SOURCE_REPO", "");
  __resetDeliveryCaches();
  control = new FakeFirestore();
  dbs = { us: new FakeFirestore(), eu: new FakeFirestore(), asia: new FakeFirestore() };
  stores = { controlDb: control, regionDb: (r) => dbs[r] };
  gh = {
    appPerms: ALL_READS,
    installs: new Map([
      [7, { login: "lumen-example", perms: ALL_READS, repos: [101] }],
      [8, { login: "lumen-europe", perms: ALL_READS, repos: [101] }],
      [9, { login: "hearth-example", perms: ALL_READS, repos: [201] }],
    ]),
    pulls: new Map([["acme/yougrow#118", openPull()]]),
    checkRuns: new Map([[HEAD, [{ status: "completed", conclusion: "success" }]]]),
    compare: () => ({ status: "ahead", ahead_by: 3, behind_by: 0 }),
    calls: [],
    delayMs: 0,
    inFlight: 0,
    maxInFlight: 0,
  };
  tenant(LUMEN_US, "us", ORG, app(7, [{ id: 101, fullPath: "acme/yougrow" }]));
  tenant(LUMEN_EU, "eu", ORG, app(8, [{ id: 101, fullPath: "acme/yougrow" }]));
  tenant(HEARTH, "asia", null, app(9, [{ id: 201, fullPath: "hearth/ovens" }]));
  org(ORG, [LUMEN_US, LUMEN_EU]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("when the lane runs", () => {
  it("runs only on every 5th tick at offset 4", () => {
    const tick = (n: number) => n * DELIVERY_LANE.TICK_MS + 1_000;
    expect([0, 1, 2, 3, 4, 5, 9, 14].filter((n) => isDeliveryTick(tick(n)))).toEqual([4, 9, 14]);
  });

  it("does nothing with the switch off, off its tick, or when the instance holds too much memory", async () => {
    await addTask();
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    expect((await lane()).skipped).toBe("switch");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    expect((await lane({ anyTick: false, now: () => new Date(3 * DELIVERY_LANE.TICK_MS) })).skipped).toBe("tick");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await lane({ memory: () => ({ rss: 700 * MIB }) })).skipped).toBe("memory");
    expect((await lane({ memory: () => ({ rss: 400 * MIB }), memoryLimit: () => 512 * MIB })).skipped).toBe("memory");
    expect(log).toHaveBeenCalledWith("[delivery] skipped: memory");
    expect(gh.calls).toEqual([]);
    expect(control.dump("delivery_copy")).toEqual([]);
  });
});

describe("a run", () => {
  it("reads a due open pull request through the brand's App, writes its line and this copy", async () => {
    const t = await addTask();
    gh.pulls.set("acme/yougrow#118", openPull("Shared notebooks", t.ref));
    const r = await lane();
    expect(r).toMatchObject({ regions: 3, tasks: 1, prs: 1, failedReads: 0, open: 1, regionsSkipped: [] });
    expect(gh.calls).toEqual([
      "GET /app",
      "GET /app/installations/7",
      "POST /app/installations/7/access_tokens",
      "GET /repos/acme/yougrow/pulls/118",
      "GET /repos/acme/yougrow/commits/" + HEAD + "/check-runs",
      "GET /repos/acme/yougrow/commits/" + HEAD + "/check-suites",
      "GET /repos/acme/yougrow/commits/" + HEAD + "/status",
    ]);
    expect(r.calls).toBe(gh.calls.length);
    expect(stored(t)).toMatchObject({
      deliveryNextAt: new Date(NOW.getTime() + 60_000).toISOString(),
      updatedAt: T_CREATE,
      delivery: { step: "in_review", prs: [{ key: "pr:github:acme/yougrow#118", state: "open", title: "Shared notebooks", stamped: true, checks: { on: "head", state: "passing" } }] },
    });
    // A first reading writes no row.
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(control.raw("delivery_copy", "local")).toMatchObject({ commit: COPY, repo: "acme/yougrow", appReads: { ok: true }, laneRanAt: NOW.toISOString() });
    // The installation's acceptance is noted on the brand's connection.
    expect(control.raw("tenants", LUMEN_US)).toMatchObject({ gitConnections: { github: { delivery: { accepted: true, at: NOW.toISOString() } } } });
  });

  it("reads open pull requests on a timer, merged ones only for unsettled checks or a new commit, and switch waits with no GitHub call", async () => {
    const t = await addTask({ typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }] });
    await lane();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "in_progress", conclusion: null }]);
    gh.calls = [];
    const later = new Date(NOW.getTime() + 10 * 60_000);
    await lane({ now: () => later });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", prs: [{ state: "merged", here: { state: "here", comparedWith: COPY } }] });
    expect(repoCalls().some((c) => c.includes("/compare/"))).toBe(true);
    const rows = dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery");
    expect(rows.map((x) => x.moment)).toEqual(["merged", "in_this_copy", "on_for_users"]);

    // Merge checks still running: read again, no pull request read and no compare with the same commit.
    gh.calls = [];
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const third = new Date(later.getTime() + 10 * 60_000);
    await lane({ now: () => third });
    expect(repoCalls().map((c) => c.split("/").slice(-1)[0])).toEqual(["check-runs", "check-suites", "status"]);
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toContain("checks");

    // Settled and here: the switch going off is read here, with no GitHub call.
    gh.calls = [];
    const fourth = new Date(third.getTime() + 30 * 60_000);
    await lane({ now: () => fourth, readEnv: () => "false" });
    expect(repoCalls()).toEqual([]);
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users" });
    // The copy counts a switch's new value on its second reading.
    const fifth = new Date(fourth.getTime() + 30 * 60_000);
    await lane({ now: () => fifth, readEnv: () => "false" });
    expect(repoCalls()).toEqual([]);
    expect(stored(t).delivery).toMatchObject({ step: "in_this_copy", switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "off" }] });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toContain("off_for_users");
  });

  it("asks this copy about switch names only from tasks whose pull request here the brand's own App has read, at most 50 an organisation a run", async () => {
    // Hearth Bakery links this copy's repo by name with switches, though its install doesn't list it: never asked.
    await addTask({
      organisationId: HEARTH_ORG,
      brandId: HEARTH,
      addedFrom: HEARTH,
      region: "asia",
      typedLinks: [PR(118, "acme/yougrow"), { kind: "switch", name: "OVEN_TIMERS_ENABLED" }],
    });
    // Lumen names 63 switches over 7 tasks: asked once their pull requests were read, 50 of them.
    for (let i = 0; i < 7; i += 1) {
      gh.pulls.set(`acme/yougrow#${400 + i}`, openPull());
      const names = Array.from({ length: 9 }, (_, k): TypedLink => ({ kind: "switch", name: `PART_${i}_${k}_ENABLED` }));
      await addTask({ typedLinks: [PR(400 + i), ...names] });
    }
    const switches = () => Object.keys((control.raw("delivery_copy", "local") as { switches: Record<string, unknown> }).switches);
    await lane();
    expect(switches()).toEqual([]);
    await lane({ now: () => new Date(NOW.getTime() + 10 * 60_000) });
    expect(switches()).toHaveLength(50);
    expect(switches().every((n) => n.startsWith("PART_"))).toBe(true);
  });

  it("keeps a switch name only while a line that follows it asks, so a finished line past its watch lets it go after 30 days", async () => {
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    // Done with nothing to measure: once On for users, the line is watched 30 days, then rests.
    const t = await addTask({ typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }], status: "done", closedAt: "2026-12-01T11:30:00.000Z" });
    const kept = () => Object.keys((control.raw("delivery_copy", "local") as { switches: Record<string, unknown> }).switches);
    await lane();
    // On for users is read every third run: the next read asks about the name.
    await lane({ now: () => new Date(NOW.getTime() + 30 * 60_000) });
    expect(kept()).toEqual(["SHARED_NOTEBOOKS_ENABLED"]);
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users" });
    // 40 days on, at its daily look: it no longer asks, so this copy lets the name go, and the line
    // reads it as this copy has it.
    await lane({ now: () => new Date(NOW.getTime() + 40 * 24 * 3_600_000) });
    expect(kept()).toEqual([]);
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "on" }] });
  });

  it("keeps switch readings in this copy only for names that tasks linking this copy's own repo ask about", async () => {
    gh.pulls.set("hearth/ovens#5", openPull("Oven timers"));
    await addTask({ typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }] });
    // Another brand's own product names its own switch: the line never reads it here, so the copy doesn't keep it.
    await addTask({ organisationId: HEARTH_ORG, brandId: HEARTH, addedFrom: HEARTH, region: "asia", typedLinks: [PR(5, "hearth/ovens"), { kind: "switch", name: "OVEN_TIMERS_ENABLED" }] });
    await lane();
    await lane({ now: () => new Date(NOW.getTime() + 10 * 60_000) });
    expect(Object.keys((control.raw("delivery_copy", "local") as { switches: Record<string, unknown> }).switches)).toEqual(["SHARED_NOTEBOOKS_ENABLED"]);
  });

  it("writes nothing for a switch first named during a rollout's first reading, and reads it once this copy counts the new commit", async () => {
    await addTask();
    await lane();
    const COPY2 = "d".repeat(40);
    gh.pulls.set("acme/yougrow#119", openPull("Team spaces"));
    const t = await addTask({ typedLinks: [PR(119), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }] });
    // The new build's first run: this copy still counts COPY, whose switches that build can't speak
    // for, so it reads nothing from GitHub for the task either.
    const later = new Date(NOW.getTime() + 10 * 60_000);
    gh.calls = [];
    await lane({ now: () => later, facts: { ...FACTS, commit: COPY2 } });
    expect(repoCalls()).not.toContain("GET /repos/acme/yougrow/pulls/119");
    const copy = control.raw("delivery_copy", "local") as { commit: string; switches: Record<string, unknown> };
    expect(copy.commit).toBe(COPY);
    expect(copy.switches).toEqual({});
    expect(stored(t).delivery ?? null).toBeNull();
    expect(stored(t).deliveryNextAt! <= later.toISOString()).toBe(true);
    // Its second run counts COPY2 and the switch with it, and the task is written.
    const third = new Date(later.getTime() + 10 * 60_000);
    await lane({ now: () => third, facts: { ...FACTS, commit: COPY2 } });
    expect(stored(t).delivery).toMatchObject({ step: "in_review", switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "on" }] });
  });

  it("reads a closed pull request's pull again, once a day on its own, so a reopen on GitHub shows", async () => {
    const t = await addTask();
    gh.pulls.set("acme/yougrow#118", { ...openPull(), state: "closed" });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: null, prs: [{ state: "closed" }] });
    const day = new Date(NOW.getTime() + 24 * 3_600_000);
    expect(stored(t).deliveryNextAt).toBe(day.toISOString());
    // Reopened on GitHub: the next read sees it, and the task is In review again.
    gh.pulls.set("acme/yougrow#118", openPull());
    gh.calls = [];
    await lane({ now: () => day });
    expect(repoCalls()).toContain("GET /repos/acme/yougrow/pulls/118");
    expect(stored(t).delivery).toMatchObject({ step: "in_review", prs: [{ state: "open" }] });
  });

  it("stops reading a closed pull request on its own day once the task is finished, its measure read or none, and Check now reads it", async () => {
    gh.pulls.set("acme/yougrow#118", { ...openPull(), state: "closed" });
    const t = await addTask({ status: "dropped", closedAt: "2026-12-01T11:30:00.000Z" });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: null, prs: [{ state: "closed" }] });
    // A day on, and a year on: the line only looks at access, with no GitHub call.
    gh.calls = [];
    for (const days of [1, 2, 365]) await lane({ now: () => new Date(NOW.getTime() + days * 24 * 3_600_000) });
    expect(repoCalls()).toEqual([]);
    expect(stored(t).deliveryNextAt).toBe(new Date(NOW.getTime() + 366 * 24 * 3_600_000).toISOString());
    // Reopened on GitHub: Check now reads it.
    gh.pulls.set("acme/yougrow#118", openPull());
    await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => new Date(NOW.getTime() + 366 * 24 * 3_600_000) }));
    expect(repoCalls()).toContain("GET /repos/acme/yougrow/pulls/118");
    expect(stored(t).delivery).toMatchObject({ step: "in_review", prs: [{ state: "open" }] });
  });

  it("reads a closed pull request beside a waiting one once a day, and whenever the task's step could move up past it", async () => {
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const tasks: WorkTask[] = [];
    for (let i = 0; i < 3; i += 1) {
      gh.pulls.set(`acme/yougrow#${200 + i}`, mergedPull());
      gh.pulls.set(`acme/yougrow#${300 + i}`, { ...openPull(), state: "closed" });
      tasks.push(await addTask({ typedLinks: [PR(200 + i), PR(300 + i), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }] }));
    }
    const off = () => "false";
    await lane({ readEnv: off });
    expect(stored(tasks[0]!).delivery).toMatchObject({ step: "in_this_copy" });
    // Waiting for the switch, every run: nothing changed on GitHub, so nothing is read there.
    gh.calls = [];
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
    await lane({ now: () => at(10), readEnv: off });
    await lane({ now: () => at(20), readEnv: off });
    expect(repoCalls()).toEqual([]);
    // A day on, each closed one is read once.
    await lane({ now: () => at(24 * 60 + 10), readEnv: off });
    expect(repoCalls().sort()).toEqual(["GET /repos/acme/yougrow/pulls/300", "GET /repos/acme/yougrow/pulls/301", "GET /repos/acme/yougrow/pulls/302"]);
    // The switch goes on, counted on its second reading: that run reads the closed ones, and the step moves up with its row.
    gh.calls = [];
    await lane({ now: () => at(24 * 60 + 20) });
    expect(repoCalls()).toEqual([]);
    await lane({ now: () => at(24 * 60 + 30) });
    expect(repoCalls().length).toBe(3);
    expect(stored(tasks[0]!).delivery).toMatchObject({ step: "on_for_users" });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery" && x.moment === "on_for_users").length).toBe(3);
  });

  it("makes no GitHub call on a line On for users past its 30 day watch until this copy counts a new commit, then compares it at the daily look", async () => {
    const t = await addTask();
    await lane();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    await lane({ now: () => new Date(NOW.getTime() + 10 * 60_000) });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users" });
    // 31 days on, the same commit: past its watch, the daily look makes no GitHub call.
    gh.calls = [];
    const later = new Date(NOW.getTime() + 31 * 24 * 3_600_000);
    await lane({ now: () => later });
    expect(repoCalls()).toEqual([]);
    expect(stored(t)).toMatchObject({ delivery: { step: "on_for_users" }, deliveryNextAt: new Date(later.getTime() + 24 * 3_600_000).toISOString() });
    // A rollback to a commit without the code while the lane was stopped for more than a day, so the
    // run back counts it at once: compared at the look, and the line leaves On for users.
    const COPY2 = "d".repeat(40);
    gh.compare = (_base, head) => (head === COPY2 ? { status: "diverged", ahead_by: 2, behind_by: 3 } : { status: "ahead", ahead_by: 3, behind_by: 0 });
    gh.calls = [];
    const look = new Date(later.getTime() + 24 * 3_600_000 + 10 * 60_000);
    await lane({ now: () => look, facts: { ...FACTS, commit: COPY2 } });
    expect(repoCalls().filter((c) => c.includes("/compare/"))).toEqual([`GET /repos/acme/yougrow/compare/${MERGE}...${COPY2}`]);
    expect(stored(t).delivery).toMatchObject({ step: "merged", prs: [{ here: { state: "left", comparedWith: COPY2 } }] });
  });

  it("reads what changed while the lane was stopped for days as a baseline: no rows and no moved check", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    // The switch is off for three days (the lane doesn't run); the pull request merges and rolls out meanwhile.
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    await lane({ now: () => back });
    expect(control.raw("delivery_copy", "local")).toMatchObject({ resumedAt: back.toISOString() });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
  });

  it("keeps the baseline through a first run back whose read GitHub didn't answer", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    // Back after three days, but GitHub answers the pull request read with a 502.
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    const badGateway = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      String(input).includes("/pulls/") ? json({ message: "Bad Gateway" }, 502) : fakeFetch(input, init)) as typeof fetch;
    await lane({ now: () => back, fetch: badGateway });
    expect(stored(t).delivery?.prs[0]?.read).toMatchObject({ ok: false, why: "error" });
    expect(stored(t).deliveryNextAt! > back.toISOString()).toBe(true);
    // The next run reads it: still a baseline, with no rows and no moved check.
    const next = new Date(back.getTime() + 61 * 60_000);
    await lane({ now: () => next });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
  });

  it("counts a commit that rolled out while the lane was stopped in the baseline, on the first run back and the next", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    // Only the commit that rolled out during the gap holds the merge.
    const COPY2 = "d".repeat(40);
    gh.compare = (_base, head) => (head === COPY2 ? { status: "ahead", ahead_by: 3, behind_by: 0 } : { status: "behind", ahead_by: 0, behind_by: 2 });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const rolled = { ...FACTS, commit: COPY2 };
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    await lane({ now: () => back, facts: rolled });
    expect(control.raw("delivery_copy", "local")).toMatchObject({ commit: COPY2, since: null, pending: null, resumedAt: back.toISOString() });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false, prs: [{ here: { state: "here", comparedWith: COPY2 } }] });
    await lane({ now: () => new Date(back.getTime() + 10 * 60_000), facts: rolled });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
  });

  it("counts a switch turned on or off while the lane was stopped in the baseline", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const links: TypedLink[] = [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }];
    const measure = { kind: "runs_better" as const, what: "crashes" as const, look: { days: 7 }, setBy: NINA, setAt: T_CREATE };
    const t = await addTask({ typedLinks: links, status: "done", closedAt: "2026-12-01T11:30:00.000Z", measure, check });
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const off = (name: string) => (name === "SHARED_NOTEBOOKS_ENABLED" ? "false" : undefined);
    await lane({ readEnv: off });
    expect(stored(t).delivery).toMatchObject({ step: "in_this_copy" });
    // Turned on during three days with the lane stopped: no row and no moved check, then or on the next run.
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    await lane({ now: () => back });
    await lane({ now: () => new Date(back.getTime() + 30 * 60_000) });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
    // Turned off during another three days with the lane stopped: no off_for_users row either.
    const again = new Date(back.getTime() + 4 * 24 * 3_600_000);
    await lane({ now: () => again, readEnv: off });
    await lane({ now: () => new Date(again.getTime() + 30 * 60_000), readEnv: off });
    expect(stored(t).delivery).toMatchObject({ step: "in_this_copy", switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "off" }] });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
  });

  it("reads a first run back whose copy write failed as a baseline, though the copy still holds the old resumedAt", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    await lane();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(control, "runTransaction").mockRejectedValueOnce(new Error("contention"));
    await lane({ now: () => back });
    expect(control.raw("delivery_copy", "local")).toMatchObject({ laneRanAt: NOW.toISOString(), resumedAt: NOW.toISOString() });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    // The next run records the copy as resumed, and its readings are a baseline too.
    await lane({ now: () => new Date(back.getTime() + 10 * 60_000) });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
  });

  /** A task On for users once its pull request is in the commit that rolls out while the lane is stopped: merged and read whole against COPY, which doesn't hold it. */
  async function mergedNotHere(): Promise<{ t: WorkTask; check: WorkTask["check"]; rolled: BuildFacts; back: Date }> {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    const COPY2 = "d".repeat(40);
    gh.compare = (_base, head) => (head === COPY2 ? { status: "ahead", ahead_by: 3, behind_by: 0 } : { status: "behind", ahead_by: 0, behind_by: 2 });
    await lane();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    await lane({ now: () => new Date(NOW.getTime() + 10 * 60_000) });
    expect(stored(t).delivery).toMatchObject({ step: "merged", prs: [{ here: { state: "not_yet", comparedWith: COPY } }] });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toEqual(["merged", "checks"]);
    // Three days with the lane stopped, and COPY2 rolls out meanwhile.
    return { t, check, rolled: { ...FACTS, commit: COPY2 }, back: new Date(NOW.getTime() + 3 * 24 * 3_600_000) };
  }

  it("reads a rollout made while the lane was stopped as a baseline when Check now reads this copy just before the first run back records it", async () => {
    const { t, check, rolled, back } = await mergedNotHere();
    // Check now reads this copy 5 seconds after the lane's first run back starts, before the run records it, and writes first.
    __resetDeliveryCaches();
    let checked = false;
    const overlapping = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (!checked && new URL(String(input)).pathname === "/app") {
        checked = true;
        await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => new Date(back.getTime() + 5_000), facts: rolled }));
      }
      return fakeFetch(input, init);
    }) as typeof fetch;
    await lane({ now: () => back, facts: rolled, fetch: overlapping });
    expect(checked).toBe(true);
    expect(control.raw("delivery_copy", "local")).toMatchObject({ commit: rolled.commit, resumedAt: back.toISOString() });
    await lane({ now: () => new Date(back.getTime() + 10 * 60_000), facts: rolled });
    await lane({ now: () => new Date(back.getTime() + 20 * 60_000), facts: rolled });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false, prs: [{ here: { state: "here", comparedWith: rolled.commit } }] });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toEqual(["merged", "checks"]);
    expect(stored(t).check).toEqual(check);
  });

  it("never moves from what Check now read on another build just before the first run back recorded this copy", async () => {
    const t = await addTask({ typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }] });
    // Only the new build's commit holds the merge.
    const OLD = "f".repeat(40);
    const NEW = "d".repeat(40);
    gh.compare = (_base, head) => (head === NEW ? { status: "ahead", ahead_by: 3, behind_by: 0 } : { status: "behind", ahead_by: 0, behind_by: 2 });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    // Three days on, mid rollout: the lane's first run back starts on an instance still on OLD, and
    // Check now, two seconds later on one already on NEW, reads this copy before the run records it.
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    const now = await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => new Date(back.getTime() + 2_000), facts: { ...FACTS, commit: NEW } }));
    expect(now.recorded).toMatchObject({ ok: true });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    // The run records OLD as it comes back, and the runs after read the line against it until NEW counts.
    const runs = (from: number, to: number, commit: string) => {
      const out: Array<() => Promise<unknown>> = [];
      for (let k = from; k <= to; k += 1) out.push(() => lane({ now: () => new Date(back.getTime() + k * 10 * 60_000), facts: { ...FACTS, commit } }));
      return out;
    };
    for (const r of [...runs(0, 6, OLD), ...runs(7, 12, NEW)]) await r();
    expect(control.raw("delivery_copy", "local")).toMatchObject({ commit: NEW, resumedAt: back.toISOString() });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", prs: [{ here: { state: "here", comparedWith: NEW } }] });
    // The code never left: the line moves from OLD's baseline once NEW counts, as with no Check now.
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toEqual(["in_this_copy", "on_for_users"]);
  });

  it("reads a rollout made while the lane was stopped as a baseline after a first run back whose copy write went through but answered with an error", async () => {
    const { t, check, rolled, back } = await mergedNotHere();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = control.runTransaction.bind(control);
    vi.spyOn(control, "runTransaction").mockImplementationOnce((async (fn: Parameters<typeof real>[0]) => {
      await real(fn);
      throw new Error("deadline exceeded");
    }) as typeof real);
    await lane({ now: () => back, facts: rolled });
    expect(control.raw("delivery_copy", "local")).toMatchObject({ commit: rolled.commit, resumedAt: back.toISOString() });
    await lane({ now: () => new Date(back.getTime() + 10 * 60_000), facts: rolled });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false, prs: [{ here: { state: "here", comparedWith: rolled.commit } }] });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toEqual(["merged", "checks"]);
    expect(stored(t).check).toEqual(check);
  });

  it("reads this copy as its own record left it when the copy write went through but answered with an error", async () => {
    const t = await addTask();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", prs: [{ here: { state: "here", comparedWith: COPY } }] });
    // COPY2 rolls out: the first run sees it once, and the second counts it, though its copy write answers with an error.
    // On for users is read every third run, so each of these reads the task.
    const rolled = { ...FACTS, commit: "d".repeat(40) };
    await lane({ now: () => new Date(NOW.getTime() + 30 * 60_000), facts: rolled });
    expect(stored(t).delivery).toMatchObject({ prs: [{ here: { comparedWith: COPY } }] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = control.runTransaction.bind(control);
    vi.spyOn(control, "runTransaction").mockImplementationOnce((async (fn: Parameters<typeof real>[0]) => {
      await real(fn);
      throw new Error("deadline exceeded");
    }) as typeof real);
    await lane({ now: () => new Date(NOW.getTime() + 60 * 60_000), facts: rolled });
    expect(control.raw("delivery_copy", "local")).toMatchObject({ commit: rolled.commit });
    // The run reads the document again, so it compares the commit the copy now counts, never the one before.
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", prs: [{ here: { state: "here", comparedWith: rolled.commit } }] });
  });

  it("writes nothing from reads whose line another write moved since, so one move writes one row", async () => {
    const t = await addTask();
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    // A run reads #118 open; it merges; Check now reads it merged and writes first; then the run's write lands.
    __resetDeliveryCaches();
    const later = new Date(NOW.getTime() + 10 * 60_000);
    let raced = false;
    const racing = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const res = await fakeFetch(input, init);
      if (!raced && new URL(String(input)).pathname === "/repos/acme/yougrow/pulls/118") {
        raced = true;
        gh.pulls.set("acme/yougrow#118", mergedPull());
        gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
        await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => new Date(later.getTime() + 2 * 60_000) }));
      }
      return res;
    }) as typeof fetch;
    await lane({ now: () => later, fetch: racing });
    expect(raced).toBe(true);
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", prs: [{ state: "merged" }] });
    await lane({ now: () => new Date(later.getTime() + 20 * 60_000) });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toEqual(["merged", "checks", "in_this_copy", "on_for_users"]);
  });

  it("reads no task when it can neither record this copy nor read it, so a rollout's build is never read ahead of the count", async () => {
    const COPY2 = "d".repeat(40);
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    gh.compare = (_base, head) => ({ status: head === COPY2 ? "ahead" : "diverged", ahead_by: 1, behind_by: head === COPY2 ? 0 : 1 });
    const t = await addTask();
    await lane();
    const at = (k: number) => new Date(NOW.getTime() + k * 10 * 60_000);
    gh.pulls.set("acme/yougrow#118", mergedPull());
    await lane({ now: () => at(1) });
    expect(stored(t).delivery).toMatchObject({ step: "merged", prs: [{ here: { state: "not_yet", comparedWith: COPY } }] });
    // COPY2 rolls out with 118 in it. Its first run, and Check now on it, can't read this copy's
    // document or record it (an id the store refuses fails both, as an outage would): nothing is read or written.
    const rolled = { ...FACTS, commit: COPY2 };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    gh.calls = [];
    const now = await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => at(2), facts: rolled, copyId: "Not a backend id" }));
    expect(now.recorded).toBeNull();
    await lane({ now: () => at(2), facts: rolled, copyId: "Not a backend id" });
    expect(repoCalls()).toEqual([]);
    expect(stored(t).delivery).toMatchObject({ step: "merged", prs: [{ here: { state: "not_yet", comparedWith: COPY } }] });
    // The next runs count COPY2 on its second reading: the code comes into this copy once, and never leaves.
    await lane({ now: () => at(3), facts: rolled });
    await lane({ now: () => at(4), facts: rolled });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", prs: [{ here: { state: "here", comparedWith: COPY2 } }] });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery").map((x) => x.moment)).toEqual(["merged", "checks", "in_this_copy", "on_for_users"]);
  });

  it("reads nothing when it can neither read nor record the copy, nor Check now when it can't read it, and the first run back reads a baseline", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    await lane();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    // Back after three days, with the copy's document read failing and its write failing too (an
    // id the store refuses fails both, as an outage would).
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = "Not a backend id";
    const before = stored(t).delivery;
    gh.calls = [];
    const r = await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => back, copyId: failing }));
    expect(r.recorded).toBeNull();
    await lane({ now: () => new Date(back.getTime() + 5 * 60_000), copyId: failing });
    expect(repoCalls()).toEqual([]);
    expect(stored(t).delivery).toEqual(before);
    expect(control.raw("delivery_copy", "local")).toMatchObject({ laneRanAt: NOW.toISOString() });
    // The lane's first run back it records, and the next, keep it a baseline.
    await lane({ now: () => new Date(back.getTime() + 15 * 60_000) });
    await lane({ now: () => new Date(back.getTime() + 25 * 60_000) });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
  });

  it("starts afresh as the lane's first run back when this copy's document was lost", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    await lane();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    // Back after three days on a backend whose document isn't there (another id, deleted or unreadable).
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    await lane({ now: () => back, copyId: "acme-next" });
    expect(control.raw("delivery_copy", "acme-next")).toMatchObject({ resumedAt: back.toISOString() });
    await lane({ now: () => new Date(back.getTime() + 10 * 60_000), copyId: "acme-next" });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
  });

  it("marks old tasks that link a pull request in the seed pass, and reads them in the same run", async () => {
    const old = await addTask({}, false);
    const noPr = await addTask({ typedLinks: [] }, false);
    expect(stored(old).deliveryNextAt).toBeUndefined();
    expect(needsSeed({ typedLinks: [PR()], delivery: undefined, deliveryNextAt: undefined })).toBe(true);
    expect(needsSeed({ typedLinks: [PR()], delivery: null, deliveryNextAt: null })).toBe(true);
    expect(needsSeed({ typedLinks: [PR()], delivery: null, deliveryNextAt: NOW.toISOString() })).toBe(false);
    expect(needsSeed({ typedLinks: [], delivery: undefined, deliveryNextAt: undefined })).toBe(false);
    const r = await lane();
    expect(r.seeded).toBe(1);
    expect(stored(old).delivery).toMatchObject({ step: "in_review" });
    expect(stored(noPr).deliveryNextAt).toBeUndefined();
    expect(control.raw("delivery_copy", "local")).toMatchObject({ seed: { us: { doneAt: NOW.toISOString() } } });
  });

  it("keeps a long title with an emoji in it, cut as the store counts it", async () => {
    const t = await addTask();
    const title = `${"x".repeat(160)} \u{1F680} ${"y".repeat(80)}`;
    gh.pulls.set("acme/yougrow#118", openPull(title, t.ref));
    const r = await lane();
    expect(r.tasks).toBe(1);
    const kept = stored(t).delivery?.prs[0]?.title ?? "";
    expect(kept.length).toBeLessThanOrEqual(200);
    expect(kept.startsWith(`${"x".repeat(160)} \u{1F680} y`)).toBe(true);
    // Written once: the next run reads it as unchanged, never again from scratch.
    expect(stored(t).delivery?.prs[0]?.etag.pr).toBe('W/"118"');
  });

  it("puts off a task whose line the store refuses by a day, not a minute", async () => {
    const t = await addTask();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(dbs.us, "runTransaction").mockRejectedValue(new TenantValidationError("bad_work:delivery:prs.0.title"));
    const r = await lane();
    expect(r.tasks).toBe(0);
    expect(stored(t).deliveryNextAt).toBe(new Date(NOW.getTime() + 24 * 3_600_000).toISOString());
    expect(warn.mock.calls.some(([l]) => String(l).startsWith("[delivery] task not written: bad_work:delivery"))).toBe(true);
  });

  it("finds a pull request linked while the switch was off for under an hour, and one linked during a rollout within a day", async () => {
    await addTask();
    await lane();
    expect(control.raw("delivery_copy", "local")).toMatchObject({ seed: { us: { doneAt: NOW.toISOString() } } });
    // Off for 45 minutes: a pull request linked meanwhile sets no due time.
    const offWhile = await addTask({}, false);
    const back = new Date(NOW.getTime() + 45 * 60_000);
    const r = await lane({ now: () => back });
    expect(r.seeded).toBe(1);
    expect(stored(offWhile).delivery).toMatchObject({ step: "in_review" });

    // The lane runs on, but an instance that still has the switch off links one: the daily pass finds it.
    const rollout = await addTask({}, false);
    const soon = new Date(back.getTime() + 10 * 60_000);
    expect((await lane({ now: () => soon })).seeded).toBe(0);
    expect(stored(rollout).deliveryNextAt).toBeUndefined();
    const nextDay = new Date(back.getTime() + 25 * 3_600_000);
    // Runs every 10 minutes in between, so the lane never stopped.
    control.seed("delivery_copy", "local", { ...control.raw("delivery_copy", "local")!, laneRanAt: new Date(nextDay.getTime() - 10 * 60_000).toISOString() });
    expect((await lane({ now: () => nextDay })).seeded).toBe(1);
    expect(stored(rollout).delivery).toMatchObject({ step: "in_review" });
  });

  it("puts off a stored task that doesn't parse by a day, so 300 of them never block the region", async () => {
    const bad: string[] = [];
    for (let i = 0; i < 300; i += 1) {
      const id = taskId();
      bad.push(id);
      dbs.us.seed(WORK_TASKS, id, { organisationId: ORG, title: 42, deliveryNextAt: "2026-11-01T00:00:00.000Z" });
    }
    const good = await addTask();
    const first = await lane();
    expect(first.tasks).toBe(0);
    expect(dbs.us.raw(WORK_TASKS, bad[0]!)).toMatchObject({ deliveryNextAt: new Date(NOW.getTime() + 24 * 3_600_000).toISOString() });
    const second = await lane();
    expect(second.tasks).toBe(1);
    expect(stored(good).delivery).toMatchObject({ step: "in_review" });
  });

  it("passes over a region that fails and says so", async () => {
    const t = await addTask();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = {
      collection: () => {
        throw new Error("eu is down");
      },
    } as unknown as FakeFirestore;
    const broken = { ...stores, regionDb: (r: Region) => (r === "eu" ? down : dbs[r]) };
    const r = await lane(broken);
    expect(r.regionsSkipped).toEqual(["eu"]);
    expect(r.regions).toBe(2);
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    expect(warn.mock.calls.some(([l]) => String(l).startsWith("[delivery] region eu skipped"))).toBe(true);
  });
});

describe("fair shares", () => {
  it("reads at most 10 pull requests for one organisation a run, and the rest wait just after the run, ahead of those just read", async () => {
    const tasks = [];
    for (let i = 0; i < 12; i += 1) {
      gh.pulls.set(`acme/yougrow#${200 + i}`, openPull());
      tasks.push(await addTask({ typedLinks: [PR(200 + i)] }));
    }
    const r = await lane();
    expect(r.prs).toBe(10);
    expect(r.deferred).toBe(2);
    const waiting = tasks.filter((t) => !stored(t).delivery);
    expect(waiting).toHaveLength(2);
    // Behind every task that was due before the run, and ahead of the tasks just read (due a minute
    // from now), each in its place in the due order (the 11th and 12th).
    expect(waiting.map((t) => stored(t).deliveryNextAt)).toEqual([NOW.getTime() + 11, NOW.getTime() + 12].map((ms) => new Date(ms).toISOString()));
    for (const t of tasks.filter((x) => stored(x).delivery)) expect(stored(t).deliveryNextAt).toBe(new Date(NOW.getTime() + 60_000).toISOString());
  });

  it("keeps the due time of tasks the run's 60 reads left, so the next run reads them first", async () => {
    const due = T_CREATE;
    for (let i = 0; i < 7; i += 1) {
      const id = `ten_deli${i}`;
      const orgId = `org_ten_deli${i}`;
      gh.installs.set(600 + i, { login: `deli-${i}`, perms: ALL_READS, repos: [700 + i] });
      tenant(id, "us", orgId, app(600 + i, [{ id: 700 + i, fullPath: `deli${i}/menu` }]));
      org(orgId, [id]);
      for (let k = 0; k < 10; k += 1) {
        gh.pulls.set(`deli${i}/menu#${k + 1}`, openPull());
        await addTask({ organisationId: orgId, brandId: id, addedFrom: id, typedLinks: [PR(k + 1, `deli${i}/menu`)] });
      }
    }
    const r = await lane();
    expect(r).toMatchObject({ prs: 60, deferred: 10 });
    const waiting = dbs.us.dump(WORK_TASKS).filter((x) => !x.delivery);
    expect(waiting).toHaveLength(10);
    for (const t of waiting) expect(t.deliveryNextAt).toBe(due);
  });

  it("reads a task another region's tasks left for later on the next run, whatever its region", async () => {
    // Lumen's brands share one installation: 10 open pull requests in the US every run, and one in the EU.
    tenant(LUMEN_EU, "eu", ORG, app(7, [{ id: 101, fullPath: "acme/yougrow" }]));
    for (let i = 0; i < 10; i += 1) {
      gh.pulls.set(`acme/yougrow#${300 + i}`, openPull());
      await addTask({ typedLinks: [PR(300 + i)] });
    }
    gh.pulls.set("acme/yougrow#400", openPull());
    const eu = await addTask({ brandId: LUMEN_EU, addedFrom: LUMEN_EU, region: "eu", typedLinks: [PR(400)] });
    for (let k = 0; k < 2; k += 1) {
      const r = await lane({ now: () => new Date(NOW.getTime() + k * 10 * 60_000) });
      expect(r).toMatchObject({ prs: 10, deferred: 1 });
    }
    expect(stored(eu).delivery).toMatchObject({ step: "in_review" });
  });

  it("reads every open pull request of an organisation with 11 of them within two runs, and none waits for ever", async () => {
    const tasks: WorkTask[] = [];
    for (let i = 0; i < 11; i += 1) {
      gh.pulls.set(`acme/yougrow#${300 + i}`, openPull());
      tasks.push(await addTask({ typedLinks: [PR(300 + i)] }));
    }
    const readIn = (from: number) => {
      const counts = new Map<string, number>();
      for (const c of gh.calls.slice(from)) {
        const m = /\/pulls\/(\d+)$/.exec(c);
        if (m) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
      }
      return counts;
    };
    // An hour of runs, 10 minutes apart: 10 read each run, and no pull request misses two runs in a row.
    const runs: Array<Set<string>> = [];
    for (let k = 0; k < 7; k += 1) {
      const from = gh.calls.length;
      const r = await lane({ now: () => new Date(NOW.getTime() + k * 10 * 60_000) });
      expect(r).toMatchObject({ prs: 10, deferred: 1 });
      runs.push(new Set(readIn(from).keys()));
    }
    for (let k = 1; k < runs.length; k += 1) expect(new Set([...runs[k - 1]!, ...runs[k]!]).size).toBe(11);
  });

  it("reads a closed pull request that held its task's step at the next run, ahead of the tasks its organisation's share left", async () => {
    // 118 merged and not in COPY, 117 closed beside it; 25 open pull requests of the same organisation every run.
    const COPY2 = "d".repeat(40);
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.pulls.set("acme/yougrow#117", { ...openPull(), state: "closed" });
    gh.compare = (_base, head) => ({ status: head === COPY2 ? "ahead" : "diverged", ahead_by: 1, behind_by: head === COPY2 ? 0 : 1 });
    const t = await addTask({ typedLinks: [PR(118), PR(117)] });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "merged" });
    for (let i = 0; i < 25; i += 1) {
      gh.pulls.set(`acme/yougrow#${300 + i}`, openPull());
      await addTask({ typedLinks: [PR(300 + i)] });
    }
    // COPY2 rolls out, with 118 in it. Runs until the one whose compare places 118 here, holding the
    // step at Merged as 117 wasn't read in it.
    const rolled = { ...FACTS, commit: COPY2 };
    const at = (k: number) => new Date(NOW.getTime() + k * 10 * 60_000);
    let k = 1;
    for (; k < 12; k += 1) {
      await lane({ now: () => at(k), facts: rolled });
      if (stored(t).delivery?.prs.find((p) => p.key.endsWith("#118"))?.here?.comparedWith === COPY2) break;
    }
    expect(stored(t).delivery).toMatchObject({ step: "merged" });
    // The next run reads 117 first, though the organisation's share left 16 tasks just after that run.
    const from = gh.calls.length;
    await lane({ now: () => at(k + 1), facts: rolled });
    expect(gh.calls.slice(from)).toContain("GET /repos/acme/yougrow/pulls/117");
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users" });
  });

  /** The pull request numbers each of `count` runs, 10 minutes apart, read from GitHub. */
  async function pullsReadIn(count: number): Promise<Array<Set<number>>> {
    const runs: Array<Set<number>> = [];
    for (let k = 0; k < count; k += 1) {
      const from = gh.calls.length;
      await lane({ now: () => new Date(NOW.getTime() + k * 10 * 60_000) });
      runs.push(new Set(gh.calls.slice(from).flatMap((c) => {
        const m = /\/pulls\/(\d+)$/.exec(c);
        return m ? [Number(m[1])] : [];
      })));
    }
    return runs;
  }

  it("reads every task of an organisation with 25 due every run within three runs, the longest waiting first", async () => {
    const numbers: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      gh.pulls.set(`acme/yougrow#${300 + i}`, openPull());
      await addTask({ typedLinks: [PR(300 + i)] });
      numbers.push(300 + i);
    }
    const runs = await pullsReadIn(8);
    for (const r of runs) expect(r.size).toBe(10);
    for (let k = 2; k < runs.length; k += 1) {
      const seen = new Set([...runs[k - 2]!, ...runs[k - 1]!, ...runs[k]!]);
      expect(numbers.filter((n) => !seen.has(n)), `runs ${k - 1} to ${k + 1}`).toEqual([]);
    }
  });

  it("reads each of three tasks with 6 open pull requests in turn, none left for ever", async () => {
    const tasks: number[][] = [];
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const nums = Array.from({ length: 6 }, (_, k) => 500 + i * 10 + k);
      for (const n of nums) gh.pulls.set(`acme/yougrow#${n}`, openPull());
      ids.push((await addTask({ typedLinks: nums.map((n) => PR(n)) })).id);
      tasks.push(nums);
    }
    const runs = await pullsReadIn(6);
    const order = runs.map((r) => tasks.findIndex((nums) => nums.every((n) => r.has(n))));
    // Due at the same time, so taken in id order, then each in turn.
    const byId = [0, 1, 2].sort((a, b) => (ids[a]! < ids[b]! ? -1 : 1));
    expect(order).toEqual([...byId, ...byId]);
  });

  it("reads another organisation's task after a run for each 300 of a busy organisation's due before it, never leaving it", async () => {
    // Lumen has 400 open pull requests due in the US, every one due before the deli's one there. The
    // region's due list is 300 a run, oldest first, so the deli waits a run: the gap ADR-0038 accepts.
    for (let i = 0; i < 400; i += 1) {
      gh.pulls.set(`acme/yougrow#${1000 + i}`, openPull());
      await addTask({ typedLinks: [PR(1000 + i)] });
    }
    gh.installs.set(610, { login: "deli-example", perms: ALL_READS, repos: [710] });
    tenant("ten_deli", "us", "org_ten_deli", app(610, [{ id: 710, fullPath: "deli/menu" }]));
    org("org_ten_deli", ["ten_deli"]);
    gh.pulls.set("deli/menu#1", openPull());
    const deli = await addTask({ organisationId: "org_ten_deli", brandId: "ten_deli", addedFrom: "ten_deli", typedLinks: [PR(1, "deli/menu")] });
    await deferWorkDeliveries("us", [deli.id], "2026-12-01T11:30:00.000Z", stores);
    await lane();
    expect(stored(deli).delivery).toBeUndefined();
    await lane({ now: () => new Date(NOW.getTime() + 10 * 60_000) });
    expect(stored(deli).delivery).toMatchObject({ step: "in_review" });
  });

  it("counts 60 a run, 10 per organisation, and failed reads apart", () => {
    const s = new Shares();
    for (let i = 0; i < 6; i += 1) expect(s.take(`org_${i}`, 10, false)).toBe(true);
    expect(s.take("org_7", 1, false)).toBe(false);
    expect(s.take("org_7", 0, true)).toBe(true);
    const f = new Shares(60, 10, 2);
    expect([f.take("a", 0, true), f.take("a", 0, true), f.take("a", 0, true)]).toEqual([true, true, false]);
    expect(f.take("a", 0, false)).toBe(true);
  });

  it("never lets 7 organisations whose installations haven't accepted starve an 8th that has, with one GitHub call per installation", async () => {
    for (let i = 0; i < 7; i += 1) {
      const id = `ten_shop${i}`;
      const orgId = `org_ten_shop${i}`;
      gh.installs.set(100 + i, { login: `shop-${i}`, perms: { metadata: "read", contents: "read" }, repos: [300 + i] });
      tenant(id, "us", orgId, app(100 + i, [{ id: 300 + i, fullPath: `shop${i}/store` }]));
      org(orgId, [id]);
      for (let k = 0; k < 10; k += 1) await addTask({ organisationId: orgId, brandId: id, addedFrom: id, typedLinks: [PR(k + 1, `shop${i}/store`)] });
    }
    const t = await addTask();
    const r = await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    expect(r.failedReads).toBe(70);
    for (let i = 0; i < 7; i += 1) expect(gh.calls.filter((c) => c.startsWith(`GET /app/installations/${100 + i}`))).toHaveLength(1);
    expect(gh.calls.filter((c) => c.includes("/access_tokens"))).toEqual(["POST /app/installations/7/access_tokens"]);
    // Each waits a day, saying why, with the account for owners; the connection notes it once.
    const shopTask = dbs.us.dump(WORK_TASKS).find((x) => x.organisationId === "org_ten_shop0") as unknown as WorkTask;
    expect(shopTask.delivery?.prs[0]?.read).toMatchObject({ ok: false, why: "permission", account: "shop-0" });
    expect(control.raw("tenants", "ten_shop0")).toMatchObject({ gitConnections: { github: { delivery: { accepted: false } } } });
  });

  it("keeps what a read cut short by the run's deadline saw, records no error, and reads it next run", async () => {
    const t = await addTask();
    gh.pulls.set("acme/yougrow#118", openPull("Shared notebooks", t.ref));
    // The pull request answers; its checks don't, and the run's 15 seconds end first.
    const hangChecks = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (String(input).includes("/check-runs")) {
        gh.calls.push(`GET ${new URL(String(input)).pathname}`);
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" }))));
      }
      return fakeFetch(input, init);
    }) as typeof fetch;
    const r = await runDeliveryLane({ deadlineMs: Date.now() + 3_000 }, deps({ fetch: hangChecks }));
    expect(r).toMatchObject({ tasks: 1, failedReads: 0 });
    expect(stored(t).delivery?.prs[0]).toMatchObject({ state: "open", title: "Shared notebooks", read: { ok: true }, checks: null });
    expect(stored(t).deliveryNextAt).toBe(new Date(NOW.getTime() + 60_000).toISOString());
  });

  it("reads at most 4 installations at once, one call at a time within each", async () => {
    for (let i = 0; i < 6; i += 1) {
      const id = `ten_cafe${i}`;
      const orgId = `org_ten_cafe${i}`;
      gh.installs.set(400 + i, { login: `cafe-${i}`, perms: ALL_READS, repos: [500 + i] });
      gh.pulls.set(`cafe${i}/menu#1`, openPull());
      tenant(id, "us", orgId, app(400 + i, [{ id: 500 + i, fullPath: `cafe${i}/menu` }]));
      org(orgId, [id]);
      await addTask({ organisationId: orgId, brandId: id, addedFrom: id, typedLinks: [PR(1, `cafe${i}/menu`)] });
    }
    gh.delayMs = 3;
    const r = await lane();
    expect(r.tasks).toBe(6);
    expect(gh.maxInFlight).toBeLessThanOrEqual(4);
    expect(gh.maxInFlight).toBeGreaterThan(1);
  });
});

describe("which connection reads a task", () => {
  it("reads a brand on its own through its own connection, and never another brand's organisation with it", async () => {
    gh.pulls.set("hearth/ovens#5", openPull("Oven timers"));
    const own = await addTask({ organisationId: HEARTH_ORG, brandId: HEARTH, addedFrom: HEARTH, region: "asia", typedLinks: [PR(5, "hearth/ovens")] });
    const other = await addTask({ organisationId: "org_ten_other", brandId: HEARTH, addedFrom: HEARTH, region: "asia", typedLinks: [PR(5, "hearth/ovens")] });
    await lane();
    expect(stored(own).delivery).toMatchObject({ step: "in_review", prs: [{ title: "Oven timers" }] });
    expect(stored(other).delivery).toMatchObject({ prs: [{ title: null, read: { ok: false, why: "no_app" } }] });
    expect(gh.calls.filter((c) => c.includes("/access_tokens"))).toEqual(["POST /app/installations/9/access_tokens"]);
  });

  it("tries the brand a whole business task was added from first", async () => {
    const t = await addTask({ brandId: null, addedFrom: LUMEN_EU, region: "eu" });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    expect(gh.calls.filter((c) => c.includes("/access_tokens"))).toEqual(["POST /app/installations/8/access_tokens"]);
  });

  it("never reads one through a stopped brand's connection, and tries the organisation's others", async () => {
    const stop = (id: string) => setStopped(control, id, true);
    stop(LUMEN_EU);
    const t = await addTask({ brandId: null, addedFrom: LUMEN_EU, region: "eu" });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    expect(gh.calls.filter((c) => c.includes("/access_tokens"))).toEqual(["POST /app/installations/7/access_tokens"]);
    // With nobody left to read it through, it isn't read.
    stop(LUMEN_US);
    gh.calls = [];
    const later = await addTask({ brandId: null, addedFrom: LUMEN_EU, region: "eu" });
    await lane();
    expect(stored(later).delivery?.prs[0]?.read).toMatchObject({ ok: false, why: "no_app" });
    expect(repoCalls()).toEqual([]);
  });

  it("says why a repository can't be read: not on the App's list, a classic connection, or none", async () => {
    const offList = await addTask({ typedLinks: [PR(3, "acme/website")] });
    tenant("ten_classic", "us", "org_ten_classic", { kind: "oauth", repos: [] });
    org("org_ten_classic", ["ten_classic"]);
    const classic = await addTask({ organisationId: "org_ten_classic", brandId: "ten_classic", addedFrom: "ten_classic" });
    const gitlab = await addTask({ typedLinks: [{ kind: "pull_request", provider: "gitlab", repo: "acme/yougrow", number: 4 }] });
    await lane();
    expect(stored(offList).delivery?.prs[0]?.read).toMatchObject({ why: "not_installed" });
    expect(stored(classic).delivery?.prs[0]?.read).toMatchObject({ why: "classic" });
    expect(stored(gitlab).delivery?.prs[0]?.read).toMatchObject({ why: "gitlab" });
    expect(repoCalls()).toEqual([]);
  });

  it("clears a finished pull request's title 30 days after the brand disconnects, with no GitHub call, then stops", async () => {
    gh.pulls.set("hearth/ovens#5", { ...mergedPull(), title: "Oven timers" });
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const t = await addTask({ organisationId: HEARTH_ORG, brandId: HEARTH, addedFrom: HEARTH, region: "asia", typedLinks: [PR(5, "hearth/ovens")] });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "merged", prs: [{ title: "Oven timers", checks: { settledAt: NOW.toISOString() } }] });
    // Nothing more to read on GitHub: access is looked at once a day while the title is kept.
    const day = 24 * 3_600_000;
    expect(stored(t).deliveryNextAt).toBe(new Date(NOW.getTime() + day).toISOString());
    gh.calls = [];
    await lane({ now: () => new Date(NOW.getTime() + day) });
    expect(repoCalls()).toEqual([]);
    expect(stored(t).delivery?.prs[0]).toMatchObject({ title: "Oven timers", read: { ok: true } });

    // The brand disconnects GitHub: seen the next day, cleared 30 days on.
    tenant(HEARTH, "asia", null, null);
    await lane({ now: () => new Date(NOW.getTime() + 2 * day) });
    expect(stored(t).delivery?.prs[0]).toMatchObject({ title: "Oven timers", read: { ok: false, why: "no_app" } });
    await lane({ now: () => new Date(NOW.getTime() + 32 * day) });
    expect(stored(t).delivery?.prs[0]).toMatchObject({ state: "merged", title: null, stamped: null });
    expect(stored(t).deliveryNextAt).toBeNull();
    expect(repoCalls()).toEqual([]);
  });

  it("clears a finished pull request's title at once when its brand leaves the organisation", async () => {
    gh.pulls.set("hearth/ovens#5", { ...mergedPull(), title: "Oven timers" });
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const t = await addTask({ organisationId: HEARTH_ORG, brandId: HEARTH, addedFrom: HEARTH, region: "asia", typedLinks: [PR(5, "hearth/ovens")] });
    await lane();
    expect(stored(t).delivery?.prs[0]?.title).toBe("Oven timers");
    // Hearth Bakery joins another organisation: its Work is kept there now.
    tenant(HEARTH, "asia", "org_bakeries", app(9, [{ id: 201, fullPath: "hearth/ovens" }]));
    org("org_bakeries", [HEARTH]);
    await lane({ now: () => new Date(NOW.getTime() + 24 * 3_600_000) });
    expect(stored(t).delivery?.prs[0]).toMatchObject({ state: "merged", title: null, stamped: null });
    expect(stored(t).deliveryNextAt).toBeNull();
  });

  it("reads no switch for a link to this copy's repo that the brand's own App can't read", async () => {
    // Hearth Bakery links this copy's repo by name, with a switch, though its install doesn't list it.
    const t = await addTask({
      organisationId: HEARTH_ORG,
      brandId: HEARTH,
      addedFrom: HEARTH,
      region: "asia",
      typedLinks: [PR(118, "acme/yougrow"), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
    });
    await lane();
    expect(stored(t).delivery).toMatchObject({ switches: [], prs: [{ state: null, read: { ok: false, why: "not_installed" } }] });
    expect(repoCalls()).toEqual([]);
  });

  it("passes over a suspended brand's task for a day, with no GitHub call", async () => {
    tenant(HEARTH, "asia", null, app(9, [{ id: 201, fullPath: "hearth/ovens" }]), { status: "suspended" });
    const t = await addTask({ organisationId: HEARTH_ORG, brandId: HEARTH, addedFrom: HEARTH, region: "asia", typedLinks: [PR(5, "hearth/ovens")] });
    await lane();
    expect(stored(t).delivery).toBeUndefined();
    expect(stored(t).deliveryNextAt).toBe(new Date(NOW.getTime() + 24 * 3_600_000).toISOString());
    expect(gh.calls.filter((c) => c.startsWith("GET /app/installations/9"))).toEqual([]);
  });

  it("notes acceptance only when it changes, and never when the App itself doesn't ask for the reads", async () => {
    gh.installs.set(7, { login: "lumen-example", perms: { metadata: "read" }, repos: [101] });
    await addTask();
    await lane();
    expect(control.raw("tenants", LUMEN_US)).toMatchObject({ gitConnections: { github: { delivery: { accepted: false } } } });
    const writes = control.writeCountFor("tenants", LUMEN_US);
    __resetDeliveryCaches();
    await lane({ now: () => new Date(NOW.getTime() + 25 * 3_600_000) });
    expect(control.writeCountFor("tenants", LUMEN_US)).toBe(writes);

    // An App that doesn't ask for the reads: no installation call and no note.
    tenant(LUMEN_US, "us", ORG, app(7, [{ id: 101, fullPath: "acme/yougrow" }]));
    gh.appPerms = { metadata: "read", contents: "read" };
    gh.calls = [];
    __resetDeliveryCaches();
    const t = await addTask();
    await lane({ now: () => new Date(NOW.getTime() + 50 * 3_600_000) });
    expect(stored(t).delivery?.prs[0]?.read).toMatchObject({ why: "app_missing" });
    expect(gh.calls.filter((c) => c.startsWith("GET /app/installations"))).toEqual([]);
    expect((control.raw("tenants", LUMEN_US) as { gitConnections: { github: Record<string, unknown> } }).gitConnections.github.delivery).toBeUndefined();
    expect(control.raw("delivery_copy", "local")).toMatchObject({ appReads: { ok: false } });
  });
});

describe("a switch kept for some brands", () => {
  it("is one whose feature this copy holds back, a part of it, or a feature that needs one held back", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    for (const name of ["PUBLISHERS_ENABLED", "PUBLISHER_SUGGEST_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "SHARED_NOTEBOOKS_ENABLED"]) expect(switchHeldBack(name), name).toBe(false);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers");
    for (const name of ["PUBLISHERS_ENABLED", "PUBLISHER_SUGGEST_ENABLED", "PUBLISHER_ARTICLES_ENABLED"]) expect(switchHeldBack(name), name).toBe(true);
    expect(switchHeldBack("SHARED_NOTEBOOKS_ENABLED")).toBe(false);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "next_up,translations");
    for (const name of ["CREATE_ARTICLE_AUTOPILOT_ENABLED", "PAGE_LANGUAGES_ENABLED"]) expect(switchHeldBack(name), name).toBe(true);
  });

  it("is a part switch whose code checks a feature this copy holds back, before reading the brand", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    const parts: Array<[string, string]> = [
      ["VIZZY_SEARCH_ENABLED", "brand_search"],
      ["NEXT_PUBLIC_SEARCH_ENABLED", "brand_search"],
      ["SIGNALS_DATAFORSEO_ENABLED", "next_up"],
      ["EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED", "edit_vizzy"],
      ["BLOG_REFRESH_CHAT_ENABLED", "article_refresh"],
      ["VIZZY_RAISE_ENABLED", "raise_kit"],
      ["NEXT_UP_REPEATS_ENABLED", "next_up"],
      ["NEXT_UP_KEEP_UP_ENABLED", "next_up"],
      ["CONTENT_STRATEGY_NEXT_UP_ENABLED", "next_up"],
      ["SEARCH_RERANK_ENABLED", "brand_search"],
      ["VOICE_INSIGHTS_THEMES_ENABLED", "voice_insights"],
      ["WORK_SESSION_TITLES_ENABLED", "work_keys_write"],
      ["WORK_SESSION_STATUS_ENABLED", "work_keys_write"],
      ["WORK_TRANSCRIPTS_ENABLED", "work_keys_write"],
    ];
    for (const [name, feature] of parts) {
      vi.stubEnv("GRANTED_ONLY_FEATURES", "");
      expect(switchHeldBack(name), name).toBe(false);
      vi.stubEnv("GRANTED_ONLY_FEATURES", feature);
      expect(switchHeldBack(name), name).toBe(true);
    }
  });

  it("is a switch whose code checks two features when either is held back", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    const both: Array<[string, string[]]> = [
      ["REFRESH_THEIR_POINTS_ENABLED", ["article_refresh", "competitor_articles"]],
      ["STRATEGY_CHECK_ENABLED", ["competitors", "competitor_articles"]],
      ["SEARCH_KIND_VOICE_CHAT_ENABLED", ["voice_insights", "brand_search"]],
    ];
    for (const [name, features] of both) {
      vi.stubEnv("GRANTED_ONLY_FEATURES", "");
      expect(switchHeldBack(name), name).toBe(false);
      for (const f of features) {
        vi.stubEnv("GRANTED_ONLY_FEATURES", f);
        expect(switchHeldBack(name), `${name} with ${f}`).toBe(true);
      }
    }
  });

  it("never holds back a switch with a path to every brand", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "raise_kit");
    expect(switchHeldBack("RAISE_KIT_ENABLED")).toBe(true);
    // Vizzy's get_raise_evidence reads real numbers for any brand.
    expect(switchHeldBack("RAISE_NUMBERS_ENABLED")).toBe(false);
  });

  it("holds competitors' articles back with competitors, as brands read them only with both", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors");
    for (const name of ["COMPETITOR_ARTICLES_ENABLED", "COMPETITOR_ARTICLES_PLANNING_ENABLED", "COMPETITOR_COVERAGE_ENABLED", "REFRESH_THEIR_POINTS_ENABLED"]) expect(switchHeldBack(name), name).toBe(true);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitor_articles");
    expect(switchHeldBack("COMPETITORS_ENABLED")).toBe(false);
  });
});

describe("a read of one task now", () => {
  it("reads within its deadline and writes as check_now", async () => {
    const t = await addTask();
    const r = await readTaskNow(t, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps());
    expect(r.recorded).toMatchObject({ ok: true });
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    // A run of its own makes no fair share refusal and writes no copy.
    expect(control.dump("delivery_copy")).toEqual([]);
  });

  it("asks a compare GitHub refused again at once, though the lane waits for a new commit", async () => {
    const t = await addTask();
    await lane();
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    // A 403 on the compare: a private repository, or a secondary rate limit with no retry time.
    gh.compare = () => 403;
    const second = new Date(NOW.getTime() + 10 * 60_000);
    await lane({ now: () => second });
    expect(stored(t).delivery).toMatchObject({ step: "merged", prs: [{ here: { state: "unknown", why: "compare_off", triedWith: COPY } }] });
    // The lane's runs after it, an hour on too, ask no compare: nothing was placed, and only a new commit asks again.
    gh.calls = [];
    gh.compare = () => ({ status: "ahead", ahead_by: 3, behind_by: 0 });
    const third = new Date(second.getTime() + 70 * 60_000);
    await lane({ now: () => new Date(second.getTime() + 10 * 60_000) });
    await lane({ now: () => third });
    expect(repoCalls().filter((c) => c.includes("/compare/"))).toEqual([]);
    // Check now asks it at once, and GitHub answers this time.
    const r = await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => new Date(third.getTime() + 60_000) }));
    expect(r.recorded).toMatchObject({ ok: true });
    expect(repoCalls().filter((c) => c.includes("/compare/"))).toEqual([`GET /repos/acme/yougrow/compare/${MERGE}...${COPY}`]);
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", prs: [{ here: { state: "here", comparedWith: COPY } }] });
  });

  it("reads as a baseline when the lane last ran more than a day ago, before its first run back", async () => {
    const check = { kind: "date" as const, at: "2026-12-09T08:00:00.000Z", taskId: null, note: "", setBy: "measure", setAt: T_CREATE, which: "first" as const, counted: null };
    const t = await addTask({
      typedLinks: [PR(), { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" }],
      status: "done",
      closedAt: "2026-12-01T11:30:00.000Z",
      measure: { kind: "runs_better", what: "crashes", look: { days: 7 }, setBy: NINA, setAt: T_CREATE },
      check,
    });
    await lane();
    expect(stored(t).delivery).toMatchObject({ step: "in_review" });
    // The switch was off for three days; the pull request merged meanwhile. Check now before the lane's next run.
    gh.pulls.set("acme/yougrow#118", mergedPull());
    gh.checkRuns.set(MERGE, [{ status: "completed", conclusion: "success" }]);
    const back = new Date(NOW.getTime() + 3 * 24 * 3_600_000);
    const r = await readTaskNow({ ...stored(t), id: t.id }, { deadlineMs: Date.now() + 8_000, tool: "check_now" }, deps({ now: () => back }));
    expect(r.recorded).toMatchObject({ ok: true });
    expect(control.raw("delivery_copy", "local")).toMatchObject({ laneRanAt: NOW.toISOString(), resumedAt: NOW.toISOString() });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    // The lane's first run back and the next keep it so.
    await lane({ now: () => new Date(back.getTime() + 5 * 60_000) });
    await lane({ now: () => new Date(back.getTime() + 15 * 60_000) });
    expect(stored(t).delivery).toMatchObject({ step: "on_for_users", onForUsersObserved: false });
    expect(dbs.us.dump(WORK_LOG).filter((x) => x.kind === "delivery")).toEqual([]);
    expect(stored(t).check).toEqual(check);
  });
});
