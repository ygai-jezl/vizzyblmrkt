import { luminance } from "@/lib/content/imageStyle/render/templates/shared";
import { contrastBetween, fillOf, mixHex, type ThemeInput } from "@/lib/raise/docs/theme";
import { pageLookOf, type PageLookKey } from "./looks";

/**
 * A look's page tokens (SITES_LOOKS_ENABLED): what a page, the waitlist parts and the public look
 * links draw with. They start from the look's theme (looks.ts) and add what pages need on top:
 * every text colour is moved until it reads at least 4.5 to 1 on each ground it sits on (WCAG AA
 * for body text), and the border of a field at least 3 to 1 on the ground (WCAG non-text
 * contrast). The deck's own 3 to 1 accent is for lines only and never page text. Pure.
 */

export const TEXT_CONTRAST = 4.5;
export const BORDER_CONTRAST = 3;

const INK = "#141414";
const WHITE = "#FFFFFF";

export interface PageTokens {
  key: PageLookKey;
  ground: string;
  surface: string;
  ink: string;
  muted: string;
  /** Links and coloured words: the brand colour moved until it reads on ground and surface. */
  link: string;
  /** The main button: its fill and the text on it. */
  button: { fill: string; ink: string };
  /** A band across the page (Bold: the brand colour; the others: the surface) and its text. */
  band: { ground: string; ink: string; muted: string };
  /** A field's border, at least 3 to 1 on the ground. */
  border: string;
  /** Dividers, where no contrast is needed. */
  hairline: string;
  radius: number;
  buttonRadius: number;
  headingFont: string;
  bodyFont: string;
  headingWeight: number;
  headlineUpper: boolean;
  /** The brand's uploaded fonts the look uses (relative URLs, as Brand serves them). */
  fontFaces: Array<{ family: string; url: string }>;
  logoUrl: string | null;
}

/** The weakest contrast a colour has on any of these grounds. */
export function weakestContrast(colour: string, grounds: readonly string[]): number {
  return Math.min(...grounds.map((g) => contrastBetween(colour, g)));
}

/**
 * The colour moved a step at a time, toward ink on light grounds or toward white on dark ones,
 * until it reads at least `target` on every ground. Ink or white at the end always does, since the
 * grounds a look uses are all light or all dark.
 */
export function readableAt(colour: string, grounds: readonly string[], target: number): string {
  const towards = luminance(grounds[0] ?? WHITE) > 0.18 ? INK : WHITE;
  let c = colour.toUpperCase();
  for (let t = 0.05; weakestContrast(c, grounds) < target && t <= 1.0001; t += 0.05) c = mixHex(colour, towards, Math.min(1, t));
  return c;
}

/** The page tokens for a look, from the brand kit. Null for a key this build doesn't know. */
export function pageTokens(input: ThemeInput, key: PageLookKey): PageTokens | null {
  const look = pageLookOf(key);
  if (!look) return null;
  const t = look.theme(input);
  const grounds = [t.ground, t.surface];
  // On Dark the button is the lightened colour, so it shows on the near black ground.
  const button = fillOf(key === "dark" ? t.accentText : t.accent);
  const band = t.filled && t.fill.length > 0 ? { ground: t.filled.ground, ink: t.filled.ink, muted: t.filled.muted } : { ground: t.surface, ink: t.ink, muted: t.muted };
  return {
    key,
    ground: t.ground,
    surface: t.surface,
    ink: readableAt(t.ink, grounds, TEXT_CONTRAST),
    muted: readableAt(t.muted, grounds, TEXT_CONTRAST),
    link: readableAt(t.accent, grounds, TEXT_CONTRAST),
    button: { fill: button.ground, ink: button.ink },
    band: { ground: band.ground, ink: readableAt(band.ink, [band.ground], TEXT_CONTRAST), muted: readableAt(band.muted, [band.ground], TEXT_CONTRAST) },
    border: readableAt(t.hairline, [t.ground], BORDER_CONTRAST),
    hairline: t.hairline,
    radius: look.shape.radius,
    buttonRadius: look.shape.buttonRadius,
    headingFont: t.headingFont,
    bodyFont: t.bodyFont,
    headingWeight: t.headingWeight,
    headlineUpper: t.headlineUpper,
    fontFaces: t.fontFaces,
    logoUrl: t.logoUrl,
  };
}
