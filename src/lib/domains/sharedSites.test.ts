import { describe, expect, it } from "vitest";
import { isSharedSite } from "./sharedSites";
import { SUBDOMAIN_SITES } from "./subdomainSites";

/** Harbour Kiln is a pottery studio with pages in a few places. Only its own part of each is its own. */
describe("sites many businesses share", () => {
  it("knows a site where each business is a path along, on every address it has", () => {
    for (const host of ["patreon.com", "etsy.com", "eventbrite.com", "eventbrite.co.uk", "treatwell.de", "sites.google.com", "m.meetup.com", "lnk.bio", "wa.me", "threads.com"]) expect(isSharedSite(host), host).toBe(true);
  });

  it("knows a builder's own address, and that each sub-domain there is one business's", () => {
    for (const builder of [...SUBDOMAIN_SITES, "vercel.app", "github.io", "co.uk"]) {
      expect(isSharedSite(builder), builder).toBe(true);
      expect(isSharedSite(`harbourkiln.${builder}`), builder).toBe(false);
    }
  });

  it("leaves a business's own site alone, whatever it is called", () => {
    for (const host of ["harbourkiln.example", "shop.harbourkiln.example", "patreon.harbourkiln.example", "mypatreon.example", "203.0.113.7", ""]) expect(isSharedSite(host), host).toBe(false);
  });
});
