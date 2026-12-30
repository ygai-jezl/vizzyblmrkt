import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ArticleReviewDoc, ProposalKind, RefreshRecord } from "@/lib/types/articleRefresh";

/**
 * One record per refresh review (BLOG_REFRESH_ENABLED), `rr_<reviewId>`, in the learning loops'
 * record shape: what was seen when it started, what it proposed, what was decided, what it cost,
 * and (28 days after, src/lib/content/blog/refreshOutcome.ts) what came of it. Each section is
 * written once, by code. The records count reviews against the brand's monthly cap and feed the
 * clock readout. They hold no copy, only counts, dates and the article's address.
 */

export const recordId = (reviewId: string) => `rr_${reviewId}`;

/**
 * An estimate of what a review cost Google, in US cents, at list prices from 1 January 2027 (the
 * AI credits research, 20 Nov 2026): web searches for research at $14 per 1,000, and model tokens
 * at about $2.40 per million (Flash, mostly input). Only ever shown as an estimate.
 */
export const COST_CENTS = { perSearch: 1.4, perThousandTokens: 0.24 } as const;
export const costCents = (spent: { searches: number; tokens: number }) =>
  Math.round((spent.searches * COST_CENTS.perSearch + (spent.tokens / 1000) * COST_CENTS.perThousandTokens) * 10) / 10;

interface RecordDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const repoOf = (ctx: TenantContext, deps: RecordDeps) => forTenant(ctx, deps.db).refreshRecords;

/** The review started: what was seen. Written once. */
export async function recordStart(ctx: TenantContext, review: ArticleReviewDoc, deps: RecordDeps = {}): Promise<void> {
  await repoOf(ctx, deps)
    .upsert(
      recordId(review.reviewId),
      () => ({
        reviewId: review.reviewId,
        planId: review.planId,
        workspaceId: review.workspaceId,
        month: review.month,
        startedAt: review.startedAt,
        by: review.by,
        observation: { ...review.why, liveUrl: null },
        proposal: null,
        decision: null,
        cost: null,
        outcome: null,
      }),
      () => null,
    )
    .catch((err) => console.warn("[refresh] record start failed:", err instanceof Error ? err.message.slice(0, 120) : "error"));
}

/** What the review proposed (none, for "nothing"). Written once. */
export async function recordProposals(ctx: TenantContext, review: ArticleReviewDoc, deps: RecordDeps = {}): Promise<void> {
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const kinds: Partial<Record<ProposalKind, number>> = {};
  for (const p of review.proposals) kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
  await repoOf(ctx, deps)
    .claim(recordId(review.reviewId), (cur) =>
      cur.proposal ? null : { proposal: { count: review.proposals.length, kinds, at }, observation: { ...cur.observation, liveUrl: review.reading?.liveUrl ?? null } },
    )
    .catch(() => null);
}

/** What was decided, and what the review cost by then. Written once. */
export async function recordDecision(
  ctx: TenantContext,
  review: Pick<ArticleReviewDoc, "reviewId" | "spent">,
  decision: { outcome: NonNullable<RefreshRecord["decision"]>["outcome"]; accepted: number; real: boolean; byUid: string | null },
  deps: RecordDeps = {},
): Promise<void> {
  const at = (deps.now ?? (() => new Date()))().toISOString();
  await repoOf(ctx, deps)
    .claim(recordId(review.reviewId), (cur) =>
      cur.decision ? null : { decision: { ...decision, at }, cost: { ...review.spent, cents: costCents(review.spent) } },
    )
    .catch(() => null);
}

/** A refresh that changed the article's words, so its live page should change too: not one Restore undid before it did. */
export const changedCopy = (r: RefreshRecord): r is RefreshRecord & { decision: NonNullable<RefreshRecord["decision"]> } => r.decision?.outcome === "applied" && r.decision.real && !r.undone;

/**
 * Restore put back a copy first kept at `keptAt`. A refresh applied since, whose page never showed it,
 * is undone: a date that page gets later is another change's. One applied before that copy was kept
 * is in it, so it counts again.
 */
export async function noteRestored(ctx: TenantContext, planId: string, keptAt: string, deps: RecordDeps = {}): Promise<void> {
  const repo = repoOf(ctx, deps);
  try {
    for (const r of await repo.find({ where: [["planId", "==", planId]], limit: 200 })) {
      if (r.decision?.outcome !== "applied" || !r.decision.real || r.page?.newOn) continue;
      const undone = r.decision.at >= keptAt;
      if (undone !== Boolean(r.undone)) await repo.claim(r.id, (cur) => (cur.page?.newOn ? null : { undone }));
    }
  } catch (err) {
    console.warn(`[refresh] ${ctx.tenantId}/${planId} what Restore undid wasn't kept:`, err instanceof Error ? err.message.slice(0, 160) : "error");
  }
}

/** Its result, unless it was measured the old way: from the day of Apply, beside articles that weren't live throughout. */
export const resultOf = (r: Pick<RefreshRecord, "outcome">): RefreshRecord["outcome"] => (r.outcome?.way === 2 ? r.outcome : null);

/**
 * What a look at the live page showed on `day`: the newest refresh's copy, or still the old one.
 * The first day it showed the new copy is written once; the last day it showed the old moves on
 * until then. True when it is kept, or there is nothing to keep; false to look again tomorrow, as
 * when another refresh was applied since the look began, which this page says nothing about.
 */
export async function notePageSeen(ctx: TenantContext, planId: string, seen: { at: Date; shows: "old" | "new" }, deps: RecordDeps = {}): Promise<boolean> {
  const repo = repoOf(ctx, deps);
  try {
    const [newest] = (await repo.find({ where: [["planId", "==", planId]], limit: 200 })).filter(changedCopy).sort((a, b) => b.decision.at.localeCompare(a.decision.at));
    if (newest && newest.decision.at > seen.at.toISOString()) return false;
    if (!newest || newest.page?.newOn) return true;
    const day = seen.at.toISOString().slice(0, 10);
    await repo.claim(newest.id, (cur) => {
      if (cur.page?.newOn) return null;
      const oldOn = cur.page?.oldOn ?? null;
      return { page: seen.shows === "new" ? { oldOn, newOn: day } : { oldOn: day, newOn: null } };
    });
    return true;
  } catch (err) {
    console.warn(`[refresh] ${ctx.tenantId}/${planId} what its page shows wasn't kept:`, err instanceof Error ? err.message.slice(0, 160) : "error");
    return false;
  }
}

/** Reviews started this month, against the article_refresh cap. */
export async function reviewsThisMonth(ctx: TenantContext, deps: RecordDeps = {}): Promise<number> {
  const month = (deps.now ?? (() => new Date()))().toISOString().slice(0, 7);
  const rows = await repoOf(ctx, deps).find({ where: [["month", "==", month]], limit: 1000 });
  return rows.length;
}

/** The brand's records, newest first, for the readout. */
export async function listRecords(ctx: TenantContext, deps: RecordDeps = {}, limit = 500): Promise<RefreshRecord[]> {
  const rows = await repoOf(ctx, deps).find({ limit });
  return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
