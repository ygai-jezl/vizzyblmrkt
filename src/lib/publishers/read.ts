import type { TenantContext } from "@/lib/tenant/types";
import { countsFromCounters, latestPosts, readCounters, readDayPosts, topSubjects, type DaysDeps } from "./days";
import { subjectNames } from "./match";
import { lastDays } from "./posts";
import { getPublisher, listPublishers, type StoreDeps } from "./store";
import { detailOf, summaryOf, type PublisherDetail, type PublisherSummary } from "./view";

/**
 * The Publishers tab's and a publisher's page's numbers, read when asked from this calendar month's
 * day counters (UTC), one equality query reading only each day document's `day` and `c`, counted
 * only for the publishers still watched. A publisher's page also reads the posts of its last few
 * days, for its latest posts.
 */

export type ReadDeps = StoreDeps & DaysDeps & { nowMs?: number };

/** Days of posts read for a publisher's latest posts. */
const LATEST_DAYS = 3;
/** Posts listed on a publisher's page at most. */
export const LATEST_POSTS = 30;

const nowOf = (deps: ReadDeps) => deps.nowMs ?? (deps.now ? deps.now().getTime() : Date.now());
const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/** Every publisher with this month's numbers (counters only, no posts read). */
export async function publisherSummaries(ctx: TenantContext, deps: ReadDeps = {}): Promise<PublisherSummary[]> {
  const nowMs = nowOf(deps);
  const publishers = await listPublishers(ctx, deps);
  if (!publishers.length) return [];
  const counts = countsFromCounters(await readCounters(ctx, [monthOf(nowMs)], deps), publishers.map((p) => p.id));
  return publishers.map((p) => summaryOf(p, counts[p.id], nowMs));
}

/** Every publisher as it stands, with no day read at all: for the tab's look while one finds its feed. */
export async function publisherStatuses(ctx: TenantContext, deps: ReadDeps = {}): Promise<PublisherSummary[]> {
  const nowMs = nowOf(deps);
  return (await listPublishers(ctx, deps)).map((p) => summaryOf(p, undefined, nowMs));
}

/** One publisher: this month's numbers and its top subjects (counters), and its latest posts (its last few days' posts), or null. */
export async function publisherDetail(ctx: TenantContext, id: string, deps: ReadDeps = {}): Promise<PublisherDetail | null> {
  const nowMs = nowOf(deps);
  const p = await getPublisher(ctx, id, deps);
  if (!p) return null;
  const [rows, recent, names] = await Promise.all([readCounters(ctx, [monthOf(nowMs)], deps), readDayPosts(ctx, lastDays(nowMs, LATEST_DAYS), deps), subjectNames(ctx, deps)]);
  const mine = countsFromCounters(rows, [p.id])[p.id];
  return detailOf(p, mine, latestPosts(recent, p.id, LATEST_POSTS), names, nowMs, topSubjects(mine?.bySubject ?? {}, 5));
}
