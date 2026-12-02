import { z } from "zod";

/**
 * Publishers (PUBLISHERS_ENABLED): the big independent sites writing about a brand's field, which
 * it watches apart from its competitors. One document per publisher in `publishers`, and per brand
 * per day one document in `publisher_days` (`pd_<tenantId>_<day>`, with up to OVERFLOW_DOCS more,
 * `pd_<tenantId>_<day>_<n>`, on a very busy day) holding that day's posts: each post's title,
 * address, the publishers that carried it and the brand map subjects it is about, with counters per
 * publisher kept in the same write. Both regional, beside the brand's content. Nothing here is ever
 * on the brand map, and no competitor reader sees it.
 *
 * A post's subjects are `null` until it is matched (pending), and `[]` once matched to none.
 *
 * A publisher moves `finding` (its feed is looked for) → `watching` (its feed is read every day).
 * `paused` is a person's choice; `needs_you` means we couldn't go on without them (no feed found,
 * or checks failing). Every field is read leniently (parsePublisher, parsePublisherDay), so an
 * older or newer copy's document never breaks a read.
 */

export const PUBLISHER_LIMITS = {
  /** Publishers one brand may watch at most, whatever its plan or its own number (src/lib/plans/limits.ts MAX_WATCHED). */
  MAX_PER_BRAND: 10,
  /** Like a competitor's name: one line, at most 80 characters. */
  MAX_NAME: 80,
  /** The address a person gave: a site, a section or a feed. */
  MAX_ADDRESS: 2048,
  /** Post address hashes remembered per publisher, newest first: what a check has already counted. */
  RING: 2_000,
  /** Posts waiting to be matched to subjects, per publisher, at most (the oldest go first past it). */
  PENDING: 1_000,
  /** Items read from one feed at most. */
  FEED_ITEMS: 200,
  /** Subjects kept per post at most. */
  SUBJECTS_PER_POST: 3,
  /** A post's title is cut to this many characters. */
  TITLE: 200,
  /** A post's address is cut to this many characters. */
  URL: 400,
  /**
   * Bytes of posts one day document holds at most, so it stays far under Firestore's 1 MiB with its
   * counters. A post past it goes into the day's next document.
   */
  DAY_BYTES: 800_000,
  /** More documents a day may spill into once its first is full. */
  OVERFLOW_DOCS: 3,
  /** Subjects counted per publisher per day at most, the most posts first. */
  COUNTED_SUBJECTS: 20,
  /** Days a day's documents are kept: older ones are deleted. */
  KEEP_DAYS: 120,
  /** Each day document's expireAt is this many days after its day, for a later time to live policy as a backstop. */
  EXPIRE_DAYS: 121,
  /** How far back a publisher's own history is read at setup. */
  HISTORY_DAYS: 90,
  /** Pages of 100 posts read from a WordPress site's posts API at setup, at most. */
  HISTORY_PAGES: 2,
  /** Without history, a publisher is learning for this many days. */
  LEARNING_DAYS: 30,
  /** Failed checks in a row before a publisher needs a person. */
  FAILURES_BEFORE_NEEDS_YOU: 3,
} as const;

export const PUBLISHER_CADENCE = {
  /** A watched publisher's feed is read once a day. */
  CHECK_HOURS: 24,
  /** Every item in the feed was new, so posts may have been missed: look again sooner. */
  MISSED_HOURS: 6,
  /** A failed check is tried again this much later. */
  RETRY_HOURS: 24,
} as const;

export const PUBLISHER_STATUSES = ["finding", "watching", "paused", "needs_you"] as const;
export type PublisherStatus = (typeof PUBLISHER_STATUSES)[number];

/**
 * Why a publisher needs a person, or why its last check failed. Each has words on the page.
 * `check_failed` is our own side failing (storage, not their site): retried with a growing wait and
 * never counted toward needing a person.
 */
export const PUBLISHER_PROBLEMS = ["no_feed", "feed_unreachable", "blocked", "turned_away", "check_failed"] as const;
export type PublisherProblem = (typeof PUBLISHER_PROBLEMS)[number];

/** What its posts are read from: an RSS or Atom feed, or a news sitemap that gives each post's title. */
export const PUBLISHER_FEED_KINDS = ["feed", "news_sitemap"] as const;
export type PublisherFeedKind = (typeof PUBLISHER_FEED_KINDS)[number];

/** Read ourselves, or through Google when the site turns automated readers away (COMPETITORS_GOOGLE_READER_ENABLED). */
export const PUBLISHER_READERS = ["direct", "google"] as const;
export type PublisherReader = (typeof PUBLISHER_READERS)[number];

export interface Publisher {
  id: string;
  tenantId: string;
  name: string;
  /** The https address a person gave: a site, a section of it, or a feed. */
  address: string;
  /** Its registrable domain ("news.example.com" → "example.com"). */
  site: string;
  /** The feed (or news sitemap) we read, once found. */
  feedUrl: string | null;
  feedKind: PublisherFeedKind;
  reader: PublisherReader;
  status: PublisherStatus;
  problem: PublisherProblem | null;
  /** Checks failed in a row (their site or feed). */
  failures: number;
  /** Steps that failed on our own side in a row: each waits longer before the next try (check_failed). */
  errors: number;
  /**
   * Hashes of the newest posts already counted (postHash), newest first, at most RING, as one
   * comma separated string, so the whole ring is one index entry (ringHashes, ringOf).
   */
  ring: string;
  /**
   * Posts written but not matched to subjects yet, as "<day>:<hash>" oldest first, at most PENDING,
   * one comma separated string (pendingOf, pendingString). Each check and spare scheduled time
   * matches what it can of them.
   */
  pending: string;
  /** How many posts `pending` holds, so the scheduled job sees which publishers have posts waiting without reading the list. */
  waiting: number;
  /** Posts that waited past the pending list's size and will not be sorted by subject (they stay out of the shares). */
  dropped: number;
  /** Until when it has less than 30 days of its own posts, when setup found no history. */
  learningUntil: string | null;
  /**
   * Finding a turned away site's feed through Google (reader "google"): the sitemap files still to
   * read, one a step. Null before its robots.txt is read, and once finding is done.
   */
  googleQueue?: string[] | null;
  nextCheckAt: string | null;
  lastCheckAt: string | null;
  leaseUntil: string | null;
  leaseId: string | null;
  addedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One post in a day's document: kept short, by the hash of its address. */
export interface PublisherDayPost {
  /** Title, at most TITLE characters. */
  t: string;
  /** The publishers that carried it (a site's feed and one of its sections can both list a post). */
  ps: string[];
  /** The brand map subjects it is about (at most SUBJECTS_PER_POST); null until it is matched. */
  s: string[] | null;
  /** Its address. */
  u: string;
}

/** One publisher's posts in one day document, kept in the same write as the posts. */
export interface PublisherDayCount {
  /** Posts it carried. */
  n: number;
  /** Of those, matched to subjects (the rest are pending). */
  m: number;
  /** Of those, on at least one of the brand's subjects. */
  o: number;
  /** Posts per subject id, the COUNTED_SUBJECTS with the most. */
  s: Record<string, number>;
}

/** One brand's posts on one day (UTC): `pd_<tenantId>_<YYYY-MM-DD>`, or `..._<n>` once that is full. */
export interface PublisherDay {
  id: string;
  tenantId: string;
  /** "YYYY-MM-DD", UTC. */
  day: string;
  /** "YYYY-MM", so a month's counters are one equality query. */
  month: string;
  posts: Record<string, PublisherDayPost>;
  /** Counters per publisher id. */
  c: Record<string, PublisherDayCount>;
  updatedAt: string;
}

/**
 * The publishers job's own small record per brand (`pd_<tenantId>_state`, beside its days): where its
 * clean up got to, when the brand's publishers next need work (kept up to date as each is saved, so
 * a brand with nothing due costs the job one small read), and the subjects that keep failing to embed.
 */
export interface PublisherBrandState {
  /** The newest day its clean up has deleted through. */
  cleanedThrough: string | null;
  cleanedAt: string | null;
  /** The earliest time one of its publishers is due (a check, a retry or finding), or null when none is. */
  nextDueAt: string | null;
  /** Publishers still finding their feed. */
  finding: number;
  /** Posts waiting to be matched, across its watched publishers. */
  waiting: number;
  /** Separate runs each subject failed to embed, by id (set aside at SUBJECT_FAILS_TO_SET_ASIDE). */
  subjectFails: Record<string, number>;
  /** When each subject was set aside, by id: tried again SUBJECT_RETRY_AFTER_MS on, its count started over. */
  subjectSetAsideAt: Record<string, string>;
}

/** A subject that failed to embed on this many separate runs is set aside, so matching goes on without it. */
export const SUBJECT_FAILS_TO_SET_ASIDE = 3;
/** A subject set aside is tried again this long after, its count of failed runs started over: 7 days. */
export const SUBJECT_RETRY_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** The brand's state record, read leniently (null when it isn't one). */
export function parseBrandState(raw: unknown): PublisherBrandState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const fails: Record<string, number> = {};
  if (r.subjectFails && typeof r.subjectFails === "object" && !Array.isArray(r.subjectFails)) {
    for (const [id, n] of Object.entries(r.subjectFails as Record<string, unknown>)) if (count(n)) fails[id.slice(0, 64)] = count(n);
  }
  const asideAt: Record<string, string> = {};
  if (r.subjectSetAsideAt && typeof r.subjectSetAsideAt === "object" && !Array.isArray(r.subjectSetAsideAt)) {
    for (const [id, at] of Object.entries(r.subjectSetAsideAt as Record<string, unknown>)) {
      if (typeof at === "string" && Number.isFinite(Date.parse(at))) asideAt[id.slice(0, 64)] = at.slice(0, 40);
    }
  }
  return {
    cleanedThrough: typeof r.cleanedThrough === "string" && DAY.test(r.cleanedThrough) ? r.cleanedThrough : null,
    cleanedAt: strOrNull(r.cleanedAt, 40),
    nextDueAt: strOrNull(r.nextDueAt, 40),
    finding: count(r.finding),
    waiting: count(r.waiting),
    subjectFails: fails,
    subjectSetAsideAt: asideAt,
  };
}

const PUBLISHER_ID = /^pub_[a-z0-9]{8,40}$/;
export const isPublisherId = (id: string): boolean => PUBLISHER_ID.test(id);
/** A post's key: the first 16 hex characters of its normalised address's sha256. */
export const POST_HASH = /^[0-9a-f]{16}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PENDING_ENTRY = /^\d{4}-\d{2}-\d{2}:[0-9a-f]{16}$/;

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const strOrNull = (v: unknown, max = 100): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);
const oneOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T => ((all as readonly string[]).includes(v as string) ? (v as T) : fallback);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** A list stored as one comma separated string (or, from an older copy, an array), its valid entries in order, each once. */
function listOf(raw: unknown, valid: RegExp, max: number): string[] {
  const parts = Array.isArray(raw) ? raw : typeof raw === "string" && raw ? raw.split(",") : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    if (typeof p !== "string" || !valid.test(p) || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out.length > max ? out.slice(0, max) : out;
}

/** The ring's hashes, newest first. Pure. */
export const ringHashes = (ring: unknown): string[] => listOf(ring, POST_HASH, PUBLISHER_LIMITS.RING);
/** Hashes as the stored ring: newest first, each once, at most RING. Pure. */
export const ringString = (hashes: readonly string[]): string => listOf([...hashes], POST_HASH, PUBLISHER_LIMITS.RING).join(",");

/** The pending list's "<day>:<hash>" entries, oldest first. Pure. */
export function pendingEntries(pending: unknown): string[] {
  const all = listOf(pending, PENDING_ENTRY, Number.MAX_SAFE_INTEGER);
  return all.length > PUBLISHER_LIMITS.PENDING ? all.slice(all.length - PUBLISHER_LIMITS.PENDING) : all;
}
/** Entries as the stored pending list: oldest first, each once, the newest PENDING kept. Pure. */
export const pendingString = (entries: readonly string[]): string => pendingEntries([...entries]).join(",");

/** A stored publisher, read leniently: null only when it has no id or tenant. */
export function parsePublisher(raw: unknown): Publisher | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.tenantId !== "string") return null;
  const address = str(r.address, PUBLISHER_LIMITS.MAX_ADDRESS);
  const site = str(r.site, 253);
  const problem = PUBLISHER_PROBLEMS.includes(r.problem as PublisherProblem) ? (r.problem as PublisherProblem) : null;
  return {
    id: r.id,
    tenantId: r.tenantId,
    name: str(r.name, PUBLISHER_LIMITS.MAX_NAME) || site || "Publisher",
    address,
    site,
    feedUrl: strOrNull(r.feedUrl, PUBLISHER_LIMITS.MAX_ADDRESS),
    feedKind: oneOf(r.feedKind, PUBLISHER_FEED_KINDS, "feed"),
    reader: oneOf(r.reader, PUBLISHER_READERS, "direct"),
    // An unknown status (a newer copy's) waits for a person rather than being checked.
    status: oneOf(r.status, PUBLISHER_STATUSES, "needs_you"),
    problem,
    failures: count(r.failures),
    errors: count(r.errors),
    ring: ringString(ringHashes(r.ring)),
    pending: pendingString(pendingEntries(r.pending)),
    waiting: count(r.waiting),
    dropped: count(r.dropped),
    learningUntil: strOrNull(r.learningUntil, 40),
    googleQueue: Array.isArray(r.googleQueue) ? r.googleQueue.filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 8).map((u) => u.slice(0, PUBLISHER_LIMITS.MAX_ADDRESS)) : null,
    nextCheckAt: strOrNull(r.nextCheckAt, 40),
    lastCheckAt: strOrNull(r.lastCheckAt, 40),
    leaseUntil: strOrNull(r.leaseUntil, 40),
    leaseId: strOrNull(r.leaseId, 64),
    addedBy: strOrNull(r.addedBy, 320),
    createdAt: str(r.createdAt, 40),
    updatedAt: str(r.updatedAt, 40),
  };
}

const subjectIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64).slice(0, PUBLISHER_LIMITS.SUBJECTS_PER_POST) : []);

/**
 * One stored post, read leniently: an older copy's single publisher `p` reads as `ps`, and
 * subjects that aren't a list read as pending (null). Null when it names no publisher.
 */
export function parseDayPost(value: unknown): PublisherDayPost | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const ps = [...new Set([...(Array.isArray(v.ps) ? v.ps : []), v.p].filter((x): x is string => typeof x === "string" && x.length > 0).map((x) => x.slice(0, 64)))].slice(0, PUBLISHER_LIMITS.MAX_PER_BRAND * 2);
  if (!ps.length) return null;
  return { t: str(v.t, PUBLISHER_LIMITS.TITLE), ps, s: Array.isArray(v.s) ? subjectIds(v.s) : null, u: str(v.u, PUBLISHER_LIMITS.URL) };
}

/** One publisher's stored counters, read leniently. */
export function parseDayCount(value: unknown): PublisherDayCount {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const s: Record<string, number> = {};
  if (v.s && typeof v.s === "object" && !Array.isArray(v.s)) {
    for (const [id, n] of Object.entries(v.s as Record<string, unknown>)) if (count(n)) s[id.slice(0, 64)] = count(n);
  }
  return { n: count(v.n), m: count(v.m), o: count(v.o), s };
}

/** A stored day, read leniently: posts that don't read are left out. Null when it isn't one (the state record isn't). */
export function parsePublisherDay(raw: unknown): PublisherDay | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.tenantId !== "string" || typeof r.day !== "string" || !DAY.test(r.day)) return null;
  const posts: Record<string, PublisherDayPost> = {};
  const stored = r.posts && typeof r.posts === "object" && !Array.isArray(r.posts) ? (r.posts as Record<string, unknown>) : {};
  for (const [hash, value] of Object.entries(stored)) {
    if (!POST_HASH.test(hash)) continue;
    const post = parseDayPost(value);
    if (post) posts[hash] = post;
  }
  const c: Record<string, PublisherDayCount> = {};
  if (r.c && typeof r.c === "object" && !Array.isArray(r.c)) {
    for (const [id, value] of Object.entries(r.c as Record<string, unknown>)) c[id.slice(0, 64)] = parseDayCount(value);
  }
  return { id: r.id, tenantId: r.tenantId, day: r.day, month: typeof r.month === "string" ? r.month.slice(0, 7) : r.day.slice(0, 7), posts, c, updatedAt: str(r.updatedAt, 40) };
}

const Name = z
  .string()
  .trim()
  .min(1)
  .max(PUBLISHER_LIMITS.MAX_NAME)
  .refine((s) => !/[\r\n]/.test(s), "one line");
const Address = z.string().trim().min(3).max(PUBLISHER_LIMITS.MAX_ADDRESS);

/** Watch a publisher: the address of its site, a section of it, or its feed, and a name if wanted. */
export const WatchPublisherSchema = z.object({
  address: Address,
  name: Name.optional(),
});
export type WatchPublisherInput = z.infer<typeof WatchPublisherSchema>;

/** What a person can change on a publisher. */
export const PublisherPatchSchema = z
  .object({
    name: Name.optional(),
    /** A new address: a site, a section or a feed. Its feed is found again. */
    address: Address.optional(),
    paused: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, "nothing to change");
export type PublisherPatch = z.infer<typeof PublisherPatchSchema>;
