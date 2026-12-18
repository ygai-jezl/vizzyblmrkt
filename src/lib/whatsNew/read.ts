import {
  deliveryToken,
  forgetDeliveryToken,
  githubAppConfig,
  installationDeliveryGate,
  type DeliveryGate,
  type DeliveryToken,
  type GitHubAppConfig,
} from "@/lib/integrations/githubApp";
import {
  FILE_PATHS_AT_ONCE,
  listMergedPullNotes,
  readPullFilePaths,
  type ListCut,
  type MergedPullNote,
  type PullFilePaths,
} from "@/lib/integrations/githubDelivery";
import type { Tenant } from "@/lib/types/tenant";
import type { WhatsNewRepo, WhatsNewSettings } from "@/lib/types/whatsNew";
import { appRepos } from "./settings";

/**
 * What's new's read of one product's merged pull requests (Work task 39), server only, with no
 * write. Through the brand's own GitHub App install and the delivery line's token for each
 * repository (pull requests and metadata, read only, never contents: ADR-0038 and its addendum of
 * 2026-12-18):
 *
 * 1. The product's setting: on, with repositories (else off or no_repos).
 * 2. The brand's App install, and each repository still on its list (seenRepos).
 * 3. The install's gate (the App asks for the reads, the install accepted them), once.
 * 4. For each repository, a token, then its pull requests merged into the branch in the window,
 *    at most READ_LIMITS.pages pages.
 * 5. The file paths of the pull requests `needsFiles` keeps (the ones the pre-sort didn't already
 *    sort), newest first, at most READ_LIMITS.fileReads of them, FILE_PATHS_AT_ONCE a call.
 *
 * It shares the install's hourly limit with Work's delivery line, so it stops below
 * READ_LIMITS.reserve requests left, at a slow down, or at the deadline, and says what it left out.
 */

export const READ_LIMITS = {
  /** Days read back the first time, with no section approved before. */
  firstDays: 7,
  /** Days read back at most, whenever the last section was approved. */
  maxDays: 31,
  /** Pages of closed pull requests read for each repository (100 a page). */
  pages: 3,
  /** Pull requests whose file paths are read, at most, across the product's repositories. */
  fileReads: 40,
  /** Requests left in the install's hour below which the read stops, so the delivery line keeps its share. */
  reserve: 1_000,
  /** The whole read, at most. */
  budgetMs: 15_000,
} as const;

const DAY_MS = 86_400_000;

/** Why nothing was read: a code, never words (the screens and Vizzy word it). */
export type WhatsNewReadWhy =
  | "off"
  | "no_repos"
  | "no_app"
  | "classic"
  | "app_missing"
  | "permission"
  | "not_installed"
  | "slow_down"
  | "error";

/** One merged pull request as read, with the repository it is in and, when read, its file paths. */
export interface ReadPull extends MergedPullNote {
  repo: string;
  /** owner/name/pull/number on GitHub. */
  url: string;
  /** Its file paths, or null when they weren't read (sorted without them, or past the limits). */
  files: PullFilePaths | null;
}

export interface RepoReadNote {
  repo: string;
  /** Merged pull requests found in the window. */
  found: number;
  /** Why this repository was read in part or not at all, or null when it was read whole. */
  cut: ListCut | WhatsNewReadWhy | null;
}

export type ProductRead =
  | {
      ok: true;
      window: { from: string; to: string };
      pulls: ReadPull[];
      repos: RepoReadNote[];
      /** Pull requests that needed their file paths and didn't get them (limits or a failed read). */
      filesLeft: number;
      slowDownUntil: string | null;
    }
  | { ok: false; why: WhatsNewReadWhy; code?: string };

export interface ReadDeps {
  fetch?: typeof fetch;
  now?: () => number;
  config?: () => GitHubAppConfig | null;
  gate?: (installationId: number, cfg: GitHubAppConfig, fetchImpl: typeof fetch, opts: { deadline: number }) => Promise<DeliveryGate>;
  token?: (installationId: number, repoId: number, cfg: GitHubAppConfig, fetchImpl: typeof fetch, opts: { deadline: number }) => Promise<DeliveryToken>;
}

/** The window read: from the last approved section's end (or 7 days back), never more than 31 days back. */
export function readWindow(since: string | null, nowMs: number): { from: string; to: string } {
  const floor = nowMs - READ_LIMITS.maxDays * DAY_MS;
  const sinceMs = since ? Date.parse(since) : NaN;
  const from = Number.isFinite(sinceMs) ? Math.min(Math.max(sinceMs, floor), nowMs) : nowMs - READ_LIMITS.firstDays * DAY_MS;
  return { from: new Date(from).toISOString(), to: new Date(nowMs).toISOString() };
}

const slowest = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : a > b ? a : b);

/** A repository's cut that means it wasn't read at all (the others read it in part). */
const FAILURES = new Set<string>(["slow_down", "not_installed", "permission", "app_missing", "error"]);

export async function readProductPulls(
  input: {
    settings: WhatsNewSettings | null;
    tenant: Pick<Tenant, "gitConnections"> | null;
    /** The end of the last approved section's window, or null for none. */
    since: string | null;
    /** Whether a pull request needs its file paths to be sorted (the pre-sort hasn't sorted it). */
    needsFiles: (pull: ReadPull) => boolean;
  },
  deps: ReadDeps = {},
): Promise<ProductRead> {
  const { settings, tenant } = input;
  if (!settings?.enabled) return { ok: false, why: "off" };
  if (!settings.repos.length) return { ok: false, why: "no_repos" };

  const app = appRepos(tenant);
  if (!app) return { ok: false, why: tenant?.gitConnections?.github ? "classic" : "no_app" };
  const cfg = (deps.config ?? githubAppConfig)();
  if (!cfg) return { ok: false, why: "app_missing", code: "github_app_not_configured" };

  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const started = now();
  const deadline = started + READ_LIMITS.budgetMs;
  const window = readWindow(input.since, started);

  const gate = await (deps.gate ?? installationDeliveryGate)(app.installationId, cfg, fetchImpl, { deadline });
  if (!gate.ok) return { ok: false, why: gate.why, code: gate.code };

  const repos: RepoReadNote[] = [];
  const pulls: ReadPull[] = [];
  const tokens = new Map<number, string>();
  let slowDownUntil: string | null = null;
  let stopped = false;

  for (const repo of settings.repos) {
    if (stopped) {
      repos.push({ repo: repo.fullPath, found: 0, cut: "reserve" });
      continue;
    }
    const onInstall: WhatsNewRepo | undefined = app.repos.find((r) => r.id === repo.id);
    const [owner, name] = (onInstall?.fullPath ?? repo.fullPath).split("/");
    if (!onInstall || !owner || !name) {
      repos.push({ repo: repo.fullPath, found: 0, cut: "not_installed" });
      continue;
    }
    const t = await (deps.token ?? deliveryToken)(app.installationId, repo.id, cfg, fetchImpl, { deadline });
    if (!t.ok) {
      repos.push({ repo: onInstall.fullPath, found: 0, cut: t.why });
      continue;
    }
    tokens.set(repo.id, t.token);
    const list = await listMergedPullNotes(owner, name, window.from, {
      token: t.token,
      fetch: fetchImpl,
      deadline,
      now,
      reserve: READ_LIMITS.reserve,
      maxPages: READ_LIMITS.pages,
      base: settings.branch,
      onUnauthorized: () => forgetDeliveryToken(app.installationId, repo.id),
    });
    if (list.kind !== "ok") {
      repos.push({ repo: onInstall.fullPath, found: 0, cut: list.kind === "slow_down" ? "slow_down" : list.kind === "not_found" ? "not_installed" : "error" });
      if (list.kind === "slow_down") {
        slowDownUntil = slowest(slowDownUntil, list.until);
        stopped = true;
      }
      continue;
    }
    slowDownUntil = slowest(slowDownUntil, list.slowDownUntil);
    if (list.belowReserve) stopped = true;
    repos.push({ repo: onInstall.fullPath, found: list.pulls.length, cut: list.cut });
    for (const p of list.pulls) {
      pulls.push({ ...p, repo: onInstall.fullPath, url: `https://github.com/${onInstall.fullPath}/pull/${p.number}`, files: null });
    }
  }

  // No repository could be read at all: say why (a slow down first), rather than "nothing merged".
  const failed = repos.map((r) => r.cut).filter((c): c is WhatsNewReadWhy => c !== null && FAILURES.has(c));
  if (!pulls.length && failed.length === repos.length) {
    return { ok: false, why: failed.includes("slow_down") ? "slow_down" : failed[0]! };
  }

  pulls.sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : 0));
  const wanted = pulls.filter((p) => input.needsFiles(p));
  const chosen = stopped ? [] : wanted.slice(0, READ_LIMITS.fileReads);
  const byRepo = new Map<string, ReadPull[]>();
  for (const p of chosen) byRepo.set(p.repo, [...(byRepo.get(p.repo) ?? []), p]);
  let filesRead = 0;
  for (const [fullPath, some] of byRepo) {
    const repo = settings.repos.find((r) => r.fullPath.toLowerCase() === fullPath.toLowerCase()) ?? app.repos.find((r) => r.fullPath === fullPath);
    const token = repo ? tokens.get(repo.id) : undefined;
    const [owner, name] = fullPath.split("/");
    if (!repo || !token || !owner || !name) continue;
    for (let i = 0; i < some.length && !stopped; i += FILE_PATHS_AT_ONCE) {
      const batch = some.slice(i, i + FILE_PATHS_AT_ONCE);
      const r = await readPullFilePaths(owner, name, batch.map((p) => p.number), {
        token,
        fetch: fetchImpl,
        deadline,
        now,
        reserve: READ_LIMITS.reserve,
        onUnauthorized: () => forgetDeliveryToken(app.installationId, repo.id),
      });
      if (r.kind !== "ok") {
        if (r.kind === "slow_down") {
          slowDownUntil = slowest(slowDownUntil, r.until);
          stopped = true;
        }
        continue;
      }
      slowDownUntil = slowest(slowDownUntil, r.slowDownUntil);
      for (const p of batch) {
        const f = r.files.get(p.number);
        if (f) {
          p.files = f;
          filesRead += 1;
        }
      }
      if (r.belowReserve) stopped = true;
    }
  }

  return { ok: true, window, pulls, repos, filesLeft: wanted.length - filesRead, slowDownUntil };
}
