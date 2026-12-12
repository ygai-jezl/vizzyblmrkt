import { describe, expect, it } from "vitest";
import { landingUrl, pageLanding } from "./pageLinks";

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
