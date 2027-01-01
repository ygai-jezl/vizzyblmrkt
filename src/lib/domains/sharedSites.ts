import { parse } from "tldts";
import { NOT_A_FIRM_SITE, SHARED_HOST } from "@/lib/crm/paste/rows";
import { siteOf } from "@/lib/knowledge/site";
import { isPlatform } from "@/lib/publishers/platforms";
import { SUBDOMAIN_SITES } from "./subdomainSites";

/**
 * Sites many businesses share: a business with a page on one owns that page and nothing else there.
 * No list can name them all, so words that rest on this one say "a site we know many businesses
 * share", never "any". Data only: add one when you meet it.
 */

/** Each business is a path along (patreon.com/harbourkiln), so every address on the site is shared. */
const SHARED_BY_PATH: ReadonlySet<string> = new Set([
  // Members, tips and crowdfunding
  "patreon.com",
  "ko-fi.com",
  "buymeacoffee.com",
  "gofundme.com",
  "kickstarter.com",
  "indiegogo.com",
  "skool.com",
  // Links and portfolios
  "bio.link",
  "bio.site",
  "lnk.bio",
  "linkin.bio",
  "campsite.bio",
  "solo.to",
  "beacons.ai",
  "stan.store",
  "taplink.cc",
  "msha.ke",
  "behance.net",
  "dribbble.com",
  "figma.com",
  "mixcloud.com",
  // Chat, and the other names of social networks
  "wa.me",
  "t.me",
  "fb.com",
  "fb.me",
  "threads.com",
  // Events
  "meetup.com",
  "lu.ma",
  "luma.com",
  "dice.fm",
  "skiddle.com",
  "ticketsource.co.uk",
  "tickettailor.com",
  "humanitix.com",
  // Bookings
  "fresha.com",
  "booksy.com",
  "vagaro.com",
  "styleseat.com",
  "mindbodyonline.com",
  "resy.com",
  "booking.com",
  "vrbo.com",
  // Shops, trades and freelancers
  "notonthehighstreet.com",
  "folksy.com",
  "depop.com",
  "redbubble.com",
  "society6.com",
  "zazzle.com",
  "udemy.com",
  "skillshare.com",
  "checkatrade.com",
  "bark.com",
  "yell.com",
  "upwork.com",
  "fiverr.com",
]);

/** The same, on a domain per country: any site with this name before its suffix. */
const SHARED_BY_PATH_NAMES: ReadonlySet<string> = new Set(["airbnb", "deliveroo", "eventbrite", "opentable", "ticketmaster", "treatwell", "vinted"]);

/** Where only the site's own address is shared: on SUBDOMAIN_SITES each business has a sub-domain. */
const LISTED: ReadonlySet<string> = new Set<string>([...NOT_A_FIRM_SITE, ...SHARED_HOST, ...SUBDOMAIN_SITES]);

/** A builder on the public suffix list, by its own address (vercel.app, github.io), or a suffix anyone can register under (co.uk). */
function isSuffix(host: string): boolean {
  const { isIp, publicSuffix } = parse(host, { allowPrivateDomains: true });
  return !isIp && publicSuffix === host;
}

/** Whether a host is one that many businesses share, so naming it makes no page there one business's own. */
export function isSharedSite(host: string): boolean {
  const site = siteOf(host);
  return LISTED.has(host) || isSuffix(host) || SHARED_BY_PATH.has(site) || SHARED_BY_PATH_NAMES.has(site.split(".")[0] ?? "") || isPlatform(site);
}
