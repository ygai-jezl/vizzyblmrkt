import { parse } from "tldts";
import { NOT_A_FIRM_SITE, SHARED_HOST } from "@/lib/crm/paste/rows";
import { siteOf } from "@/lib/knowledge/site";
import { isPlatform } from "@/lib/publishers/platforms";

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
  "beacons.ai",
  "stan.store",
  "taplink.cc",
  "msha.ke",
  "behance.net",
  "dribbble.com",
  "mixcloud.com",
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

/** Each business has a sub-domain (harbourkiln.teachable.com), so only the site's own address is shared. */
const SHARED_BUILDERS: ReadonlySet<string> = new Set([
  "teachable.com",
  "thinkific.com",
  "kajabi.com",
  "mykajabi.com",
  "podia.com",
  "gumroad.com",
  "bandcamp.com",
  "bigcartel.com",
  "square.site",
  "simplybook.me",
  "beehiiv.com",
  "ghost.io",
  "mailchimpsites.com",
  "strikingly.com",
  "mystrikingly.com",
  "jimdosite.com",
  "tilda.ws",
  "framer.website",
  "framer.app",
  "base44.app",
  "lovable.app",
  "softr.app",
  "glide.page",
]);

const LISTED: ReadonlySet<string> = new Set<string>([...NOT_A_FIRM_SITE, ...SHARED_HOST, ...SHARED_BUILDERS]);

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

/**
 * As much of an address as is one business's own: `harbourkiln.example` from
 * `www.harbourkiln.example`, and `kiln-app.base44.app` whole, because base44.app is everyone's.
 */
export function ownSiteOf(host: string): string {
  const site = siteOf(host);
  return isSharedSite(site) ? host.toLowerCase().replace(/^www\./, "") : site;
}
