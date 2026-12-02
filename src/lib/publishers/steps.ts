import { randomUUID } from "node:crypto";
import { isGeminiConfigured, type AiUsage } from "@/lib/agents/gemini";
import { allowedFor, robotsSitemaps } from "@/lib/content/blog/crawlers";
import { normalizeUrl } from "@/lib/content/blog/brief";
import { parseFeed, type FeedItem } from "@/lib/competitors/feed";
import { fetchFeed, fetchSitemapFile, mayFetch, robotsFor, ROBOTS_TOKEN, type Robots } from "@/lib/competitors/fetch";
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
  PUBLISHER_CADENCE as CADENCE,
  PUBLISHER_LIMITS as LIMITS,
  type Publisher,
  type PublisherDayPost,
  type PublisherProblem,
} from "@/lib/types/publisher";
import { writeDay } from "./days";
import { findFeed, FETCH_MS, type FindDeps } from "./find";
import { wordpressHistory, type History } from "./history";
import { matchTitles, type MatchDeps } from "./match";
import { isNewsSitemap, parseNewsSitemap } from "./newsSitemap";
import { addToRing, countedDay, postHash } from "./posts";
import type { StoreDeps } from "./store";

/**
 * A publisher's life, one bounded step at a time (PUBLISHERS_ENABLED). Its own small machine,
 * apart from the competitor engine: it shares only the pure fetching and reading helpers.
 *
 *   finding (find: the address, the feed its page links to, the usual feed addresses, a news
 *           sitemap; or, when its site turns automated readers away and the Google reader is on,
 *           find_google: its robots.txt and sitemap files through Google, one a step)
 *   → watching (check: the whole feed once a day; the first check also reads its history)
 *
 * A check keeps the items whose address hash isn't in the ring, matches their titles to the brand
 * map's subjects in one embedding batch, writes each into its day and adds it to the ring. When
 * every item in the feed was new, posts may have been missed, so it looks again in 6 hours.
 *
 * advancePublisher takes a lease on the document, runs steps until its deadline and saves after
 * each, so a closed tab, a timeout or a crash loses one step at most. Watch, Check now and Try
 * again run it while the person waits; the scheduled job (src/lib/publishers/tick.ts) runs the rest.
 */

export interface StepDeps extends StoreDeps, FindDeps, GoogleDeps, MatchDeps {
  /** Milliseconds now (deadlines). */
  clock?: () => number;
  /** The usage reading through Google counts against (tests); otherwise the brand's own. */
  usage?: AiUsage;
}

type Step = "find" | "find_google" | "check";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Time a step needs before it is started: fetching, a call through Google, or a check (a fetch, matching and writing). */
const MODEL_MS = 15_000;
const CHECK_MS = 15_000;
/** Kept back from a deadline for saving after the work. */
const MARGIN_MS = 3_000;
/** A lease outlives the deadline by this much, in case saving runs late. */
const LEASE_GRACE_MS = 60_000;
/** Finding that ran out of time, or couldn't ask robots.txt, is tried again this much later. */
const FIND_RETRY_MS = HOUR_MS;
/** Through Google: steps while finding, at most, and entries read from its file in a check. */
const GOOGLE_STEPS_MAX = 10;
const GOOGLE_CHECK_MAX = 60;
/** Days written at once. */
const WRITE_AT_ONCE = 10;
/** A page of history is fetched only with this much left: one slow fetch, then matching and writing. */
const HISTORY_STOP_MS = 14_000;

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

/** What a publisher needs next, if anything is due. */
export function nextStep(p: Publisher, nowMs: number): Step | null {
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
      return due ? "check" : null;
  }
}

function needs(step: Step): number {
  return step === "find" ? FETCH_MS : step === "find_google" ? MODEL_MS : CHECK_MS;
}

/**
 * Advance one publisher until `deadlineMs`. Returns it as it now stands (without its ring when it
 * was read for a list), or null when it doesn't exist. When another caller holds the lease, returns
 * it untouched.
 */
export async function advancePublisher(ctx: TenantContext, id: string, deadlineMs: number, deps: StepDeps = {}): Promise<Publisher | null> {
  const clock = clockOf(deps);
  const repo = forTenant(ctx, deps.db).publishers;
  const leaseId = randomUUID();
  const claimed = await repo.claim(id, (cur) => {
    if (cur.leaseUntil && Date.parse(cur.leaseUntil) > clock()) return null;
    return { leaseUntil: isoOf(deadlineMs + LEASE_GRACE_MS), leaseId };
  });
  if (!claimed) return parsePublisher(await repo.getById(id));
  let p = parsePublisher(claimed)!;
  try {
    for (let guard = 0; guard < 6; guard += 1) {
      const step = nextStep(p, clock());
      if (!step || deadlineMs - clock() < needs(step)) break;
      const patch = await runStep(step, p, ctx, deadlineMs, deps);
      const stamped = { ...patch, updatedAt: isoOf(clock()) };
      await repo.update(id, stamped);
      p = { ...p, ...stamped };
    }
  } catch (err) {
    console.warn(`[publishers] ${ctx.tenantId}/${id} step failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  } finally {
    await repo.claim(id, (cur) => (cur.leaseId === leaseId ? { leaseUntil: null, leaseId: null } : null)).catch(() => undefined);
  }
  return { ...p, leaseUntil: null, leaseId: null };
}

function runStep(step: Step, p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  switch (step) {
    case "find":
      return find(p, deadlineMs, deps);
    case "find_google":
      return findGoogle(p, ctx, deadlineMs, deps);
    case "check":
      return check(p, ctx, deadlineMs, deps);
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
  googleQueue: null,
  nextCheckAt: isoOf(nowMs),
  lastCheckAt: null,
});

async function find(p: Publisher, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  const nowMs = clockOf(deps)();
  const found = await findFeed(p.address, p.site, deadlineMs - MARGIN_MS, deps);
  if (found.kind === "found") return watchingFrom(found.feedUrl, found.feedKind, "direct", nowMs);
  // Their bot screen turned us away: read through Google when we can, else say so.
  if (found.kind === "turned_away") return googleReady(deps) ? { status: "finding", reader: "google", googleQueue: null, failures: 0, problem: null, nextCheckAt: null } : stuck("turned_away");
  if (found.kind === "blocked") return stuck("blocked");
  if (found.kind === "later") {
    const failures = p.failures + 1;
    return failures >= LIMITS.FAILURES_BEFORE_NEEDS_YOU ? { ...stuck("feed_unreachable"), failures } : { failures, nextCheckAt: isoOf(nowMs + FIND_RETRY_MS) };
  }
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

/** The whole feed as it is now: its items on the publisher's site, up to FEED_ITEMS. */
async function readPosts(p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Read> {
  const feedUrl = p.feedUrl!;
  if (p.reader === "google") {
    if (!googleReady(deps)) return { ok: false, problem: "turned_away" };
    const file = await googleReadSitemap(feedUrl, { site: p.site, max: GOOGLE_CHECK_MAX, usage: googleUsage(ctx, deps) }, deadlineMs - clockOf(deps)() - MARGIN_MS, deps);
    if (!file || file === "no_answer" || file.kind !== "urlset") return { ok: false, problem: "turned_away" };
    await countGoogleRead(ctx, deps);
    return {
      ok: true,
      items: file.entries.map((e) => ({ url: e.loc, title: titleFromSlug(e.loc), publishedAt: e.lastmod ? e.lastmod.slice(0, 10) : null })),
      robots: null,
    };
  }
  const robots = await robotsFor(new URL(feedUrl).origin, deps);
  if (robots.turnedAway) return { ok: false, problem: "turned_away" };
  if (!mayFetch(robots, feedUrl)) return { ok: false, problem: robots.reachable ? "blocked" : "feed_unreachable" };
  const got = p.feedKind === "news_sitemap" ? await fetchSitemapFile(feedUrl, deps) : await fetchFeed(feedUrl, deps);
  if (!got.ok) return { ok: false, problem: got.reason === "turned_away" ? "turned_away" : "feed_unreachable" };
  const isFeed = p.feedKind === "news_sitemap" ? isNewsSitemap(got.text) : /<(rss|feed|rdf:RDF)\b/i.test(got.text.slice(0, 4000));
  if (!isFeed) return { ok: false, problem: "feed_unreachable" };
  const parsed = p.feedKind === "news_sitemap" ? parseNewsSitemap(got.text) : parseFeed(got.text, got.url);
  return { ok: true, items: parsed.filter((i) => onSite(i.url, p.site)).slice(0, LIMITS.FEED_ITEMS), robots };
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

/**
 * New posts into their days: titles matched to subjects (the newest TITLES_PER_CHECK, in one
 * batch), each post written into the day it was published (or today), days written side by side.
 */
async function ingest(ctx: TenantContext, p: Publisher, fresh: readonly Fresh[], nowMs: number, deadlineMs: number, deps: StepDeps): Promise<void> {
  if (!fresh.length) return;
  const titles = fresh.map((i) => cleanTitle(i.title, [p.name, p.site]) || titleFromSlug(i.url));
  const matched = titles.slice(0, LIMITS.TITLES_PER_CHECK);
  const subjects = await matchTitles(ctx, matched, deadlineMs - clockOf(deps)() - MARGIN_MS, deps).catch(() => matched.map(() => [] as string[]));
  const byDay = new Map<string, Record<string, PublisherDayPost>>();
  fresh.forEach((item, i) => {
    const day = countedDay(item.publishedAt, nowMs);
    const posts = byDay.get(day) ?? {};
    posts[item.hash] = {
      t: (titles[i] ?? "").slice(0, LIMITS.TITLE),
      p: p.id,
      s: subjects[i] ?? [],
      u: (normalizeUrl(asHttps(item.url)) || item.url).slice(0, LIMITS.URL),
    };
    byDay.set(day, posts);
  });
  const days = [...byDay];
  for (let i = 0; i < days.length; i += WRITE_AT_ONCE) {
    await Promise.all(days.slice(i, i + WRITE_AT_ONCE).map(([day, posts]) => writeDay(ctx, day, posts, isoOf(nowMs), deps)));
  }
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
 * history (a WordPress site's posts API), and says how long it is learning.
 */
async function check(p: Publisher, ctx: TenantContext, deadlineMs: number, deps: StepDeps): Promise<Partial<Publisher>> {
  const clock = clockOf(deps);
  const nowMs = clock();
  const read = await readPosts(p, ctx, deadlineMs, deps);
  if (!read.ok) return failed(p, read.problem, nowMs);
  const first = !p.lastCheckAt;
  const history = first && p.reader === "direct" && read.robots ? await historyOf(p, read.robots, nowMs, deadlineMs, deps).catch(() => null) : null;

  const known = new Set(p.ring);
  const feed = read.items.map((i) => ({ ...i, hash: postHash(i.url) }));
  const seen = new Set<string>();
  const fresh: Fresh[] = [];
  for (const item of [...feed, ...(history?.items ?? []).map((i) => ({ ...i, hash: postHash(i.url) }))]) {
    if (known.has(item.hash) || seen.has(item.hash)) continue;
    seen.add(item.hash);
    fresh.push(item);
  }
  await ingest(ctx, p, fresh, nowMs, deadlineMs, deps);
  // Every item new: the feed may have moved past posts since the last look, so look again sooner.
  const everyNew = known.size > 0 && feed.length > 0 && feed.every((i) => !known.has(i.hash));
  return {
    ring: addToRing(p.ring, fresh.map((i) => i.hash)),
    lastCheckAt: isoOf(nowMs),
    nextCheckAt: isoOf(nowMs + (everyNew ? CADENCE.MISSED_HOURS : CADENCE.CHECK_HOURS) * HOUR_MS),
    failures: 0,
    problem: null,
    ...(first ? { learningUntil: learningUntil(history, nowMs) } : {}),
  };
}
