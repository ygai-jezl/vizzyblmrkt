import { deliveryToken, forgetDeliveryToken, githubAppConfig, installationDeliveryGate, type GitHubAppConfig } from "@/lib/integrations/githubApp";
import { isDeadlineCut, listClosedPulls, readCheckNames, readStatusContexts, type DeliveryReadFailure, type ListReadOpts } from "@/lib/integrations/githubDelivery";
import { LOOP_RULES } from "@/lib/loops/registry";
import { repoAccess, type AccessRun, type RepoAccess } from "../delivery/access";
import { mapLimit } from "../scope";
import type { WorkTask } from "../types";
import { branchesOf, type ShipPull } from "./promotions";
import { SHIP_LIMITS, type ShipBranchChecks, type ShipGithubWhy, type ShipRepo } from "./types";

/**
 * How you ship's read of one repo (Work task 63), through the delivery line's own door: its access
 * walk (repoAccess), the installation's gate and a delivery token for the one repo, which reads
 * pull requests, checks, commit statuses and metadata and never code (ADR-0030, ADR-0038). Server
 * only. Plain data out, and no write.
 *
 * 1. The closed pull requests, most recently updated first, back to `since`, at most 3 pages: when
 *    each was opened and merged, and from which branch into which. No title, author or description
 *    goes further than the reader.
 * 2. Where work merges into two branches or more, the names of the checks and commit statuses on
 *    3 of the newest merges into each of up to 3 of them. Kept for a branch: the ones that ran on
 *    most of its merges and on none of the others', such as a deploy.
 *
 * The delivery line shares the installation's hourly limit, so the read ends at the first answer
 * under LOOP_RULES.repoReserve requests left, a slow down or the deadline. A first page that wasn't
 * read is a failed read, with why. After it, what was read counts: `from` says where the listing
 * starts, and checks not read in full are null, so the last ones known stay.
 */

export const SHIP_GITHUB = {
  /** Pages of closed pull requests a read lists, 100 each. */
  pages: 3,
  /** Merges into each branch whose check names are read. */
  checkMerges: 3,
  /** Calls at once. */
  atOnce: 2,
  /** Tasks whose brands are tried for a connection that reads the repo. */
  brands: 5,
} as const;

/** One repo's read, for the tasks that ship from it. */
export interface ShipGithubInput {
  repo: ShipRepo;
  /** Tasks that name the repo, newest first: their brands' connections are how it is read. */
  readAs: ReadonlyArray<Pick<WorkTask, "organisationId" | "brandId" | "addedFrom">>;
  /** How far back the listing goes. */
  since: string;
  /** No call starts past this. */
  deadlineMs: number;
}

export interface ShipGithubDeps {
  /** This copy's GitHub App (tests); undefined reads it from the environment. */
  app?: Pick<GitHubAppConfig, "appId" | "privateKey"> | null;
  fetch?: typeof fetch;
  clock?: () => number;
  /** Requests to leave in the installation's hour (LOOP_RULES.repoReserve). */
  reserve?: number;
}

export type ShipGithubRead = { ok: true; pulls: ShipPull[]; from: string | null; checks: ShipBranchChecks[] | null } | { ok: false; why: ShipGithubWhy };
export type ReadShipGithub = (run: AccessRun, input: ShipGithubInput, deps?: ShipGithubDeps) => Promise<ShipGithubRead>;

const whyOf = (f: DeliveryReadFailure): ShipGithubWhy => (f.kind === "slow_down" || f.kind === "not_found" ? f.kind : isDeadlineCut(f.code) ? "deadline" : "error");

/** The first of these tasks' brands whose connection reads the repo, or why the last one tried doesn't. */
async function accessOf(run: AccessRun, input: ShipGithubInput): Promise<RepoAccess> {
  const brands = [...new Map(input.readAs.map((t) => [t.brandId ?? `whole:${t.addedFrom}`, t])).values()].slice(0, SHIP_GITHUB.brands);
  let last: RepoAccess = { ok: false, why: "no_app" };
  for (const t of brands) {
    last = await repoAccess(run, t, input.repo);
    if (last.ok) return last;
  }
  return last;
}

/** Read one repo. Never throws: a read that fails says why, in a code that names no one. */
export async function readShipGithub(run: AccessRun, input: ShipGithubInput, deps: ShipGithubDeps = {}): Promise<ShipGithubRead> {
  const not = (why: ShipGithubWhy): ShipGithubRead => ({ ok: false, why });
  const call = deps.fetch ?? fetch;
  const clock = deps.clock ?? Date.now;
  try {
    const access = await accessOf(run, input);
    if (!access.ok) return not(access.why);
    const app = deps.app === undefined ? githubAppConfig() : deps.app;
    if (!app) return not("app_missing");
    const timing = { deadline: input.deadlineMs, now: clock };
    const gate = await installationDeliveryGate(access.installationId, app, call, timing);
    if (!gate.ok) return not(gate.why === "error" && isDeadlineCut(gate.code) ? "deadline" : gate.why);
    const tok = await deliveryToken(access.installationId, access.repoId, app, call, timing);
    if (!tok.ok) return not(tok.why === "error" && isDeadlineCut(tok.code) ? "deadline" : tok.why);

    const [owner, name] = input.repo.repo.trim().split("/") as [string, string];
    const opts: ListReadOpts = {
      token: tok.token,
      fetch: call,
      deadline: input.deadlineMs,
      now: clock,
      reserve: deps.reserve ?? LOOP_RULES.repoReserve,
      onUnauthorized: () => forgetDeliveryToken(access.installationId, access.repoId),
    };
    const listed = await listClosedPulls(owner, name, input.since, { ...opts, maxPages: SHIP_GITHUB.pages });
    if (listed.kind !== "ok") return not(whyOf(listed));
    if (listed.pages === 0) return not("error");
    // A short last page ends the repo's history; otherwise the listing holds all that changed since its oldest.
    const whole = listed.cut === null && listed.pulls.length < listed.pages * 100;
    const from = whole ? null : listed.pulls.reduce<string | null>((oldest, p) => (p.updatedAt !== null && (oldest === null || p.updatedAt < oldest) ? p.updatedAt : oldest), null);
    const pulls = listed.pulls.map((p): ShipPull => ({ number: p.number, headRef: p.headRef, headInRepo: p.headInRepo, base: p.base, createdAt: p.createdAt, mergedAt: p.mergedAt }));

    const commit = new Map(listed.pulls.flatMap((p) => (p.mergeCommit ? [[p.number, p.mergeCommit] as const] : [])));
    // Where a merge is the head of another pull request, as dev's newest is when it is promoted, that
    // one's checks ran on it too: what it ran says which checks its branch may run, not that it does.
    const heads = new Set(listed.pulls.flatMap((p) => p.headSha ?? []));
    const branches = branchesOf(pulls)
      .slice(0, SHIP_LIMITS.branches)
      .map(({ branch, merges }) => {
        const shas = merges.flatMap((n) => commit.get(n) ?? []);
        const own = shas.filter((s) => !heads.has(s));
        return { branch, sure: own.length > 0, shas: (own.length ? own : shas).slice(0, SHIP_GITHUB.checkMerges), ran: new Map<string, number>() };
      });
    if (branches.length < 2) return { ok: true, pulls, from, checks: [] };
    let stopped = listed.belowReserve || (listed.cut !== null && listed.cut !== "pages" && listed.cut !== "size") || branches.some((b) => b.shas.length === 0);
    const reads = branches.flatMap((b) => b.shas.map((sha) => ({ sha, ran: b.ran })));
    await mapLimit(reads, SHIP_GITHUB.atOnce, async ({ sha, ran }) => {
      if (stopped) return;
      const runs = await readCheckNames(owner, name, sha, opts);
      if (runs.kind !== "ok" || runs.belowReserve) stopped = true;
      if (stopped) return;
      const statuses = await readStatusContexts(owner, name, sha, opts);
      if (statuses.kind !== "ok" || statuses.belowReserve) stopped = true;
      if (runs.kind === "ok" && statuses.kind === "ok") for (const n of new Set([...runs.ran, ...statuses.contexts])) ran.set(n, (ran.get(n) ?? 0) + 1);
    });
    // Read in part, a check could look as if one branch alone ran it: the last ones known are better.
    if (stopped) return { ok: true, pulls, from, checks: null };
    const only = (b: (typeof branches)[number]): string[] => (b.sure ? [...b.ran].filter(([n, times]) => times * 2 > b.shas.length && branches.every((o) => o === b || !o.ran.has(n))).map(([n]) => n) : []);
    return { ok: true, pulls, from, checks: branches.map((b) => ({ branch: b.branch, names: only(b).sort().slice(0, SHIP_LIMITS.checks) })) };
  } catch (err) {
    // A code only: never a repo, a brand or a message that could name one.
    console.warn(`[work] how you ship's repo read failed: ${err instanceof Error ? err.name : "error"}`);
    return not("error");
  }
}
