import { rgb } from "@/lib/content/imageStyle/render/templates/shared";
import { safeHex, safePx, safeStack } from "./css";
import type { PageTokens } from "./tokens";

/**
 * A brand's look as a design tokens file (SITES_LOOKS_ENABLED), in the W3C Design Tokens Community
 * Group format, version 2025.10: served at /looks/<brand id>/look.tokens.json for build tools and
 * editors. Colours are sRGB objects with a hex fallback, sizes are px dimensions, fonts are
 * families (most preferred first) and a weight. The same checks as look.css: a value that fails
 * is left out. Pure.
 */

export const DESIGN_TOKENS_TYPE = "application/design-tokens+json";

interface Token {
  $value: unknown;
  $description?: string;
}

const round = (n: number) => Math.round(n * 10000) / 10000;

function colour(hex: string, description?: string): Token | null {
  const ok = safeHex(hex);
  if (!ok) return null;
  const [r, g, b] = rgb(ok);
  return { $value: { colorSpace: "srgb", components: [round(r / 255), round(g / 255), round(b / 255)], hex: ok.toLowerCase() }, ...(description ? { $description: description } : {}) };
}

function dimension(px: number): Token | null {
  const ok = safePx(px);
  return ok === null ? null : { $value: { value: ok, unit: "px" } };
}

/** A CSS font stack as the format's list of families, quotes taken off. */
export function familiesOf(stack: string): string[] | null {
  const ok = safeStack(stack);
  if (!ok) return null;
  const list = ok
    .split(",")
    .map((f) => f.trim().replace(/^'(.*)'$/, "$1"))
    .filter((f) => f.length > 0 && !/['{}.$]/.test(f));
  return list.length ? list : null;
}

/** Drops the entries a check left out. */
function group(entries: Record<string, Token | Record<string, unknown> | null>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== null));
}

export function lookTokens(t: PageTokens, label: string): Record<string, unknown> {
  const heading = familiesOf(t.headingFont);
  const body = familiesOf(t.bodyFont);
  const name = /^[A-Za-z ]{1,40}$/.test(label) ? label : "Your look";
  return {
    $description: `${name}, your brand's look from YouGrow. Change it on Brand › Look and this file follows.`,
    color: {
      $type: "color",
      ...group({
        ground: colour(t.ground, "The page's ground."),
        surface: colour(t.surface, "Cards, panels and fields."),
        ink: colour(t.ink, "Text, at least 4.5 to 1 on ground and surface."),
        muted: colour(t.muted, "Quieter text, at least 4.5 to 1 on ground and surface."),
        link: colour(t.link, "Links and coloured words, at least 4.5 to 1 on ground and surface."),
        border: colour(t.border, "A field's border, at least 3 to 1 on the ground."),
        hairline: colour(t.hairline, "Dividers."),
        button: group({ fill: colour(t.button.fill), text: colour(t.button.ink, "At least 4.5 to 1 on the button.") }),
        band: group({ fill: colour(t.band.ground), text: colour(t.band.ink, "At least 4.5 to 1 on the band."), muted: colour(t.band.muted) }),
      }),
    },
    radius: {
      $type: "dimension",
      ...group({ field: dimension(t.radius), button: dimension(t.buttonRadius) }),
    },
    font: group({
      heading: heading ? { $type: "fontFamily", $value: heading } : null,
      body: body ? { $type: "fontFamily", $value: body } : null,
      headingWeight: t.headingWeight >= 1 && t.headingWeight <= 1000 ? { $type: "fontWeight", $value: t.headingWeight } : null,
    }),
  };
}
