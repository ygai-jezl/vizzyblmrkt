import { describe, expect, it } from "vitest";
import { websiteOf } from "./website";

describe("the website a founder types", () => {
  it.each([
    ["https://www.Fern.example/menu?x=1", "www.fern.example"],
    ["fern.example", "fern.example"],
    ["  shop.fern.example/  ", "shop.fern.example"],
    // Written in their own letters, and kept as browsers and email write it.
    ["müller.example", "xn--mller-kva.example"],
    ["https://пример.рф/о-нас", "xn--e1afmkfd.xn--p1ai"],
    ["公司.中国", "xn--55qx5d.xn--fiqs8s"],
    ["उदाहरण.भारत", "xn--p1b6ci4b4b3a.xn--h2brj9c"],
    ["", ""],
    ["   ", ""],
  ])("keeps %s as %s", (typed, host) => {
    expect(websiteOf(typed)).toEqual({ host });
  });

  it.each(["fern lane", "fern", "https://", "javascript:alert(1)", "fern.example:3000", "a@fern.example", "@fernlane", "fern.xn--", "fern.xn--a-", "fern.123", `fern.xn--${"a".repeat(60)}`])("doesn't take %s for one", (typed) => {
    expect(websiteOf(typed)).toEqual({ error: "invalid_website" });
  });

  it.each([
    "https://www.instagram.com/fernlane?igsh=1",
    "instagram.com",
    "facebook.com/fernlanesuppers",
    "https://m.facebook.com/fernlanesuppers",
    "https://www.etsy.com/shop/FernLane",
    "fernlane.etsy.com",
    "https://www.ebay.co.uk/usr/fernlane",
    "https://sites.google.com/view/fernlane",
    "https://medium.com/@fernlane",
    "https://linktr.ee/fernlane",
    "https://wa.me/441632960000",
    "https://www.eventbrite.co.uk/o/fern-lane-1",
    "https://www.airbnb.fr/h/fernlane",
    "https://gumroad.com/fernlane",
    "https://www.fresha.com/a/fern-lane",
    "https://www.carrd.co/fernlane",
    "https://lnk.bio/fernlane",
    "https://t.me/fernlane",
    "https://www.threads.com/@fernlane",
  ])("says that %s isn't theirs alone", (typed) => {
    expect(websiteOf(typed)).toEqual({ error: "shared_website" });
  });

  // An address of their own, on a site that gives everybody one.
  it.each(["fernlane.substack.com", "fernlane.gumroad.com", "fernlane.square.site", "fernlane.myshopify.com", "fernlane.wixsite.com", "fernlane.carrd.co", "fernlane.github.io", "fernlane.lovable.app", "fernlane.notion.site"])("keeps %s, which is", (typed) => {
    expect(websiteOf(typed)).toEqual({ host: typed });
  });

  it("isn't put off by a name that only looks like one of theirs", () => {
    for (const host of ["myinstagram.example", "instagram.example.com", "vinted-finds.example", "metsy.com"]) expect(websiteOf(host), host).toEqual({ host });
  });
});
