import { afterEach, describe, expect, it, vi } from "vitest";
import { SWITCH_NAMES } from "@/lib/switches/names";
import { isBlogHeroEnabled, isBlogHeroUiEnabled, isImageStyleVersionsOn, isSiteFontsEnabled, isSiteFontsUiEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

const SWITCHES = [
  "BLOG_HERO_ENABLED",
  "NEXT_PUBLIC_BLOG_HERO_ENABLED",
  "BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED",
  "NEXT_PUBLIC_BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED",
];

describe("the image style switches", () => {
  it("the blog hero needs the CITABLE blog", () => {
    vi.stubEnv("BLOG_HERO_ENABLED", "true");
    expect(isBlogHeroEnabled()).toBe(false);
    vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
    expect(isBlogHeroEnabled()).toBe(true);
  });

  it("the hero's client mirror needs the CITABLE blog's client mirror", () => {
    vi.stubEnv("NEXT_PUBLIC_BLOG_HERO_ENABLED", "true");
    expect(isBlogHeroUiEnabled()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_BLOG_CITABLE_ENABLED", "true");
    expect(isBlogHeroUiEnabled()).toBe(true);
  });

  it("site fonts are their own switch, off unless exactly \"true\" (no outbound font requests)", () => {
    expect([isSiteFontsEnabled(), isSiteFontsUiEnabled()]).toEqual([false, false]);
    vi.stubEnv("BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED", "TRUE");
    expect(isSiteFontsEnabled()).toBe(false);
    vi.stubEnv("BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED", "true");
    expect([isSiteFontsEnabled(), isSiteFontsUiEnabled()]).toEqual([true, true]);
  });

  it("are in the switch list, off until a deployment turns them on, like every switch", () => {
    for (const v of SWITCHES) {
      expect(SWITCH_NAMES, v).toContain(v);
    }
  });

  it("image style versions are their own switch, and in the switch list", () => {
    expect(isImageStyleVersionsOn()).toBe(false);
    // Only the exact string turns it on.
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "TRUE");
    expect(isImageStyleVersionsOn()).toBe(false);
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    expect(isImageStyleVersionsOn()).toBe(true);
    expect(SWITCH_NAMES).toContain("IMAGE_STYLE_VERSIONS_ENABLED");
  });
});
