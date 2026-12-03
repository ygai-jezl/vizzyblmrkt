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
