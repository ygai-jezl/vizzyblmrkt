import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkTask, getWorkShipPath, TenantValidationError, WORK_LOG, WORK_SHIP_PATHS, WORK_TASKS, writeWorkShipPath, type WorkStores } from "@/lib/tenant";
import { LOOP_LANE, moveShipLane, readShipLane, SHIP_LANE_DOC_ID } from "@/lib/tenant/loopLane";
import { watchQueriesAtOnce } from "@/lib/tenant/testing/countReads";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { setStopped } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG } from "../testing/fixtures";
import { pull } from "../testing/shipPath";
import { typedLinkKey, type DeliveryPr, type EntryShip, type TypedLink, type WorkDelivery, type WorkTask } from "../types";
import type { ReadShipGithub, ShipGithubInput, ShipGithubRead } from "./github";
import { isShipTick, runShipPathLane, SHIP_LANE, shipDaysDue, type ShipLaneDeps } from "./run";
import type { ShipRepo } from "./types";

/**
 * How you ship's daily run against fake databases and a made-up GitHub answer (its own read is
 * tested in github.test.ts). Lumen's notes app: a dev branch carried on to main, its tasks in the
 * United States and one brand in Europe. No real people, repos or tasks.
 */

const NOW = new Date("2026-11-25T12:10:00.000Z");
const DAY = "2026-11-24";
const CREATED = "2026-11-20T09:00:00.000Z";
const REPO: ShipRepo = { provider: "github", repo: "lumen-example/notes-app" };
const SITE: ShipRepo = { provider: "github", repo: "lumen-example/site" };
const FERNHILL = "ten_fernhill";
const MIB = 1024 * 1024;

let us: FakeFirestore;
let eu: FakeFirestore;
let asia: FakeFirestore;
let control: FakeFirestore;
let stores: WorkStores;
let asked: ShipGithubInput[];
let answer: ShipGithubRead;
let out: string[];

function brand(id: string, organisationId: string, repos: string[] = [], over: Record<string, unknown> = {}) {
  control.seed("tenants", id, {
    tenantName: id,
    rootDomain: `${id}.example`,
    ownerId: NINA,
    status: "active",
    region: "us",
    allowedOrigins: [],
    createdAt: CREATED,
    updatedAt: CREATED,
    timeZone: "Europe/London",
    organisationId,
    orgPlan: "self_hosted",
    ...(repos.length ? { gitConnections: { github: { provider: "github", kind: "app", installationId: 7, connectedAt: CREATED, seenRepos: { repos: repos.map((fullPath, i) => ({ id: 100 + i, fullPath })), takenAt: CREATED } } } } : {}),
    ...over,
  });
}
const organisation = (id: string, brandIds: string[]) =>
  control.seed("organisations", id, { name: id, plan: "self_hosted", planSince: CREATED, brandIds, ownerIds: [NINA], createdBy: NINA, createdAt: CREATED, updatedAt: CREATED });

const dbOf = (r: Region) => (r === "eu" ? eu : r === "asia" ? asia : us);
const link = (n: number, repo: ShipRepo = REPO): Extract<TypedLink, { kind: "pull_request" }> => ({ kind: "pull_request", provider: repo.provider, repo: repo.repo, number: n });
const mergedLine = (l: TypedLink, mergedAt: string, over: Partial<DeliveryPr> = {}): DeliveryPr => ({
  key: typedLinkKey(l),
  read: { ok: true },
  title: "Secret title",
  state: "merged",
  base: "dev",
  headSha: null,
  mergeCommit: "a".repeat(40),
  mergedAt,
  checks: null,
  pushes: { checked: 0, failing: 0 },
  stamped: true,
  here: null,
  etag: {},
  readAt: mergedAt,
  ...over,
});
const line = (prs: DeliveryPr[], over: Partial<WorkDelivery> = {}): WorkDelivery => ({ prs, switches: [], onForUsersAt: null, onForUsersObserved: false, offForUsersAt: null, forSomeBrands: false, step: "merged", ...over });

let ref = 0;
async function add(over: Partial<WorkTask> = {}): Promise<WorkTask> {
  ref += 1;
  const { delivery, ...rest } = over;
  const { task } = await createWorkTask(aTask({ ref, title: "Secret title", ...rest }), aWrite({ at: CREATED }), stores);
  if (delivery) dbOf(task.region).seed(WORK_TASKS, task.id, { ...dbOf(task.region).raw(WORK_TASKS, task.id)!, delivery });
  return { ...task, ...(delivery ? { delivery } : {}) };
}
let rows = 0;
function seedRow(task: Pick<WorkTask, "id" | "organisationId" | "region" | "brandId">, row: Record<string, unknown> & { at: string; day?: string }) {
  rows += 1;
  const source = { who: { kind: "system", id: null }, tool: "delivery_lane", session: null };
  dbOf(task.region).seed(WORK_LOG, `wl_${String(rows).padStart(24, "0")}`, { organisationId: task.organisationId, brandId: task.brandId, region: task.region, day: row.at.slice(0, 10), source, taskId: task.id, ...row });
}
const moved = (task: WorkTask, at: string, moment = "merged", n?: number, repo: ShipRepo = REPO) =>
  seedRow(task, { at, kind: "delivery", moment, before: null, after: "Merged", detail: { pr: n === undefined ? null : { provider: repo.provider, repo: repo.repo, number: n } } });
const said = (task: WorkTask, at: string, ship: EntryShip | null, over: Record<string, unknown> = {}) =>
  seedRow(task, { at, kind: "entry", workstream: "Notes", state: "building", note: "Secret note", links: [], ...(ship ? { ship } : {}), ...over });

/** A merged pull request into dev, with its Log row that day. */
async function shipped(n: number, at: string, over: Partial<WorkTask> = {}): Promise<WorkTask> {
  const l = link(n);
  const t = await add({ typedLinks: [l], delivery: line([mergedLine(l, at)]), ...over });
  moved(t, at, "merged", n);
  return t;
}
const pulls = (...ns: number[]): ShipGithubRead => ({
  ok: true,
  from: null,
  checks: [{ branch: "main", names: ["Release build"] }],
  // A promotion for each: the first one's at 10:20, and the rest in the afternoon.
  pulls: ns.flatMap((n, i) => [pull(n, `feat/work-${n}`, "dev", `${DAY}T10:00:00.000Z`, `${DAY}T09:00:00.000Z`), pull(500 + n, `promote/dev-${n}`, "main", `${DAY}T${i ? "14:00" : "10:20"}:00.000Z`, `${DAY}T${i ? "13:00" : "10:15"}:00.000Z`, [n])]),
});

const readGithub: ReadShipGithub = async (_run, input) => {
  asked.push(input);
  return answer;
};
const run = (deps: Partial<ShipLaneDeps> = {}, deadlineMs = NOW.getTime() + 20_000) =>
  runShipPathLane({ deadlineMs }, { ...stores, now: () => NOW, clock: () => NOW.getTime(), anyTick: true, memory: () => ({ rss: 100 * MIB }), memoryLimit: () => null, regions: ["us", "eu"], readGithub, ...deps });
const forgetBookmark = () => control.seed(LOOP_LANE, SHIP_LANE_DOC_ID, { d: { days: {} } });
const pathOf = (repo: ShipRepo = REPO, region: Region = "us", org = ORG) => getWorkShipPath(region, org, repo, stores);
const steps = async (repo?: ShipRepo, region?: Region, org?: string) => (await pathOf(repo, region, org))?.path?.steps.map((s) => `${s.kind}${s.where ? ` ${s.where}` : ""} ${s.seen}/${s.of}`) ?? null;

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  [us, eu, asia, control] = [new FakeFirestore(), new FakeFirestore(), new FakeFirestore(), new FakeFirestore()];
  stores = { controlDb: control, regionDb: dbOf } as WorkStores;
  organisation(ORG, [LUMEN_US, LUMEN_EU]);
  organisation(OTHER_ORG, [FERNHILL]);
  brand(LUMEN_US, ORG, [REPO.repo]);
  brand(LUMEN_EU, ORG, [], { region: "eu" });
  brand(FERNHILL, OTHER_ORG, [REPO.repo]);
  asked = [];
  answer = pulls(1, 2);
  out = [];
  for (const m of ["log", "warn"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("which days a run reads", () => {
  it("are over in every time zone: from 12:00 UTC the day after", () => {
    expect(shipDaysDue("2026-11-23", new Date("2026-11-25T11:59:59.999Z"))).toEqual([]);
    expect(shipDaysDue("2026-11-23", new Date("2026-11-25T12:00:00.000Z"))).toEqual([DAY]);
  });

  it("are every one it is behind, newest first, and at most the last 30", () => {
    expect(shipDaysDue("2026-11-21", NOW)).toEqual([DAY, "2026-11-23", "2026-11-22"]);
    expect(shipDaysDue(DAY, NOW)).toEqual([]);
    expect(shipDaysDue("2026-12-01", NOW)).toEqual([]);
    for (const last of [undefined, "2026-01-01"]) {
      const days = shipDaysDue(last, NOW);
      expect([days.length, days[0], days.at(-1)]).toEqual([30, DAY, "2026-10-26"]);
    }
  });

  it("are looked for every 5th tick, the one after the delivery lane's", () => {
    const tick = (n: number) => n * SHIP_LANE.TICK_MS;
    expect([0, 1, 2, 3, 4, 5].map((n) => isShipTick(tick(n)))).toEqual([true, false, false, false, false, true]);
  });
});

describe("the daily run", () => {
  it("does nothing with its switch off, on another tick, or with too much memory held", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "false");
    expect(await run()).toMatchObject({ skipped: "switch" });
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "false");
    expect(await run()).toMatchObject({ skipped: "switch" });
    vi.stubEnv("WORK_ENABLED", "true");
    expect(await run({ anyTick: false, now: () => new Date(Date.parse("2026-11-25T12:02:00.000Z")) })).toMatchObject({ skipped: "tick" });
    expect(control.collectionCalls(LOOP_LANE)).toBe(0);
    expect(await run({ memory: () => ({ rss: 700 * MIB }) })).toMatchObject({ skipped: "memory" });
    expect(us.dump(WORK_SHIP_PATHS)).toEqual([]);
    expect(await readShipLane(control)).toEqual({ days: {} });
  });

  it("learns the repo's path from yesterday's Log and GitHub, once", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    expect(await run()).toEqual({ regions: 2, repos: 1, tasks: 2, failedReads: 0, left: 0, regionsSkipped: [] });
    expect(await steps()).toEqual(["pull_request 2/2", "merged dev 2/2", "promoted main 2/2"]);
    expect(await pathOf()).toMatchObject({ foldedDay: DAY, pathAt: NOW.toISOString(), github: { readAt: NOW.toISOString(), why: null }, checks: [{ branch: "main", names: ["Release build"] }] });
    // GitHub is asked for a month at least, through the tasks' own brands, newest first.
    expect(asked).toEqual([{ repo: REPO, readAs: [expect.objectContaining({ brandId: LUMEN_US }), expect.objectContaining({ brandId: LUMEN_US })], since: "2026-10-25T00:00:00.000Z", deadlineMs: NOW.getTime() + 20_000 }]);
    expect(await readShipLane(control)).toEqual({ days: { us: DAY, eu: DAY } });

    // Ten minutes later there is nothing behind: the bookmark is the only read.
    const before = us.collectionCalls(WORK_LOG);
    expect(await run()).toMatchObject({ skipped: "done", repos: 0 });
    expect(us.collectionCalls(WORK_LOG)).toBe(before);
    expect(asked).toHaveLength(1);
  });

  it("adds a day's steps to the ones it had, and reads a repo with nothing new no more", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    const t = await shipped(2, `${DAY}T10:30:00.000Z`);
    await run();
    const next = new Date("2026-11-26T12:10:00.000Z");
    expect(await run({ now: () => next })).toMatchObject({ regions: 2, repos: 0 });
    said(t, "2026-11-26T08:00:00.000Z", { step: "deployed", where: "Vizzy", by: "agent" });
    const later = new Date("2026-11-27T12:10:00.000Z");
    expect(await run({ now: () => later })).toMatchObject({ repos: 1, tasks: 1 });
    expect((await pathOf())!.tasks.find((x) => x.id === t.id)!.facts.map((f) => `${f.kind} ${f.from}`)).toEqual(["pull_request delivery", "merged delivery", "deployed log", "promoted github"]);
    expect(await pathOf()).toMatchObject({ foldedDay: "2026-11-26" });
    expect(asked).toHaveLength(2);
  });

  it("asks GitHub back to its tasks' oldest merge, where that is more than a month ago", async () => {
    const l = link(1);
    const t = await add({ typedLinks: [l], delivery: line([mergedLine(l, "2026-10-20T10:00:00.000Z")]) });
    moved(t, `${DAY}T10:00:00.000Z`, "in_this_copy", 1);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    await run();
    expect(asked.map((a) => a.since)).toEqual(["2026-10-20T10:00:00.000Z"]);
  });

  it("reads the days it missed in one pass, and changes nothing by reading one twice", async () => {
    await shipped(1, "2026-11-22T10:00:00.000Z");
    await shipped(2, `${DAY}T10:30:00.000Z`);
    await moveShipLane("us", "2026-11-21", control);
    expect(await run()).toMatchObject({ repos: 1, tasks: 2 });
    const once = await pathOf();
    // The bookmark lost, as if the write had failed: the repo already holds the day.
    forgetBookmark();
    expect(await run()).toMatchObject({ regions: 2, repos: 0 });
    expect(await pathOf()).toEqual(once);
    expect(await readShipLane(control)).toEqual({ days: { us: DAY, eu: DAY } });
  });

  it("times code by when it first arrived, however the Log hands its rows over", async () => {
    const l = link(1);
    const t = await add({ typedLinks: [l], delivery: line([mergedLine(l, `${DAY}T10:00:00.000Z`, { here: { state: "here", since: `${DAY}T12:00:00.000Z`, comparedWith: "a".repeat(40) } })]) });
    // A rollback and a new deploy on the same day: a day's rows come back by their ids, not their times.
    for (const time of ["11:00", "15:00", "13:00"]) moved(t, `${DAY}T${time}:00.000Z`, "in_this_copy", 1);
    await run();
    expect((await pathOf())!.tasks[0]!.facts.find((f) => f.here)).toMatchObject({ kind: "deployed", at: `${DAY}T11:00:00.000Z` });
  });

  it("keeps each region's own, and one that doesn't answer waits for the next run alone", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    for (const n of [3, 4]) await shipped(n, `${DAY}T1${n - 3}:00:00.000Z`, { region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU });
    const down = { regionDb: (r: Region) => (r === "eu" ? failingFirestore(eu, { collections: [WORK_LOG] }) : dbOf(r)) } as Partial<ShipLaneDeps>;
    expect(await run(down)).toMatchObject({ regions: 1, repos: 1, regionsSkipped: ["eu"] });
    expect(await readShipLane(control)).toEqual({ days: { us: DAY } });
    answer = pulls(3, 4);
    expect(await run()).toMatchObject({ regions: 1, repos: 1, regionsSkipped: [] });
    expect((await pathOf(REPO, "us"))!.tasks).toHaveLength(2);
    expect((await pathOf(REPO, "eu"))!.tasks).toHaveLength(2);
    expect(await steps(REPO, "eu")).toEqual(["pull_request 2/2", "merged dev 2/2", "promoted main 2/2"]);
  });

  it("keeps each organisation's own, even in the same repo", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    await shipped(1, `${DAY}T10:00:00.000Z`, { organisationId: OTHER_ORG, brandId: FERNHILL, addedFrom: FERNHILL });
    expect(await run()).toMatchObject({ repos: 2, tasks: 3 });
    expect((await pathOf())!.tasks).toHaveLength(2);
    expect((await pathOf(REPO, "us", OTHER_ORG))!.tasks).toHaveLength(1);
    // One task is no way to ship yet.
    expect(await steps(REPO, "us", OTHER_ORG)).toBeNull();
  });
});

describe("when GitHub doesn't answer", () => {
  it("leaves the last path in place with its own date, says why, and takes the tasks in", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    await run();
    const first = (await pathOf())!;
    await shipped(3, "2026-11-25T09:00:00.000Z");
    const next = new Date("2026-11-26T12:10:00.000Z");
    answer = { ok: false, why: "slow_down" };
    expect(await run({ now: () => next })).toMatchObject({ repos: 1, failedReads: 1, left: 0 });
    const kept = (await pathOf())!;
    expect(kept.path).toEqual(first.path);
    expect(kept).toMatchObject({ pathAt: NOW.toISOString(), foldedDay: "2026-11-25", checks: first.checks, github: { readAt: NOW.toISOString(), why: "slow_down", triedAt: next.toISOString() } });
    expect(kept.tasks).toHaveLength(3);
    // The day is done: a slow GitHub isn't asked again until there is another.
    expect(await run({ now: () => next })).toMatchObject({ skipped: "done" });
  });

  it("works the path out from what Work read when it has never answered, or can't be asked", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    answer = { ok: false, why: "error" };
    await run();
    expect(await steps()).toEqual(["pull_request 2/2", "merged dev 2/2"]);
    expect(await pathOf()).toMatchObject({ github: { readAt: null, why: "error" }, checks: [] });
    await shipped(3, "2026-11-25T09:00:00.000Z");
    answer = { ok: false, why: "not_installed" };
    await run({ now: () => new Date("2026-11-26T12:10:00.000Z") });
    expect(await steps()).toEqual(["pull_request 3/3", "merged dev 3/3"]);
    expect(await pathOf()).toMatchObject({ github: { why: "not_installed" } });
  });

  it("isn't asked about a repo with no merge yet", async () => {
    const t = await add({ typedLinks: [link(1)] });
    said(t, `${DAY}T10:00:00.000Z`, { step: "pull_request" });
    expect(await run()).toMatchObject({ repos: 1, failedReads: 0 });
    expect(asked).toEqual([]);
    expect(await pathOf()).toMatchObject({ path: null, github: { readAt: null, why: null, triedAt: null } });
    expect((await pathOf())!.tasks).toHaveLength(1);
  });
});

describe("with Work's delivery line off", () => {
  it("learns from logged steps alone, and never asks GitHub", async () => {
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    for (const n of [1, 2]) {
      const t = await shipped(n, `${DAY}T10:00:00.000Z`);
      said(t, `${DAY}T10:00:00.000Z`, { step: "merged", where: "dev", by: "person" });
      said(t, `${DAY}T15:00:00.000Z`, { step: "deployed", where: "production", by: "agent" });
    }
    expect(await run()).toMatchObject({ repos: 1, tasks: 2, failedReads: 0 });
    expect(asked).toEqual([]);
    expect(await steps()).toEqual(["merged dev 2/2", "deployed production 2/2"]);
    expect(await pathOf()).toMatchObject({ github: { readAt: null, why: "off" }, checks: [] });
    // Nothing the delivery line knows is in it.
    expect((await pathOf())!.tasks.flatMap((t) => t.facts.map((f) => f.from))).toEqual(["log", "log", "log", "log"]);
  });

  it("shows none of what was read while it was on", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    const t = await shipped(2, `${DAY}T10:30:00.000Z`);
    await run();
    expect(await steps()).toHaveLength(3);
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    said(t, "2026-11-25T09:00:00.000Z", { step: "deployed", where: "production" });
    await run({ now: () => new Date("2026-11-26T12:10:00.000Z") });
    expect(await steps()).toBeNull();
    // It is kept for when the line is on again.
    expect((await pathOf())!.tasks.flatMap((x) => x.facts).filter((f) => f.from === "delivery")).toHaveLength(4);
  });
});

describe("which repo a step belongs to", () => {
  it("is the one the task linked last, and each pull request's moves are its own repo's", async () => {
    const [a, b] = [link(1), link(9, SITE)];
    const t = await add({ typedLinks: [a, b], delivery: line([mergedLine(a, `${DAY}T10:00:00.000Z`), mergedLine(b, `${DAY}T11:00:00.000Z`, { base: "main" })]) });
    moved(t, `${DAY}T10:00:00.000Z`, "merged", 1);
    moved(t, `${DAY}T12:00:00.000Z`, "in_this_copy", 1);
    said(t, `${DAY}T13:00:00.000Z`, { step: "published", where: "npm" });
    answer = { ok: false, why: "no_app" };
    expect(await run()).toMatchObject({ repos: 2, tasks: 2 });
    const facts = async (repo: ShipRepo) => (await pathOf(repo))!.tasks[0]!.facts.map((f) => `${f.kind} ${f.where ?? ""} ${f.pr ?? ""}`.trim());
    expect(await facts(REPO)).toEqual(["pull_request  1", "merged dev 1"]);
    expect(await facts(SITE)).toEqual(["pull_request  9", "merged main 9", "published npm"]);
  });

  it("is its brand's only connected repo when it links none, and nobody's when there are two", async () => {
    const t = await add();
    said(t, `${DAY}T10:00:00.000Z`, { step: "released", where: "npm", by: "person" });
    await run();
    expect((await pathOf())!.tasks.map((x) => x.id)).toEqual([t.id]);

    brand(LUMEN_US, ORG, [REPO.repo, SITE.repo]);
    said(await add(), "2026-11-25T10:00:00.000Z", { step: "released" });
    expect(await run({ now: () => new Date("2026-11-26T12:10:00.000Z") })).toMatchObject({ repos: 0, left: 0 });
    expect((await pathOf())!.tasks).toHaveLength(1);
  });

  it("is nobody's once the brand's Work is kept by another organisation", async () => {
    brand(LUMEN_US, OTHER_ORG, [REPO.repo]);
    said(await add(), `${DAY}T10:00:00.000Z`, { step: "released" });
    expect(await run()).toMatchObject({ repos: 0, left: 0 });
    expect(us.dump(WORK_SHIP_PATHS)).toEqual([]);
  });

  it("isn't read while the brand is stopped", async () => {
    said(await add(), `${DAY}T10:00:00.000Z`, { step: "released", where: "npm", by: "person" });
    setStopped(control, LUMEN_US, true);
    expect(await run()).toMatchObject({ repos: 0, left: 0 });
    expect(us.dump(WORK_SHIP_PATHS)).toEqual([]);
  });
});

describe("a run that can't finish", () => {
  it("reads no region without the time for it, and leaves one whole when the time goes while it reads the Log", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, "2026-11-02T10:30:00.000Z");
    expect(await run({}, NOW.getTime() + 5_000)).toMatchObject({ regions: 0, repos: 0, left: 0, regionsSkipped: expect.arrayContaining(["us", "eu"]) });
    // A second for each page: 30 days don't fit, and half of them read would lose the other half.
    let clock = NOW.getTime();
    const slow = (r: Region) => {
      clock += 1_000;
      return dbOf(r);
    };
    expect(await run({ regions: ["us"], regionDb: slow as ShipLaneDeps["regionDb"], clock: () => clock })).toMatchObject({ regions: 0, repos: 0, regionsSkipped: ["us"] });
    expect(out.join("\n")).toContain("out of time reading the Log");
    expect([asked, us.dump(WORK_SHIP_PATHS), await readShipLane(control)]).toEqual([[], [], { days: {} }]);
    expect(await run()).toMatchObject({ regions: 2, repos: 1, tasks: 2, left: 0, regionsSkipped: [] });
  });

  it("starts no organisation or repo without the time for it, and the next one carries on", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    let clock = NOW.getTime();
    // Its tasks took all the time there was: GitHub isn't asked and nothing is written.
    us.getFails = (collection) => {
      if (collection === WORK_TASKS) clock += 10_000;
      return false;
    };
    expect(await run({ regions: ["us"], clock: () => clock })).toMatchObject({ regions: 1, repos: 0, left: 1 });
    expect([asked, us.dump(WORK_SHIP_PATHS), await readShipLane(control)]).toEqual([[], [], { days: {} }]);
    us.getFails = undefined;
    // A busy repo's read takes up to 10 seconds: cut short, it would say less until a task there moved again.
    for (const [left, repos] of [[9_999, 0], [10_000, 1]] as const) {
      clock = NOW.getTime();
      us.getFails = (collection) => {
        if (collection === WORK_SHIP_PATHS) clock = NOW.getTime() + 20_000 - left;
        return false;
      };
      expect(await run({ regions: ["us"], clock: () => clock }), String(left)).toMatchObject({ repos, left: 1 - repos });
    }
  });

  it("starts from another region and another organisation each time, so none always waits behind the same slow one", async () => {
    /** The region read first, and the organisation GitHub is asked for first, when one uses up the run. Each time as if for the first time. */
    const first = async (minutes: number) => {
      us = new FakeFirestore();
      await shipped(1, `${DAY}T10:00:00.000Z`);
      await shipped(1, `${DAY}T10:00:00.000Z`, { organisationId: OTHER_ORG, brandId: FERNHILL, addedFrom: FERNHILL });
      forgetBookmark();
      const now = new Date(NOW.getTime() + minutes * 60_000);
      let clock = now.getTime();
      const regions: Region[] = [];
      const orgs: string[] = [];
      await run({
        now: () => now,
        clock: () => clock,
        regionDb: ((r: Region) => (regions.push(r), dbOf(r))) as ShipLaneDeps["regionDb"],
        readGithub: async (_run, input) => {
          orgs.push(input.readAs[0]!.organisationId);
          clock += 15_000;
          return { ok: false, why: "error" };
        },
      }, now.getTime() + 20_000);
      return [regions.find((r) => r !== "asia"), orgs];
    };
    const runs = [await first(0), await first(10)];
    expect(new Set(runs.map(([region]) => region))).toEqual(new Set(["us", "eu"]));
    expect(runs.map(([, orgs]) => orgs)).toEqual(expect.arrayContaining([[ORG], [OTHER_ORG]]));
  });

  it("reads the Log's days 8 at a time, so a month of them fits in one run", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    const log = watchQueriesAtOnce(us, WORK_LOG);
    expect(await run({ regions: ["us"], regionDb: ((r: Region) => (r === "us" ? log.db : dbOf(r))) as ShipLaneDeps["regionDb"] })).toMatchObject({ regions: 1, repos: 1 });
    expect(log.most()).toBe(SHIP_LANE.AT_ONCE);
  });

  it("does the repos it has time for, and only the others next time", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    const l = link(9, SITE);
    moved(await add({ typedLinks: [l], delivery: line([mergedLine(l, `${DAY}T09:00:00.000Z`)]) }), `${DAY}T09:00:00.000Z`, "merged", 9, SITE);
    let clock = NOW.getTime();
    const slow: ReadShipGithub = async (r, input) => {
      clock += 15_000;
      return readGithub(r, input);
    };
    expect(await run({ readGithub: slow, clock: () => clock })).toMatchObject({ repos: 1, left: 1 });
    expect(await readShipLane(control)).toEqual({ days: { eu: DAY } });
    clock = NOW.getTime();
    expect(await run({ readGithub: slow, clock: () => clock })).toMatchObject({ repos: 1, left: 0 });
    expect(asked.map((a) => a.repo.repo)).toEqual([REPO.repo, SITE.repo]);
    expect(await readShipLane(control)).toEqual({ days: { us: DAY, eu: DAY } });
  });

  it("tries again what the database didn't answer for, without holding up another organisation", async () => {
    const mine = await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(1, `${DAY}T10:00:00.000Z`, { organisationId: OTHER_ORG, brandId: FERNHILL, addedFrom: FERNHILL });
    us.getFails = (collection, id) => collection === WORK_TASKS && id === mine.id;
    expect(await run()).toMatchObject({ repos: 1, left: 1 });
    us.getFails = undefined;
    expect(await pathOf()).toBeNull();
    expect(await run()).toMatchObject({ repos: 1, left: 0 });
    expect((await pathOf())!.tasks).toHaveLength(1);
  });

  it("waits for a brand that didn't answer, since its day would be lost, and never for one this build can't read", async () => {
    said(await add(), `${DAY}T10:00:00.000Z`, { step: "released", where: "npm" });
    control.getFails = (collection, id) => collection === "tenants" && id === LUMEN_US;
    expect(await run()).toMatchObject({ repos: 0, left: 1 });
    expect(await readShipLane(control)).toEqual({ days: { eu: DAY } });
    control.getFails = undefined;
    expect(await run()).toMatchObject({ repos: 1, left: 0 });

    brand(LUMEN_US, ORG, [REPO.repo], { rootDomain: 42 });
    said(await add(), "2026-11-25T10:00:00.000Z", { step: "released", where: "npm" });
    expect(await run({ now: () => new Date("2026-11-26T12:10:00.000Z") })).toMatchObject({ repos: 0, left: 0 });
  });

  it("waits too when where a brand's Work is kept didn't answer", async () => {
    brand("ten_solo", ORG, [REPO.repo], { organisationId: null });
    said(await add({ organisationId: "org_ten_solo", brandId: "ten_solo", addedFrom: "ten_solo" }), `${DAY}T10:00:00.000Z`, { step: "released", where: "npm" });
    control.getFails = (collection, id) => collection === "organisations" && id === "org_ten_solo";
    expect(await run()).toMatchObject({ repos: 0, left: 1 });
    control.getFails = undefined;
    expect(await run()).toMatchObject({ repos: 1, left: 0 });
    expect((await pathOf(REPO, "us", "org_ten_solo"))!.tasks).toHaveLength(1);
  });

  it("keeps the last path when the brand it reads GitHub through didn't answer: that is no answer, not a missing connection", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    await run();
    const first = (await pathOf())!;
    await shipped(3, "2026-11-25T09:00:00.000Z");
    control.getFails = (collection, id) => collection === "tenants" && id === LUMEN_US;
    expect(await run({ now: () => new Date("2026-11-26T12:10:00.000Z"), readGithub: undefined, app: null })).toMatchObject({ repos: 1, failedReads: 1 });
    expect(await pathOf()).toMatchObject({ path: first.path, pathAt: first.pathAt, github: { why: "error" } });
  });

  it("comes back to a repo whose write failed, and moves no bookmark past it", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    us.onBeforeCommit = () => {
      throw new Error("unavailable");
    };
    expect(await run({ regions: ["us"] })).toMatchObject({ repos: 0, left: 1 });
    expect(await readShipLane(control)).toEqual({ days: {} });
    us.onBeforeCommit = undefined;
    expect(await run({ regions: ["us"] })).toMatchObject({ repos: 1, left: 0 });
  });

  it("goes on past a repo whose name is too long to keep, and learns the others", async () => {
    const gitlab = (fullPath: string) => ({ gitConnections: { gitlab: { provider: "gitlab", enc: { ct: "a", iv: "b", tag: "c" }, connectedAt: CREATED, repos: [{ fullPath, owner: "group", private: true, defaultBranch: "main", webUrl: "https://gitlab.com/group/app" }] } } });
    brand(LUMEN_US, ORG, [], gitlab(`group/${"nested-team-name/".repeat(13)}app`));
    brand(LUMEN_EU, ORG, [], gitlab("group/fine"));
    said(await add({ brandId: LUMEN_US }), `${DAY}T10:00:00.000Z`, { step: "deployed", where: "production" });
    said(await add({ brandId: LUMEN_EU }), `${DAY}T09:00:00.000Z`, { step: "deployed", where: "production" });
    expect(await run()).toMatchObject({ repos: 1, left: 0 });
    expect((await pathOf({ provider: "gitlab", repo: "group/fine" }))!.tasks).toHaveLength(1);
    expect(await readShipLane(control)).toEqual({ days: { us: DAY, eu: DAY } });
  });

  it("passes over rows and tasks it can't read, and a deleted task's", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    const t = await shipped(2, `${DAY}T10:30:00.000Z`);
    seedRow(t, { at: `${DAY}T11:00:00.000Z`, kind: "entry", ship: { step: "teleported" } });
    const newer = await add();
    us.seed(WORK_TASKS, newer.id, { organisationId: ORG, title: 42 });
    said(newer, `${DAY}T11:00:00.000Z`, { step: "deployed" });
    said({ ...newer, id: `wt_${"z".repeat(20)}` }, `${DAY}T11:00:00.000Z`, { step: "deployed" });
    expect(await run()).toMatchObject({ repos: 1, tasks: 2, left: 0 });
    expect(out.join("\n")).toContain("1 rows not readable");
    expect(await readShipLane(control)).toEqual({ days: { us: DAY, eu: DAY } });
  });

  it("leaves a repo alone that another run finished first", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    await shipped(2, `${DAY}T10:30:00.000Z`);
    const racing: ReadShipGithub = async (r, input) => {
      if (asked.length === 0) {
        asked.push(input);
        await run({ regions: ["us"] });
      }
      return { ok: false, why: "error" };
    };
    await run({ readGithub: racing });
    expect(await pathOf()).toMatchObject({ github: { why: null } });
    expect(await steps()).toHaveLength(3);
  });

  it("goes on past a repo whose document the store refuses", async () => {
    await shipped(1, `${DAY}T10:00:00.000Z`);
    answer = { ok: true, from: null, checks: [{ branch: "main", names: ["x".repeat(101)] }], pulls: [] };
    expect(await run()).toMatchObject({ repos: 0, left: 0 });
    expect(await readShipLane(control)).toEqual({ days: { us: DAY, eu: DAY } });
    await expect(writeWorkShipPath("us", ORG, REPO, () => ({}) as never, stores)).rejects.toThrow(TenantValidationError);
  });
});

it("keeps and logs no one's words: no title, note, person or brand", async () => {
  await shipped(1, `${DAY}T10:00:00.000Z`);
  const t = await shipped(2, `${DAY}T10:30:00.000Z`);
  said(t, `${DAY}T11:00:00.000Z`, { step: "deployed", where: "production", by: "agent" });
  await run();
  expect(JSON.stringify(us.dump(WORK_SHIP_PATHS))).not.toMatch(/Secret|uid_|"ten_/);
  us.getFails = (collection) => collection === WORK_TASKS;
  forgetBookmark();
  await run();
  expect(out.length).toBeGreaterThan(0);
  expect(out.join("\n")).not.toMatch(/Secret|notes-app|ten_|org_/);
});
