import {
  brandWorkHome,
  deferWorkDeliveries,
  getOrganisation,
  getTenantById,
  listDueWorkDeliveries,
  noteTenantGitDelivery,
  pageWorkTasksForDeliverySeed,
  provisionedRegions,
  readDeliveryCopy,
  recordWorkDelivery,
  TenantValidationError,
  writeDeliveryCopy,
  type DeliveryRecorded,
  type DueCursor,
  type WorkStores,
  type WorkWrite,
} from "@/lib/tenant";
import {
  appDeliveryReads,
  deliveryToken,
  forgetDeliveryToken,
  githubAppConfig,
  installationDeliveryGate,
  type DeliveryGate,
  type DeliveryToken,
  type GitHubAppConfig,
} from "@/lib/integrations/githubApp";
import { compareCommits, compareHere, isDeadlineCut, readCommitChecks, readPull, type DeliveryReadOpts } from "@/lib/integrations/githubDelivery";
import { containerMemoryLimit, memoryTooHigh } from "@/lib/lifecycle/tickLog";
import { featuresOfSwitch, heldBackHere } from "@/lib/plans/brandAccess";
import type { DeliveryCopy, SeedCursor } from "@/lib/types/deliveryCopy";
import type { Region, Tenant } from "@/lib/types/tenant";
import { isWorkDeliveryEnabled } from "../flags";
import { dayIn, zoneOf } from "../schedule";
import { mapLimit } from "../scope";
import { typedLinkKey, type DeliveryPr, type DeliveryReadWhy, type DeliveryTool, type TypedLink, type WorkTask } from "../types";
import { buildFacts, copyDocId, laneStopped, observeCopy, ownRepo, SEED_RESTART_MS, SEED_SWEEP_MS, switchReading, type BuildFacts, type EnvReader } from "./copy";
import { checksDue, compareDue, DELIVERY_CADENCE, followsSwitches, isOwnPr, nextDelivery, pullDue, pullPlanOf, readsFit, switchesUnread, watchOf, type LineCopy, type LineWatch, type PrFetch, type PullPlan } from "./line";

/**
 * Work's delivery lane (ADR-0038), run by the lifecycle tick (src/app/api/admin/lifecycle/tick/
 * route.ts) while WORK_DELIVERY_ENABLED is on: every 5th tick at offset 4, about every 10 minutes,
 * within its own 15 second budget. Server only. In order:
 *
 * 1. The memory guard (src/lib/lifecycle/tickLog.ts): it skips its run above 600 MiB, or 60% of the
 *    container's limit.
 * 2. Whether this copy's GitHub App asks for the delivery reads (GET /app), once a run.
 * 3. The seed pass, per provisioned region until its cursor completes: tasks that link a pull request
 *    the line never read (linked while the switch was off) are marked due. It starts again when the
 *    lane hadn't run for half an hour, and in a region whose pass finished more than a day ago (a
 *    link made on an instance that still had the switch off during a rollout).
 * 4. The due tasks: 100 a page, at most 3 pages a region, oldest first. A stored task that doesn't
 *    parse is put off a day by id, so it never holds the front of the queue.
 * 5. This copy, read once and recorded (copy.ts): its commit, and the switches named by the due
 *    tasks whose pull request in this copy's own repo the line has read through the brand's own App
 *    and whose line follows its switches (line.ts followsSwitches), at most 50 an organisation a run (each name kept 30 days from when a task last asked about it,
 *    and never in place of one a task asked about since). A record that answers with an error may
 *    have gone through, so the run reads the document again and reads this copy as it holds it then;
 *    a run that can't read it either reads no task, and every task stays due.
 * 6. Each pull request's connection: the task's brand, or for a whole business task the brand it was
 *    added from, then its organisation's brands. A brand is used only when its Work is kept under
 *    the task's organisation (brandWorkHome), it isn't suspended, and its GitHub App connection's
 *    list of repositories (seenRepos) names the repo. Never another organisation's brand.
 * 7. Access, once per installation a run: the App asks for the reads (else app_missing), the
 *    installation accepted them (else permission), then a token for the one repository (a 422 is
 *    not_installed). An installation that fails makes no other call this run.
 * 8. Fair shares: 60 pull requests read from GitHub a run, 10 per organisation; failed reads don't
 *    count, and at most 200 of them are written a run. The due tasks of every region are taken
 *    oldest first. A task its organisation's share left waits just after the run, in its place in
 *    that order: ahead of the tasks this run read, behind every task due before it, so none of its
 *    tasks waits for ever. An organisation with more than a region's 300 due at once still fills
 *    that region's list, and another organisation's task there waits about a run for each 300 of
 *    its tasks due before it (ADR-0038, Gaps we accept). A task the run's own limits left keeps its
 *    due time, so the next run reads it first, and one whose step a closed pull request held is due
 *    at once, so the next run reads that pull request ahead of the tasks this run read or left.
 * 9. At most 4 installations at once, one call at a time within each, inside the deadline.
 * 10. recordWorkDelivery per task, and the connection's note when an installation's acceptance
 *    changed (never for app_missing). A write lands only on the line its reads were planned from
 *    (readsFit): when Check now or another write moved it since, it writes nothing.
 *
 * Log lines carry counts and codes only: never a repo, a title or a brand id.
 */

export const DELIVERY_LANE = {
  TICK_MS: 120_000,
  /** Every 5th tick, at offset 4: about every 10 minutes. */
  EVERY: 5,
  OFFSET: 4,
  /** Due tasks a page, and pages a region, each run. */
  PAGE: 100,
  PAGES: 3,
  /** Tasks the seed pass reads a page, and pages a region, each run. */
  SEED_PAGE: 300,
  SEED_PAGES: 3,
  /** Pull requests read from GitHub a run, and per organisation. */
  RUN_PRS: 60,
  ORG_PRS: 10,
  /** Failed reads written a run. */
  FAILED_WRITES: 200,
  /** Switch names one organisation's due tasks ask this copy about, a run. */
  ORG_SWITCH_NAMES: 50,
  /** Installations read at once. */
  AT_ONCE: 4,
  /** No task starts with less than this left. */
  MIN_LEFT_MS: 2_000,
  /** The memory guard, as the loops lane's. */
  RSS_MAX_MIB: 600,
  LIMIT_SHARE: 0.6,
  /** The seed pass starts again when the lane last ran longer ago than this. */
  SEED_RESTART_MS,
  /** A region's seed pass runs again once it finished longer ago than this. */
  SEED_SWEEP_MS,
} as const;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A tick the lane runs on: Math.floor(now / 120_000) % 5 === 4. */
export const isDeliveryTick = (nowMs: number): boolean => Math.floor(nowMs / DELIVERY_LANE.TICK_MS) % DELIVERY_LANE.EVERY === DELIVERY_LANE.OFFSET;

export interface DeliveryLaneResult {
  /** Regions read. */
  regions: number;
  /** Tasks whose line was written. */
  tasks: number;
  /** Pull requests read from GitHub. */
  prs: number;
  /** GitHub calls made. */
  calls: number;
  /** GitHub answers that nothing changed (304). */
  notModified: number;
  /** Pull requests GitHub asked to slow down for. */
  slowedDown: number;
  /** Pull request reads that failed (access or GitHub). */
  failedReads: number;
  /** Open or draft pull requests read: what a webhook would save. */
  open: number;
  /** Tasks left for a later run (fair shares or the deadline). */
  deferred: number;
  /** Tasks the seed pass marked due. */
  seeded: number;
  /** Regions that failed and were passed over. */
  regionsSkipped: Region[];
  skipped?: "switch" | "tick" | "memory";
}

export interface DeliveryLaneDeps extends WorkStores {
  now?: () => Date;
  clock?: () => number;
  /** Run whatever the tick's number (tests). */
  anyTick?: boolean;
  memory?: () => { rss: number };
  memoryLimit?: () => number | null;
  regions?: readonly Region[];
  /** GitHub's fetch (tests). */
  fetch?: typeof fetch;
  /** This copy's GitHub App (tests); undefined reads it from the environment. */
  app?: Pick<GitHubAppConfig, "appId" | "privateKey"> | null;
  /** This copy's build values and environment (tests). */
  facts?: BuildFacts;
  readEnv?: EnvReader;
  copyId?: string;
  /** Whether a switch that is on here is kept for some brands (tests). */
  heldBack?: (name: string) => boolean;
}

/** Whether a switch on here is kept for some brands: a metered feature its code checks is held back by grants or plans. */
export function switchHeldBack(name: string): boolean {
  return featuresOfSwitch(name).some(heldBackHere);
}

/**
 * This copy as the line reads it: the counted commit and switch readings, and the live build values
 * for anything not counted yet. A read whose copy can't show the lane ran within the day
 * (laneStopped: no document, never written or lost, or one the lane last wrote more than a day ago,
 * as for Check now before the lane's first run
 * back, Check now that read the document just before that run recorded it, or a run whose copy
 * write failed and whose second read finds the document as it was) reads as that first run back:
 * its resumedAt is now, so every pull request not seen whole since reads as a baseline, and it reads
 * this copy as that run counts it, the build's commit and switches as they are, never the
 * document's older count. So what it sees whole was seen against the commit and switches the lane
 * counts from its return, and a rollout or a switch changed while the lane was stopped is never a
 * move from it. No run records that return (unrecorded): its reads set no seenAt, so none is a base
 * for a later run, though Check now may come just after the start of the run that records the
 * return, served by an instance of another build. A switch the document doesn't keep yet is read live only from a build of the commit
 * it counts: an instance on any other build (a rollout's new one before its second reading, or one
 * still on the build before) can't say (null), as its build says nothing of that commit's, and the
 * line writes nothing until a read that can (nextDelivery).
 */
export function lineCopyOf(copy: DeliveryCopy | null, facts: BuildFacts, now: Date, readEnv?: EnvReader, heldBack: (name: string) => boolean = switchHeldBack): LineCopy {
  const counted = laneStopped(copy, now) ? null : copy;
  return {
    commit: counted ? counted.commit : facts.commit,
    ownRepo: ownRepo(facts),
    switchOf: (name) => {
      const s = counted?.switches[name];
      if (s) return { state: s.on === null ? "not_here" : s.on ? "on" : "off", since: s.since };
      if (counted && counted.commit !== facts.commit) return null;
      return { state: switchReading(name, readEnv, facts), since: null };
    },
    heldBack,
    resumedAt: counted ? (counted.resumedAt ?? null) : now.toISOString(),
    ...(counted ? {} : { unrecorded: true as const }),
  };
}

type PrLink = Extract<TypedLink, { kind: "pull_request" }>;

/** Where one repository is read from: a brand's App installation and GitHub's id for it, or why there is none. */
type RepoAccess =
  | { ok: true; brandId: string; installationId: number; repoId: number; accepted: boolean | null }
  | { ok: false; why: DeliveryReadWhy; brandLeft?: boolean };

/** What one run (or one Check now) shares: GitHub, this copy, caches and counts. */
export interface ReadRun {
  stores: WorkStores;
  app: Pick<GitHubAppConfig, "appId" | "privateKey"> | null;
  fetch: typeof fetch;
  clock: () => number;
  now: Date;
  deadlineMs: number;
  copy: LineCopy;
  tool: DeliveryTool;
  result: DeliveryLaneResult;
  tenants: Map<string, Promise<Tenant | null>>;
  homes: Map<string, Promise<string | null>>;
  orgBrands: Map<string, Promise<string[]>>;
  gates: Map<number, Promise<DeliveryGate>>;
  /** Tokens by installation and repository, so a repository off the install is asked once a run. */
  tokens: Map<string, Promise<DeliveryToken>>;
  noted: Set<string>;
  /** An installation GitHub asked to slow down for, until when. */
  slowUntil: Map<number, string>;
}

export function emptyLaneResult(): DeliveryLaneResult {
  return { regions: 0, tasks: 0, prs: 0, calls: 0, notModified: 0, slowedDown: 0, failedReads: 0, open: 0, deferred: 0, seeded: 0, regionsSkipped: [] };
}

/** A run's shared state. `fetch` is wrapped to count GitHub's calls and 304s. */
export function newReadRun(opts: {
  stores: WorkStores;
  app: Pick<GitHubAppConfig, "appId" | "privateKey"> | null;
  fetch?: typeof fetch;
  clock: () => number;
  now: Date;
  deadlineMs: number;
  copy: LineCopy;
  tool: DeliveryTool;
  result?: DeliveryLaneResult;
}): ReadRun {
  const result = opts.result ?? emptyLaneResult();
  const base = opts.fetch ?? fetch;
  const counted = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    result.calls += 1;
    const res = await base(input, init);
    if (res.status === 304) result.notModified += 1;
    return res;
  }) as typeof fetch;
  return {
    stores: opts.stores,
    app: opts.app,
    fetch: counted,
    clock: opts.clock,
    now: opts.now,
    deadlineMs: opts.deadlineMs,
    copy: opts.copy,
    tool: opts.tool,
    result,
    tenants: new Map(),
    homes: new Map(),
    orgBrands: new Map(),
    gates: new Map(),
    tokens: new Map(),
    noted: new Set(),
    slowUntil: new Map(),
  };
}

function cached<K, V>(map: Map<K, Promise<V>>, key: K, load: () => Promise<V>): Promise<V> {
  let p = map.get(key);
  if (!p) {
    p = load();
    map.set(key, p);
  }
  return p;
}

const tenantOf = (run: ReadRun, id: string) => cached(run.tenants, id, () => getTenantById(id, run.stores.controlDb).catch(() => null));
const homeOf = (run: ReadRun, t: Tenant) => cached(run.homes, t.id, () => brandWorkHome(t, run.stores.controlDb).catch(() => null));
const brandsOfOrg = (run: ReadRun, organisationId: string) =>
  cached(run.orgBrands, organisationId, async () => (await getOrganisation(organisationId, run.stores.controlDb).catch(() => null))?.brandIds ?? []);

const WHY_RANK: Record<"no_app" | "classic" | "not_installed", number> = { no_app: 0, classic: 1, not_installed: 2 };

/**
 * The connection one pull request is read through. The task's brand, or for a whole business task
 * the brand it was added from and then its organisation's brands, each used only when its Work is
 * kept under the task's organisation, it isn't suspended, and its App connection lists the repo.
 */
async function accessFor(run: ReadRun, task: WorkTask, link: PrLink): Promise<RepoAccess> {
  if (link.provider !== "github") return { ok: false, why: "gitlab" };
  const ids = task.brandId ? [task.brandId] : [...new Set([task.addedFrom, ...(await brandsOfOrg(run, task.organisationId))])];
  const wanted = link.repo.trim().toLowerCase();
  let why: keyof typeof WHY_RANK = "no_app";
  let brandLeft = false;
  for (const id of ids) {
    const t = await tenantOf(run, id);
    if (!t || t.status === "suspended") continue;
    if ((await homeOf(run, t)) !== task.organisationId) {
      if (task.brandId) brandLeft = true;
      continue;
    }
    const conn = t.gitConnections?.github;
    if (!conn) continue;
    if (conn.kind !== "app" || !conn.installationId) {
      if (WHY_RANK.classic > WHY_RANK[why]) why = "classic";
      continue;
    }
    const repo = conn.seenRepos?.repos.find((r) => r.fullPath.toLowerCase() === wanted);
    if (!repo) {
      why = "not_installed";
      continue;
    }
    return { ok: true, brandId: t.id, installationId: conn.installationId, repoId: repo.id, accepted: conn.delivery?.accepted ?? null };
  }
  return { ok: false, why, ...(brandLeft ? { brandLeft } : {}) };
}

/** The installation's gate, once a run, and the connection's note when its acceptance changed. */
async function gateFor(run: ReadRun, access: Extract<RepoAccess, { ok: true }>): Promise<DeliveryGate> {
  if (!run.app) return { ok: false, why: "app_missing", code: "github_app_not_configured", account: null };
  const app = run.app;
  const gate = await cached(run.gates, access.installationId, () =>
    installationDeliveryGate(access.installationId, app, run.fetch, { deadline: run.deadlineMs, now: run.clock }),
  );
  const accepted = gate.ok ? true : gate.why === "permission" ? false : null;
  const noteKey = `${access.brandId}:${access.installationId}`;
  if (accepted !== null && accepted !== access.accepted && !run.noted.has(noteKey)) {
    run.noted.add(noteKey);
    await noteTenantGitDelivery(access.brandId, access.installationId, accepted, run.stores.controlDb, run.now).catch((err: unknown) => {
      console.warn(`[delivery] connection note failed: ${err instanceof Error ? err.message.slice(0, 120) : "error"}`);
    });
  }
  return gate;
}

const timeLeft = (run: ReadRun): number => run.deadlineMs - run.clock();
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** What one pull request needs from GitHub this run, from what the line holds, what it watches and when its pull is read. */
function needsOf(link: PrLink, prev: DeliveryPr | undefined, run: ReadRun, watch: LineWatch, pulls: PullPlan): { pull: boolean; checks: boolean; compare: boolean } {
  const pull = pullDue(prev, pulls);
  const checks = prev?.state === "merged" && checksDue(prev, run.now) !== null;
  const compare = prev?.state === "merged" && compareDue(link, prev, run.copy, run.now, watch, { checkNow: run.tool === "check_now" }) !== null;
  return { pull, checks, compare };
}

/** A failed read (counted once the task is written). */
function failed(why: DeliveryReadWhy, extra: { until?: string | null; account?: string | null; brandLeft?: boolean } = {}): PrFetch {
  return { failed: { why, ...extra } };
}

/** The pull request's reads from GitHub, with a token for its one repository: its pull when planned, then its checks and compare. Every call checks the deadline. */
async function readFromGitHub(run: ReadRun, link: PrLink, prev: DeliveryPr | undefined, access: Extract<RepoAccess, { ok: true }>, watch: LineWatch, pull: boolean): Promise<PrFetch> {
  const app = run.app!;
  const tok = await cached(run.tokens, `${access.installationId}:${access.repoId}`, () =>
    deliveryToken(access.installationId, access.repoId, app, run.fetch, { deadline: run.deadlineMs, now: run.clock }),
  );
  if (!tok.ok) return isDeadlineCut(tok.code) ? { cut: true } : failed(tok.why === "not_installed" ? "not_installed" : "error");
  const [owner, name] = link.repo.split("/") as [string, string];
  const opts: DeliveryReadOpts = {
    token: tok.token,
    fetch: run.fetch,
    deadline: run.deadlineMs,
    now: run.clock,
    onUnauthorized: () => forgetDeliveryToken(access.installationId, access.repoId),
  };
  const out: PrFetch = {};
  let slow: string | null = null;
  const stop = (why: DeliveryReadWhy, until?: string): PrFetch => {
    if (why === "slow_down" && until) run.slowUntil.set(access.installationId, until);
    return { ...out, ...failed(why, until ? { until } : {}) };
  };
  // The run's own deadline, not GitHub: keep what was read, and read the rest next run.
  const cut = (): PrFetch => ({ ...out, ...(slow ? { slowDownUntil: slow } : {}), cut: true });
  run.result.prs += 1;

  // The pull request itself, while it is new, open or closed, when its plan reads it (pullDue).
  let pr: Pick<DeliveryPr, "state" | "headSha" | "mergeCommit" | "mergedAt" | "checks" | "here" | "title"> = prev ?? { state: null, headSha: null, mergeCommit: null, mergedAt: null, checks: null, here: null, title: null };
  if (pull) {
    const r = await readPull(owner, name, link.number, prev?.etag.pr, opts);
    if (r.kind === "not_found") return stop("not_found");
    if (r.kind === "slow_down") return stop("slow_down", r.until);
    if (r.kind === "error") return isDeadlineCut(r.code) ? cut() : stop("error");
    slow = r.slowDownUntil;
    if (r.kind === "ok") {
      out.pull = { value: r.value, etag: r.etag };
      pr = { ...pr, state: r.value.state, headSha: r.value.headSha, mergeCommit: r.value.mergeCommit, mergedAt: r.value.mergedAt, title: r.value.title };
    } else {
      out.pull = "unchanged";
    }
  }
  if (pr.state === "open" || pr.state === "draft") run.result.open += 1;

  // Its checks: the head commit's while open, the merge commit's until they settle.
  const target = checksDue(pr, run.now);
  if (target) {
    const same = prev?.checks?.on === target.on && prev.checks.sha === target.sha;
    const etags = same ? { runs: prev!.etag.runs, suites: prev!.etag.suites, status: prev!.etag.status } : {};
    const r = await readCommitChecks(owner, name, target.sha, etags, opts);
    if (r.kind === "slow_down") return stop("slow_down", r.until);
    if (r.kind === "error" && isDeadlineCut(r.code)) return cut();
    if (r.kind === "not_found" || r.kind === "error") return stop("error");
    slow = r.slowDownUntil ?? slow;
    out.checks = r.kind === "ok" ? { on: target.on, sha: target.sha, value: r.value, etags: r.etags } : same ? "unchanged" : undefined;
  }

  // Whether this copy runs the merge commit: once for each commit this copy runs.
  const cmp = compareDue(link, { ...pr, here: prev?.here ?? null }, run.copy, run.now, watch, { checkNow: run.tool === "check_now" });
  if (cmp) {
    const r = await compareCommits(owner, name, cmp.base, cmp.head, opts);
    if (r.kind === "slow_down") return stop("slow_down", r.until);
    if (r.kind === "error" && isDeadlineCut(r.code)) return cut();
    const here = compareHere(r);
    if (here) out.here = { result: here, comparedWith: cmp.head };
    else return stop("error");
    if (r.kind === "ok") slow = r.slowDownUntil ?? slow;
  }
  if (slow) {
    out.slowDownUntil = slow;
    run.slowUntil.set(access.installationId, slow);
  }
  return out;
}

/** The write as the system, today in the task's brand's time zone. */
async function writeFor(run: ReadRun, task: WorkTask): Promise<{ write: WorkWrite; timeZone: string }> {
  const t = await tenantOf(run, task.brandId ?? task.addedFrom);
  const timeZone = zoneOf(t?.timeZone);
  return { write: { source: { who: { kind: "system", id: null }, tool: run.tool, session: null }, at: run.now.toISOString(), day: dayIn(run.now, timeZone) }, timeZone };
}

/** A task's plan for this run: each pull request's access, and how many it reads from GitHub. */
export interface TaskPlan {
  task: WorkTask;
  /** By pull request key: what was decided without GitHub (a failure), or the access to read it with, and whether its pull is read. */
  prs: Array<{ key: string; link: PrLink; prev: DeliveryPr | undefined; local: PrFetch | null; access: Extract<RepoAccess, { ok: true }> | null; pull?: boolean }>;
  /** The installation the task's first read goes through, or null when it reads nothing from GitHub. */
  installationId: number | null;
  /** The task's brand is suspended: not read at all, and looked at again in a day. */
  skip: boolean;
  /** What the line watches, from the task as listed: its reads are planned from it. */
  watch: LineWatch;
}

/**
 * Plan one task's reads: for each pull request that needs GitHub (its pull, when pullDue says from
 * the task as stored; merge checks not settled; or a compare due with this copy's commit), where it
 * is read from, or why it can't be. A pull request that needs nothing from GitHub is worked out from
 * what the line holds; while it keeps a title, its access is looked at from what YouGrow keeps,
 * with no GitHub call, so the title can be cleared.
 */
export async function planTask(run: ReadRun, task: WorkTask): Promise<TaskPlan> {
  const prs: TaskPlan["prs"] = [];
  let installationId: number | null = null;
  const watch = watchOf(task);
  const pulls = pullPlanOf(task, run.copy, run.now, run.tool === "check_now");
  if (task.brandId) {
    const t = await tenantOf(run, task.brandId);
    if (t?.status === "suspended") return { task, prs, installationId, skip: true, watch };
  }
  const seen = new Set<string>();
  for (const l of task.typedLinks) {
    if (l.kind !== "pull_request") continue;
    const key = typedLinkKey(l);
    if (seen.has(key)) continue;
    seen.add(key);
    const prev = task.delivery?.prs.find((p) => p.key === key);
    const until = prev && !prev.read.ok && prev.read.why === "slow_down" ? prev.read.until : undefined;
    if (until && until > run.now.toISOString()) {
      prs.push({ key, link: l, prev, local: null, access: null });
      continue;
    }
    const needs = needsOf(l, prev, run, watch, pulls);
    if (!needs.pull && !needs.checks && !needs.compare) {
      // Nothing to read on GitHub. A kept title still needs access, looked at from what YouGrow
      // keeps with no GitHub call, so it is cleared 30 days after access ends.
      let local: PrFetch | null = null;
      if (prev && prev.title !== null) {
        const access = await accessFor(run, task, l);
        local = access.ok ? { reached: { accepted: access.accepted } } : { failed: { why: access.why, ...(access.brandLeft ? { brandLeft: true } : {}) } };
      }
      prs.push({ key, link: l, prev, local, access: null });
      continue;
    }
    const access = await accessFor(run, task, l);
    if (!access.ok) {
      prs.push({ key, link: l, prev, local: { failed: { why: access.why, ...(access.brandLeft ? { brandLeft: true } : {}) } }, access: null });
      continue;
    }
    installationId ??= access.installationId;
    prs.push({ key, link: l, prev, local: null, access, pull: needs.pull });
  }
  return { task, prs, installationId, skip: false, watch };
}

/**
 * Read one planned task from GitHub and write its line. Returns done false when it was left for
 * later, with what left it (the deadline, which fair share said no, or a switch this read can't say
 * about), and true when it was written or found unchanged.
 */
export async function readPlannedTask(run: ReadRun, plan: TaskPlan, shares?: Shares): Promise<{ done: boolean; left?: ShareRefusal | "deadline" | "unread"; recorded?: DeliveryRecorded }> {
  const { task } = plan;
  if (timeLeft(run) < DELIVERY_LANE.MIN_LEFT_MS) return { done: false, left: "deadline" };
  // A switch this read can't say about (switchesUnread): its write can't land, so no GitHub read is
  // spent on it. It keeps its due time, and the next run reads it first.
  if (switchesUnread(task, run.copy)) return { done: false, left: "unread" };
  const reads = new Map<string, PrFetch>();
  const gated: Array<TaskPlan["prs"][number] & { access: Extract<RepoAccess, { ok: true }> }> = [];
  for (const p of plan.prs) {
    if (p.local) {
      reads.set(p.key, p.local);
      continue;
    }
    if (!p.access) continue;
    const slowUntil = run.slowUntil.get(p.access.installationId);
    if (slowUntil && slowUntil > run.now.toISOString()) {
      reads.set(p.key, failed("slow_down", { until: slowUntil }));
      continue;
    }
    const gate = await gateFor(run, p.access);
    if (!gate.ok) {
      reads.set(p.key, isDeadlineCut(gate.code) ? { cut: true } : failed(gate.why, { account: gate.account }));
      continue;
    }
    gated.push({ ...p, access: p.access });
  }
  const failedOnly = gated.length === 0 && [...reads.values()].some((r) => r.failed);
  const refused = shares ? shares.claim(task.organisationId, gated.length, failedOnly) : null;
  if (refused) return { done: false, left: refused };
  for (const p of gated) {
    if (timeLeft(run) < DELIVERY_LANE.MIN_LEFT_MS) {
      reads.set(p.key, { cut: true });
      continue;
    }
    const slowUntil = run.slowUntil.get(p.access.installationId);
    if (slowUntil && slowUntil > run.now.toISOString()) {
      reads.set(p.key, failed("slow_down", { until: slowUntil }));
      continue;
    }
    reads.set(p.key, await readFromGitHub(run, p.link, p.prev, p.access, plan.watch, p.pull ?? pullDue(p.prev)));
  }
  for (const r of reads.values()) {
    if (!r.failed) continue;
    run.result.failedReads += 1;
    if (r.failed.why === "slow_down") run.result.slowedDown += 1;
  }
  // A read the run's deadline cut short is read again next run, whatever the line would wait for.
  const cutShort = [...reads.values()].some((r) => r.cut);
  const nextRun = new Date(run.now.getTime() + DELIVERY_CADENCE.everyRunMs).toISOString();
  const { write, timeZone } = await writeFor(run, task);
  const recorded = await recordWorkDelivery(
    task.organisationId,
    task.id,
    task.region,
    (current) => {
      // The reads were planned from the task as listed: another write that landed since is newer, and these write nothing.
      if (!readsFit(current.delivery, task.delivery)) return null;
      const out = nextDelivery({ task: current, reads, copy: run.copy, timeZone, now: run.now });
      // A switch this read can't say about: nothing is written, and the task stays due for the next run.
      if (out.unread) return null;
      const nextAt = cutShort && (out.nextAt === null || out.nextAt > nextRun) ? nextRun : out.nextAt;
      return { delivery: out.delivery, nextAt, rows: out.rows, ...(out.moveCheck ? { check: out.moveCheck } : {}) };
    },
    write,
    run.stores,
  );
  if (recorded.ok) run.result.tasks += 1;
  return { done: true, recorded };
}

/** What a fair share refused: the run's reads, the organisation's, or the run's failed-read writes. */
export type ShareRefusal = "run" | "org" | "failed";

/** The run's fair shares: readable pull requests a run and per organisation, and failed-read writes. */
export class Shares {
  private run = 0;
  private failedWrites = 0;
  private readonly orgs = new Map<string, number>();
  constructor(
    private readonly runMax: number = DELIVERY_LANE.RUN_PRS,
    private readonly orgMax: number = DELIVERY_LANE.ORG_PRS,
    private readonly failedMax: number = DELIVERY_LANE.FAILED_WRITES,
  ) {}

  /** Take `prs` reads for an organisation, or a failed-read write; false when the run or the organisation is full. */
  take(organisationId: string, prs: number, failedOnly: boolean): boolean {
    return this.claim(organisationId, prs, failedOnly) === null;
  }

  /** As take, saying which share refused, or null when it took them. */
  claim(organisationId: string, prs: number, failedOnly: boolean): ShareRefusal | null {
    if (prs === 0) {
      if (!failedOnly) return null;
      if (this.failedWrites >= this.failedMax) return "failed";
      this.failedWrites += 1;
      return null;
    }
    const org = this.orgs.get(organisationId) ?? 0;
    if (org + prs > this.orgMax) return "org";
    if (this.run + prs > this.runMax) return "run";
    this.run += prs;
    this.orgs.set(organisationId, org + prs);
    return null;
  }
}

/** Seed one region from its cursor: tasks linking a pull request the line never read are marked due. */
async function seedRegion(region: Region, cursor: SeedCursor, run: ReadRun): Promise<SeedCursor> {
  const at = run.now.toISOString();
  let after = cursor.after;
  for (let page = 0; page < DELIVERY_LANE.SEED_PAGES && timeLeft(run) > DELIVERY_LANE.MIN_LEFT_MS; page += 1) {
    const r = await pageWorkTasksForDeliverySeed(region, after, DELIVERY_LANE.SEED_PAGE, run.stores);
    const ids = r.tasks.filter(needsSeed).map((t) => t.id);
    if (ids.length) run.result.seeded += await deferWorkDeliveries(region, ids, at, run.stores);
    after = r.last ?? after;
    if (!r.full) return { after, doneAt: at };
  }
  return { after, doneAt: null };
}

/** A task linking a pull request the line hasn't been asked to read: never marked, or stopped before a new link. */
export function needsSeed(t: Pick<WorkTask, "typedLinks" | "delivery" | "deliveryNextAt">): boolean {
  const keys = t.typedLinks.filter((l) => l.kind === "pull_request").map(typedLinkKey);
  if (!keys.length) return false;
  if (t.deliveryNextAt === undefined) return true;
  if (t.deliveryNextAt !== null) return false;
  return keys.some((k) => !t.delivery?.prs.some((p) => p.key === k));
}

/** The due tasks of one region, at most PAGES pages; those that don't parse are put off a day. */
async function dueIn(region: Region, run: ReadRun): Promise<WorkTask[]> {
  const tasks: WorkTask[] = [];
  const unreadable: string[] = [];
  let after: DueCursor | null = null;
  for (let page = 0; page < DELIVERY_LANE.PAGES; page += 1) {
    const r = await listDueWorkDeliveries(region, run.now, { limit: DELIVERY_LANE.PAGE, after }, run.stores);
    tasks.push(...r.tasks);
    unreadable.push(...r.unreadable);
    if (!r.full || !r.next) break;
    after = r.next;
  }
  if (unreadable.length) await deferWorkDeliveries(region, unreadable, new Date(run.now.getTime() + DAY).toISOString(), run.stores);
  return tasks;
}

/** The lane's run: the copy, the seed pass, the due tasks, their reads and writes. */
export async function runDeliveryLane(opts: { deadlineMs: number }, deps: DeliveryLaneDeps = {}): Promise<DeliveryLaneResult> {
  const result = emptyLaneResult();
  if (!isWorkDeliveryEnabled()) return { ...result, skipped: "switch" };
  const now = (deps.now ?? (() => new Date()))();
  const clock = deps.clock ?? Date.now;
  if (!deps.anyTick && !isDeliveryTick(now.getTime())) return { ...result, skipped: "tick" };
  const rss = (deps.memory ?? (() => process.memoryUsage()))().rss;
  if (memoryTooHigh(rss, (deps.memoryLimit ?? containerMemoryLimit)(), { maxMiB: DELIVERY_LANE.RSS_MAX_MIB, share: DELIVERY_LANE.LIMIT_SHARE })) {
    console.log("[delivery] skipped: memory");
    return { ...result, skipped: "memory" };
  }
  const stores: WorkStores = { regionDb: deps.regionDb, controlDb: deps.controlDb };
  const facts = deps.facts ?? buildFacts();
  const app = deps.app === undefined ? githubAppConfig() : deps.app;
  const copyId = deps.copyId ?? copyDocId();

  // The copy as it was, for the seed cursors: the run that writes it comes once the due tasks are known.
  const before = await readDeliveryCopy(copyId, deps.controlDb).catch(() => null);
  const restart = !before?.laneRanAt || now.getTime() - Date.parse(before.laneRanAt) > DELIVERY_LANE.SEED_RESTART_MS;
  const run = newReadRun({ stores, app, fetch: deps.fetch, clock, now, deadlineMs: opts.deadlineMs, copy: lineCopyOf(before, facts, now, deps.readEnv, deps.heldBack), tool: "delivery_lane", result });

  // Whether the App asks for the reads, once a run (kept 10 minutes per instance).
  let appReads: boolean | null = null;
  if (app) {
    appReads = await appDeliveryReads(app, run.fetch, { deadline: opts.deadlineMs, now: clock }).catch((err: unknown) => {
      console.warn(`[delivery] app reads unknown: ${err instanceof Error ? err.message.slice(0, 80) : "error"}`);
      return null;
    });
  }

  const seed: Partial<Record<Region, SeedCursor>> = {};
  const due: WorkTask[] = [];
  for (const region of deps.regions ?? provisionedRegions()) {
    try {
      const kept = restart ? null : (before?.seed[region] ?? null);
      // A pass that finished more than a day ago runs again, so no link is left unmarked for long.
      const swept = kept?.doneAt ? now.getTime() - Date.parse(kept.doneAt) > DELIVERY_LANE.SEED_SWEEP_MS : false;
      const from = kept && !swept ? kept : { after: null, doneAt: null };
      seed[region] = from.doneAt ? from : await seedRegion(region, from, run);
      due.push(...(await dueIn(region, run)));
      result.regions += 1;
    } catch (err) {
      result.regionsSkipped.push(region);
      console.warn(`[delivery] region ${region} skipped: ${err instanceof Error ? err.message.slice(0, 120) : "error"}`);
    }
  }

  // Oldest first across regions, so a task left for later is ahead of everything just read wherever it is.
  due.sort((a, b) => cmp(a.deliveryNextAt ?? "", b.deliveryNextAt ?? "") || cmp(a.id, b.id));

  // This copy, recorded once: the switches the due tasks name, and the seed cursors with it. Only a
  // task whose pull request in this copy's own repo the line has read through the brand's own App
  // has its switches read here (switchesOf), so another product's switch names, or a link's name
  // alone, are never asked about, and one organisation asks about at most 50 a run. Only a line that
  // follows its switches asks (its task open, or a merge within its watch): a finished line's daily
  // look never keeps a name, so names only resting lines give leave after 30 days.
  const named = new Map<string, Set<string>>();
  for (const t of due) {
    const read = t.typedLinks.some((l) => l.kind === "pull_request" && isOwnPr(l, run.copy) && (t.delivery?.prs.find((p) => p.key === typedLinkKey(l))?.state ?? null) !== null);
    if (!read || !followsSwitches(t, run.copy, now)) continue;
    const names = named.get(t.organisationId) ?? new Set<string>();
    for (const l of t.typedLinks) if (l.kind === "switch" && l.name && names.size < DELIVERY_LANE.ORG_SWITCH_NAMES) names.add(l.name);
    named.set(t.organisationId, names);
  }
  const switchNames = [...named.values()].flatMap((names) => [...names]);
  try {
    const step = await observeCopy(now, {
      facts,
      id: copyId,
      readEnv: deps.readEnv,
      switchNames,
      appReads,
      write: (id, plan) =>
        writeDeliveryCopy(
          id,
          (cur) => {
            const next = plan(cur);
            return next ? { ...next, seed: { ...next.seed, ...seed } } : next;
          },
          deps.controlDb,
        ),
    });
    run.copy = lineCopyOf(step.copy, facts, now, deps.readEnv, deps.heldBack);
  } catch (err) {
    console.warn(`[delivery] copy not recorded: ${err instanceof Error ? err.message.slice(0, 120) : "error"}`);
    // A write that answered with an error may have gone through: read the document again, so the run
    // reads this copy as the document holds it. A run that can't read it either reads no task: it
    // can't tell what the next run will count, and a reading of the build's commit and switches with
    // a return no run recorded would be a base the next run moves from with the document's older
    // count. Every task stays due, so the next run reads it first.
    const again = await readDeliveryCopy(copyId, deps.controlDb).then(
      (copy) => ({ copy }),
      () => null,
    );
    if (!again) {
      console.warn("[delivery] copy not read: no task read this run");
      result.deferred = due.length;
      return result;
    }
    run.copy = lineCopyOf(again.copy, facts, now, deps.readEnv, deps.heldBack);
  }

  // Plan every due task, then read them by installation: 4 at once, one call at a time within each.
  const shares = new Shares();
  const plans = await mapLimit(due, 8, (t) =>
    planTask(run, t).catch((err: unknown): TaskPlan => {
      console.warn(`[delivery] task not planned: ${err instanceof Error ? err.message.slice(0, 120) : "error"}`);
      return { task: t, prs: [], installationId: null, skip: true, watch: { step: null, lastOnAt: null, open: true } };
    }),
  );
  const groups = new Map<string, TaskPlan[]>();
  const skippedIds = new Map<Region, string[]>();
  for (const p of plans) {
    if (p.skip) {
      skippedIds.set(p.task.region, [...(skippedIds.get(p.task.region) ?? []), p.task.id]);
      continue;
    }
    const key = p.installationId === null ? "local" : String(p.installationId);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  // Left for a later run by the run's own limits (its 60 reads, failed-read writes, the deadline):
  // their due time stays as it was, older than a minute from now, so the next run reads them before
  // the tasks this run just read. Left by their organisation's share: just after this run, still
  // ahead of the tasks just read, but behind every task due before it. Each keeps its place in the
  // due order (a millisecond apart), so those that waited longest stay ahead of those read a run
  // before and none is left for ever. An organisation with more than 300 due in a region still fills
  // that region's list, read oldest first, so the others there wait about a run for each 300 of its
  // tasks due before theirs (ADR-0038, Gaps we accept).
  let left = 0;
  const orgLeft: Array<{ region: Region; id: string; place: number }> = [];
  const placeOf = new Map(due.map((t, i) => [`${t.region}/${t.id}`, i]));
  const retry: Array<{ region: Region; id: string }> = [];
  await mapLimit([...groups.values()], DELIVERY_LANE.AT_ONCE, async (group) => {
    for (const p of group) {
      try {
        const r = await readPlannedTask(run, p, shares);
        if (!r.done) left += 1;
        if (r.left === "org") orgLeft.push({ region: p.task.region, id: p.task.id, place: placeOf.get(`${p.task.region}/${p.task.id}`) ?? due.length });
      } catch (err) {
        // A line the store won't keep fails the same way next run: it waits a day, not a minute.
        if (err instanceof TenantValidationError) skippedIds.set(p.task.region, [...(skippedIds.get(p.task.region) ?? []), p.task.id]);
        else retry.push({ region: p.task.region, id: p.task.id });
        console.warn(`[delivery] task not written: ${err instanceof Error ? err.message.slice(0, 120) : "error"}`);
      }
    }
  });

  // A write that failed is tried at the next run, beside the tasks just read, so it never holds the front.
  const nextRun = new Date(now.getTime() + MINUTE).toISOString();
  const dayLater = new Date(now.getTime() + DAY).toISOString();
  for (const region of new Set(retry.map((l) => l.region))) {
    await deferWorkDeliveries(region, retry.filter((l) => l.region === region).map((l) => l.id), nextRun, stores).catch(() => 0);
  }
  // At most 300 due a region (3 pages of 100), so the last of them still waits well under the minute to nextRun.
  await mapLimit(orgLeft, 8, (l) => deferWorkDeliveries(l.region, [l.id], new Date(now.getTime() + 1 + l.place).toISOString(), stores).catch(() => 0));
  for (const [region, ids] of skippedIds) await deferWorkDeliveries(region, ids, dayLater, stores).catch(() => 0);
  result.deferred = left + retry.length;
  return result;
}

/** A task's reads with a run of its own, as Check now asks: no fair shares, within the deadline. */
export async function readTaskNow(task: WorkTask, opts: { deadlineMs: number; tool: DeliveryTool }, deps: DeliveryLaneDeps = {}): Promise<{ recorded: DeliveryRecorded | null; result: DeliveryLaneResult }> {
  const now = (deps.now ?? (() => new Date()))();
  const clock = deps.clock ?? Date.now;
  const facts = deps.facts ?? buildFacts();
  const app = deps.app === undefined ? githubAppConfig() : deps.app;
  // A copy read that fails reads nothing: Check now answers with the line as it is, and the lane
  // reads the task on its own (as when the lane can't read or record this copy).
  const read = await readDeliveryCopy(deps.copyId ?? copyDocId(), deps.controlDb).then(
    (copy) => ({ copy }),
    () => null,
  );
  if (!read) return { recorded: null, result: emptyLaneResult() };
  const copy = read.copy;
  const run = newReadRun({
    stores: { regionDb: deps.regionDb, controlDb: deps.controlDb },
    app,
    fetch: deps.fetch,
    clock,
    now,
    deadlineMs: opts.deadlineMs,
    copy: lineCopyOf(copy, facts, now, deps.readEnv, deps.heldBack),
    tool: opts.tool,
  });
  const plan = await planTask(run, task);
  if (plan.skip) return { recorded: null, result: run.result };
  const r = await readPlannedTask(run, plan);
  return { recorded: r.recorded ?? null, result: run.result };
}
