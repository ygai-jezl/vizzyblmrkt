import { describe, expect, it } from "vitest";
import { isOwnAddress, previewLanding, previewPath } from "./preview";

// The team only preview: its path, whose address gets the confirm email, and the way back.

describe("previewPath", () => {
  it("is under the idea's address, with the id kept safe", () => {
    expect(previewPath("spring")).toBe("/waitlist/spring/preview");
    expect(previewPath("a/b")).toBe("/waitlist/a%2Fb/preview");
  });
});

describe("isOwnAddress", () => {
  it("matches the signed in person's own address only, ignoring case and spaces", () => {
    expect(isOwnAddress(" Owner@Example.com", "owner@example.com")).toBe(true);
    expect(isOwnAddress("teammate@example.com", "owner@example.com")).toBe(false);
    expect(isOwnAddress("owner@example.com", null)).toBe(false);
    expect(isOwnAddress("", "")).toBe(false);
  });
});

describe("previewLanding", () => {
  const APP = "https://app.yougrow.test";
  it("goes back to the preview a test came from, as a relative address with You're in", () => {
    expect(previewLanding(`${APP}/waitlist/spring/preview?t=ten_A`, APP, "spring")).toBe("/waitlist/spring/preview?verified=1&t=ten_A");
    expect(previewLanding(`${APP}/waitlist/spring/preview`, APP, "spring")).toBe("/waitlist/spring/preview?verified=1");
  });

  it("is null for a test from anywhere else, another idea's preview or another host", () => {
    expect(previewLanding("https://shop.fernhill.test/launch", APP, "spring")).toBeNull();
    expect(previewLanding(`${APP}/waitlist/autumn/preview`, APP, "spring")).toBeNull();
    expect(previewLanding("https://evil.test/waitlist/spring/preview", APP, "spring")).toBeNull();
    expect(previewLanding(null, APP, "spring")).toBeNull();
    expect(previewLanding("not a url", APP, "spring")).toBeNull();
  });
});
