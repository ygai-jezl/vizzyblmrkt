import type { TenantContext } from "@/lib/tenant/types";
import { countPosts, latestPosts, readDays, topSubjects, type DaysDeps } from "./days";
import { subjectNames } from "./match";
import { lastDays, monthDays } from "./posts";
import { getPublisher, listPublishers, type StoreDeps } from "./store";
import { detailOf, summaryOf, type PublisherDetail, type PublisherSummary } from "./view";

/**
 * The Publishers tab's and a publisher's page's numbers, read when asked: this calendar month's
 * days (UTC), counted only for the publishers still watched.
 */

export type ReadDeps = StoreDeps & DaysDeps & { nowMs?: number };

/** Days of recent posts read for a publisher's page. */
const LATEST_DAYS = 14;
/** Posts listed on a publisher's page at most. */
export const LATEST_POSTS = 30;

const nowOf = (deps: ReadDeps) => deps.nowMs ?? (deps.now ? deps.now().getTime() : Date.now());

/** Every publisher with this month's posts and posts on the brand's subjects. */
export async function publisherSummaries(ctx: TenantContext, deps: ReadDeps = {}): Promise<PublisherSummary[]> {
  const nowMs = nowOf(deps);
  const publishers = await listPublishers(ctx, deps);
  if (!publishers.length) return [];
  const days = await readDays(ctx, monthDays(nowMs), deps);
  const counts = countPosts(days, publishers.map((p) => p.id));
  return publishers.map((p) => summaryOf(p, counts.byPublisher[p.id], nowMs));
}

/** One publisher: this month's numbers, its top subjects and its latest posts, or null. */
export async function publisherDetail(ctx: TenantContext, id: string, deps: ReadDeps = {}): Promise<PublisherDetail | null> {
  const nowMs = nowOf(deps);
  const p = await getPublisher(ctx, id, deps);
  if (!p) return null;
  const month = monthDays(nowMs);
  const wanted = [...new Set([...month, ...lastDays(nowMs, LATEST_DAYS)])];
  const [days, names] = await Promise.all([readDays(ctx, wanted, deps), subjectNames(ctx, deps)]);
  const inMonth = new Set(month);
  const counts = countPosts(days.filter((d) => inMonth.has(d.day)), [p.id]);
  const mine = counts.byPublisher[p.id];
  return detailOf(p, mine, latestPosts(days, p.id, LATEST_POSTS), names, nowMs, topSubjects(mine?.bySubject ?? {}, 5));
}
