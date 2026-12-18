import type { Tenant } from "@/lib/types/tenant";
import { isBranchName, type WhatsNewInput, type WhatsNewRepo, type WhatsNewSettings } from "@/lib/types/whatsNew";

/**
 * A save of a product's What's new setting, merged over what is kept and checked against the
 * brand's own GitHub App connection. Pure: the brand record and the clock come in.
 *
 * Repositories must be on the brand's GitHub App install, in the list an admin who sees all of it
 * linked (seenRepos): What's new reads only through that install, never the old GitHub connection.
 */

export type WhatsNewSaveResult = { ok: true; value: WhatsNewSettings } | { ok: false; error: string; detail?: string };

export const EMPTY_WHATS_NEW: WhatsNewSettings = { enabled: false, repos: [], branch: null, skipLabels: [], heading: null };

/** The brand's GitHub App install and the repositories it may read, or null when it has none. */
export function appRepos(tenant: Pick<Tenant, "gitConnections"> | null | undefined): { installationId: number; repos: WhatsNewRepo[] } | null {
  const conn = tenant?.gitConnections?.github;
  if (!conn || conn.kind !== "app" || !conn.installationId) return null;
  return { installationId: conn.installationId, repos: (conn.seenRepos?.repos ?? []).map((r) => ({ id: r.id, fullPath: r.fullPath })) };
}

export function resolveWhatsNewSave(
  input: WhatsNewInput,
  current: WhatsNewSettings | null,
  tenant: Pick<Tenant, "gitConnections"> | null,
  by: { userId: string | null; now: string },
): WhatsNewSaveResult {
  const next: WhatsNewSettings = { ...EMPTY_WHATS_NEW, ...(current ?? {}) };
  if (input.enabled !== undefined) next.enabled = input.enabled;

  if (input.repos !== undefined) {
    const repos: WhatsNewRepo[] = [];
    if (input.repos.length) {
      const app = appRepos(tenant);
      if (!app) return { ok: false, error: "github_app_needed" };
      for (const path of input.repos) {
        const found = app.repos.find((r) => r.fullPath.toLowerCase() === path.toLowerCase());
        if (!found) return { ok: false, error: "repo_not_on_install", detail: path };
        if (!repos.some((r) => r.id === found.id)) repos.push(found);
      }
    }
    next.repos = repos;
  }

  if (input.branch !== undefined) {
    const branch = input.branch?.trim() || null;
    if (branch && !isBranchName(branch)) return { ok: false, error: "invalid_branch" };
    next.branch = branch;
  }

  if (input.skipLabels !== undefined) {
    const seen = new Set<string>();
    next.skipLabels = input.skipLabels.filter((l) => {
      const key = l.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  if (input.heading !== undefined) next.heading = input.heading?.trim() || null;

  next.updatedAt = by.now;
  next.updatedBy = by.userId;
  return { ok: true, value: next };
}
