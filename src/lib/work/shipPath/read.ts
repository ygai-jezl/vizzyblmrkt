import { getWorkShipPath, listTaskLog, listWorkShipPaths, provisionedRegions, type WorkShipPathRead, type WorkStores } from "@/lib/tenant";
import type { Region } from "@/lib/types/tenant";
import { isWorkDeliveryEnabled, isWorkKeysEnabled, isWorkShipPathEnabled } from "../flags";
import type { WorkBrand, WorkScope } from "../scope";
import { typedLinkKey, type DeliveryReadWhy, type TypedLink, type WorkTask } from "../types";
import { dayOf } from "../words";
import { deliveryFacts, loggedOnly, namesSwitch, nextShipStep, rowFact, shipPath } from "./path";
import { SHIP_LIMITS, shipRepoKey, type ShipFact, type ShipPath, type ShipPathDoc, type ShipRepo } from "./types";
import { nextShipWords } from "./words";

/**
 * The paths people and their coding agents read (Work task 63, WORK_SHIP_PATH_ENABLED), as the
 * daily run left them (./run.ts). Server only. Each repo of the brands the reader sees, once: a
 * path learned from an organisation's tasks shows only to someone with a brand that has the repo.
 * With WORK_DELIVERY_ENABLED off, a path is worked out again from its logged steps alone, so
 * nothing read from GitHub shows.
 */

/** How one repo ships, as people and agents read it. */
export interface RepoShips extends ShipRepo {
  path: ShipPath;
  /** When it was worked out. */
  at: string;
  /** Whether this copy follows pull requests; without it the path is the Log's steps alone. */
  followed: boolean;
  github: ShipPathDoc["github"];
}

/**
 * The paths among these for the repos these brands have, under the name each brand connected: the
 * first brand's repos first, then the ones more tasks ship from. A repo with tasks in two regions
 * has a path in each, and shows the one more of them made, or the newer.
 */
export function pathsShown(docs: readonly WorkShipPathRead[], brands: ReadonlyArray<Pick<WorkBrand, "repos">>, followed: boolean): RepoShips[] {
  const repos = new Map<string, { name: string; own: boolean }>();
  brands.forEach((b, i) => {
    for (const r of b.repos) {
      const key = shipRepoKey({ provider: r.provider, repo: r.fullPath });
      if (!repos.has(key)) repos.set(key, { name: r.fullPath, own: i === 0 });
    }
  });
  const best = new Map<string, RepoShips>();
  for (const d of docs) {
    const key = shipRepoKey(d);
    const repo = repos.get(key);
    const path = followed ? d.path : shipPath((d.tasks ?? []).map(loggedOnly));
    if (!repo || !path || d.pathAt === null) continue;
    const was = best.get(key);
    if (was && (was.path.tasks - path.tasks || was.at.localeCompare(d.pathAt)) >= 0) continue;
    best.set(key, { provider: d.provider, repo: repo.name, path, at: d.pathAt, followed, github: d.github });
  }
  return [...best]
    .sort(([a, x], [b, y]) => Number(repos.get(b)!.own) - Number(repos.get(a)!.own) || y.path.tasks - x.path.tasks || a.localeCompare(b))
    .map(([, ships]) => ships);
}

/** How the reader's repos ship, and the regions that didn't answer. Empty while the switch is off. */
export async function shipPathsFor(scope: Pick<WorkScope, "organisationId" | "brands">, stores: WorkStores = {}): Promise<{ ships: RepoShips[]; unanswered: Region[] }> {
  if (!isWorkShipPathEnabled() || scope.brands.every((b) => b.repos.length === 0)) return { ships: [], unanswered: [] };
  const followed = isWorkDeliveryEnabled();
  const read = await listWorkShipPaths(scope.organisationId, { tasks: !followed }, stores);
  return { ships: pathsShown(read.paths, scope.brands, followed), unanswered: read.unanswered };
}

/** One repo's path in every region, read by id, and the regions that didn't answer. */
async function keptOf(organisationId: string, repo: ShipRepo, stores: WorkStores): Promise<{ docs: ShipPathDoc[]; unanswered: Region[] }> {
  const read = await Promise.all(
    provisionedRegions().map((region) =>
      getWorkShipPath(region, organisationId, repo, stores).then(
        (doc) => ({ region, doc, ok: true }),
        () => ({ region, doc: null, ok: false }),
      ),
    ),
  );
  return { docs: read.flatMap((r) => r.doc ?? []), unanswered: read.filter((r) => !r.ok).map((r) => r.region) };
}

/** How one repo ships for an organisation, whichever of its brands has it: this copy's own, for the weekly retro. Null while the switch is off, or with no path yet. */
export async function repoShipsFor(organisationId: string, repo: ShipRepo, stores: WorkStores = {}): Promise<{ ships: RepoShips | null; unanswered: Region[] }> {
  if (!isWorkShipPathEnabled()) return { ships: null, unanswered: [] };
  const kept = await keptOf(organisationId, repo, stores);
  return { ships: pathsShown(kept.docs, [{ repos: [{ provider: repo.provider, fullPath: repo.repo }] }], isWorkDeliveryEnabled())[0] ?? null, unanswered: kept.unanswered };
}

/** The card on Work's Log. */
export interface ShipCard {
  repos: RepoShips[];
  /** Repos with a path that aren't shown. */
  more: number;
  /** Whether coding agents read it too (WORK_KEYS_ENABLED). */
  agents: boolean;
}

/** What the card on Work's Log shows, or null with no path yet. Never throws: the Log opens without it. */
export async function shipCardFor(scope: Pick<WorkScope, "organisationId" | "brands">, stores: WorkStores = {}): Promise<ShipCard | null> {
  try {
    const { ships } = await shipPathsFor(scope, stores);
    return ships.length ? { repos: ships.slice(0, SHIP_LIMITS.cardRepos), more: Math.max(0, ships.length - SHIP_LIMITS.cardRepos), agents: isWorkKeysEnabled() } : null;
  } catch (err) {
    console.warn("[work] reading how a team ships failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return null;
  }
}

// --- What comes next for one task ---------------------------------------------------------------

/** A merged task's next step, for the agent working on it. */
export interface MergedNext {
  /** The pull request that merged last, or null when only the Log says one did. */
  pullRequest: number | null;
  /** What usually comes next, or null with no path yet, or once nothing usually follows. */
  words: string | null;
}

type PullLink = Extract<TypedLink, { kind: "pull_request" }>;

/** Reads of a pull request that fail until someone changes the connection: what the Log says is all there is. */
const LASTING: ReadonlySet<DeliveryReadWhy> = new Set(["no_app", "classic", "not_installed", "app_missing", "permission", "not_found", "gitlab"]);

/**
 * Where a task's pull requests are: all merged or closed (with the one that merged last), still in
 * review or not read yet (null), or not something Work can read here ("log"), when only a logged
 * merge can say.
 */
export function mergedPull(task: Pick<WorkTask, "typedLinks" | "delivery">, followed: boolean): PullLink | "log" | null {
  const links = task.typedLinks.filter((l): l is PullLink => l.kind === "pull_request");
  let last: { link: PullLink; at: string } | null = null;
  let unreadable = !followed;
  for (const link of followed ? links : []) {
    const pr = task.delivery?.prs.find((p) => p.key === typedLinkKey(link));
    if (pr?.state === "merged" || pr?.state === "closed") {
      if (pr.state === "merged" && pr.mergedAt !== null && (last === null || pr.mergedAt > last.at)) last = { link, at: pr.mergedAt };
    } else if (link.provider === "gitlab" || (pr && !pr.read.ok && LASTING.has(pr.read.why))) unreadable = true;
    else return null;
  }
  return unreadable ? "log" : (last?.link ?? null);
}

/** Whether the Log's last word on a task's pull requests is that one merged. */
export function mergeLogged(facts: readonly ShipFact[]): boolean {
  const said = facts.filter((f) => f.at !== null && (f.kind === "pushed" || f.kind === "pull_request" || f.kind === "merged")).sort((a, b) => a.at!.localeCompare(b.at!));
  return said.at(-1)?.kind === "merged";
}

/**
 * What usually comes next for a task whose pull requests have merged, or null while one is still in
 * review or nothing says it merged. A day in it is one in `timeZone`, the task's. Never throws:
 * when the path can't be read, the agent still reads that the pull request merged.
 */
export async function mergedNextFor(scope: Pick<WorkScope, "organisationId" | "brands">, task: WorkTask, timeZone: string, stores: WorkStores = {}): Promise<MergedNext | null> {
  if (!isWorkShipPathEnabled()) return null;
  const followed = isWorkDeliveryEnabled();
  const merged = mergedPull(task, followed);
  const link = merged === "log" ? task.typedLinks.findLast((l): l is PullLink => l.kind === "pull_request") : merged;
  if (!link) return null;
  const pullRequest = merged === "log" ? null : link.number;
  try {
    const repo: ShipRepo = { provider: link.provider, repo: link.repo };
    // A region that doesn't answer has no path to show; the task's own answers for its Log.
    const [{ docs: kept }, entries] = await Promise.all([keptOf(scope.organisationId, repo, stores), listTaskLog(scope.organisationId, task.region, task.id, { kind: "entry" }, stores)]);
    const ships = pathsShown(kept, scope.brands, followed)[0];
    const logged = entries.rows.map(rowFact).filter((f): f is ShipFact => f !== null);
    if (merged === "log" && !mergeLogged(logged)) return null;
    if (!ships) return { pullRequest, words: null };
    // Its promotions as GitHub last showed them; its delivery line and its Log as they read now.
    const promoted = followed ? kept.flatMap((d) => d.tasks.filter((t) => t.id === task.id).flatMap((t) => t.facts.filter((f) => f.from === "github"))) : [];
    const step = nextShipStep(ships.path, { switches: namesSwitch(task), facts: [...(followed ? deliveryFacts(task, repo) : []), ...promoted, ...logged] });
    const readAt = followed ? (kept.find((d) => d.region === task.region)?.github.readAt ?? null) : null;
    return { pullRequest, words: step && nextShipWords(step, readAt && dayOf(readAt, timeZone)) };
  } catch (err) {
    console.warn(`[work] reading what comes next for ${task.id} failed:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return pullRequest === null ? null : { pullRequest, words: null };
  }
}
