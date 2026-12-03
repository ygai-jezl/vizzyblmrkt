import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { brandMonthlyLimit } from "@/lib/plans/limits";
import { monthsBack, publisherReadArticlesIn, publisherReadsUsed, readArticlesIn } from "./articleStore";
import { watchedCompetitorNames } from "./competitorNames";
import { countsFromCounters, latestPosts, readCounters, readDayPosts, topSubjects, type DaysDeps } from "./days";
import { isPublisherArticlesEnabled } from "./flags";
import { subjectNames } from "./match";
import { lastDays } from "./posts";
import { getPublisher, listPublishers, type StoreDeps } from "./store";
import { articlesMonthOf, detailOf, summaryOf, wroteOf, type PublisherDetail, type PublisherSummary } from "./view";

/**
 * The Publishers tab's and a publisher's page's numbers, read when asked from this calendar month's
 * day counters (UTC), one equality query reading only each day document's `day` and `c`, counted
 * only for the publishers still watched. A publisher's page also reads the posts of its last few
 * days, for its latest posts.
 *
 * With publisher reads (PUBLISHER_ARTICLES_ENABLED, for a brand that may use them), the tab also
 * reads this month's articles read (one equality query, only what is shown): how many each
 * publisher had read, how many name you and the watched competitors they name; and a publisher's
 * page its articles read in the last 3 months, What they wrote. Off: exactly as before.
 */

export type ReadDeps = StoreDeps & DaysDeps & { nowMs?: number; competitorNames?: (ctx: TenantContext) => Promise<string[]> };

/** Days of posts read for a publisher's latest posts. */
const LATEST_DAYS = 3;
/** Posts listed on a publisher's page at most. */
export const LATEST_POSTS = 30;

const nowOf = (deps: ReadDeps) => deps.nowMs ?? (deps.now ? deps.now().getTime() : Date.now());
const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/** Articles read on a publisher's page: the last 3 months, the newest this many. */
export const WROTE_MONTHS = 3;
export const WROTE_SHOWN = 20;

const loadOf = (deps: ReadDeps) => deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db));

/** Whether this brand reads publisher articles: the switch on, and the brand may use them. */
export async function publisherArticlesOn(ctx: TenantContext, deps: ReadDeps = {}): Promise<boolean> {
  return isPublisherArticlesEnabled() && (await brandCanUse(ctx, "publisher_articles", loadOf(deps)).catch(() => false));
}

/** The brand's publisher reads used this month against its cap (PUBLISHER_ARTICLES_ENABLED): "Reads used this month: 14 of 20". */
export async function publisherReadsMonth(ctx: TenantContext, deps: ReadDeps = {}): Promise<{ used: number; limit: number }> {
  const [used, limit] = await Promise.all([publisherReadsUsed(ctx, { db: deps.db, clock: () => nowOf(deps) }), brandMonthlyLimit(ctx, "publisher_articles", loadOf(deps))]);
  return { used, limit };
}

/** Every publisher with this month's numbers (counters only, no posts read), and with publisher reads on, this month's articles read. */
export async function publisherSummaries(ctx: TenantContext, deps: ReadDeps = {}, opts: { articles?: boolean } = {}): Promise<PublisherSummary[]> {
  const nowMs = nowOf(deps);
  const publishers = await listPublishers(ctx, deps);
  if (!publishers.length) return [];
  const articles = opts.articles ?? (await publisherArticlesOn(ctx, deps));
  const [rows, months] = await Promise.all([
    readCounters(ctx, [monthOf(nowMs)], deps),
    articles
      ? Promise.all([readArticlesIn(ctx, [monthOf(nowMs)], deps), (deps.competitorNames ?? ((c) => watchedCompetitorNames(c, { db: deps.db })))(ctx)]).then(([read, names]) => articlesMonthOf(read, names))
      : Promise.resolve(null),
  ]);
  const counts = countsFromCounters(rows, publishers.map((p) => p.id));
  return publishers.map((p) => ({
    ...summaryOf(p, counts[p.id], nowMs),
    ...(months ? { articles: months[p.id] ?? { read: 0, namesYou: 0, competitors: [] } } : {}),
  }));
}

/** Every publisher as it stands, with no day read at all: for the tab's look while one finds its feed. */
export async function publisherStatuses(ctx: TenantContext, deps: ReadDeps = {}): Promise<PublisherSummary[]> {
  const nowMs = nowOf(deps);
  return (await listPublishers(ctx, deps)).map((p) => summaryOf(p, undefined, nowMs));
}

/**
 * One publisher: this month's numbers and its top subjects (counters), and its latest posts (its
 * last few days' posts), or null. With publisher reads on, What they wrote: its articles read in the
 * last WROTE_MONTHS months, newest first, and this month's count of them.
 */
export async function publisherDetail(ctx: TenantContext, id: string, deps: ReadDeps = {}): Promise<PublisherDetail | null> {
  const nowMs = nowOf(deps);
  const p = await getPublisher(ctx, id, deps);
  if (!p) return null;
  const articles = await publisherArticlesOn(ctx, deps);
  const [rows, recent, names, read, competitors] = await Promise.all([
    readCounters(ctx, [monthOf(nowMs)], deps),
    readDayPosts(ctx, lastDays(nowMs, LATEST_DAYS), deps),
    subjectNames(ctx, deps),
    articles ? publisherReadArticlesIn(ctx, p.id, monthsBack(nowMs, WROTE_MONTHS), deps) : Promise.resolve(null),
    articles ? (deps.competitorNames ?? ((c) => watchedCompetitorNames(c, { db: deps.db })))(ctx) : Promise.resolve([]),
  ]);
  const mine = countsFromCounters(rows, [p.id])[p.id];
  const detail = detailOf(p, mine, latestPosts(recent, p.id, LATEST_POSTS), names, nowMs, topSubjects(mine?.bySubject ?? {}, 5));
  if (!read) return detail;
  const month = monthOf(nowMs);
  return {
    ...detail,
    articles: articlesMonthOf(read.filter((a) => a.readMonth === month), competitors)[p.id] ?? { read: 0, namesYou: 0, competitors: [] },
    wrote: read.slice(0, WROTE_SHOWN).map(wroteOf),
  };
}
