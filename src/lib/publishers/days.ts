import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  parseDayCount,
  parsePublisherDay,
  PUBLISHER_LIMITS as LIMITS,
  type PublisherDay,
  type PublisherDayCount,
  type PublisherDayPost,
} from "@/lib/types/publisher";
import { dayDocId, daysBefore, dayStateId, nextDay } from "./posts";

/**
 * The brand's posts per day (`publisher_days`). A day is one document, `pd_<tenantId>_<day>`, and
 * on a very busy day up to OVERFLOW_DOCS more (`pd_<tenantId>_<day>_<n>`), each holding at most
 * DAY_BYTES of posts. A post is kept under the hash of its address, so writing it again (a retried
 * step, or a second publisher carrying it) changes nothing but who carried it. Each document keeps
 * counters per publisher (`c`) in the same write, so the screens read counters, never posts. Each
 * carries its `month` (one equality query a month) and `expireAt`, for a later time to live policy
 * as a backstop to the clean up, which deletes days older than KEEP_DAYS.
 */

export interface DaysDeps {
  db?: FirestoreLike;
}

const DAY_MS = 86_400_000;
/** Rows a month can hold: every day with all its documents. */
const MONTH_ROWS = 31 * (1 + LIMITS.OVERFLOW_DOCS) + 5;

/** A post as stored: `p` (its first publisher) is kept too, so an older copy can still read it. */
type StoredPost = PublisherDayPost & { p: string };

const stored = (post: PublisherDayPost): StoredPost => ({ t: post.t, p: post.ps[0]!, ps: post.ps, s: post.s, u: post.u });

/** Bytes a post takes in its document, near enough: its key and its fields. */
export function postBytes(hash: string, post: PublisherDayPost): number {
  return Buffer.byteLength(hash) + Buffer.byteLength(JSON.stringify(stored(post))) + 8;
}

/** One post written again: who carried it joined, its subjects kept when the new write has none yet. Pure. */
export function mergePost(old: PublisherDayPost, post: PublisherDayPost): PublisherDayPost {
  return {
    t: old.t || post.t,
    ps: [...new Set([...old.ps, ...post.ps])],
    s: post.s ?? old.s ?? null,
    u: old.u || post.u,
  };
}

/** Each publisher's counters for one document's posts: carried, matched, on the brand's subjects, and per subject (the most counted kept). Pure. */
export function countersOf(posts: Record<string, PublisherDayPost>): Record<string, PublisherDayCount> {
  const c: Record<string, PublisherDayCount> = {};
  for (const post of Object.values(posts)) {
    for (const pub of post.ps) {
      const x = (c[pub] ??= { n: 0, m: 0, o: 0, s: {} });
      x.n += 1;
      if (post.s === null) continue;
      x.m += 1;
      if (post.s.length) x.o += 1;
      for (const s of post.s) x.s[s] = (x.s[s] ?? 0) + 1;
    }
  }
  for (const x of Object.values(c)) {
    const top = Object.entries(x.s)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, LIMITS.COUNTED_SUBJECTS);
    x.s = Object.fromEntries(top);
  }
  return c;
}

const expireAtOf = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + LIMITS.EXPIRE_DAYS * DAY_MS);

/**
 * Write posts into one day: into its first document while it has room for each new post
 * (DAY_BYTES), then its next ones, up to OVERFLOW_DOCS more. A post already in a document is
 * merged there (mergePost). Each document is written in its own transaction with its counters.
 * Returns the hashes kept, in the order given: a post no document had room for is left out, so the
 * caller doesn't count it as read.
 */
export async function writeDay(ctx: TenantContext, day: string, posts: Record<string, PublisherDayPost>, nowIso: string, deps: DaysDeps = {}): Promise<string[]> {
  const repo = forTenant(ctx, deps.db).publisherDays;
  let left = Object.entries(posts);
  const kept = new Set<string>();
  for (let n = 0; n <= LIMITS.OVERFLOW_DOCS && left.length; n += 1) {
    let here: string[] = [];
    let rest: Array<[string, PublisherDayPost]> = [];
    const build = (current: Record<string, PublisherDayPost>) => {
      const next = { ...current };
      let size = Object.entries(next).reduce((sum, [h, p]) => sum + postBytes(h, p), 0);
      here = [];
      rest = [];
      for (const [hash, post] of left) {
        const old = next[hash];
        if (old) {
          next[hash] = mergePost(old, post);
          here.push(hash);
          continue;
        }
        const bytes = postBytes(hash, post);
        if (size + bytes > LIMITS.DAY_BYTES) {
          rest.push([hash, post]);
          continue;
        }
        next[hash] = post;
        size += bytes;
        here.push(hash);
      }
      return {
        day,
        month: day.slice(0, 7),
        posts: Object.fromEntries(Object.entries(next).map(([h, p]) => [h, stored(p)])),
        c: countersOf(next),
        expireAt: expireAtOf(day),
        updatedAt: nowIso,
      };
    };
    await repo.upsert(
      dayDocId(ctx.tenantId, day, n),
      () => build({}) as never,
      (current) => build(parsePublisherDay(current)?.posts ?? {}) as never,
    );
    for (const h of here) kept.add(h);
    left = rest;
  }
  return Object.keys(posts).filter((h) => kept.has(h));
}

/** These days' documents with their posts (every document of each day), for the few readers that need posts. */
export async function readDayPosts(ctx: TenantContext, days: readonly string[], deps: DaysDeps = {}): Promise<PublisherDay[]> {
  const repo = forTenant(ctx, deps.db).publisherDays;
  const rows = await Promise.all(days.map((d) => repo.find({ where: [["day", "==", d]], limit: 1 + LIMITS.OVERFLOW_DOCS }).catch(() => [])));
  return rows.flat().flatMap((r) => {
    const day = parsePublisherDay(r);
    return day ? [day] : [];
  });
}

/** One day document's counters, as the screens read them: no posts. */
export interface DayCounters {
  day: string;
  c: Record<string, PublisherDayCount>;
}

/** The counters of every day document in these months ("YYYY-MM"): one equality query a month, reading only `day` and `c`. */
export async function readCounters(ctx: TenantContext, months: readonly string[], deps: DaysDeps = {}): Promise<DayCounters[]> {
  const repo = forTenant(ctx, deps.db).publisherDays;
  const rows = await Promise.all([...new Set(months)].map((m) => repo.findFields(["day", "c"], { where: [["month", "==", m]], limit: MONTH_ROWS }).catch(() => [])));
  return rows.flat().flatMap((r) => {
    const row = r as { day?: unknown; c?: unknown };
    if (typeof row.day !== "string") return [];
    const c: Record<string, PublisherDayCount> = {};
    if (row.c && typeof row.c === "object") for (const [id, v] of Object.entries(row.c as Record<string, unknown>)) c[id] = parseDayCount(v);
    return [{ day: row.day, c }];
  });
}

export interface PublisherCount {
  /** Posts matched to subjects (pending ones are left out, so shares stay true). */
  posts: number;
  /** Of those, on at least one of the brand's subjects. */
  onSubjects: number;
  /** Posts not matched yet. */
  pending: number;
  /** Posts per subject id (matched only). */
  bySubject: Record<string, number>;
}

const zero = (): PublisherCount => ({ posts: 0, onSubjects: 0, pending: 0, bySubject: {} });

/**
 * Each publisher's counts from day counters, for the days given (all when none are), only for the
 * publishers asked for (those still watched). A post two publishers carried counts for each. Pure.
 */
export function countsFromCounters(rows: readonly DayCounters[], publisherIds: readonly string[], days?: ReadonlySet<string>): Record<string, PublisherCount> {
  const out: Record<string, PublisherCount> = Object.fromEntries(publisherIds.map((id) => [id, zero()]));
  for (const row of rows) {
    if (days && !days.has(row.day)) continue;
    for (const [id, x] of Object.entries(row.c)) {
      const c = out[id];
      if (!c) continue;
      c.posts += x.m;
      c.onSubjects += x.o;
      c.pending += Math.max(0, x.n - x.m);
      for (const [s, n] of Object.entries(x.s)) c.bySubject[s] = (c.bySubject[s] ?? 0) + n;
    }
  }
  return out;
}

export interface PostCounts extends Omit<PublisherCount, "bySubject"> {
  /** Per watched publisher (every one asked for, with zeros when it posted nothing); a post two carried counts for each. */
  byPublisher: Record<string, PublisherCount>;
  /** Per subject, each post once, across the watched publishers. */
  bySubject: Record<string, number>;
}

/**
 * Posts in these days, exactly, from their posts: per publisher (a post two publishers carried
 * counts for each) and across the brand (each post once). Only posts a watched publisher carried
 * count; a pending post (not matched yet) is left out of posts, onSubjects and bySubject alike and
 * counted in `pending`, so a share of posts on a subject stays true while matching catches up. Pure.
 */
export function countPosts(days: readonly PublisherDay[], publisherIds: readonly string[]): PostCounts {
  const watched = new Set(publisherIds);
  const byPublisher: Record<string, PublisherCount> = Object.fromEntries(publisherIds.map((id) => [id, zero()]));
  const total: PostCounts = { byPublisher, bySubject: {}, posts: 0, onSubjects: 0, pending: 0 };
  const seen = new Set<string>();
  for (const day of days) {
    for (const [hash, post] of Object.entries(day.posts)) {
      const mine = post.ps.filter((p) => watched.has(p));
      if (!mine.length) continue;
      for (const p of mine) {
        const c = byPublisher[p]!;
        if (post.s === null) {
          c.pending += 1;
          continue;
        }
        c.posts += 1;
        if (post.s.length) c.onSubjects += 1;
        for (const s of post.s) c.bySubject[s] = (c.bySubject[s] ?? 0) + 1;
      }
      const key = `${day.day}:${hash}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (post.s === null) {
        total.pending += 1;
        continue;
      }
      total.posts += 1;
      if (post.s.length) total.onSubjects += 1;
      for (const s of post.s) total.bySubject[s] = (total.bySubject[s] ?? 0) + 1;
    }
  }
  return total;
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
  /** Subject ids; null while it waits to be matched. */
  subjects: string[] | null;
}

/** One publisher's posts in these days, newest day first (then by title), at most `limit`. Pure. */
export function latestPosts(days: readonly PublisherDay[], publisherId: string, limit: number): DayPost[] {
  return [...days]
    .sort((a, b) => b.day.localeCompare(a.day))
    .flatMap((d) =>
      Object.entries(d.posts)
        .filter(([, p]) => p.ps.includes(publisherId))
        .map(([hash, p]) => ({ hash, day: d.day, title: p.t, url: p.u, subjects: p.s }))
        .sort((a, b) => a.title.localeCompare(b.title) || a.hash.localeCompare(b.hash)),
    )
    .slice(0, limit);
}

// ---------------------------------------------------------------------------------------------
// Clean up
// ---------------------------------------------------------------------------------------------

/** Days deleted in one run at most; a brand further behind carries on next time from its marker. */
export const CLEAN_DAYS_PER_RUN = 30;

interface DayState {
  cleanedThrough: string | null;
  cleanedAt: string | null;
}

async function readState(ctx: TenantContext, deps: DaysDeps): Promise<DayState | null> {
  const raw = (await forTenant(ctx, deps.db).publisherDays.getById(dayStateId(ctx.tenantId))) as unknown as Record<string, unknown> | null;
  if (!raw) return null;
  return {
    cleanedThrough: typeof raw.cleanedThrough === "string" ? raw.cleanedThrough : null,
    cleanedAt: typeof raw.cleanedAt === "string" ? raw.cleanedAt : null,
  };
}

/** Whether a brand's clean up marker is more than a day old: one read, for a brand that has days but may have lost the grant. */
export async function cleanUpOverdue(ctx: TenantContext, nowMs: number, deps: DaysDeps = {}): Promise<boolean> {
  const state = await readState(ctx, deps).catch(() => null);
  if (!state) return false;
  return !state.cleanedAt || Date.parse(state.cleanedAt) < nowMs - DAY_MS;
}

/**
 * Delete the brand's days that are KEEP_DAYS old or older, every document of each, each read once
 * (one equality query by day, deleted by id). The marker `cleanedThrough` (`pd_<tenantId>_state`)
 * says where the last run stopped, so no older day is ever missed; the first run finds the oldest
 * day the brand has. Returns how many documents went.
 */
export async function cleanOldDays(ctx: TenantContext, nowMs: number, deps: DaysDeps = {}): Promise<number> {
  const repo = forTenant(ctx, deps.db).publisherDays;
  const through = daysBefore(nowMs, LIMITS.KEEP_DAYS);
  const state = await readState(ctx, deps);
  let from: string | null;
  if (state?.cleanedThrough) from = state.cleanedThrough >= through ? null : nextDay(state.cleanedThrough);
  else {
    // First run: the oldest day this brand has, from the days alone.
    const rows = await repo.findFields(["day"], { limit: 1_000 });
    from = rows.map((r) => (r as { day?: unknown }).day).filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()[0] ?? null;
    if (from && from > through) from = null;
  }
  let gone = 0;
  let done = state?.cleanedThrough ?? through;
  if (from) {
    let d = from;
    for (let i = 0; i < CLEAN_DAYS_PER_RUN && d <= through; i += 1, d = nextDay(d)) {
      gone += await repo.deleteWhere([["day", "==", d]], { pageSize: 1 + LIMITS.OVERFLOW_DOCS });
      done = d;
    }
  } else if (!state?.cleanedThrough || state.cleanedThrough < through) done = through;
  const at = new Date(nowMs).toISOString();
  await repo.upsert(
    dayStateId(ctx.tenantId),
    () => ({ cleanedThrough: done, cleanedAt: at }) as never,
    () => ({ cleanedThrough: done, cleanedAt: at }) as never,
  );
  return gone;
}
