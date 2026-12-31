import { describe, expect, it } from "vitest";
import { isLocalOrigin, isVerifiedOrigin, keptAddress, normaliseOrigin, pageAddress, pageOrigins } from "./origins";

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

describe("keptAddress", () => {
  const own = ["https://fernlane.example", "http://shop.fernlane.example:8080"];
  it("keeps the path on the brand's own domains, never what follows it", () => {
    expect(keptAddress("https://fernlane.example/suppers/may?email=sam@example.com#top", own)).toBe("https://fernlane.example/suppers/may");
    expect(keptAddress("http://shop.fernlane.example:8080/join", own)).toBe("http://shop.fernlane.example:8080/join");
    expect(keptAddress("https://fernlane.example", own)).toBe("https://fernlane.example/");
  });

  it("keeps the site alone anywhere else, however close its address", () => {
    for (const [sent, kept] of [
      ["https://elsewhere.example/members/sam@example.com?x=1", "https://elsewhere.example/"],
      ["https://www.fernlane.example/members/sam", "https://www.fernlane.example/"],
      ["http://fernlane.example/members/sam", "http://fernlane.example/"],
      ["https://fernlane.example:8443/members/sam", "https://fernlane.example:8443/"],
      ["https://sam:secret@elsewhere.example/a", "https://elsewhere.example/"],
      ["android-app://com.google.android.gm/members/sam", "android-app://com.google.android.gm/"],
    ]) expect(keptAddress(sent!, own), sent).toBe(kept);
  });

  it("keeps nothing of what isn't an address", () => {
    for (const odd of ["somewhere", "", "mailto:sam@example.com", "javascript:alert(1)", "about:blank"]) expect(keptAddress(odd, own), odd).toBeNull();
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
