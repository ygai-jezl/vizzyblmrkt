/**
 * Platforms that give each business, shop or writer a sub-domain (harbourkiln.squarespace.com), by
 * registrable domain: two of those are two sites, and the platform's own address is none of theirs.
 * The one list behind which site a page is on (src/lib/knowledge/site.ts), which addresses a brand can
 * call its own (./sharedSites.ts) and which can name a firm (src/lib/crm/paste/rows.ts). Those ask the
 * public suffix list too, which has many more. Data only: add one when you meet it.
 */
export const SUBDOMAIN_SITES: ReadonlySet<string> = new Set([
  // Websites
  "squarespace.com",
  "wixsite.com",
  "weebly.com",
  "webflow.io",
  "godaddysites.com",
  "business.site",
  "square.site",
  "carrd.co",
  "strikingly.com",
  "mystrikingly.com",
  "jimdosite.com",
  "mailchimpsites.com",
  "tilda.ws",
  "framer.website",
  "framer.app",
  "notion.site",
  // Apps
  "base44.app",
  "lovable.app",
  "softr.app",
  "glide.page",
  // Blogs and newsletters
  "substack.com",
  "medium.com",
  "beehiiv.com",
  "ghost.io",
  "hashnode.dev",
  "tumblr.com",
  "wordpress.com",
  "blogspot.com",
  // Courses, shops and bookings
  "teachable.com",
  "thinkific.com",
  "kajabi.com",
  "mykajabi.com",
  "podia.com",
  "gumroad.com",
  "bandcamp.com",
  "bigcartel.com",
  "simplybook.me",
]);
