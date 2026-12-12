import { describe, expect, it } from "vitest";
import { PAGE_SOURCES, isPageSource, pageSource } from "./sources";

// Where a page's visit or sign-up came from: six sources, AI answers first.

describe("pageSource", () => {
  it("counts an answer engine's address or tag as AI answers", () => {
    expect(pageSource({ referrerHost: "chatgpt.com" })).toBe("ai");
    expect(pageSource({ referrerHost: "www.perplexity.ai" })).toBe("ai");
    expect(pageSource({ referrerHost: "claude.ai" })).toBe("ai");
    expect(pageSource({ referrerHost: "copilot.microsoft.com" })).toBe("ai");
    expect(pageSource({ utmSource: "chatgpt.com" })).toBe("ai");
  });

  it("checks AI answers before search, so Gemini isn't Google search", () => {
    expect(pageSource({ referrerHost: "gemini.google.com" })).toBe("ai");
    expect(pageSource({ referrerHost: "www.google.com" })).toBe("search");
    expect(pageSource({ referrerHost: "bing.com" })).toBe("search");
    expect(pageSource({ utmSource: "google", utmMedium: "cpc" })).toBe("search");
    expect(pageSource({ utmSource: "google" })).toBe("search");
  });

  it("sorts social sites and their tags as social", () => {
    expect(pageSource({ referrerHost: "www.linkedin.com" })).toBe("social");
    expect(pageSource({ referrerHost: "t.co" })).toBe("social");
    expect(pageSource({ referrerHost: "old.reddit.com" })).toBe("social");
    expect(pageSource({ utmSource: "facebook" })).toBe("social");
    expect(pageSource({ utmMedium: "social" })).toBe("social");
  });

  it("sorts newsletters and webmail as email, webmail ahead of search", () => {
    expect(pageSource({ utmSource: "mailchimp" })).toBe("email");
    expect(pageSource({ utmMedium: "email" })).toBe("email");
    expect(pageSource({ referrerHost: "mail.google.com" })).toBe("email");
    expect(pageSource({ referrerHost: "mail.yahoo.com" })).toBe("email");
  });

  it("lets a tag win over the referrer when the tag's rule comes first", () => {
    expect(pageSource({ referrerHost: "www.google.com", utmSource: "newsletter" })).toBe("email");
    expect(pageSource({ referrerHost: "t.co", utmSource: "perplexity" })).toBe("ai");
  });

  it("calls a visit with nothing to go on direct, and the page's own site direct too", () => {
    expect(pageSource({})).toBe("direct");
    expect(pageSource({ referrerHost: null, utmSource: "  " })).toBe("direct");
    expect(pageSource({ referrerHost: "fernhill.example", pageHost: "fernhill.example" })).toBe("direct");
    expect(pageSource({ referrerHost: "www.fernhill.example", pageHost: "fernhill.example" })).toBe("direct");
  });

  it("calls an unknown site or tag other", () => {
    expect(pageSource({ referrerHost: "blog.example" })).toBe("other");
    expect(pageSource({ referrerHost: "blog.example", pageHost: "fernhill.example" })).toBe("other");
    expect(pageSource({ utmSource: "partner-site" })).toBe("other");
  });

  it("doesn't take a lookalike host for a known one", () => {
    expect(pageSource({ referrerHost: "notchatgpt.com" })).toBe("other");
    expect(pageSource({ referrerHost: "google.com.evil.example" })).toBe("other");
  });

  it("names only the six sources", () => {
    expect(PAGE_SOURCES).toEqual(["search", "ai", "social", "email", "direct", "other"]);
    expect(isPageSource("ai")).toBe(true);
    expect(isPageSource("referral")).toBe(false);
    expect(isPageSource(undefined)).toBe(false);
  });
});
