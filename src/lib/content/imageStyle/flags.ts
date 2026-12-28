/**
 * Switches for the blog hero, site fonts and image style versions. Pure + client-safe.
 * The brand image style itself (Brand › Image style, the style picker on every image, the
 * template renderer, the v2 drawn styles, formats, learning per style) is always on: its
 * switches were retired on 2026-12-16.
 */
import { isBlogCitableEnabled, isBlogCitableUiEnabled } from "@/lib/content/blog/flags";
import { isCountedOn } from "@/lib/loops/picks/flags";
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

/**
 * Server: image style learning (IMAGE_PICKS_LEARNING_ENABLED, Work task 54). A style the team keeps
 * picking for a channel is offered as that channel's own on Brand › Image style, counted from the
 * choices picks keep, with no model. Off: nothing is offered, and images start as they do today.
 */
export function isImagePicksLearningOn(): boolean {
  return isCountedOn("IMAGE_PICKS_LEARNING_ENABLED");
}
