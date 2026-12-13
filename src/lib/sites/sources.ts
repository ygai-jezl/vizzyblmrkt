import { SOURCE_RULES, type SourceClass } from "@/lib/insights/sources";

/**
 * Where a page's visit or sign-up came from, for the Page card (Work task 20, website builder
 * slice 2). Six sources and one rule set for visits and sign-ups alike:
 *
 * - AI answers first: an answer engine's own address (chatgpt.com, perplexity.ai,
 *   gemini.google.com, claude.ai, copilot.microsoft.com and the like) or its `utm_source`, checked
 *   before search so gemini.google.com isn't counted as Google search;
 * - then social, email and search from the sign-up source rules Insights uses
 *   (`SOURCE_RULES` in src/lib/insights/sources.ts), with a few additions (`PAGE_EXTRAS`):
 *   webmail addresses as email ahead of search, so mail.google.com isn't counted as search, and
 *   the usual `utm_source` names for social sites and search engines;
 * - direct when nothing says where the visit came from (no referrer and no tag, or a referrer on
 *   the page's own site), and other for everything else.
 *
 * Insights keeps its own classes; this file only reads its table. Pure.
 */

export const PAGE_SOURCES = ["search", "ai", "social", "email", "direct", "other"] as const;
export type PageSource = (typeof PAGE_SOURCES)[number];

export function isPageSource(v: unknown): v is PageSource {
  return typeof v === "string" && (PAGE_SOURCES as readonly string[]).includes(v);
}

/** Answer engines whose links reach a page: the address itself or any subdomain of it. */
export const AI_ANSWER_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "gemini.google.com",
  "bard.google.com",
  "claude.ai",
  "copilot.microsoft.com",
  "grok.com",
  "meta.ai",
  "chat.deepseek.com",
  "you.com",
] as const;

/** Substrings of `utm_source` that answer engines add to their links (ChatGPT adds chatgpt.com). */
export const AI_UTM_SOURCES = ["chatgpt", "openai", "perplexity", "gemini", "claude", "copilot", "grok", "deepseek"] as const;

/** Webmail addresses: a link opened from an email, never a search. */
export const WEBMAIL_HOSTS = ["mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.yahoo.com"] as const;

/** What the Page card adds to an Insights rule. */
export const PAGE_EXTRAS: Partial<Record<Exclude<SourceClass, "direct" | "referral">, { utmSource?: readonly string[]; hosts?: readonly string[] }>> = {
  newsletter: { hosts: WEBMAIL_HOSTS },
  other_content: {
    utmSource: ["facebook", "instagram", "reddit", "youtube", "threads", "tiktok", "bluesky"],
    hosts: ["tiktok.com", "bsky.app"],
  },
  search: { utmSource: ["google", "bing", "duckduckgo", "ecosia", "yahoo"] },
};

/** How each Insights class reads on the Page card. Friend referrals have no host or tag rule. */
const FROM_INSIGHTS: Record<Exclude<SourceClass, "direct" | "referral">, PageSource> = {
  linkedin: "social",
  x: "social",
  other_content: "social",
  newsletter: "email",
  search: "search",
};

interface PageRule {
  source: PageSource;
  utmSource: readonly string[];
  utmMedium: readonly string[];
  hosts: readonly string[];
}

/** In priority order: the first rule that matches wins. */
export const PAGE_SOURCE_RULES: readonly PageRule[] = [
  { source: "ai", utmSource: AI_UTM_SOURCES, utmMedium: [], hosts: AI_ANSWER_HOSTS },
  ...SOURCE_RULES.filter((r) => r.key !== "referral").map((r) => {
    const key = r.key as keyof typeof FROM_INSIGHTS;
    const extra = PAGE_EXTRAS[key];
    return {
      source: FROM_INSIGHTS[key],
      utmSource: [...(r.utmSource ?? []), ...(extra?.utmSource ?? [])],
      utmMedium: r.utmMedium ?? [],
      hosts: [...(r.hosts ?? []), ...(extra?.hosts ?? [])],
    };
  }),
];

const hostMatches = (host: string, allowed: readonly string[]) => allowed.some((h) => host === h || host.endsWith(`.${h}`));

/** The site part of a host, for telling a visit from the page's own site: www is the same site. */
const siteOf = (host: string) => host.replace(/^www\./, "");

export interface PageSourceInput {
  /** The referrer's host, lowercased (never the full address). */
  referrerHost?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  /** The host of the page itself: a referrer on the same site counts as direct. */
  pageHost?: string | null;
}

/** The one source a visit or sign-up came from. */
export function pageSource(input: PageSourceInput): PageSource {
  const source = (input.utmSource ?? "").trim().toLowerCase();
  const medium = (input.utmMedium ?? "").trim().toLowerCase();
  const pageHost = input.pageHost ? input.pageHost.toLowerCase() : null;
  const rawHost = input.referrerHost ? input.referrerHost.toLowerCase() : null;
  const host = rawHost && pageHost && siteOf(rawHost) === siteOf(pageHost) ? null : rawHost;
  for (const r of PAGE_SOURCE_RULES) {
    if (source && r.utmSource.some((t) => source.includes(t))) return r.source;
    if (medium && r.utmMedium.includes(medium)) return r.source;
    if (host && hostMatches(host, r.hosts)) return r.source;
  }
  if (!host && !source && !medium) return "direct";
  return "other";
}
