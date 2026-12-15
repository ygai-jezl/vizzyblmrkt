import { freeMatchFor } from "@/lib/content/create/fontsFromWebsite";

/**
 * The font a Google Slides copy uses for a deck's heading or body: Slides offers Google Fonts and a
 * few families of its own, and draws any other name in Arial. So: the brand's family when Slides has
 * it, else its free match (Gilroy as Plus Jakarta Sans), else Inter, with a line saying which.
 */

export const SLIDES_FALLBACK_FONT = "Inter";

/** Families Slides has that aren't on Google Fonts. */
const SLIDES_OWN = ["Arial", "Georgia", "Times New Roman", "Verdana", "Trebuchet MS", "Courier New", "Comic Sans MS", "Impact"];
/** Names in a CSS stack that are no family at all. */
const GENERIC = new Set(["serif", "sans-serif", "monospace", "system-ui", "-apple-system", "blinkmacsystemfont", "segoe ui", "ui-sans-serif", "ui-serif"]);

/** The first family a CSS stack names, or null when it starts with the device's own font. */
export function firstFamily(stack: string): string | null {
  const first = stack.split(",")[0]?.trim().replace(/^['"]|['"]$/g, "").trim() ?? "";
  if (!first || GENERIC.has(first.toLowerCase())) return null;
  return first.slice(0, 80);
}

export interface SlidesFont {
  /** The family the copy names. */
  family: string;
  /** The brand's family when Slides draws another in its place. */
  swappedFrom: string | null;
}

/** The family for one stack; isGoogle asks Google Fonts about a family no table knows. */
export async function slidesFontFor(stack: string, isGoogle: (family: string) => Promise<boolean>): Promise<SlidesFont> {
  const family = firstFamily(stack);
  if (!family) return { family: SLIDES_FALLBACK_FONT, swappedFrom: null };
  const own = SLIDES_OWN.find((f) => f.toLowerCase() === family.toLowerCase());
  if (own) return { family: own, swappedFrom: null };
  const known = freeMatchFor(family);
  if (known?.source === "google") return { family: known.family, swappedFrom: null };
  if (await isGoogle(family).catch(() => false)) return { family, swappedFrom: null };
  return { family: known?.family ?? SLIDES_FALLBACK_FONT, swappedFrom: family };
}
