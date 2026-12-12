import { describe, expect, it } from "vitest";
import { isLocalOrigin, isVerifiedOrigin, normaliseOrigin, pageAddress, pageOrigins } from "./origins";

describe("normaliseOrigin", () => {
  it("takes an origin exactly as a browser sends it", () => {
    expect(normaliseOrigin("https://shop.example.com")).toBe("https://shop.example.com");
    expect(normaliseOrigin("http://localhost:5500")).toBe("http://localhost:5500");
  });

  it("refuses null, other schemes, paths, users, upper case and junk", () => {
    for (const bad of [null, undefined, "", "null", "file://", "ftp://example.com", "https://example.com/", "https://example.com/page", "https://a:b@example.com", "https://Example.com", "example.com", "https://example.com?x=1"]) {
      expect(normaliseOrigin(bad), String(bad)).toBeNull();
    }
  });
});

describe("isLocalOrigin", () => {
  it("is a person's own computer on any port", () => {
    for (const o of ["http://localhost:5500", "http://127.0.0.1:8080", "http://[::1]:3000", "http://localhost"]) expect(isLocalOrigin(o), o).toBe(true);
  });

  it("never matches a lookalike", () => {
    for (const o of ["http://localhost.example.com", "https://127.0.0.1.example.com", "https://mylocalhost.com", "not an origin"]) expect(isLocalOrigin(o), o).toBe(false);
  });
});

describe("isVerifiedOrigin", () => {
  const allowed = ["https://shop.example.com", "https://example.org"];
  it("matches exactly, with no wildcards or lookalikes", () => {
    expect(isVerifiedOrigin("https://shop.example.com", allowed)).toBe(true);
    for (const o of ["http://shop.example.com", "https://evil-shop.example.com", "https://shop.example.com.evil.test", "https://www.example.org", "*"]) {
      expect(isVerifiedOrigin(o, allowed), o).toBe(false);
    }
  });
});

describe("pageOrigins", () => {
  it("lists the brand's verified origins without YouGrow's own, sorted, once each", () => {
    expect(pageOrigins(["https://b.example.com", "http://localhost:3002", "https://a.example.com", "https://b.example.com", "not an origin"], ["http://localhost:3002", ""])).toEqual([
      "https://a.example.com",
      "https://b.example.com",
    ]);
  });
});

describe("pageAddress", () => {
  it("keeps the page's path and drops its query and fragment", () => {
    expect(pageAddress("https://shop.example.com/launch?utm_source=x#join", "https://shop.example.com")).toBe("https://shop.example.com/launch");
  });

  it("is null for a page on another origin, a user, or junk", () => {
    expect(pageAddress("https://other.example.com/launch", "https://shop.example.com")).toBeNull();
    expect(pageAddress("https://a:b@shop.example.com/", "https://shop.example.com")).toBeNull();
    expect(pageAddress("not a url", "https://shop.example.com")).toBeNull();
    expect(pageAddress(`https://shop.example.com/${"a".repeat(2001)}`, "https://shop.example.com")).toBeNull();
  });
});
