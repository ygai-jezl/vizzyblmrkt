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
import { patchBrandState, readBrandState } from "./brandState";
import { dayDocId, daysBefore, nextDay } from "./posts";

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

/**
 * One post written again: who carried it joined, and its matched subjects joined too (the new
 * write's first, as it is nearest first, then the old, SUBJECTS_PER_POST at most). A pending write
 * (null) never takes subjects away. Pure.
 */
export function mergePost(old: PublisherDayPost, post: PublisherDayPost): PublisherDayPost {
  const s = post.s && old.s ? [...new Set([...post.s, ...old.s])].slice(0, LIMITS.SUBJECTS_PER_POST) : (post.s ?? old.s ?? null);
  return {
    t: old.t || post.t,
    ps: [...new Set([...old.ps, ...post.ps])],
    s,
    u: old.u || post.u,
  };
}

const samePost = (a: PublisherDayPost, b: PublisherDayPost) => JSON.stringify(stored(a)) === JSON.stringify(stored(b));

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

/** Which of a day's documents an id is: 0 for the first, n for `..._<n>`. */
function docIndex(tenantId: string, day: string, id: string): number {
  const base = dayDocId(tenantId, day);
  if (id === base) return 0;
  const n = Number(id.slice(base.length + 1));
  return id.startsWith(`${base}_`) && Number.isInteger(n) && n > 0 ? n : -1;
}

/**
 * Write posts into one day. The day's documents are read first (one equality query), so a post
 * already in one of them is merged there (mergePost), wherever it is, and only a new post goes into
 * the first document with room for it (DAY_BYTES), up to OVERFLOW_DOCS more. Each document is then
 * written in its own transaction with its counters, and not at all when nothing in it changed. A
 * day at or before the clean up's cut off (KEEP_DAYS) is never made again. Returns the hashes kept,
 * in the order given: a post no document had room for is left out, so the caller doesn't count it.
 */
export async function writeDay(ctx: TenantContext, day: string, posts: Record<string, PublisherDayPost>, nowIso: string, deps: DaysDeps = {}): Promise<string[]> {
  const entries = Object.entries(posts);
  if (!entries.length) return [];
  const nowMs = Number.isNaN(Date.parse(nowIso)) ? Date.now() : Date.parse(nowIso);
  if (day <= daysBefore(nowMs, LIMITS.KEEP_DAYS)) return [];
  const repo = forTenant(ctx, deps.db).publisherDays;
  const docs = (await repo.find({ where: [["day", "==", day]], limit: 1 + LIMITS.OVERFLOW_DOCS })).flatMap((r) => {
    const d = parsePublisherDay(r);
    const n = d ? docIndex(ctx.tenantId, day, d.id) : -1;
    return d && n >= 0 ? [{ n, d }] : [];
  });
  const holder = new Map<string, number>();
  const size = new Map<number, number>();
  for (const { n, d } of docs) {
    for (const h of Object.keys(d.posts)) holder.set(h, n);
    size.set(n, Object.entries(d.posts).reduce((sum, [h, p]) => sum + postBytes(h, p), 0));
  }
  // Each post to the document that holds it, else to the first with room.
  const plan = new Map<number, Array<[string, PublisherDayPost]>>();
  for (const [hash, post] of entries) {
    let n = holder.get(hash);
    if (n === undefined) {
      const bytes = postBytes(hash, post);
      for (let i = 0; i <= LIMITS.OVERFLOW_DOCS; i += 1) {
        if ((size.get(i) ?? 0) + bytes <= LIMITS.DAY_BYTES) {
          n = i;
          size.set(i, (size.get(i) ?? 0) + bytes);
          holder.set(hash, i);
          break;
        }
      }
    }
    if (n === undefined) continue;
    plan.set(n, [...(plan.get(n) ?? []), [hash, post]]);
  }
  const kept = new Set<string>();
  for (const [n, mine] of [...plan].sort((a, b) => a[0] - b[0])) {
    let here: string[] = [];
    const build = (current: Record<string, PublisherDayPost>, exists: boolean) => {
      const next = { ...current };
      let bytes = Object.entries(next).reduce((sum, [h, p]) => sum + postBytes(h, p), 0);
      let changed = !exists;
      here = [];
      for (const [hash, post] of mine) {
        const old = next[hash];
        if (old) {
          const merged = mergePost(old, post);
          if (!samePost(merged, old)) {
            next[hash] = merged;
            changed = true;
          }
          here.push(hash);
          continue;
        }
        const add = postBytes(hash, post);
        // Another writer filled it meanwhile: the post isn't kept, and is read again next time.
        if (bytes + add > LIMITS.DAY_BYTES) continue;
        next[hash] = post;
        bytes += add;
        changed = true;
        here.push(hash);
      }
      if (!changed) return null;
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
      () => build({}, false) as never,
      (current) => build(parsePublisherDay(current)?.posts ?? {}, true) as never,
    );
    for (const h of here) kept.add(h);
  }
  return entries.map(([h]) => h).filter((h) => kept.has(h));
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

/**
 * Whether a brand's clean up is overdue: its marker is more than a day old, or it has no marker yet
 * but has days (one small read), as a brand that lost the grant before its first clean up may.
 */
export async function cleanUpOverdue(ctx: TenantContext, nowMs: number, deps: DaysDeps = {}): Promise<boolean> {
  const state = await readBrandState(ctx, deps).catch(() => null);
  if (state?.cleanedAt) return Date.parse(state.cleanedAt) < nowMs - DAY_MS;
  // Two rows at most: one may be the state record itself, which has no day.
  const probe = await forTenant(ctx, deps.db).publisherDays.findFields(["day"], { limit: 2 }).catch(() => []);
  return probe.some((r) => typeof (r as { day?: unknown }).day === "string");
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
  const state = await readBrandState(ctx, deps);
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
  await patchBrandState(ctx, { cleanedThrough: done, cleanedAt: new Date(nowMs).toISOString() }, deps);
  return gone;
}
