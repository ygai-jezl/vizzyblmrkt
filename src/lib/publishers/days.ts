import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { parsePublisherDay, PUBLISHER_LIMITS as LIMITS, type PublisherDay, type PublisherDayPost } from "@/lib/types/publisher";
import { dayDocId, daysBefore } from "./posts";

/**
 * The brand's posts per day (`publisher_days`, one document per brand per UTC day). A post is
 * kept under the hash of its address, so writing it again (a retried step) changes nothing and it
 * is never counted twice. Counts are worked out when read, only for publishers still watched.
 * Days older than KEEP_DAYS are deleted by id, once a day per brand.
 */

export interface DaysDeps {
  db?: FirestoreLike;
}

/**
 * Add posts to one day, in one transaction. A post already there keeps its place; its subjects are
 * kept when the new write has none (matching failed this time). A full day (DAY_POSTS) takes no
 * new posts. Returns how many were new.
 */
export async function writeDay(ctx: TenantContext, day: string, posts: Record<string, PublisherDayPost>, nowIso: string, deps: DaysDeps = {}): Promise<number> {
  const entries = Object.entries(posts);
  if (!entries.length) return 0;
  let added = 0;
  const merge = (current: Record<string, PublisherDayPost>): Record<string, PublisherDayPost> => {
    const next = { ...current };
    added = 0;
    for (const [hash, post] of entries) {
      const old = next[hash];
      if (!old && Object.keys(next).length >= LIMITS.DAY_POSTS) continue;
      next[hash] = { ...post, s: post.s.length ? post.s : (old?.s ?? []) };
      if (!old) added += 1;
    }
    return next;
  };
  await forTenant(ctx, deps.db).publisherDays.upsert(
    dayDocId(ctx.tenantId, day),
    () => ({ day, posts: merge({}), updatedAt: nowIso }),
    (current) => {
      const parsed = parsePublisherDay(current);
      return { posts: merge(parsed?.posts ?? {}), updatedAt: nowIso };
    },
  );
  return added;
}

/** These days' documents (those that exist), in the order asked. */
export async function readDays(ctx: TenantContext, days: readonly string[], deps: DaysDeps = {}): Promise<PublisherDay[]> {
  const repo = forTenant(ctx, deps.db).publisherDays;
  const rows = await Promise.all(days.map((d) => repo.getById(dayDocId(ctx.tenantId, d)).catch(() => null)));
  return rows.flatMap((r) => {
    const day = parsePublisherDay(r);
    return day ? [day] : [];
  });
}

export interface PublisherCount {
  posts: number;
  /** Posts on at least one of the brand's subjects. */
  onSubjects: number;
  /** Posts per subject id. */
  bySubject: Record<string, number>;
}

export interface PostCounts {
  /** Per watched publisher (every one asked for, with zeros when it posted nothing). */
  byPublisher: Record<string, PublisherCount>;
  /** Per subject, across the watched publishers. */
  bySubject: Record<string, number>;
  posts: number;
  onSubjects: number;
}

/**
 * Posts in these days per publisher and per subject, only for the publishers given (those still
 * watched): a removed publisher's posts stay in their days until those go, and never count. Pure.
 */
export function countPosts(days: readonly PublisherDay[], publisherIds: readonly string[]): PostCounts {
  const watched = new Set(publisherIds);
  const byPublisher: Record<string, PublisherCount> = Object.fromEntries(publisherIds.map((id) => [id, { posts: 0, onSubjects: 0, bySubject: {} }]));
  const bySubject: Record<string, number> = {};
  let posts = 0;
  let onSubjects = 0;
  for (const day of days) {
    for (const post of Object.values(day.posts)) {
      if (!watched.has(post.p)) continue;
      const c = byPublisher[post.p]!;
      c.posts += 1;
      posts += 1;
      if (post.s.length) {
        c.onSubjects += 1;
        onSubjects += 1;
      }
      for (const s of post.s) {
        c.bySubject[s] = (c.bySubject[s] ?? 0) + 1;
        bySubject[s] = (bySubject[s] ?? 0) + 1;
      }
    }
  }
  return { byPublisher, bySubject, posts, onSubjects };
}

/** The subjects with the most posts, most first, at most `n`. Pure. */
export function topSubjects(bySubject: Record<string, number>, n = 5): Array<{ id: string; posts: number }> {
  return Object.entries(bySubject)
    .map(([id, posts]) => ({ id, posts }))
    .sort((a, b) => b.posts - a.posts || a.id.localeCompare(b.id))
    .slice(0, n);
}

export interface DayPost {
  hash: string;
  day: string;
  title: string;
  url: string;
  subjects: string[];
}

/** One publisher's posts in these days, newest day first (then by title), at most `limit`. Pure. */
export function latestPosts(days: readonly PublisherDay[], publisherId: string, limit: number): DayPost[] {
  return [...days]
    .sort((a, b) => b.day.localeCompare(a.day))
    .flatMap((d) =>
      Object.entries(d.posts)
        .filter(([, p]) => p.p === publisherId)
        .map(([hash, p]) => ({ hash, day: d.day, title: p.t, url: p.u, subjects: p.s }))
        .sort((a, b) => a.title.localeCompare(b.title) || a.hash.localeCompare(b.hash)),
    )
    .slice(0, limit);
}

/** Days looked back past KEEP_DAYS for a document still to delete, so a missed day or two is caught up. */
export const CLEAN_LOOKBACK_DAYS = 14;

/**
 * Delete the brand's days that are KEEP_DAYS old or older, by id: the CLEAN_LOOKBACK_DAYS days from
 * KEEP_DAYS back, each read once and deleted when it is there. No query. Returns how many went.
 */
export async function cleanOldDays(ctx: TenantContext, nowMs: number, deps: DaysDeps = {}): Promise<number> {
  const repo = forTenant(ctx, deps.db).publisherDays;
  let gone = 0;
  for (let n = LIMITS.KEEP_DAYS; n < LIMITS.KEEP_DAYS + CLEAN_LOOKBACK_DAYS; n += 1) {
    const id = dayDocId(ctx.tenantId, daysBefore(nowMs, n));
    if (!(await repo.getById(id))) continue;
    await repo.delete(id);
    gone += 1;
  }
  return gone;
}
