import { robotsSitemaps } from "@/lib/content/blog/crawlers";
import { feedLinkFromHtml, parseFeed, type FeedItem } from "@/lib/competitors/feed";
import { fetchFeed, fetchSitemapFile, mayFetch, robotsFor, type FetchDeps, type Robots } from "@/lib/competitors/fetch";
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
/** Time a fetch needs before it is started. */
export const FETCH_MS = 9_000;

export type FindResult =
  | { kind: "found"; feedUrl: string; feedKind: PublisherFeedKind; items: FeedItem[] }
  /** Their bot screen answered instead of the site. */
  | { kind: "turned_away" }
  /** Their robots.txt asks robots to leave the page alone, and no feed it allows lists posts. */
  | { kind: "blocked" }
  /** Their robots.txt couldn't be read, or time ran out: worth trying again later. */
  | { kind: "later" }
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

const looksHtml = (text: string, contentType: string) => /text\/html|application\/xhtml/i.test(contentType) || /^\s*<(!doctype|html)\b/i.test(text);

/** The news sitemaps robots.txt names, read one at a time (an index's news children too). */
async function findNewsSitemap(robots: Robots, site: string, stopBy: number, deps: FindDeps): Promise<Extract<FindResult, { kind: "found" }> | null> {
  const clock = deps.clock ?? Date.now;
  const named = robotsSitemaps(robots.text)
    .map(asHttps)
    .filter((u) => onSite(u, site) && mayFetch(robots, u))
    .slice(0, SITEMAPS);
  // A file whose address says news is tried first.
  const queue = [...named.filter((u) => /news/i.test(u)), ...named.filter((u) => !/news/i.test(u))];
  let reads = 0;
  while (queue.length && reads < SITEMAPS + NEWS_CHILDREN && stopBy - clock() >= FETCH_MS) {
    const url = queue.shift()!;
    reads += 1;
    const got = await fetchSitemapFile(url, deps);
    if (!got.ok) continue;
    const posts = isNewsSitemap(got.text) ? parseNewsSitemap(got.text).filter((i) => onSite(i.url, site)) : [];
    if (posts.length) return { kind: "found", feedUrl: got.url, feedKind: "news_sitemap", items: posts };
    const parsed = parseSitemap(got.text);
    if (parsed.kind === "index") {
      const children = parsed.entries
        .map((e) => asHttps(e.loc))
        .filter((u) => /news/i.test(u) && onSite(u, site) && mayFetch(robots, u) && !queue.includes(u))
        .slice(0, NEWS_CHILDREN);
      queue.unshift(...children);
    }
  }
  return null;
}

/**
 * Find the feed for an address, within `stopBy`. "later" when robots.txt couldn't be asked or time
 * ran out (the caller tries again), "turned_away" when their bot screen answered for the address
 * itself (or for robots.txt) and nothing else listed posts, "none" when every place was read and
 * none lists posts.
 */
export async function findFeed(address: string, site: string, stopBy: number, deps: FindDeps = {}): Promise<FindResult> {
  const clock = deps.clock ?? Date.now;
  const origin = new URL(address).origin;
  const robots = await robotsFor(origin, deps);
  if (robots.turnedAway) return { kind: "turned_away" };
  if (!robots.reachable) return { kind: "later" };
  // Their bot screen answered for the page the person gave (a refusal of some other address alone is no sign).
  let turnedAway = false;
  let html = "";
  let pageUrl = address;

  // The address itself: a feed, a news sitemap, or the page that links to its feed.
  if (mayFetch(robots, address)) {
    const got = await fetchFeed(address, deps);
    if (got.ok) {
      const posts = postsIn(got.text, got.url, site);
      if (posts) return { kind: "found", feedUrl: onSite(got.url, site) ? got.url : address, ...posts };
      if (looksHtml(got.text, got.contentType)) {
        html = got.text;
        pageUrl = got.url;
      }
    } else if (got.reason === "turned_away") turnedAway = true;
  }

  const tried = new Set<string>([address]);
  const tryOne = async (url: string): Promise<Extract<FindResult, { kind: "found" }> | null> => {
    tried.add(url);
    const got = await fetchFeed(url, deps);
    if (!got.ok) return null;
    const posts = postsIn(got.text, got.url, site);
    return posts ? { kind: "found", feedUrl: onSite(got.url, site) ? got.url : url, ...posts } : null;
  };

  // The feeds the page links to, one under the section first.
  for (const link of rankFeedLinks(feedLinks(html, pageUrl, site), address).slice(0, PAGE_LINKS)) {
    if (tried.has(link) || !mayFetch(robots, link)) continue;
    if (stopBy - clock() < FETCH_MS) return { kind: "later" };
    const found = await tryOne(link);
    if (found) return found;
  }

  // The usual addresses, side by side; the first in order that lists posts wins.
  const common = commonFeedUrls(address).filter((u) => !tried.has(u) && mayFetch(robots, u));
  if (common.length) {
    if (stopBy - clock() < FETCH_MS) return { kind: "later" };
    const results = await Promise.all(common.map(tryOne));
    const found = results.find((r) => r !== null);
    if (found) return found;
  }

  // A news sitemap with each post's title.
  if (stopBy - clock() < FETCH_MS) return { kind: "later" };
  const news = await findNewsSitemap(robots, site, stopBy, deps);
  if (news) return news;
  if (turnedAway) return { kind: "turned_away" };
  return mayFetch(robots, address) ? { kind: "none" } : { kind: "blocked" };
}
