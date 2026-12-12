import { describe, expect, it } from "vitest";
import { landingUrl, pageLanding, testLanding } from "./pageLinks";

const allowed = ["https://shop.fernhill.test"];

describe("pageLanding", () => {
  it("is the page while its domain is verified, without its query", () => {
    expect(pageLanding("https://shop.fernhill.test/launch", allowed)).toBe("https://shop.fernhill.test/launch");
    expect(pageLanding("https://shop.fernhill.test/launch?x=1#y", allowed)).toBe("https://shop.fernhill.test/launch");
  });

  it("is null for no page, junk, another domain or another scheme", () => {
    for (const p of [null, undefined, "", "not a url", "https://elsewhere.test/launch", "http://shop.fernhill.test/launch", "javascript:alert(1)"]) {
      expect(pageLanding(p, allowed), String(p)).toBeNull();
    }
  });

  it("lands a test on a person's own computer, and only a test", () => {
    expect(pageLanding("http://localhost:5500/launch", allowed)).toBeNull();
    expect(pageLanding("http://localhost:5500/launch", allowed, { test: true })).toBe("http://localhost:5500/launch");
  });
});

describe("landingUrl", () => {
  it("carries only the part's own query", () => {
    expect(landingUrl("https://shop.fernhill.test/launch", "REF")).toBe("https://shop.fernhill.test/launch?yg_verified=1&yg_rt=REF");
    expect(landingUrl("http://localhost:5500/", null, { test: true })).toBe("http://localhost:5500/?yg_verified=1&yg_test=1");
  });
});

describe("testLanding", () => {
  it("redirects back to a test page on a verified domain", () => {
    expect(testLanding("https://shop.fernhill.test/launch", allowed, "T1")).toEqual({ redirect: "https://shop.fernhill.test/launch?yg_verified=1&yg_rt=T1&yg_test=1" });
  });

  it("never redirects to a person's own computer: a page with an escaped link back instead", () => {
    const landing = testLanding("http://localhost:5500/a\"b<c", allowed, "T1");
    expect(landing && "html" in landing).toBe(true);
    const html = (landing as { html: string }).html;
    expect(html).toContain("Test confirmed");
    expect(html).not.toContain('a"b<c');
  });

  it("is null for a page that is neither local nor verified", () => {
    expect(testLanding("https://elsewhere.test/", allowed, "T1")).toBeNull();
    expect(testLanding(null, allowed, "T1")).toBeNull();
  });
});

