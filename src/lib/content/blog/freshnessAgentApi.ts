import { isBlogFreshnessEnabled, isBlogRefreshEnabled, isRefreshTheirPointsEnabled } from "@/lib/brandMap/flags";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { meaningsOf, numberKeys } from "@/lib/metrics/meanings";
import { isRateLimited, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { CameFrom } from "@/lib/types/contentPlan";
import type { FreshnessWatchDoc } from "@/lib/types/freshness";
import type { Tenant } from "@/lib/types/tenant";
import { RESULT_PARTS, RESULT_PART_KEYS } from "@/lib/types/articleResult";
import { resultsForVizzy } from "./articleResults";
import { newerSourcesOnFor } from "./newerSources";
import { readFreshnessWatch } from "./freshnessPages";
import { refreshHref } from "./freshnessHref";
import { clockReadout, readoutLine } from "./refreshReadout";
import { listRecords } from "./refreshRecords";

/**
 * For Vizzy's list_articles_due (/api/agent/articles-due, BLOG_FRESHNESS_ENABLED): the brand's live
 * articles due, or soon due, a refresh, each with its clock and every reason, and how many live
 * articles are on each clock. Read from the freshness watch's daily record, never every plan.
 * Read only: a person opens the article to refresh it or mark it checked. The brand comes from
 * the signed canvas token.
 */

export type ApiResult = { status: number; body: unknown };

const LIMIT = { prefix: "articles_due_agent", burstLimit: 10, hourlyLimit: 120 };

export const NOTE =
  "YouGrow looks at each live blog article once a day. An article is due a refresh when it passes its clock (20, 30 or 45 days since it went live, was updated or was last checked) " +
  "or has a strong reason, such as falling Google clicks, a dead link or an old figure; review soon means within 5 days of its clock, or a weaker reason. " +
  "Clocks are spread across 20, 30 and 45 days to learn which works for the brand, unless an admin chose one on Brand map. A person opens the article to refresh it, or marks it checked.";

/** What the note adds while keeping up with them is on (REFRESH_THEIR_POINTS_ENABLED). */
export const THEIR_POINTS_NOTE =
  " A strong reason can also be a competitor's article published since that covers 2 or more points the article doesn't (the reason names them, in YouGrow's words): suggest covering what matters to the reader in the brand's own words, never copying the competitor.";

/** What the note adds while newer sources are on (PUBLISHER_REFRESH_ENABLED). */
export const NEWER_SOURCE_NOTE =
  " A strong reason can also be a newer source: a publication the brand watches reported a figure from a source newer than any the article cites, and YouGrow found it on the original page (or it is the publication's own research). The reason quotes that page: suggest updating the figure and citing the original, never the publication that reported it.";

/** What the note adds once articles have results (RULE_RESULTS_KEPT_ENABLED). */
export const RESULTS_NOTE =
  " articleResults has what Google showed for an article's page after it went live or was refreshed, newest first. A day that wasn't collected is missing from its numbers, not zero, and a part with no number isn't known: never say zero for it. " +
  "They say what happened, not why: other things change in those weeks too, so never say a refresh or where an idea came from caused a number.";

/** The note, with what each reason worked out when read adds while it is on: newer sources' only for a brand with both its grants. */
export async function dueNote(ctx: TenantContext, deps: { loadTenant?: (id: string) => Promise<Tenant | null> } = {}): Promise<string> {
  const press = await newerSourcesOnFor(ctx, deps.loadTenant).catch(() => false);
  return NOTE + (isRefreshTheirPointsEnabled() ? THEIR_POINTS_NOTE : "") + (press ? NEWER_SOURCE_NOTE : "");
}

export async function articlesDueAgentGate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isBlogFreshnessEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, LIMIT)) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

export async function agentArticlesDue(ctx: TenantContext, deps: { db?: FirestoreLike; loadTenant?: (id: string) => Promise<Tenant | null> } = {}): Promise<ApiResult> {
  const watch = await readFreshnessWatch(ctx, deps);
  if (!watch) {
    return { status: 200, body: { lookedAt: null, articles: [], note: `${NOTE} The watch hasn't looked at this brand's live articles yet.`, meanings: {} } };
  }
  const articleResults = await resultsFor(ctx, watch.pages, deps);
  const body = {
    lookedAt: watch.updatedAt,
    articlesDue: watch.counts.due,
    articlesReviewSoon: watch.counts.soon,
    articlesFresh: watch.counts.fresh,
    byClock: (["20", "30", "45"] as const).map((c) => ({ clockDays: Number(c), liveArticles: watch.byClock[c] ?? 0 })),
    articles: watch.due.map((d) => ({
      /** For review_article (BLOG_REFRESH_CHAT_ENABLED). */
      articleId: d.planId,
      title: d.title,
      liveAddress: d.url,
      state: d.state === "due" ? "due a refresh" : "review soon",
      dueAt: d.dueAt,
      clockDays: d.clockDays,
      reasons: d.reasons.map((r) => r.detail),
      link: refreshHref(d),
    })),
    note: (await dueNote(ctx, deps)) + (articleResults.length ? RESULTS_NOTE : ""),
    ...(articleResults.length ? { articleResults } : {}),
    ...(isBlogRefreshEnabled() ? { whichClockWorks: await whichClockWorks(ctx, deps) } : {}),
  };
  return { status: 200, body: { ...body, meanings: meaningsOf(numberKeys(body)) } };
}

const CAME_FROM_SAYS: Record<CameFrom, string> = {
  next_up: "one of Next up's picks",
  suggestion: "a suggestion from the brand's collected numbers",
  autopilot: "the autopilot",
  person: "a person's own idea",
};

/** What the newest articles got from Google, part by part. None when it can't be read: the list still answers. */
async function resultsFor(ctx: TenantContext, pages: FreshnessWatchDoc["pages"], deps: { db?: FirestoreLike }) {
  const rows = await resultsForVizzy(ctx, pages, deps).catch(() => []);
  return rows.map((r) => ({
    articleId: r.planId,
    page: r.page,
    began: r.began === "live" ? "went live" : "its page showed a refresh",
    beganOn: r.startDay,
    ideaCameFrom: r.cameFrom ? CAME_FROM_SAYS[r.cameFrom] : "not known",
    ...(r.changedOn ? { pageChangedAgainOn: r.changedOn } : {}),
    parts: RESULT_PART_KEYS.flatMap((k) => {
      const p = r[k];
      if (!p) return [];
      return [{ days: `${RESULT_PARTS[k][0]} to ${RESULT_PARTS[k][1]}`, searchClicks: p.clicks, searchImpressions: p.impressions, searchPosition: p.position, daysCollected: p.days, daysPageCut: p.daysCut }];
    }),
  }));
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${Math.round(x * 100)}%`;

/** The clock readout (BLOG_REFRESH_ENABLED), as the Refresh clock card shows it: ranges, never one winner. */
async function whichClockWorks(ctx: TenantContext, deps: { db?: FirestoreLike }) {
  const r = clockReadout(await listRecords(ctx, deps).catch(() => []));
  return {
    says: readoutLine(r),
    since: r.since,
    clocks: r.clocks.map((c) => ({
      clockDays: c.clockDays,
      refreshes: c.refreshes,
      nothingShare: c.nothingShare,
      proposedAvg: c.proposedAvg,
      acceptedAvg: c.acceptedAvg,
      costCentsAvg: c.costCentsAvg,
      withResults: c.withResults,
      resultsNeeded: c.resultsNeeded,
      clickLift: c.clickLift?.mean ?? null,
      clickLiftRange: c.clickLift ? `${pct(c.clickLift.low)} to ${pct(c.clickLift.high)}` : null,
      clicksPerDollar: c.clicksPerDollar,
    })),
    suggestion: r.suggestion?.text ?? null,
  };
}
