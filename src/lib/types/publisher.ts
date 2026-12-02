import { z } from "zod";

/**
 * Publishers (PUBLISHERS_ENABLED): the big independent sites writing about a brand's field, which
 * it watches apart from its competitors. One document per publisher in `publishers`, and one
 * document per brand per day in `publisher_days` holding that day's posts: each post's title,
 * address, publisher and the brand map's subjects it is about. Both regional, beside the brand's
 * content. Nothing here is ever on the brand map, and no competitor reader sees it.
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
  /** Items read from one feed at most. */
  FEED_ITEMS: 200,
  /** Titles matched to subjects in one check (one embedding batch); newer ones first. */
  TITLES_PER_CHECK: 120,
  /** Subjects kept per post at most. */
  SUBJECTS_PER_POST: 3,
  /** A post's title is cut to this many characters. */
  TITLE: 200,
  /** A post's address is cut to this many characters. */
  URL: 400,
  /**
   * Posts kept in one day's document at most: even with every title and address at its longest
   * (about 760 bytes a post) a day stays under Firestore's 1 MiB. A busy publisher posts about 20 a day.
   */
  DAY_POSTS: 1_000,
  /** Days a day's document is kept: older ones are deleted by id. */
  KEEP_DAYS: 120,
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

/** Why a publisher needs a person, or why its last check failed. Each has words on the page. */
export const PUBLISHER_PROBLEMS = ["no_feed", "feed_unreachable", "blocked", "turned_away"] as const;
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
  /** The https address a person gave: a site, a section of one, or a feed. */
  address: string;
  /** Its registrable domain ("news.example.com" → "example.com"). */
  site: string;
  /** The feed (or news sitemap) we read, once found. */
  feedUrl: string | null;
  feedKind: PublisherFeedKind;
  reader: PublisherReader;
  status: PublisherStatus;
  problem: PublisherProblem | null;
  /** Checks failed in a row. */
  failures: number;
  /** Hashes of the newest posts already counted (postHash), newest first, at most RING. */
  ring: string[];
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
  /** The publisher's id. */
  p: string;
  /** The brand map subjects it is about, at most SUBJECTS_PER_POST. */
  s: string[];
  /** Its address. */
  u: string;
}

/** One brand's posts on one day (UTC), `pd_<tenantId>_<YYYY-MM-DD>`. */
export interface PublisherDay {
  id: string;
  tenantId: string;
  /** "YYYY-MM-DD", UTC. */
  day: string;
  posts: Record<string, PublisherDayPost>;
  updatedAt: string;
}

const PUBLISHER_ID = /^pub_[a-z0-9]{8,40}$/;
export const isPublisherId = (id: string): boolean => PUBLISHER_ID.test(id);
/** A post's key: the first 16 hex characters of its normalised address's sha256. */
export const POST_HASH = /^[0-9a-f]{16}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const strOrNull = (v: unknown, max = 100): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);
const oneOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T => ((all as readonly string[]).includes(v as string) ? (v as T) : fallback);

/** A stored publisher, read leniently: null only when it has no id or tenant. */
export function parsePublisher(raw: unknown): Publisher | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.tenantId !== "string") return null;
  const address = str(r.address, PUBLISHER_LIMITS.MAX_ADDRESS);
  const site = str(r.site, 253);
  const problem = PUBLISHER_PROBLEMS.includes(r.problem as PublisherProblem) ? (r.problem as PublisherProblem) : null;
  const ring = Array.isArray(r.ring) ? r.ring.filter((h): h is string => typeof h === "string" && POST_HASH.test(h)).slice(0, PUBLISHER_LIMITS.RING) : [];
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
    failures: typeof r.failures === "number" && Number.isFinite(r.failures) ? Math.max(0, Math.floor(r.failures)) : 0,
    ring,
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

/** A stored day, read leniently: posts that don't read are left out. Null when it isn't one. */
export function parsePublisherDay(raw: unknown): PublisherDay | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.tenantId !== "string" || typeof r.day !== "string" || !DAY.test(r.day)) return null;
  const posts: Record<string, PublisherDayPost> = {};
  const stored = r.posts && typeof r.posts === "object" && !Array.isArray(r.posts) ? (r.posts as Record<string, unknown>) : {};
  for (const [hash, value] of Object.entries(stored)) {
    if (!POST_HASH.test(hash) || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    if (typeof v.p !== "string" || !v.p) continue;
    posts[hash] = {
      t: str(v.t, PUBLISHER_LIMITS.TITLE),
      p: v.p.slice(0, 64),
      s: Array.isArray(v.s) ? v.s.filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, PUBLISHER_LIMITS.SUBJECTS_PER_POST) : [],
      u: str(v.u, PUBLISHER_LIMITS.URL),
    };
  }
  return { id: r.id, tenantId: r.tenantId, day: r.day, posts, updatedAt: str(r.updatedAt, 40) };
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
