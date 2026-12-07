import type { WorkStores } from "@/lib/tenant";
import { deliveryToken, forgetDeliveryToken, githubAppConfig, installationDeliveryGate, type GitHubAppConfig } from "@/lib/integrations/githubApp";
import { isDeadlineCut, listClosedPulls, readCheckNames, readStatusContexts, type ClosedPull, type ListCut, type ListReadOpts } from "@/lib/integrations/githubDelivery";
import { LOOP_RULES } from "@/lib/loops/registry";
import { classifyWeek, inferBranch, type RepoChecks, type RepoPull, type RepoWeekPulls, type RepoWindow } from "@/lib/loops/retro/repo";
import { isWorkDeliveryEnabled } from "../flags";
import { mapLimit } from "../scope";
import { newAccessRun, repoAccess } from "./access";
import { buildFacts, ownRepo, type BuildFacts } from "./copy";

/**
 * The weekly retro's read of this copy's own repo (learning loops step 6, section 5 of the plan),
 * through Work's delivery line's door: its access walk (repoAccess), the installation's gate and a
 * delivery token for the one repo, which reads pull requests, checks, commit statuses and metadata
 * and never contents (ADR-0030, ADR-0038 decision 5). Server only. Plain data out, and no write: it
 * never writes delivery state or the connection's note (it calls the gate itself, not the lane's).
 *
 * 1. WORK_DELIVERY_ENABLED, this copy's repo (ownRepo: LOOPS_SOURCE_REPO, else the build's), and a
 *    brand of the home organisation whose App connection lists it. The repo id comes from that list:
 *    no metadata call.
 * 2. The gate (the App asks for the reads, the installation accepted them), then the token.
 * 3. The closed pull requests, most recently updated first, back to 3 days before the closed week
 *    (4 weeks on the first run), at most 3 pages (5 on the first run).
 * 4. The branch (an operator's pick, else inferred), the week's merges into it, then the names of
 *    checks that failed on their merge commits, newest first, at most 40, 2 at a time. A merge whose
 *    checks the delivery line already read as passing is skipped. Commit statuses are read only on
 *    a repo that uses them: probed on 3 merge commits, again every 4 weeks.
 *
 * The run shares the installation's hourly limit with the delivery line, so it stops at the first
 * answer under LOOP_RULES.repoReserve requests left, a slow down or the deadline, makes at most 72
 * calls, and reads in part: what was counted, and of how many, goes in the entry.
 */

export const SOURCE_REPO = {
  /** Pages of closed pull requests a run, and on the first run. */
  pages: 3,
  firstRunPages: 5,
  /** The listing reaches this many days before the closed week, so a merge listed late is still found. */
  slackDays: 3,
  /** The first run lists 4 weeks: the closed week and 3 before it. */
  firstRunDays: 21,
  /** Merge commits whose checks are read a run. */
  checkReads: 40,
  /** Calls at once. */
  atOnce: 2,
  /** GitHub calls a run, at most: gate and token included. */
  maxCalls: 72,
  /** Merge commits a run reads statuses on to learn whether the repo uses them, and how often it asks again. */
  statusProbe: 3,
  statusEveryDays: 28,
} as const;

const DAY_MS = 86_400_000;

/** Why the repo wasn't read, or was read in part: a code, never words (the retro's words say it). */
export type SourceRepoWhy =
  | "delivery_off"
  | "no_own_repo"
  | "no_app"
  | "classic"
  | "not_installed"
  | "app_missing"
  | "permission"
  | "calls"
  | ListCut
  | "error";

export interface SourceRepoInput {
  /** The home organisation, and the brand it was picked in (read first). */
  home: { organisationId: string; brandId: string };
  /** The closed week. */
  window: RepoWindow;
  /** No entry before this one: list 4 weeks, at most 5 pages. */
  firstRun: boolean;
  /** An operator's pick of branch; null infers it. */
  branch: string | null;
  /** Pull request numbers whose merge checks the delivery line read as passing: no name is needed. */
  passing: ReadonlySet<number>;
  /** Whether the repo uses commit statuses, as last read, and when. */
  statuses: { uses: boolean; at: string } | null;
  /** No call starts past this (the retro's REPO_BUDGET_MS). */
  deadlineMs: number;
}

export interface SourceRepoDeps {
  stores?: WorkStores;
  /** This copy's GitHub App (tests); undefined reads it from the environment. */
  app?: Pick<GitHubAppConfig, "appId" | "privateKey"> | null;
  fetch?: typeof fetch;
  clock?: () => number;
  now?: Date;
  facts?: BuildFacts;
  /** Requests to leave in the installation's hour (LOOP_RULES.repoReserve). */
  reserve?: number;
}

/** What the read gives the retro: plain data, nothing kept here. */
export type SourceRepoRead =
  | { state: "off" | "not_set_up" | "failed"; why: SourceRepoWhy; repo: string | null; account: string | null; calls: number }
  | {
      state: "read" | "partial";
      why: SourceRepoWhy | null;
      repo: string;
      /** The listing, classified only: titles and head branches go no further than the retro's pure classifier. */
      pulls: RepoPull[];
      /** The branch read, or null when nothing merged in the listing. */
      branch: string | null;
      week: RepoWeekPulls | null;
      checks: RepoChecks;
      /** Merges whose checks were read or skipped as passing, of the week's merges. */
      counted: { merges: number; of: number };
      /** Set when this run read whether the repo uses commit statuses. */
      statusesRead: { uses: boolean; at: string } | null;
      calls: number;
    };

export type ReadSourceRepo = (input: SourceRepoInput, deps?: SourceRepoDeps) => Promise<SourceRepoRead>;

const toPull = (p: ClosedPull): RepoPull => ({ number: p.number, title: p.title, headRef: p.headRef, headInRepo: p.headInRepo, base: p.base, mergedAt: p.mergedAt });

/** Read this copy's repo for the retro's closed week. Never throws: a source that fails is a state. */
export async function readSourceRepo(input: SourceRepoInput, deps: SourceRepoDeps = {}): Promise<SourceRepoRead> {
  let calls = 0;
  const base = deps.fetch ?? fetch;
  const counted = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    calls += 1;
    return base(url, init);
  }) as typeof fetch;
  const not = (state: "off" | "not_set_up" | "failed", why: SourceRepoWhy, repo: string | null, account: string | null = null): SourceRepoRead => ({ state, why, repo, account, calls });

  if (!isWorkDeliveryEnabled()) return not("off", "delivery_off", null);
  const repo = ownRepo(deps.facts ?? buildFacts());
  if (!repo) return not("not_set_up", "no_own_repo", null);
  const clock = deps.clock ?? Date.now;
  const now = deps.now ?? new Date(clock());
  try {
    const access = await repoAccess(newAccessRun(deps.stores ?? {}), { organisationId: input.home.organisationId, brandId: null, addedFrom: input.home.brandId }, { provider: "github", repo });
    if (!access.ok) return not("not_set_up", access.why === "classic" || access.why === "not_installed" ? access.why : "no_app", repo);
    const app = deps.app === undefined ? githubAppConfig() : deps.app;
    if (!app) return not("not_set_up", "app_missing", repo);
    const timing = { deadline: input.deadlineMs, now: clock };
    const gate = await installationDeliveryGate(access.installationId, app, counted, timing);
    if (!gate.ok) {
      if (gate.why === "error") return not("failed", isDeadlineCut(gate.code) ? "deadline" : "error", repo, gate.account);
      return not("not_set_up", gate.why, repo, gate.account);
    }
    const tok = await deliveryToken(access.installationId, access.repoId, app, counted, timing);
    if (!tok.ok) return tok.why === "not_installed" ? not("not_set_up", "not_installed", repo) : not("failed", isDeadlineCut(tok.code) ? "deadline" : "error", repo);

    const [owner, name] = repo.split("/") as [string, string];
    const opts: ListReadOpts = {
      token: tok.token,
      fetch: counted,
      deadline: input.deadlineMs,
      now: clock,
      reserve: deps.reserve ?? LOOP_RULES.repoReserve,
      onUnauthorized: () => forgetDeliveryToken(access.installationId, access.repoId),
    };
    const reach = (input.firstRun ? SOURCE_REPO.firstRunDays : SOURCE_REPO.slackDays) * DAY_MS;
    const since = new Date(Date.parse(input.window.from) - reach).toISOString();
    const listed = await listClosedPulls(owner, name, since, { ...opts, maxPages: input.firstRun ? SOURCE_REPO.firstRunPages : SOURCE_REPO.pages });
    if (listed.kind !== "ok") return not("failed", listed.kind === "slow_down" ? "slow_down" : isDeadlineCut(listed.code) ? "deadline" : "error", repo);

    const pulls = listed.pulls.map(toPull);
    const mergeCommit = new Map(listed.pulls.filter((p) => p.mergeCommit).map((p) => [p.number, p.mergeCommit!]));
    let why: SourceRepoWhy | null = listed.cut ?? (listed.belowReserve ? "reserve" : null);
    const branch = inferBranch(pulls, input.branch);
    const week = branch ? classifyWeek(pulls, input.window, branch) : null;
    const failed = new Map<number, string[]>();
    let skipped = 0;
    let statusesRead: { uses: boolean; at: string } | null = null;
    const stop = (w: SourceRepoWhy) => {
      why ??= w;
    };
    const canCall = (n: number) => {
      if (why && why !== "pages" && why !== "size") return false;
      if (clock() >= input.deadlineMs) {
        stop("deadline");
        return false;
      }
      if (calls + n > SOURCE_REPO.maxCalls) {
        stop("calls");
        return false;
      }
      return true;
    };
    const stoppedBy = (r: { kind: string; code?: string; belowReserve?: boolean }) => {
      if (r.kind === "slow_down") stop("slow_down");
      else if (r.kind !== "ok") stop(r.code && isDeadlineCut(r.code) ? "deadline" : "error");
      else if (r.belowReserve) stop("reserve");
    };

    const merges = week?.merges ?? [];
    // Whether the repo uses commit statuses: read again every 4 weeks, on up to 3 merge commits.
    let uses = input.statuses?.uses ?? false;
    const stale = !input.statuses || Date.parse(input.statuses.at) <= now.getTime() - SOURCE_REPO.statusEveryDays * DAY_MS;
    const probe = merges.filter((m) => mergeCommit.has(m.number)).slice(0, SOURCE_REPO.statusProbe);
    if (stale && probe.length) {
      let answered = 0;
      let any = false;
      for (const m of probe) {
        if (!canCall(1)) break;
        const r = await readStatusContexts(owner, name, mergeCommit.get(m.number)!, opts);
        stoppedBy(r);
        if (r.kind !== "ok") break;
        answered += 1;
        any ||= r.uses;
        if (r.failed.length) failed.set(m.number, [...(failed.get(m.number) ?? []), ...r.failed]);
        if (r.belowReserve) break;
      }
      if (answered) {
        uses = any;
        statusesRead = { uses, at: now.toISOString() };
      }
    }

    // The merges' failed checks, newest first: the delivery line's passing reads are skipped.
    const toRead: Array<{ number: number; sha: string }> = [];
    for (const m of merges) {
      if (input.passing.has(m.number)) {
        skipped += 1;
        continue;
      }
      const sha = mergeCommit.get(m.number);
      if (sha && toRead.length < SOURCE_REPO.checkReads) toRead.push({ number: m.number, sha });
    }
    const probed = new Set(statusesRead ? probe.map((m) => m.number) : []);
    const read = new Set<number>();
    await mapLimit(toRead, SOURCE_REPO.atOnce, async ({ number, sha }) => {
      const withStatus = uses && !probed.has(number);
      if (!canCall(withStatus ? 2 : 1)) return;
      const r = await readCheckNames(owner, name, sha, opts);
      stoppedBy(r);
      if (r.kind !== "ok") return;
      const names = [...(failed.get(number) ?? []), ...r.failed];
      if (withStatus && !r.belowReserve && canCall(1)) {
        const s = await readStatusContexts(owner, name, sha, opts);
        stoppedBy(s);
        if (s.kind !== "ok") return;
        names.push(...s.failed);
      }
      failed.set(number, [...new Set(names)]);
      read.add(number);
    });
    for (const n of [...failed.keys()]) if (!read.has(n)) failed.delete(n);
    const countedMerges = read.size + skipped;
    if (countedMerges < merges.length) stop(toRead.length < merges.length - skipped ? "calls" : "error");
    return {
      state: why ? "partial" : "read",
      why,
      repo,
      pulls,
      branch,
      week,
      checks: { failed, skipped, statuses: statusesRead?.uses ?? input.statuses?.uses ?? null },
      counted: { merges: countedMerges, of: merges.length },
      statusesRead,
      calls,
    };
  } catch (err) {
    // A code only: never a repo, a brand or a message that could name one.
    console.warn(`[loops] retro repo read failed: ${err instanceof Error ? err.name : "error"}`);
    return not("failed", "error", repo);
  }
}
