import type { FeedItem } from "@/lib/competitors/feed";
import { ADDRESS_MAX } from "@/lib/competitors/sitemap";
import { decodeEntities } from "@/lib/competitors/titles";

/**
 * A news sitemap (Google's `news:` extension), read for its posts: each <url> with its <loc>, its
 * <news:title> and its <news:publication_date>. Only entries with a title are kept: a post we
 * can't name can't be matched to a subject. Pure: no fetching here.
 */

/** Entries read from one news sitemap at most (Google's own limit is 1,000). */
const MAX_ENTRIES = 1_000;

function text(raw: string): string {
  return decodeEntities(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** The first `<prefix:name>` in a block, whatever prefix the file gives the news namespace. */
function newsTag(inner: string, name: string): string {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, "i").exec(inner);
  return m?.[1] ?? "";
}

/** A sitemap's own <loc>: the first one that isn't inside an image or video block. */
function pageLoc(inner: string): string {
  const stripped = inner.replace(/<(?:[\w-]+:)?(image|video)\b[^>]*>[\s\S]*?<\/(?:[\w-]+:)?\1>/gi, "");
  return text(/<(?:[\w-]+:)?loc\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?loc>/i.exec(stripped)?.[1] ?? "");
}

/** Whether the text looks like a news sitemap: a urlset that declares the news namespace or uses its tags. */
export function isNewsSitemap(xml: string): boolean {
  const head = (xml ?? "").slice(0, 200_000);
  return /<(?:[\w-]+:)?urlset\b/i.test(head) && (/sitemap-news\//i.test(head) || /<[\w-]+:news\b/i.test(head));
}

/** The posts a news sitemap lists, each with its title and day; entries without a title are left out. */
export function parseNewsSitemap(xml: string): FeedItem[] {
  if (!isNewsSitemap(xml)) return [];
  const out: FeedItem[] = [];
  for (const m of (xml ?? "").matchAll(/<(?:[\w-]+:)?url\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?url>/gi)) {
    const inner = m[1] ?? "";
    const url = pageLoc(inner);
    const title = text(newsTag(inner, "title")).slice(0, 200);
    if (!url || url.length > ADDRESS_MAX || !/^https?:\/\//i.test(url) || !title) continue;
    const raw = text(newsTag(inner, "publication_date"));
    const t = raw ? Date.parse(raw) : NaN;
    out.push({ url, title, publishedAt: Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10) });
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}
