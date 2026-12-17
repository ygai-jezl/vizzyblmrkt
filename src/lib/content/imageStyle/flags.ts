/**
 * Switches for the blog hero, site fonts and image style versions. Pure + client-safe.
 * The brand image style itself (Brand › Image style, the style picker on every image, the
 * template renderer, the v2 drawn styles, formats, learning per style) is always on: its
 * switches were retired on 2026-12-16.
 */
import { isBlogCitableEnabled, isBlogCitableUiEnabled } from "@/lib/content/blog/flags";
import { LOOP_SWITCHES } from "@/lib/loops/switches";

/** Server: every blog article gets a hero image (needs the CITABLE blog). */
export function isBlogHeroEnabled(): boolean {
  return process.env.BLOG_HERO_ENABLED === "true" && isBlogCitableEnabled();
}

/** Client mirror: the hero card, its checklist item and the export additions. */
export function isBlogHeroUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BLOG_HERO_ENABLED === "true" && isBlogCitableUiEnabled();
}

/**
 * Server: read the brand's website for its fonts and fetch Google fonts for images. Off =
 * images use uploaded fonts, then the bundled ones (no outbound font requests), which suits
 * a self-hosted install without internet access.
 */
export function isSiteFontsEnabled(): boolean {
  return process.env.BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED === "true";
}

/** Client mirror: the "Found on your site" panel on Brand › Fonts. */
export function isSiteFontsUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED === "true";
}

/**
 * Server: image style versions (learning loops step 4). Each painted style's look learned from
 * votes is kept as versions in the brand's region and learned once a day. Off = images use the
 * look on the brand record, exactly as before.
 */
export function isImageStyleVersionsOn(): boolean {
  return LOOP_SWITCHES.IMAGE_STYLE_VERSIONS_ENABLED();
}
