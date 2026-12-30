import { robotsSitemaps } from "@/lib/content/blog/crawlers";
import { feedLinkFromHtml, parseFeed, type FeedItem } from "@/lib/competitors/feed";
import { fetchFeed, fetchSitemapFile, hadEnough, isWebPage, mayFetch, newSiteCost, readFetched, robotsFor, type Fetched, type FetchDeps, type FetchedText, type Robots } from "@/lib/competitors/fetch";
import { asHttps, onSite, parseSitemap } from "@/lib/competitors/sitemap";
import type { PublisherFeedKind } from "@/lib/types/publisher";
import { isNewsSitemap, parseNewsSitemap } from "./newsSitemap";

/**
 * Finding a publisher's feed from the address a person gave (a site, a section or a feed), in
 * order: the address itself when it is a feed; the feed its page links to (one under the section
 * first, never a comments feed); the usual feed addresses, the section's first; then a news
 * sitemap with each post's title, from robots.txt's Sitemap lines. Everything is read only where
 * the site's robots.txt allows. No sitemap baseline, no site analysis and no model call.
 */

/** The usual places a site keeps its feed, tried after the page's own link. */
export const COMMON_FEED_PATHS = ["/feed", "/feed/", "/rss", "/rss.xml", "/feed.xml", "/atom.xml", "/index.xml"];
/** A section's own feed, tried before the site's. */
const SECTION_FEED_PATHS = ["/feed", "/feed/", "/rss"];
/** Feed links on a page tried at most, and sitemap files read at most. */
const PAGE_LINKS = 3;
const SITEMAPS = 5;
const NEWS_CHILDREN = 3;
/** Files of one index asked about at most: an index may list tens of thousands, and each question goes through the site's robots.txt again. */
const NEWS_ASKED = 50;
/** Time a fetch needs before it is started. */
export const FETCH_MS = 9_000;
/** A news sitemap is read up to this many bytes (Google's own limit is 1,000 posts of two days). */
export const NEWS_SITEMAP_BYTES = 2 * 1024 * 1024;

/**
 * Whether we may read an address, by the robots.txt of its own host (read once per host in a
 * find). A host whose robots.txt can't be read is kept out, as mayFetch does.
 */
function robotsByHost(first: Robots, deps: FindDeps): (url: string) => Promise<boolean> {
  const byOrigin = new Map<string, Promise<Robots>>([[originOf(first.origin), Promise.resolve(first)]]);
  return async (url: string) => {
    const origin = originOf(url);
    if (!origin) return false;
    if (!byOrigin.has(origin)) byOrigin.set(origin, robotsFor(origin, deps));
    return mayFetch(await byOrigin.get(origin)!, url);
  };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

export type FindResult =
  | { kind: "found"; feedUrl: string; feedKind: PublisherFeedKind; items: FeedItem[] }
  /** Their bot screen answered instead of the site. */
  | { kind: "turned_away" }
  /** Their robots.txt asks robots to leave the page alone, and no feed it allows lists posts. */
  | { kind: "blocked" }
  /** Time ran out: carry on later (this never counts as a failure). */
  | { kind: "later" }
  /** Their robots.txt couldn't be read, or a file that may be their feed takes too long to: worth trying again later, and counted. */
  | { kind: "unreachable" }
  | { kind: "none" };

export interface FindDeps extends FetchDeps {
  clock?: () => number;
}

/** Every feed a page's head links to, on the publisher's site, in page order. Pure. */
export function feedLinks(html: string, pageUrl: string, site: string): string[] {
  const out: string[] = [];
  let rest = html ?? "";
  // feedLinkFromHtml gives the first; take its tag out and ask again for the next.
  for (let i = 0; i < 10; i += 1) {
    const found = feedLinkFromHtml(rest, pageUrl, site);
    if (!found) break;
    if (!out.includes(found)) out.push(found);
    const tags = [...rest.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
    const tag = tags.find((t) => /\balternate\b/i.test(t) && /application\/(rss|atom)\+xml/i.test(t) && feedLinkFromHtml(t, pageUrl, site) === found);
    if (!tag) break;
    rest = rest.replace(tag, "");
  }
  return out;
}

/** A page's feeds, best first: one under the watched section, then the rest; never a comments feed. Pure. */
export function rankFeedLinks(links: readonly string[], address: string): string[] {
  let section = "";
  try {
    section = new URL(address).pathname.replace(/\/+$/, "");
  } catch {
    section = "";
  }
  const usable = links.filter((l) => !/\/comments\/feed|[?&]feed=comments/i.test(l));
  const under = (l: string) => {
    try {
      return Boolean(section) && new URL(l).pathname.startsWith(`${section}/`);
    } catch {
      return false;
    }
  };
  return [...usable.filter(under), ...usable.filter((l) => !under(l))];
}

/** The usual feed addresses for an address: its section's first, then the site's. Pure. */
export function commonFeedUrls(address: string): string[] {
  const u = new URL(address);
  const section = u.pathname.replace(/\/+$/, "");
  const urls = [...(section ? SECTION_FEED_PATHS.map((p) => `${u.origin}${section}${p}`) : []), ...COMMON_FEED_PATHS.map((p) => `${u.origin}${p}`)];
  return [...new Set(urls)].filter((x) => x !== address);
}

/** A fetched text as a feed's or a news sitemap's posts on the publisher's site, or null when it is neither. */
function postsIn(text: string, at: string, site: string): { feedKind: PublisherFeedKind; items: FeedItem[] } | null {
  if (isNewsSitemap(text)) {
    const items = parseNewsSitemap(text).filter((i) => onSite(i.url, site));
    return items.length ? { feedKind: "news_sitemap", items } : null;
  }
  const items = parseFeed(text, at).filter((i) => onSite(i.url, site));
  return items.length ? { feedKind: "feed", items } : null;
}

/** The news sitemaps robots.txt names, read one at a time (an index's news children too). */
async function findNewsSitemap(
  robots: Robots,
  allowed: (url: string) => Promise<boolean>,
  site: string,
  stopBy: number,
  deps: FindDeps,
): Promise<Extract<FindResult, { kind: "found" }> | null> {
  const clock = deps.clock ?? Date.now;
  const listed = robotsSitemaps(robots.text)
    .map(asHttps)
    .filter((u) => onSite(u, site))
    .slice(0, SITEMAPS);
  const ok = await Promise.all(listed.map(allowed));
  const named = listed.filter((_, i) => ok[i]);
  // A file whose address says news is tried first.
  const queue = [...named.filter((u) => /news/i.test(u)), ...named.filter((u) => !/news/i.test(u))];
  let reads = 0;
  while (queue.length && reads < SITEMAPS + NEWS_CHILDREN && stopBy - clock() >= FETCH_MS) {
    const url = queue.shift()!;
    reads += 1;
    const got = await fetchSitemapFile(
      url,
      (f) => {
        const posts = isNewsSitemap(f.text) ? parseNewsSitemap(f.text).filter((i) => onSite(i.url, site)) : [];
        return posts.length ? { posts } : { posts, parsed: parseSitemap(f.text) };
      },
      { ...deps, maxSitemapBytes: NEWS_SITEMAP_BYTES },
    );
    if (!got.ok) continue;
    const { posts, parsed } = got.value;
    if (posts.length) return { kind: "found", feedUrl: got.url, feedKind: "news_sitemap", items: posts };
    if (parsed?.kind === "index") {
      const children: string[] = [];
      let asked = 0;
      for (const u of parsed.entries.map((e) => asHttps(e.loc))) {
        if (children.length >= NEWS_CHILDREN || asked >= NEWS_ASKED) break;
        if (!/news/i.test(u) || !onSite(u, site) || queue.includes(u)) continue;
        asked += 1;
        if (await allowed(u)) children.push(u);
      }
      queue.unshift(...children);
    }
  }
  return null;
}

/**
 * Find the feed for an address, within `stopBy`. Each address is read only where its own host's
 * robots.txt allows (a feed often sits on another host of the site), and an http feed link is read
 * as https. "later" when time ran out, "unreachable" when the address's robots.txt couldn't be read
 * or its files held the server too long (the caller tries again, and counts it), "turned_away" when
 * their bot screen answered for the address itself (or for robots.txt) and nothing else listed posts,
 * "blocked" when robots.txt keeps us from the page and nothing allowed listed posts, "none" when every
 * place was read and none lists posts.
 */
export async function findFeed(address: string, site: string, stopBy: number, given: FindDeps = {}): Promise<FindResult> {
  const deps: FindDeps = { ...given, cost: newSiteCost() };
  const clock = deps.clock ?? Date.now;
  /** Out of time. Uncounted, unless reading their files took it: that would happen again every time. */
  const outOfTime = (): FindResult => ({ kind: hadEnough(deps) ? "unreachable" : "later" });
  const origin = new URL(address).origin;
  const robots = await robotsFor(origin, deps);
  if (robots.turnedAway) return { kind: "turned_away" };
  if (!robots.reachable) return { kind: "unreachable" };
  const allowed = robotsByHost({ ...robots, origin }, deps);
  // Their bot screen answered for the page the person gave (a refusal of some other address alone is no sign).
  let turnedAway = false;
  let links: string[] = [];

  // The address itself: a feed, a news sitemap, or the page that links to its feed.
  if (mayFetch(robots, address)) {
    const got = await fetchFeed(
      address,
      (f) => {
        const posts = postsIn(f.text, f.url, site);
        return { posts, links: !posts && isWebPage(f) ? feedLinks(f.text, f.url, site) : [] };
      },
      deps,
    );
    if (got.ok) {
      if (got.value.posts) return { kind: "found", feedUrl: onSite(got.url, site) ? got.url : address, ...got.value.posts };
      links = got.value.links;
    } else if (got.reason === "turned_away") turnedAway = true;
  }

  const tried = new Set<string>([address]);
  const readPosts = (f: FetchedText) => postsIn(f.text, f.url, site);
  const foundAt = (url: string, got: Fetched<ReturnType<typeof readPosts>>): FindResult | null =>
    got.ok && got.value ? { kind: "found", feedUrl: onSite(got.url, site) ? got.url : url, ...got.value } : null;

  // The feeds the page links to, one under the section first, each by its own host's robots.txt.
  for (const link of rankFeedLinks(links.map(asHttps), address).slice(0, PAGE_LINKS)) {
    if (tried.has(link)) continue;
    if (stopBy - clock() < FETCH_MS) return outOfTime();
    if (!(await allowed(link))) continue;
    tried.add(link);
    const found = foundAt(link, await fetchFeed(link, readPosts, deps));
    if (found) return found;
  }

  // The usual addresses, fetched side by side and read in order; the first that lists posts wins.
  const common = commonFeedUrls(address).filter((u) => !tried.has(u) && mayFetch(robots, u));
  if (common.length) {
    if (stopBy - clock() < FETCH_MS) return outOfTime();
    const files = await Promise.all(common.map((u) => fetchFeed(u, (f) => f, deps)));
    for (const [i, file] of files.entries()) {
      if (!file.ok) continue;
      // They are all here, so only files that hold the server can take the time that is left.
      if (hadEnough(deps) && clock() >= stopBy) return outOfTime();
      const found = foundAt(common[i]!, readFetched(file.value, readPosts, deps));
      if (found) return found;
    }
  }

  // A news sitemap with each post's title.
  if (stopBy - clock() < FETCH_MS) return outOfTime();
  const news = await findNewsSitemap(robots, allowed, site, stopBy, deps);
  if (news) return news;
  if (turnedAway) return { kind: "turned_away" };
  if (!mayFetch(robots, address)) return { kind: "blocked" };
  // One we had to stop reading may be the very feed: we can't say there is none.
  return { kind: hadEnough(deps) ? "unreachable" : "none" };
}
