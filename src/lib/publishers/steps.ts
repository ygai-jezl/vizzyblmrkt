import { randomUUID } from "node:crypto";
import { isGeminiConfigured, type AiUsage } from "@/lib/agents/gemini";
import { allowedFor, robotsSitemaps } from "@/lib/content/blog/crawlers";
import { normalizeUrl } from "@/lib/content/blog/brief";
import { parseFeed, type FeedItem } from "@/lib/competitors/feed";
import { fetchFeed, fetchSitemapFile, mayFetch, robotsFor, ROBOTS_TOKEN, type FetchedText, type Robots } from "@/lib/competitors/fetch";
import { isCompetitorsGoogleReaderEnabled } from "@/lib/competitors/flags";
import { GOOGLE_SITEMAP_MAX, googleReadRobots, googleReadSitemap, titleFromSlug, type GoogleDeps } from "@/lib/competitors/google";
import { asHttps, onSite } from "@/lib/competitors/sitemap";
import { cleanTitle } from "@/lib/competitors/titles";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import {
  parsePublisher,
  pendingEntries,
  pendingString,
  PUBLISHER_CADENCE as CADENCE,
  PUBLISHER_LIMITS as LIMITS,
  ringHashes,
  ringString,
  type Publisher,
  type PublisherDayPost,
  type PublisherProblem,
} from "@/lib/types/publisher";
import { readDayPosts, writeDay } from "./days";
import { findFeed, FETCH_MS, NEWS_SITEMAP_BYTES, type FindDeps } from "./find";
import { wordpressHistory, type History } from "./history";
import { MATCH_FLOOR_MS, matchTitles, subjectsReady, type MatchDeps } from "./match";
import { isNewsSitemap, parseNewsSitemap } from "./newsSitemap";
import { addToRing, countedDay, daysBefore, newestFirst, postHash } from "./posts";
import { refreshBrandDue } from "./brandState";
import type { StoreDeps } from "./store";

/**
 * A publisher's life, one bounded step at a time (PUBLISHERS_ENABLED). Its own small machine,
 * apart from the competitor engine: it shares only the pure fetching and reading helpers.
 *
 *   finding (find: the address, the feed its page links to, the usual feed addresses, a news
 *           sitemap; or, when its site turns automated readers away and the Google reader is on,
 *           find_google: its robots.txt and sitemap files through Google, one a step)
 *   → watching (check: the whole feed once a day; the first check also reads its history;
 *               drain: posts still waiting to be matched, when there is time to spare)
 *
 * A check keeps the items whose address hash isn't in the ring, newest first, matches as many of
 * their titles to the brand map's subjects as time allows (the rest wait, pending), writes each
 * into its day, and adds to the ring only the posts a day kept. When every item in the feed was
 * new, posts may have been missed, so it looks again in 6 hours.
 *
 * advancePublisher takes a lease on the document, runs steps until its deadline and saves after
 * each, only while it still holds the lease; a person's change made meanwhile (a new address, a
 * pause) wins over the step's schedule. A step that throws is backed off like a failed check, so it
 * never runs again on every scheduled run. Watch, Check now and Try again run it while the person
 * waits; the scheduled job (src/lib/publishers/tick.ts) runs the rest.
 */

export interface StepDeps extends StoreDeps, FindDeps, GoogleDeps, MatchDeps {
  /** Milliseconds now (deadlines). */
  clock?: () => number;
  /** The usage reading through Google counts against (tests); otherwise the brand's own. */
  usage?: AiUsage;
}

export type Step = "find" | "find_google" | "check" | "drain";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Time a step needs before it is started: a call through Google, a check (a fetch, matching and writing), or matching what waits. */
const MODEL_MS = 15_000;
const CHECK_MS = 15_000;
const DRAIN_MS = MATCH_FLOOR_MS + 3_000;
/** Kept back from a deadline for saving after the work. */
const MARGIN_MS = 3_000;
/** Kept back from matching for writing the days. */
const WRITE_MS = 2_000;
/** A lease outlives the deadline by this much, in case saving runs late. */
const LEASE_GRACE_MS = 60_000;
/** Finding that ran out of time carries on this much later, uncounted. */
const FIND_LATER_MS = 15 * 60_000;
/** Finding whose robots.txt couldn't be read, or that threw, is tried again this much later, counted. */
const FIND_RETRY_MS = HOUR_MS;
/** Through Google: steps while finding, at most, and entries read from its file in a check. */
const GOOGLE_STEPS_MAX = 10;
const GOOGLE_CHECK_MAX = 60;
/** Days written at once. */
const WRITE_AT_ONCE = 10;
/** A page of history is fetched only with this much left: one slow fetch, then matching and writing. */
const HISTORY_STOP_MS = 14_000;
/** Waiting posts taken in one drain, newest first, from this many days at most. */
const DRAIN_MAX = 200;
const DRAIN_DAYS = 10;

/** The fields a step's schedule sets: dropped from its save when a person changed the publisher meanwhile. */
const SCHEDULE_FIELDS = ["status", "problem", "failures", "feedUrl", "feedKind", "reader", "googleQueue", "nextCheckAt", "lastCheckAt", "learningUntil"] as const;

const clockOf = (deps: StepDeps) => deps.clock ?? Date.now;
const isoOf = (ms: number) => new Date(ms).toISOString();
const unique = (urls: string[]) => [...new Set(urls)];

/** Google can read for us: the switch is on and Gemini is set up (or a test gave a reader). */
function googleReady(deps: StepDeps): boolean {
  return isCompetitorsGoogleReaderEnabled() && (deps.readWithGoogle !== undefined || isGeminiConfigured());
}

/** What reading through Google counts against: the brand's own meter, under publisher_site. */
function googleUsage(ctx: TenantContext, deps: StepDeps): AiUsage {
  return deps.usage ?? aiUsage(ctx, "publisher_site", { db: deps.db });
}

/** A read through Google that found what it was for is counted made (LOOPS_ENABLED, learning loops step 5). */
async function countGoogleRead(ctx: TenantContext, deps: StepDeps): Promise<void> {
  await countMade(ctx, "publisher_site", (await learnedFor(ctx, "publisher_site")).stamp, { type: "publisher", db: deps.db }).catch(() => undefined);
}

/**
 * What a publisher needs next, if anything is due. With `drain`, a watched publisher whose posts
 * wait to be matched has them matched when nothing else is due.
 */
export function nextStep(p: Publisher, nowMs: number, opts: { drain?: boolean } = {}): Step | null {
  const due = !p.nextCheckAt || Date.parse(p.nextCheckAt) <= nowMs;
  switch (p.status) {
    case "paused":
    case "needs_you":
      return null;
    case "finding":
      if (!due) return null;
      return p.reader === "google" ? "find_google" : "find";
    case "watching":
      // A feed lost by an older version: find one again.
      if (!p.feedUrl) return "find";
      if (due) return "check";
      return opts.drain && (p.pending || p.waiting > 0) ? "drain" : null;
  }
}

function needs(step: Step): number {
  return step === "find" ? FETCH_MS : step === "find_google" ? MODEL_MS : step === "drain" ? DRAIN_MS : CHECK_MS;
}

/** What one advance did: the publisher as it now stands, and the steps that ran and were saved. */
export interface Advanced {
  publisher: Publisher | null;
  steps: Step[];
}

/** advancePublisher, saying which steps ran (the scheduled job counts them). */
export async function advancePublisherSteps(ctx: TenantContext, id: string, deadlineMs: number, deps: StepDeps & { drain?: boolean } = {}): Promise<Advanced> {
  const clock = clockOf(deps);
  const repo = forTenant(ctx, deps.db).publishers;
  const leaseId = randomUUID();
  const claimed = await repo.claim(id, (cur) => {
    if (cur.leaseUntil && Date.parse(cur.leaseUntil) > clock()) return null;
    return { leaseUntil: isoOf(deadlineMs + LEASE_GRACE_MS), leaseId };
  });
  if (!claimed) return { publisher: parsePublisher(await repo.getById(id)), steps: [] };
  let p = parsePublisher(claimed)!;
  const steps: Step[] = [];
  // The brand's subjects, read once for the whole advance (a check and a drain share them).
  const run: StepDeps = { ...deps, cache: deps.cache ?? new Map() };

  /** Save a step's patch only while the lease is ours; a person's change meanwhile keeps its schedule. Returns false when the advance must stop. */
  const save = async (patch: Partial<Publisher>): Promise<boolean> => {
    let changed = false;
    const saved = await repo.claim(id, (cur) => {
      if (cur.leaseId !== leaseId) return null;
      changed = cur.address !== p.address || cur.status !== p.status;
      const kept: Partial<Publisher> = { ...patch, updatedAt: isoOf(clock()) };
      if (changed) for (const f of SCHEDULE_FIELDS) delete kept[f];
      return kept;
    });
    if (!saved) return false;
    p = parsePublisher(saved) ?? p;
    return !changed;
  };

  let step: Step | null = null;
  try {
    let drained = false;
    for (let guard = 0; guard < 6; guard += 1) {
      step = nextStep(p, clock(), { drain: deps.drain !== false && !drained });
      if (!step || deadlineMs - clock() < needs(step)) break;
      const patch = await runStep(step, p, ctx, deadlineMs, run);
      if (step === "drain") drained = true;
      // A drain that found nothing to do saves nothing.
      if (!Object.keys(patch).length) {
        step = null;
        continue;
      }
      const ok = await save(patch);
      steps.push(step);
      if (!ok) break;
      step = null;
    }
  } catch (err) {
    console.warn(`[publishers] ${ctx.tenantId}/${id} step failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    // Our own side failed (storage, not their site): never counted as their feed failing, and tried
    // again after a wait that grows, so a step that throws doesn't run on every scheduled run.
    if (step) await save(errored(p, clock())).catch(() => false);
  } finally {
    await repo.claim(id, (cur) => (cur.leaseId === leaseId ? { leaseUntil: null, leaseId: null } : null)).catch(() => undefined);
    // The brand's due record, so the job reads its publishers only when one is due.
    await refreshBrandDue(ctx, deps);
  }
  return { publisher: { ...p, leaseUntil: null, leaseId: null }, steps };
}

/**
 * Advance one publisher until `deadlineMs`. Returns it as it now stands, or null when it doesn't
 * exist. When another caller holds the lease, returns it untouched.
 */
export async function advancePublisher(ctx: TenantContext, id: string, deadlineMs: number, deps: StepDeps & { drain?: boolean } = {}): Promise<Publisher | null> {
  return (await advancePublisherSteps(ctx, id, deadlineMs, deps)).publisher;
}

function runStep(step: Step, p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  switch (step) {
    case "find":
      return find(p, deadlineMs, deps);
    case "find_google":
      return findGoogle(p, ctx, deadlineMs, deps);
    case "check":
      return check(p, ctx, deadlineMs, deps);
    case "drain":
      return drain(p, ctx, deadlineMs, deps);
  }
}

/** A publisher that can't go on without a person, with the problem its page explains. */
const stuck = (problem: PublisherProblem): Partial<Publisher> => ({ status: "needs_you", problem, nextCheckAt: null, googleQueue: null });

// ---------------------------------------------------------------------------------------------
// Finding its feed
// ---------------------------------------------------------------------------------------------

/** Found: watching, with its first check due now (it reads the feed and its history). */
const watchingFrom = (feedUrl: string, feedKind: Publisher["feedKind"], reader: Publisher["reader"], nowMs: number): Partial<Publisher> => ({
  status: "watching",
  feedUrl,
  feedKind,
  reader,
  problem: null,
  failures: 0,
  errors: 0,
  googleQueue: null,
  nextCheckAt: isoOf(nowMs),
  lastCheckAt: null,
});

/** Finding failed in a way that counts: try again in an hour, and after a few in a row ask a person. */
function findFailed(p: Publisher, problem: PublisherProblem, nowMs: number): Partial<Publisher> {
  const failures = p.failures + 1;
  return failures >= LIMITS.FAILURES_BEFORE_NEEDS_YOU ? { ...stuck(problem), failures } : { failures, nextCheckAt: isoOf(nowMs + FIND_RETRY_MS) };
}

async function find(p: Publisher, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  const nowMs = clockOf(deps)();
  const found = await findFeed(p.address, p.site, deadlineMs - MARGIN_MS, deps);
  if (found.kind === "found") return watchingFrom(found.feedUrl, found.feedKind, "direct", nowMs);
  // Their bot screen turned us away: read through Google when we can, else say so.
  if (found.kind === "turned_away") return googleReady(deps) ? { status: "finding", reader: "google", googleQueue: null, failures: 0, problem: null, nextCheckAt: null } : stuck("turned_away");
  if (found.kind === "blocked") return stuck("blocked");
  // Out of time: carry on soon, uncounted.
  if (found.kind === "later") return { nextCheckAt: isoOf(nowMs + FIND_LATER_MS) };
  if (found.kind === "unreachable") return findFailed(p, "feed_unreachable", nowMs);
  return stuck("no_feed");
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return "/";
  }
}

/**
 * One call through Google a step: first its robots.txt (its sitemaps go in the queue, news ones
 * first, beside the usual news sitemap addresses), then one sitemap file a step until one lists
 * posts. That file is what each check reads; titles come from each post's address.
 */
async function findGoogle(p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  if (!googleReady(deps)) return stuck("turned_away");
  const clock = clockOf(deps);
  const timeoutMs = deadlineMs - clock() - MARGIN_MS;
  const usage = googleUsage(ctx, deps);
  const failures = p.failures + 1;
  if (failures > GOOGLE_STEPS_MAX) return { ...stuck("turned_away"), failures };
  const origin = new URL(p.address).origin;
  if (!p.googleQueue) {
    const robots = await googleReadRobots(`${origin}/robots.txt`, timeoutMs, usage, deps);
    const allowed = (url: string) => !robots || allowedFor(robots, ROBOTS_TOKEN, pathOf(url));
    if (!allowed(p.address)) return { ...stuck("blocked"), failures };
    const named = robots ? robotsSitemaps(robots).map(asHttps).filter((u) => onSite(u, p.site)) : [];
    const queue = unique([...named.filter((u) => /news/i.test(u)), `${origin}/news-sitemap.xml`, `${origin}/sitemap-news.xml`, ...named.filter((u) => !/news/i.test(u))])
      .filter(allowed)
      .slice(0, 6);
    return { googleQueue: queue, failures };
  }
  const [url, ...rest] = p.googleQueue;
  if (!url) return { ...stuck("turned_away"), failures };
  const file = await googleReadSitemap(url, { site: p.site, max: GOOGLE_SITEMAP_MAX, usage }, timeoutMs, deps);
  // No answer in time: the same file again next step (the cap on steps still ends it).
  if (file === "no_answer") return { failures };
  if (!file) return { googleQueue: rest, failures };
  if (file.kind === "index") {
    const children = file.entries.map((e) => e.loc).filter((u) => /news|post/i.test(u) && !p.googleQueue!.includes(u)).slice(0, 3);
    return { googleQueue: unique([...children, ...rest]).slice(0, 8), failures };
  }
  if (file.entries.length < 3) return { googleQueue: rest, failures };
  await countGoogleRead(ctx, deps);
  return watchingFrom(url, "news_sitemap", "google", clock());
}

// ---------------------------------------------------------------------------------------------
// The daily check
// ---------------------------------------------------------------------------------------------

type Read = { ok: true; items: FeedItem[]; robots: Robots | null } | { ok: false; problem: PublisherProblem };

/** The whole feed as it is now: its items on the publisher's site, newest first, up to FEED_ITEMS. */
async function readPosts(p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Read> {
  const feedUrl = p.feedUrl!;
  if (p.reader === "google") {
    if (!googleReady(deps)) return { ok: false, problem: "turned_away" };
    const file = await googleReadSitemap(feedUrl, { site: p.site, max: GOOGLE_CHECK_MAX, usage: googleUsage(ctx, deps) }, deadlineMs - clockOf(deps)() - MARGIN_MS, deps);
    if (!file || file === "no_answer" || file.kind !== "urlset") return { ok: false, problem: "turned_away" };
    await countGoogleRead(ctx, deps);
    return {
      ok: true,
      items: newestFirst(file.entries.map((e) => ({ url: e.loc, title: titleFromSlug(e.loc), publishedAt: e.lastmod ? e.lastmod.slice(0, 10) : null }))),
      robots: null,
    };
  }
  const robots = await robotsFor(new URL(feedUrl).origin, deps);
  if (robots.turnedAway) return { ok: false, problem: "turned_away" };
  if (!mayFetch(robots, feedUrl)) return { ok: false, problem: robots.reachable ? "blocked" : "feed_unreachable" };
  /** The posts it lists, or null when it is no longer a feed (or a news sitemap). */
  const news = (f: FetchedText) => (isNewsSitemap(f.text) ? parseNewsSitemap(f.text) : null);
  const feed = (f: FetchedText) => (/<(rss|feed|rdf:RDF)\b/i.test(f.text.slice(0, 4000)) ? parseFeed(f.text, f.url) : null);
  const got = p.feedKind === "news_sitemap" ? await fetchSitemapFile(feedUrl, news, { ...deps, maxSitemapBytes: NEWS_SITEMAP_BYTES }) : await fetchFeed(feedUrl, feed, deps);
  if (!got.ok) return { ok: false, problem: got.reason === "turned_away" ? "turned_away" : "feed_unreachable" };
  if (!got.value) return { ok: false, problem: "feed_unreachable" };
  return { ok: true, items: newestFirst(got.value.filter((i) => onSite(i.url, p.site))).slice(0, LIMITS.FEED_ITEMS), robots };
}

/** Our own side's first wait after a step failed there, doubling each time up to a day. */
const ERROR_RETRY_MS = HOUR_MS;

/**
 * A step that failed on our own side (a transaction, the database): its words say so honestly
 * (check_failed), it is tried again after a wait that doubles each time up to a day, and it never
 * counts toward needing a person, since nothing about their site is known to be wrong.
 */
export function errored(p: Publisher, nowMs: number): Partial<Publisher> {
  const errors = p.errors + 1;
  const wait = Math.min(DAY_MS, ERROR_RETRY_MS * 2 ** (errors - 1));
  return { errors, problem: "check_failed", nextCheckAt: isoOf(nowMs + wait) };
}

/** A check that failed: try again tomorrow, and after a few in a row ask a person. */
function failed(p: Publisher, problem: PublisherProblem, nowMs: number): Partial<Publisher> {
  const failures = p.failures + 1;
  const retry = isoOf(nowMs + CADENCE.RETRY_HOURS * HOUR_MS);
  if (failures >= LIMITS.FAILURES_BEFORE_NEEDS_YOU) return { failures, problem, status: "needs_you", nextCheckAt: retry };
  return { failures, nextCheckAt: retry };
}

/** Until when a new publisher is learning: 30 days from the first day its history covers, or from now without history. */
export function learningUntil(history: Pick<History, "coveredFrom"> | null, nowMs: number): string | null {
  const from = history ? Date.parse(history.coveredFrom) : nowMs;
  const end = (Number.isNaN(from) ? nowMs : from) + LIMITS.LEARNING_DAYS * DAY_MS;
  return end > nowMs ? isoOf(end) : null;
}

type Fresh = FeedItem & { hash: string };

/** Posts to write, by day: each with the publisher that carried it and its subjects (null while pending). */
type DayPosts = Map<string, Record<string, PublisherDayPost>>;

/** Days written side by side; returns each day's posts kept, as "<day>:<hash>". */
async function writeDays(ctx: TenantContext, byDay: DayPosts, nowMs: number, deps: StepDeps): Promise<Set<string>> {
  const kept = new Set<string>();
  const days = [...byDay];
  for (let i = 0; i < days.length; i += WRITE_AT_ONCE) {
    const done = await Promise.all(days.slice(i, i + WRITE_AT_ONCE).map(async ([day, posts]) => ({ day, hashes: await writeDay(ctx, day, posts, isoOf(nowMs), deps) })));
    for (const { day, hashes } of done) for (const h of hashes) kept.add(`${day}:${h}`);
  }
  return kept;
}

/** The title a post is matched and shown by: the site's name taken off, else words from its address. */
const titleOf = (p: Publisher, item: FeedItem) => (cleanTitle(item.title, [p.name, p.site]) || titleFromSlug(item.url)).slice(0, LIMITS.TITLE);

/**
 * New posts into their days, newest first: as many titles matched as time allows (the rest stay
 * pending, s null; a title with no words is matched to none), each written into the day it was
 * published (or today). Returns the posts the days kept, and those of them still pending, oldest first.
 */
async function ingest(ctx: TenantContext, p: Publisher, fresh: readonly Fresh[], nowMs: number, deadlineMs: number, deps: StepDeps): Promise<{ kept: Fresh[]; pending: string[] }> {
  if (!fresh.length) return { kept: [], pending: [] };
  const titles = fresh.map((i) => titleOf(p, i));
  const worded = titles.map((t, i) => ({ t, i })).filter((x) => x.t.trim());
  const matched = await matchTitles(ctx, worded.map((x) => x.t), deadlineMs - MARGIN_MS - WRITE_MS, deps).catch(() => worded.map(() => null));
  const subjects: Array<string[] | null> = titles.map(() => []);
  worded.forEach((x, k) => (subjects[x.i] = matched[k] ?? null));
  const byDay: DayPosts = new Map();
  const dayOfItem: string[] = [];
  fresh.forEach((item, i) => {
    const day = countedDay(item.publishedAt, nowMs);
    dayOfItem[i] = day;
    const posts = byDay.get(day) ?? {};
    posts[item.hash] = { t: titles[i] ?? "", ps: [p.id], s: subjects[i] ?? null, u: (normalizeUrl(asHttps(item.url)) || item.url).slice(0, LIMITS.URL) };
    byDay.set(day, posts);
  });
  const keptKeys = await writeDays(ctx, byDay, nowMs, deps);
  const kept = fresh.filter((item, i) => keptKeys.has(`${dayOfItem[i]}:${item.hash}`));
  // Still waiting, oldest first (fresh is newest first).
  const pending = fresh
    .map((item, i) => ({ item, i }))
    .filter(({ item, i }) => subjects[i] === null && keptKeys.has(`${dayOfItem[i]}:${item.hash}`))
    .map(({ item, i }) => `${dayOfItem[i]}:${item.hash}`)
    .reverse();
  return { kept, pending };
}

/** The publisher's history, read from its own site with that site's robots.txt (a feed may sit on another host of it). */
async function historyOf(p: Publisher, feedRobots: Robots, nowMs: number, deadlineMs: number, deps: StepDeps): Promise<History | null> {
  const clock = clockOf(deps);
  const origin = new URL(p.address).origin;
  const robots = feedRobots.origin === origin || new URL(p.feedUrl!).origin === origin ? feedRobots : await robotsFor(origin, deps);
  return wordpressHistory(p.address, p.site, robots, nowMs, { ...deps, clock, stopBy: deadlineMs - HISTORY_STOP_MS });
}

/**
 * The daily check: the whole feed against the ring. The first check also reads the publisher's
 * history (a WordPress site's posts API), and says how long it is learning. Only posts a day kept
 * join the ring, so one no day had room for is read again next time; posts still waiting to be
 * matched join the pending list.
 */
async function check(p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  const clock = clockOf(deps);
  const nowMs = clock();
  const read = await readPosts(p, ctx, deadlineMs, deps);
  if (!read.ok) return failed(p, read.problem, nowMs);
  const first = !p.lastCheckAt;
  const history = first && p.reader === "direct" && read.robots ? await historyOf(p, read.robots, nowMs, deadlineMs, deps).catch(() => null) : null;

  const known = new Set(ringHashes(p.ring));
  const feed = read.items.map((i) => ({ ...i, hash: postHash(i.url) }));
  const seen = new Set<string>();
  const all: Fresh[] = [];
  for (const item of [...feed, ...(history?.items ?? []).map((i) => ({ ...i, hash: postHash(i.url) }))]) {
    if (known.has(item.hash) || seen.has(item.hash)) continue;
    seen.add(item.hash);
    all.push(item);
  }
  const fresh = newestFirst(all);
  const { kept, pending } = await ingest(ctx, p, fresh, nowMs, deadlineMs, deps);
  // Every item new: the feed may have moved past posts since the last look, so look again sooner.
  const everyNew = known.size > 0 && feed.length > 0 && feed.every((i) => !known.has(i.hash));
  const asked = [...new Set([...pendingEntries(p.pending), ...pending])];
  const waiting = pendingEntries(asked);
  return {
    ring: ringString(addToRing(p.ring, kept.map((i) => i.hash))),
    pending: pendingString(waiting),
    waiting: waiting.length,
    // Past the list's size the oldest go: counted, and said on the screens, never silently.
    ...(asked.length > waiting.length ? { dropped: p.dropped + (asked.length - waiting.length) } : {}),
    errors: 0,
    lastCheckAt: isoOf(nowMs),
    nextCheckAt: isoOf(nowMs + (everyNew ? CADENCE.MISSED_HOURS : CADENCE.CHECK_HOURS) * HOUR_MS),
    failures: 0,
    problem: null,
    ...(first ? { learningUntil: learningUntil(history, nowMs) } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Matching what waits
// ---------------------------------------------------------------------------------------------

/**
 * Posts waiting to be matched, newest first, as many as time allows: read from their days, matched
 * in one batch, and written back through the same merge (counters too). A post already matched, or
 * whose day is gone, leaves the list; one still unmatched stays.
 */
async function drain(p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  const nowMs = clockOf(deps)();
  const entries = pendingEntries(p.pending);
  if (!entries.length) return { waiting: 0 };
  // No time to match anything: read nothing.
  if (deadlineMs - MARGIN_MS - WRITE_MS - nowMs < MATCH_FLOOR_MS) return {};
  // Nothing to match against yet (no map): leave them, and read nothing.
  if (!(await subjectsReady(ctx, deps))) return {};
  const take: string[] = [];
  const days = new Set<string>();
  for (const e of [...entries].reverse()) {
    if (take.length >= DRAIN_MAX) break;
    if (!days.has(e.slice(0, 10)) && days.size >= DRAIN_DAYS) continue;
    days.add(e.slice(0, 10));
    take.push(e);
  }
  const docs = await readDayPosts(ctx, [...new Set(take.map((e) => e.slice(0, 10)))], deps);
  const byKey = new Map<string, PublisherDayPost>();
  for (const d of docs) for (const [h, post] of Object.entries(d.posts)) if (post.ps.includes(p.id)) byKey.set(`${d.day}:${h}`, post);
  // A day at or before the clean up's cut off is never written again: its posts leave the list.
  const cutOff = daysBefore(nowMs, LIMITS.KEEP_DAYS);
  const waiting = take.filter((e) => e.slice(0, 10) > cutOff && byKey.get(e)?.s === null);
  const settled = new Set(take.filter((e) => !waiting.includes(e)));
  const worded = waiting.filter((e) => byKey.get(e)!.t.trim());
  const matched = worded.length ? await matchTitles(ctx, worded.map((e) => byKey.get(e)!.t), deadlineMs - MARGIN_MS - WRITE_MS, deps).catch(() => worded.map(() => null)) : [];
  const byDay: DayPosts = new Map();
  const put = (e: string, s: string[]) => {
    const day = e.slice(0, 10);
    const posts = byDay.get(day) ?? {};
    posts[e.slice(11)] = { ...byKey.get(e)!, s };
    byDay.set(day, posts);
  };
  for (const e of waiting) if (!byKey.get(e)!.t.trim()) put(e, []);
  worded.forEach((e, k) => {
    const s = matched[k];
    if (s) put(e, s);
  });
  const written = await writeDays(ctx, byDay, nowMs, deps);
  for (const e of written) settled.add(e);
  const still = entries.filter((e) => !settled.has(e));
  return { pending: pendingString(still), waiting: still.length };
}
