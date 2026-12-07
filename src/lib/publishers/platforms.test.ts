import { describe, expect, it } from "vitest";
import { VENDOR_HOSTS_NEVER_ORIGINAL, VENDOR_SITES, isNeverOriginal, isPlatform } from "./platforms";

describe("pages that can never be where a figure first appeared (the press's sources)", () => {
  it("lets Google, Microsoft and Apple's own docs, blogs, help and newsrooms be originals", () => {
    const own: Array<[string, string]> = [
      ["google.com", "developers.google.com"],
      ["google.com", "support.google.com"],
      ["microsoft.com", "learn.microsoft.com"],
      ["microsoft.com", "news.microsoft.com"],
      ["microsoft.com", "www.microsoft.com"],
      ["apple.com", "www.apple.com"],
      ["apple.com", "developer.apple.com"],
    ];
    for (const [site, host] of own) expect(isNeverOriginal(site, host), host).toBe(false);
  });

  it("never takes their search, stores or pages anyone can write", () => {
    const never: Array<[string, string]> = [
      ["google.com", "google.com"],
      ["google.com", "www.google.com"],
      ["google.com", "WWW.Google.com."],
      ["google.com", "play.google.com"],
      ["google.com", "sites.google.com"],
      ["google.com", "docs.google.com"],
      ["apple.com", "apps.apple.com"],
      ["apple.com", "discussions.apple.com"],
      ["microsoft.com", "answers.microsoft.com"],
      ["google.com", ""],
    ];
    for (const [site, host] of never) expect(isNeverOriginal(site, host), host || "(no host)").toBe(true);
  });

  it("never takes any other platform, Google's country sites among them", () => {
    const never: Array<[string, string]> = [
      ["youtube.com", "www.youtube.com"],
      ["reddit.com", "www.reddit.com"],
      ["github.com", "github.com"],
      ["wikipedia.org", "en.wikipedia.org"],
      ["google.co.uk", "www.google.co.uk"],
      ["amazon.de", "www.amazon.de"],
    ];
    for (const [site, host] of never) expect(isNeverOriginal(site, host), host).toBe(true);
  });

  it("takes any site that isn't a platform", () => {
    expect(isNeverOriginal("research.example.org", "research.example.org")).toBe(false);
    expect(isNeverOriginal("health-desk.example", "www.health-desk.example")).toBe(false);
  });

  it("changes nothing for suggestions: the three companies are still never suggested as a publisher", () => {
    for (const site of VENDOR_SITES) expect(isPlatform(site), site).toBe(true);
  });

  it("lists only the three companies' own hosts as never an original", () => {
    for (const host of VENDOR_HOSTS_NEVER_ORIGINAL) expect(VENDOR_SITES.has(host.split(".").slice(-2).join(".")), host).toBe(true);
  });
});
