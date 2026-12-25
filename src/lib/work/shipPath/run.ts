import { ZodError } from "zod";
import type { GitHubAppConfig } from "@/lib/integrations/githubApp";
import { addDaysToKey } from "@/lib/lifecycle/sendWindow";
import { containerMemoryLimit, memoryTooHigh } from "@/lib/lifecycle/tickLog";
import { brandWorkHome, getTenantById, getWorkShipPath, getWorkTask, pageWorkLogSteps, provisionedRegions, TenantValidationError, writeWorkShipPath, type WorkStores } from "@/lib/tenant";
import { moveShipLane, readShipLane } from "@/lib/tenant/loopLane";
import type { Region } from "@/lib/types/tenant";
import { cached, newAccessRun } from "../delivery/access";
import { isWorkDeliveryEnabled, isWorkShipPathEnabled } from "../flags";
import { brandOf, mapLimit } from "../scope";
import type { WorkTask } from "../types";
import { foldShipPath, foldTasks, oldestMerge } from "./fold";
import { readShipGithub, type ReadShipGithub, type ShipGithubRead } from "./github";
import { deliveryFacts, namesSwitch, rowFact, type ShipTaskRead } from "./path";
import { SHIP_LIMITS, shipRepoKey, type ShipRepo, type ShipRow } from "./types";

/**
 * How you ship's daily run (Work task 63, WORK_SHIP_PATH_ENABLED), run by the lifecycle tick
 * (src/app/api/admin/lifecycle/tick/route.ts) every 5th tick at offset 0, the one after Work's
 * delivery lane, within its own budget. Server only. No model call.
 *
 * 1. The bookmark (loop_lane/ship_path): the last day of the Log each region's paths hold. A day is
 *    read once it is over in every time zone, 12:00 UTC the day after, so most runs read the
 *    bookmark and stop. A region reads every day it is behind, at most the last 30: a first run, or
 *    one after a long stop, learns from a month of work.
 * 2. The memory guard, as the delivery lane's.
 * 3. Those days' Log rows, several days at once from the newest: entries that say a step, and, while
 *    this copy follows pull requests (WORK_DELIVERY_ENABLED), the moves on tasks' delivery lines.
 *    Which task, when and what step: never a note, a link or a title. A region whose rows can't all
 *    be read in time waits for the next run, which starts from another region.
 * 4. The tasks they name, by id, and the repos those tasks ship from: each pull request link's. A
 *    logged step belongs to the repo the task linked last or, with none linked, to its brand's only
 *    connected repo; with several to choose from it is left out rather than guessed.
 * 5. Each repo once: at least a month of GitHub's merged pull requests, and check names
 *    (./github.ts), then one write of its document (./fold.ts, src/lib/tenant/workShipPaths.ts).
 *    One that holds the day already is passed over.
 * 6. The bookmark moves once every repo of the region holds the day. Until then the next run, about
 *    10 minutes later, does what is left, starting from another organisation so none waits behind
 *    the same one. A run checks something like a hundred busy organisations a region; past that,
 *    `left` in the tick's log line stays above none and the bookmark needs a place in the day too.
 *
 * With WORK_DELIVERY_ENABLED off, only logged steps count and GitHub isn't asked. Log lines carry
 * counts and codes only: never a repo, a title or a brand id.
 */

export const SHIP_LANE = {
  TICK_MS: 120_000,
  /** Every 5th tick, at offset 0: about every 10 minutes. */
  EVERY: 5,
  OFFSET: 0,
  /** From the start of a day in UTC to when it is over in every time zone (UTC-12 is the last). */
  DAY_OVER_MS: 36 * 3_600_000,
  /** Days of the Log a run reads, at most. */
  DAYS: SHIP_LIMITS.days,
  /** Log rows a region's run reads, newest day first. */
  ROWS: 5_000,
  /** Tasks read for one organisation, the ones that moved last. */
  ORG_TASKS: 60,
  /** Task reads at once. */
  AT_ONCE: 8,
  /** No organisation or repo starts with less than this left: a busy repo's read of GitHub takes up to 10 seconds, and one cut short says less until a task there moves again. */
  MIN_LEFT_MS: 10_000,
  /** The memory guard, as the delivery lane's. */
  RSS_MAX_MIB: 600,
  LIMIT_SHARE: 0.6,
} as const;

/** A tick the run looks on: Math.floor(now / 120_000) % 5 === 0. */
export const isShipTick = (nowMs: number): boolean => Math.floor(nowMs / SHIP_LANE.TICK_MS) % SHIP_LANE.EVERY === SHIP_LANE.OFFSET;

/** The days a region is behind, newest first: those over everywhere since its bookmark, at most the last 30. */
export function shipDaysDue(last: string | undefined, now: Date): string[] {
  const newest = new Date(now.getTime() - SHIP_LANE.DAY_OVER_MS).toISOString().slice(0, 10);
  const out: string[] = [];
  for (let day = newest; out.length < SHIP_LANE.DAYS && (last === undefined || day > last); day = addDaysToKey(day, -1)) out.push(day);
  return out;
}

export interface ShipLaneResult {
  /** Regions that were behind and read. */
  regions: number;
  /** Repos written. */
  repos: number;
  /** Task readings written, once for each repo a task ships from. */
  tasks: number;
  /** Repos GitHub was asked about and didn't answer for. */
  failedReads: number;
  /** Organisations with something left for the next run. */
  left: number;
  /** Regions that failed and were passed over until the next run. */
  regionsSkipped: Region[];
  skipped?: "switch" | "tick" | "done" | "memory";
}

export interface ShipLaneDeps extends WorkStores {
  now?: () => Date;
  clock?: () => number;
  /** Run whatever the tick's number (tests). */
  anyTick?: boolean;
  memory?: () => { rss: number };
  memoryLimit?: () => number | null;
  regions?: readonly Region[];
  /** GitHub's fetch and this copy's App (tests). */
  fetch?: typeof fetch;
  app?: Pick<GitHubAppConfig, "appId" | "privateKey"> | null;
  /** The repo's read (tests). */
  readGithub?: ReadShipGithub;
}

/** What one run shares. */
interface ShipRun {
  stores: WorkStores;
  /** Each brand a logged step is found through: its only repo, or null, and the organisation its Work is kept under. */
  brands: Map<string, Promise<{ repo: ShipRepo | null; home: string | null } | null>>;
  followed: boolean;
  now: Date;
  timeLeft: () => number;
  askGithub: (repo: ShipRepo, tasks: WorkTask[], since: string) => Promise<ShipGithubRead>;
  result: ShipLaneResult;
}

const errorOf = (err: unknown): string => (err instanceof Error ? err.message.slice(0, 120) : "error");

/** These, starting from another one each run, so none always waits behind the same slow one. */
function inTurn<T>(items: readonly T[], now: Date): T[] {
  const at = items.length ? Math.floor(now.getTime() / (SHIP_LANE.TICK_MS * SHIP_LANE.EVERY)) % items.length : 0;
  return [...items.slice(at), ...items.slice(0, at)];
}

export async function runShipPathLane(opts: { deadlineMs: number }, deps: ShipLaneDeps = {}): Promise<ShipLaneResult> {
  const result: ShipLaneResult = { regions: 0, repos: 0, tasks: 0, failedReads: 0, left: 0, regionsSkipped: [] };
  if (!isWorkShipPathEnabled()) return { ...result, skipped: "switch" };
  const now = (deps.now ?? (() => new Date()))();
  const clock = deps.clock ?? Date.now;
  if (!deps.anyTick && !isShipTick(now.getTime())) return { ...result, skipped: "tick" };
  const { days } = await readShipLane(deps.controlDb);
  const due = (deps.regions ?? provisionedRegions()).map((region) => ({ region, days: shipDaysDue(days[region], now) })).filter((r) => r.days.length > 0);
  if (due.length === 0) return { ...result, skipped: "done" };
  const rss = (deps.memory ?? (() => process.memoryUsage()))().rss;
  if (memoryTooHigh(rss, (deps.memoryLimit ?? containerMemoryLimit)(), { maxMiB: SHIP_LANE.RSS_MAX_MIB, share: SHIP_LANE.LIMIT_SHARE })) {
    console.log("[ship-path] skipped: memory");
    return { ...result, skipped: "memory" };
  }

  const stores: WorkStores = { regionDb: deps.regionDb, controlDb: deps.controlDb };
  // A brand that couldn't be read says nothing of its connection: that repo's read fails, and its last path stays.
  const access = newAccessRun(stores, true);
  const readGithub = deps.readGithub ?? readShipGithub;
  const run: ShipRun = {
    stores,
    brands: new Map(),
    followed: isWorkDeliveryEnabled(),
    now,
    timeLeft: () => opts.deadlineMs - clock(),
    askGithub: (repo, readAs, since) => readGithub(access, { repo, readAs, since, deadlineMs: opts.deadlineMs }, { fetch: deps.fetch, app: deps.app, clock }),
    result,
  };
  for (const { region, days: behind } of inTurn(due, now)) {
    try {
      const day = behind[0]!;
      if (await shipRegion(run, region, day, await stepsOf(run, region, behind))) await moveShipLane(region, day, deps.controlDb);
      result.regions += 1;
    } catch (err) {
      result.regionsSkipped.push(region);
      console.warn(`[ship-path] region ${region} skipped: ${errorOf(err)}`);
    }
  }
  return result;
}

/** What the Log says tasks did on these days, newest first, up to what one run reads. Throws when time runs out: part of the days would lose the rest. */
async function stepsOf(run: ShipRun, region: Region, days: readonly string[]): Promise<ShipRow[]> {
  const kinds = run.followed ? (["delivery", "entry"] as const) : (["entry"] as const);
  const rows: ShipRow[] = [];
  let read = 0;
  let unreadable = 0;
  // The path is made from the tasks that moved last, so what one run can't hold is the oldest.
  await mapLimit(
    days.flatMap((day) => kinds.map((kind) => ({ day, kind }))),
    SHIP_LANE.AT_ONCE,
    async ({ day, kind }) => {
      let after: string | null = null;
      while (read < SHIP_LANE.ROWS) {
        if (run.timeLeft() < SHIP_LANE.MIN_LEFT_MS) throw new Error("out of time reading the Log");
        const page = await pageWorkLogSteps(region, { day, kind, after }, run.stores);
        rows.push(...page.rows);
        read += page.read;
        unreadable += page.unreadable;
        after = page.last;
        if (!page.full) break;
      }
    },
  );
  if (read >= SHIP_LANE.ROWS) console.warn(`[ship-path] region ${region}: stopped at ${read} rows of ${days.length} days, the oldest not read`);
  if (unreadable > 0) console.warn(`[ship-path] region ${region}: ${unreadable} rows not readable`);
  return rows.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

/** Every organisation the rows name. Gives whether each repo of theirs now holds the day. */
async function shipRegion(run: ShipRun, region: Region, day: string, rows: readonly ShipRow[]): Promise<boolean> {
  const byOrg = new Map<string, Map<string, ShipRow[]>>();
  for (const r of rows) {
    const tasks = byOrg.get(r.organisationId) ?? new Map<string, ShipRow[]>();
    byOrg.set(r.organisationId, tasks.set(r.taskId, [...(tasks.get(r.taskId) ?? []), r]));
  }
  let left = 0;
  for (const id of inTurn([...byOrg.keys()].sort(), run.now)) {
    const done = await shipOrganisation(run, region, id, day, byOrg.get(id)!).catch((err: unknown) => {
      console.warn(`[ship-path] an organisation left for the next run: ${errorOf(err)}`);
      return false;
    });
    if (!done) left += 1;
  }
  run.result.left += left;
  return left === 0;
}

/** One organisation's tasks that moved, repo by repo. Gives whether each repo now holds the day. */
async function shipOrganisation(run: ShipRun, region: Region, organisationId: string, day: string, byTask: ReadonlyMap<string, ShipRow[]>): Promise<boolean> {
  if (run.timeLeft() < SHIP_LANE.MIN_LEFT_MS) return false;
  const moved = [...byTask]
    .map(([id, rows]) => ({ id, rows, at: rows.reduce((at, r) => (r.at > at ? r.at : at), "") }))
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    .slice(0, SHIP_LANE.ORG_TASKS);
  const reads = await mapLimit(moved, SHIP_LANE.AT_ONCE, async ({ id, rows, at }) => {
    const task = await getWorkTask(organisationId, id, region, run.stores).catch((err: unknown) => {
      // A task this build can't read (a newer build's, after a rollback) is passed over, as a deleted one is.
      if (err instanceof TenantValidationError) return null;
      throw err;
    });
    return task ? { task, rows, at, repos: await reposOf(run, task, rows) } : null;
  });

  const repos = new Map<string, { repo: ShipRepo; tasks: WorkTask[]; reads: ShipTaskRead[] }>();
  for (const r of reads) {
    if (!r) continue;
    for (const [key, { repo, logged }] of r.repos) {
      const rows = r.rows.filter((x) => (x.kind === "entry" ? logged : x.detail.pr !== null && shipRepoKey(x.detail.pr) === key));
      const read: ShipTaskRead = {
        id: r.task.id,
        switches: namesSwitch(r.task),
        delivery: run.followed ? deliveryFacts(r.task, repo) : null,
        rows: rows.flatMap((x) => rowFact(x) ?? []),
        at: r.at,
      };
      if (read.rows.length === 0 && !read.delivery?.length) continue;
      const same = repos.get(key) ?? { repo, tasks: [], reads: [] };
      same.tasks.push(r.task);
      same.reads.push(read);
      repos.set(key, same);
    }
  }

  for (const { repo, tasks, reads: its } of repos.values()) {
    try {
      const was = await getWorkShipPath(region, organisationId, repo, run.stores);
      if (was && was.foldedDay >= day) continue;
      if (run.timeLeft() < SHIP_LANE.MIN_LEFT_MS) return false;
      const oldest = oldestMerge(foldTasks(was?.tasks ?? [], its));
      // Back to the oldest merge, and at least a month: from a few days' pull requests, which branch comes first could change from one day to the next.
      const since = oldest && [oldest, `${addDaysToKey(day, -SHIP_LIMITS.days)}T00:00:00.000Z`].sort()[0]!;
      const github: ShipGithubRead | null = !run.followed ? { ok: false, why: "off" } : since === null ? null : await run.askGithub(repo, tasks, since);
      if (run.followed && github && !github.ok) run.result.failedReads += 1;
      const read = { organisationId, region, repo, tasks: its, github, followed: run.followed, day, now: run.now.toISOString() };
      await writeWorkShipPath(region, organisationId, repo, (current) => (current && current.foldedDay >= day ? null : foldShipPath(current, read)), run.stores);
      run.result.repos += 1;
      run.result.tasks += its.length;
    } catch (err) {
      // What the store won't keep it won't keep next run either: the day goes on without this repo.
      if (!(err instanceof TenantValidationError)) throw err;
      console.warn(`[ship-path] a repo passed over: ${errorOf(err)}`);
    }
  }
  return true;
}

/**
 * The repos a task ships from: each its pull request links name, as the newest link writes it.
 * `logged` marks the one its Log steps belong to: the last it linked or, with none, its brand's only
 * connected repo while the brand's Work is kept here.
 */
async function reposOf(run: ShipRun, task: WorkTask, rows: readonly ShipRow[]): Promise<Map<string, { repo: ShipRepo; logged: boolean }>> {
  const out = new Map<string, { repo: ShipRepo; logged: boolean }>();
  let last: string | null = null;
  for (const l of task.typedLinks) {
    if (l.kind !== "pull_request") continue;
    last = shipRepoKey(l);
    out.set(last, { repo: { provider: l.provider, repo: l.repo }, logged: false });
  }
  if (last !== null) {
    out.get(last)!.logged = true;
    return out;
  }
  if (!rows.some((r) => r.kind === "entry")) return out;
  const brand = await brandFor(run, task.brandId ?? task.addedFrom);
  if (brand?.repo && brand.home === task.organisationId) out.set(shipRepoKey(brand.repo), { repo: brand.repo, logged: true });
  return out;
}

/** A brand a logged step is found through, or null for one that is gone, suspended or not readable by this build. A read that fails throws, so its organisation waits for the next run rather than losing the day. */
const brandFor = (run: ShipRun, id: string) =>
  cached(run.brands, id, async () => {
    const t = await getTenantById(id, run.stores.controlDb).catch((err: unknown) => {
      if (err instanceof ZodError) return null;
      throw err;
    });
    if (!t || t.status === "suspended") return null;
    const [only, another] = brandOf(t).repos;
    return { repo: only && !another ? { provider: only.provider, repo: only.fullPath } : null, home: await brandWorkHome(t, run.stores.controlDb) };
  });
