import type { FeedItem } from "@/lib/competitors/feed";
import { fetchFeed, mayFetch, type FetchDeps, type Robots } from "@/lib/competitors/fetch";
import { ADDRESS_MAX, onSite } from "@/lib/competitors/sitemap";
import { decodeEntities } from "@/lib/competitors/titles";
import { PUBLISHER_LIMITS as LIMITS } from "@/lib/types/publisher";
import { daysBefore } from "./posts";

/**
 * A publisher's own history at setup, only from a source that gives each post's real title and
 * date: a WordPress site's posts API, the posts of the last HISTORY_DAYS, HISTORY_PAGES pages of
 * 100 at most, read only where its robots.txt allows. A site without it has no history, and the
 * publisher is learning until it has 30 days of its own.
 */

const PER_PAGE = 100;

export interface History {
  /** The posts it gave, newest first. */
  items: FeedItem[];
  /**
   * The first day its posts cover in full: HISTORY_DAYS ago when every post since then came back,
   * else the oldest post's day (the cap cut it short).
   */
  coveredFrom: string;
}

/** The posts API's address for one page of posts after `afterIso`. */
export function wordpressPostsUrl(origin: string, afterIso: string, page: number): string {
  const q = new URLSearchParams({ after: afterIso, per_page: String(PER_PAGE), _fields: "link,date,title" });
  if (page > 1) q.set("page", String(page));
  return `${origin}/wp-json/wp/v2/posts?${q.toString()}`;
}

const plain = (s: string) =>
  decodeEntities(s.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** One page of the posts API, read leniently: null when it isn't the API's answer (an HTML page, an error object). Pure. */
export function parseWordpressPosts(text: string): FeedItem[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const out: FeedItem[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const link = typeof r.link === "string" ? r.link : "";
    const titleRaw = r.title && typeof r.title === "object" ? (r.title as Record<string, unknown>).rendered : r.title;
    const title = typeof titleRaw === "string" ? plain(titleRaw).slice(0, LIMITS.TITLE) : "";
    const t = typeof r.date === "string" ? Date.parse(r.date) : NaN;
    if (link.length > ADDRESS_MAX || !/^https?:\/\//i.test(link) || !title) continue;
    out.push({ url: link, title, publishedAt: Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10) });
  }
  return out;
}

/**
 * The posts of the last HISTORY_DAYS from a WordPress site, on the publisher's site and (when it
 * watches a section) under the section's path. Null when the site has no such API, robots.txt
 * keeps us out, or nothing on its site and section came back.
 */
export async function wordpressHistory(
  address: string,
  site: string,
  robots: Pick<Robots, "text" | "reachable">,
  nowMs: number,
  deps: FetchDeps & { stopBy?: number; clock?: () => number } = {},
): Promise<History | null> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const section = url.pathname.replace(/\/+$/, "");
  const afterIso = `${daysBefore(nowMs, LIMITS.HISTORY_DAYS)}T00:00:00`;
  const clock = deps.clock ?? Date.now;
  const items: FeedItem[] = [];
  let complete = false;
  for (let page = 1; page <= LIMITS.HISTORY_PAGES; page += 1) {
    const at = wordpressPostsUrl(url.origin, afterIso, page);
    if (!mayFetch(robots, at)) return null;
    if (deps.stopBy !== undefined && clock() > deps.stopBy) break;
    const got = await fetchFeed(at, (f) => parseWordpressPosts(f.text), deps);
    if (!got.ok) {
      if (page === 1) return null;
      break;
    }
    const posts = got.value;
    if (!posts) {
      if (page === 1) return null;
      break;
    }
    items.push(...posts);
    if (posts.length < PER_PAGE) {
      complete = true;
      break;
    }
  }
  // Only the publisher's own site, and under the section it watches.
  const kept = items.filter((i) => {
    if (!onSite(i.url, site)) return false;
    if (!section) return true;
    try {
      return new URL(i.url).pathname.startsWith(`${section}/`);
    } catch {
      return false;
    }
  });
  if (!kept.length && !(complete && !items.length)) return null;
  const days = kept.map((i) => i.publishedAt).filter((d): d is string => Boolean(d)).sort();
  const coveredFrom = complete ? daysBefore(nowMs, LIMITS.HISTORY_DAYS) : (days[0] ?? daysBefore(nowMs, 0));
  return { items: kept, coveredFrom };
}
