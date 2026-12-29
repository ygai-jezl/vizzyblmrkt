import { domainToASCII } from "node:url";
import { isValidDomain } from "@/lib/admin/senderConfig";
import { siteOf } from "@/lib/knowledge/site";
import { isPlatform } from "@/lib/publishers/platforms";
import { normalizeDomain } from "@/lib/tenant/tenantId";

/**
 * The website a founder types when they name their brand (Work task 81). The brand keeps its host alone,
 * and takes that site for its own: its icon, its words and colours, and any page on it. So a page of
 * theirs on a site that other people have pages on too, such as a profile on Instagram, can't be it.
 * Server only, as the list behind siteOf is.
 */

/**
 * Sites where everybody has a page, beside the ones publishers are told from (isPlatform). Short on
 * purpose: one that is missing is taken for theirs, as on Settings › Sending.
 */
const PAGES_FOR_ALL: ReadonlySet<string> = new Set([
  // One page of links
  "linktr.ee",
  "beacons.ai",
  "bio.link",
  "lnk.bio",
  "bio.site",
  "campsite.bio",
  "linkin.bio",
  "taplink.cc",
  "solo.to",
  // Chat, and the short names of social networks
  "wa.me",
  "t.me",
  "fb.com",
  "fb.me",
  "threads.com",
  // Selling, funding and events
  "gumroad.com",
  "patreon.com",
  "ko-fi.com",
  "buymeacoffee.com",
  "kickstarter.com",
  "indiegogo.com",
  "gofundme.com",
  "depop.com",
  "meetup.com",
  "luma.com",
  "lu.ma",
  // Portfolios and shared files
  "behance.net",
  "dribbble.com",
  "notion.so",
  "canva.com",
  "figma.com",
]);

/** The same, for the ones with a site for each country. */
const PAGES_FOR_ALL_NAMES: ReadonlySet<string> = new Set(["airbnb", "eventbrite", "vinted"]);

function isEverybodys(site: string): boolean {
  return isPlatform(site) || PAGES_FOR_ALL.has(site) || PAGES_FOR_ALL_NAMES.has(site.split(".")[0]!);
}

/** Its host, "" for none, or why it can't be kept: it isn't an address, or the site isn't theirs alone. */
export function websiteOf(typed: string): { host: string } | { error: "invalid_website" | "shared_website" } {
  const name = normalizeDomain(typed);
  if (!name) return typed.trim() ? { error: "invalid_website" } : { host: "" };
  const host = domainToASCII(name);
  if (!isValidDomain(host)) return { error: "invalid_website" };
  return isEverybodys(siteOf(host)) ? { error: "shared_website" } : { host };
}
