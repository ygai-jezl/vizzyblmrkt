import { afterEach, describe, expect, it, vi } from "vitest";
import { SWITCH_NAMES } from "@/lib/switches/names";
import {
  isBlogHeroEnabled,
  isBlogHeroUiEnabled,
  isBrandImageStyleEnabled,
  isImageFormatsEnabled,
  isImageStyleVersionsOn,
  isMoreStylesEnabled,
  isSiteFontsEnabled,
} from "./flags";

afterEach(() => vi.unstubAllEnvs());

const SWITCHES = [
  "BRAND_IMAGE_STYLE_ENABLED",
  "NEXT_PUBLIC_BRAND_IMAGE_STYLE_ENABLED",
  "BLOG_HERO_ENABLED",
  "NEXT_PUBLIC_BLOG_HERO_ENABLED",
  "BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED",
  "NEXT_PUBLIC_BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED",
];

describe("the image style switches", () => {
  it("the blog hero needs the image style and the CITABLE blog; site fonts need the image style", () => {
    vi.stubEnv("BLOG_HERO_ENABLED", "true");
    vi.stubEnv("BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED", "true");
    expect([isBrandImageStyleEnabled(), isBlogHeroEnabled(), isSiteFontsEnabled()]).toEqual([false, false, false]);
    vi.stubEnv("BRAND_IMAGE_STYLE_ENABLED", "true");
    expect([isBlogHeroEnabled(), isSiteFontsEnabled()]).toEqual([false, true]);
    vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
    expect(isBlogHeroEnabled()).toBe(true);
  });

  it("the hero's client mirror needs all three client mirrors", () => {
    vi.stubEnv("NEXT_PUBLIC_BLOG_HERO_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_BRAND_IMAGE_STYLE_ENABLED", "true");
    expect(isBlogHeroUiEnabled()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_BLOG_CITABLE_ENABLED", "true");
    expect(isBlogHeroUiEnabled()).toBe(true);
  });

  it("v2's switches need the image style, and are in the switch list", () => {
    vi.stubEnv("BRAND_IMAGE_STYLE_MORE_ENABLED", "true");
    vi.stubEnv("IMAGE_FORMATS_ENABLED", "true");
    expect([isMoreStylesEnabled(), isImageFormatsEnabled()]).toEqual([false, false]);
    vi.stubEnv("BRAND_IMAGE_STYLE_ENABLED", "true");
    expect([isMoreStylesEnabled(), isImageFormatsEnabled()]).toEqual([true, true]);
    for (const v of ["BRAND_IMAGE_STYLE_MORE_ENABLED", "NEXT_PUBLIC_BRAND_IMAGE_STYLE_MORE_ENABLED", "IMAGE_FORMATS_ENABLED", "NEXT_PUBLIC_IMAGE_FORMATS_ENABLED"]) {
      expect(SWITCH_NAMES, v).toContain(v);
    }
  });

  it("are in the switch list, off until a deployment turns them on, like every switch", () => {
    for (const v of SWITCHES) {
      expect(SWITCH_NAMES, v).toContain(v);
    }
  });

  it("image style versions need learning from image votes and the image style, and are in the switch list", () => {
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    expect(isImageStyleVersionsOn()).toBe(false);
    vi.stubEnv("BRAND_STYLE_LOOP_ENABLED", "true");
    expect(isImageStyleVersionsOn()).toBe(false);
    vi.stubEnv("BRAND_IMAGE_STYLE_ENABLED", "true");
    expect(isImageStyleVersionsOn()).toBe(true);
    // Only the exact string turns it on.
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "TRUE");
    expect(isImageStyleVersionsOn()).toBe(false);
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    vi.stubEnv("BRAND_STYLE_LOOP_ENABLED", "");
    expect(isImageStyleVersionsOn()).toBe(false);
    expect(SWITCH_NAMES).toContain("IMAGE_STYLE_VERSIONS_ENABLED");
  });
});
