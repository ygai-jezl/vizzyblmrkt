import { describe, expect, it } from "vitest";
import { registrableDomain } from "./registrableDomain";
import { isSharedSite, ownSiteOf } from "./sharedSites";

/** Harbour Kiln is a pottery studio with pages in a few places. Only its own part of each is its own. */
describe("sites many businesses share", () => {
  it("knows a site where each business is a path along, on every address it has", () => {
    for (const host of ["patreon.com", "etsy.com", "eventbrite.com", "eventbrite.co.uk", "treatwell.de", "sites.google.com", "m.meetup.com"]) expect(isSharedSite(host), host).toBe(true);
  });

  it("knows a builder's own address, and that each sub-domain there is one business's", () => {
    for (const builder of ["teachable.com", "base44.app", "lovable.app", "squarespace.com", "vercel.app", "github.io", "co.uk"]) {
      expect(isSharedSite(builder), builder).toBe(true);
      expect(isSharedSite(`harbourkiln.${builder}`), builder).toBe(false);
    }
  });

  it("leaves a business's own site alone, whatever it is called", () => {
    for (const host of ["harbourkiln.example", "shop.harbourkiln.example", "patreon.harbourkiln.example", "mypatreon.example", "203.0.113.7", ""]) expect(isSharedSite(host), host).toBe(false);
  });
});

describe("as much of an address as is one business's own", () => {
  it.each([
    ["www.harbourkiln.example", "harbourkiln.example"],
    ["book.harbourkiln.co.uk", "harbourkiln.co.uk"],
    ["kiln-app.base44.app", "kiln-app.base44.app"],
    ["www.kiln-app.base44.app", "kiln-app.base44.app"],
    ["kiln-app.vercel.app", "kiln-app.vercel.app"],
    ["Harbourkiln.Teachable.com", "harbourkiln.teachable.com"],
    ["base44.app", "base44.app"],
  ])("%s is %s", (host, own) => {
    expect(ownSiteOf(host)).toBe(own);
    // The site a link is allowed on (isAllowedLink) reads the same from either.
    expect(registrableDomain(own)).toBe(registrableDomain(host));
  });
});
