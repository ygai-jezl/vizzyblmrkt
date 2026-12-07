/**
 * Big platforms that are not publishers, so never suggested as one: encyclopedias, video, forums and
 * questions and answers, social networks, marketplaces, app stores, code hosts, search engines and
 * review marketplaces. AI answers and Google cite them all the time, but nobody watches one like a
 * magazine. Compared by registrable domain (src/lib/knowledge/site.ts siteOf), and for the few that
 * run a site per country (amazon.de, google.co.uk) by the name before the suffix too. Pure and short
 * on purpose: a site missing here is only a suggestion a person can dismiss.
 */

/** Registrable domains of platforms. */
export const PLATFORM_SITES: ReadonlySet<string> = new Set([
  // Encyclopedias and reference
  "wikipedia.org",
  "wikimedia.org",
  "wikidata.org",
  "wiktionary.org",
  "wikihow.com",
  "britannica.com",
  "fandom.com",
  // Video and audio
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "tiktok.com",
  "twitch.tv",
  "dailymotion.com",
  "spotify.com",
  "soundcloud.com",
  // Forums, questions and answers
  "reddit.com",
  "quora.com",
  "stackexchange.com",
  "stackoverflow.com",
  "answers.com",
  // Social networks and blogging platforms themselves
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "pinterest.com",
  "threads.net",
  "bsky.app",
  "snapchat.com",
  "tumblr.com",
  "medium.com",
  "substack.com",
  "discord.com",
  "telegram.org",
  "whatsapp.com",
  // Marketplaces
  "amazon.com",
  "ebay.com",
  "etsy.com",
  "walmart.com",
  "aliexpress.com",
  "alibaba.com",
  "temu.com",
  // App stores (apps.apple.com, play.google.com)
  "apple.com",
  "microsoft.com",
  // Code hosts
  "github.com",
  "gitlab.com",
  "bitbucket.org",
  "npmjs.com",
  // Search engines and portals
  "google.com",
  "bing.com",
  "duckduckgo.com",
  "yahoo.com",
  "baidu.com",
  "yandex.com",
  "ecosia.org",
  // Review marketplaces
  "trustpilot.com",
  "yelp.com",
  "tripadvisor.com",
  "g2.com",
  "capterra.com",
  "glassdoor.com",
  "producthunt.com",
]);

/** Platforms with a site per country: any registrable domain with this name before its suffix. */
export const PLATFORM_NAMES: ReadonlySet<string> = new Set(["amazon", "ebay", "google", "yahoo", "yandex", "wikipedia", "tripadvisor", "trustpilot"]);

/** Whether a registrable domain ("amazon.co.uk") is a platform rather than a publisher. Pure. */
export function isPlatform(site: string): boolean {
  const s = site.toLowerCase();
  return PLATFORM_SITES.has(s) || PLATFORM_NAMES.has(s.split(".")[0] ?? "");
}

/**
 * Companies on the list whose own pages can be where a figure first appeared: their docs, blogs,
 * help and newsrooms (developers.google.com, learn.microsoft.com, www.apple.com/newsroom). For the
 * press's sources only (src/lib/publishers/press.ts): never suggested as a publisher.
 */
export const VENDOR_SITES: ReadonlySet<string> = new Set(["google.com", "microsoft.com", "apple.com"]);

/** Those companies' hosts that are search, stores, maps or pages anyone can write: never an original. */
export const VENDOR_HOSTS_NEVER_ORIGINAL: ReadonlySet<string> = new Set([
  // Search and what it gathers
  "google.com",
  "news.google.com",
  "scholar.google.com",
  "books.google.com",
  "maps.google.com",
  "shopping.google.com",
  "images.google.com",
  // Stores
  "play.google.com",
  "apps.apple.com",
  "itunes.apple.com",
  "music.apple.com",
  "podcasts.apple.com",
  "tv.apple.com",
  "apps.microsoft.com",
  // Pages and forums anyone can write
  "sites.google.com",
  "docs.google.com",
  "drive.google.com",
  "groups.google.com",
  "answers.microsoft.com",
  "techcommunity.microsoft.com",
  "discussions.apple.com",
]);

/**
 * Whether a page can never be a figure's original: a platform's (isPlatform), except a page of
 * Google, Microsoft or Apple's own (VENDOR_SITES) on a host that isn't search, a store or written by
 * anyone (VENDOR_HOSTS_NEVER_ORIGINAL). `site` is the registrable domain, `host` the page's host. Pure.
 */
export function isNeverOriginal(site: string, host: string): boolean {
  if (!isPlatform(site)) return false;
  if (!VENDOR_SITES.has(site.toLowerCase())) return true;
  const h = host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  return !h || VENDOR_HOSTS_NEVER_ORIGINAL.has(h);
}
