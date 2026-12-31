import { isRefreshTheirPointsEnabled } from "@/lib/brandMap/flags";
import { isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { keepPick, pickHash } from "@/lib/loops/picks/keep";
import { brandCanUse } from "@/lib/plans/brandAccess";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { REFRESH_DUE_REASONS, type RefreshDueReason } from "@/lib/types/articleRefresh";
import type { BlogArticleFreshness, FreshnessReason } from "@/lib/types/contentPlan";
import type { RefreshDuePick } from "@/lib/types/loopPicks";
import type { Tenant } from "@/lib/types/tenant";
import { softened } from "./freshness";
import { newerSourcesOnFor } from "./newerSources";
import { lookSoonFor } from "./refreshReasons";
import { freshnessReasons } from "./theirNewPoints";

/**
 * Which reasons made an article due, kept beside what a person then did (RULE_RESULTS_KEPT_ENABLED,
 * Work task 53): applied a change, or found nothing to change (Checked, or every change dismissed).
 * Only the reasons a brand could want sooner or later, by name, never their words. An article due
 * for two of them answers both. A review where YouGrow itself found nothing is nobody's answer.
 * A reason the brand moved to look soon made nothing due, so nothing is kept for it. What the answers
 * are for: ./refreshReasons.ts. Server only.
 */

/** Those of the four that made an article due: the strong ones it has. Pure. */
export function dueReasons(reasons: readonly FreshnessReason[]): RefreshDueReason[] {
  return REFRESH_DUE_REASONS.filter((kind) => reasons.some((r) => r.hard && r.kind === kind));
}

/** The same for a live article as it is stored, with the reasons worked out when read that are on for the brand. */
export async function dueReasonsNow(ctx: TenantContext, f: BlogArticleFreshness, deps: { loadTenant?: (id: string) => Promise<Tenant | null> } = {}): Promise<RefreshDueReason[]> {
  if (!isRuleResultsKeptEnabled()) return [];
  // Both grants, as the daily look asks (runFreshness).
  const granted = async (f: "article_refresh" | "competitor_articles") => brandCanUse(ctx, f, deps.loadTenant).catch(() => false);
  const theirs = Boolean(f.theirPoints?.raised) && isRefreshTheirPointsEnabled() && (await granted("article_refresh")) && (await granted("competitor_articles"));
  const press = Boolean(f.newerSource?.raised) && (await newerSourcesOnFor(ctx, deps.loadTenant).catch(() => false));
  return dueReasons(softened(freshnessReasons(f, { theirs, press }), await lookSoonFor(ctx, deps)));
}

/** Keep a person's answer under each reason the article was due for. Never throws, and never holds up what they did. */
export async function keepDueAnswer(ctx: TenantContext, planId: string, reasons: readonly RefreshDueReason[] | undefined, picked: RefreshDuePick, deps: { db?: FirestoreLike; now?: () => Date } = {}): Promise<void> {
  if (!isRuleResultsKeptEnabled() || !ctx.userId || !reasons?.length) return;
  const now = (deps.now ?? (() => new Date()))();
  await Promise.all(reasons.map((r) => keepPick(ctx, "refresh_due", r, { picked, piece: pickHash("refresh_due", planId) }, { db: deps.db, now })));
}
