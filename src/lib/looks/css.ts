import type { PageTokens } from "./tokens";

/**
 * A brand's look as CSS (SITES_LOOKS_ENABLED): `@font-face` rules for its uploaded fonts and one
 * `:root` block of variables, served at /looks/<brand id>/look.css for any page to link. The
 * variables the waitlist parts read keep their names (`--yg-accent`, `--yg-accent-text`,
 * `--yg-radius`, `--yg-border`, `--yg-muted`), so linking the file styles them too.
 *
 * Every value is checked as it goes out, since it lands in someone else's page: colours are six
 * digit hex, sizes whole pixels, font stacks only letters, digits, spaces, quotes, commas and
 * hyphens, font files only our own brand font address. A value that fails is left out. Pure.
 */

const HEX = /^#[0-9A-Fa-f]{6}$/;
const STACK = /^[A-Za-z0-9 _',-]{1,300}$/;
const FAMILY = /^[A-Za-z0-9 _-]{1,80}$/;
const FONT_PATH = /^\/api\/brand-font\/[A-Za-z0-9_.%~-]+\/[A-Za-z0-9_.%~-]+$/;

export const safeHex = (v: string): string | null => (HEX.test(v) ? v.toUpperCase() : null);
export const safePx = (v: number): number | null => (Number.isInteger(v) && v >= 0 && v <= 999 ? v : null);
export const safeStack = (v: string): string | null => (STACK.test(v) ? v : null);

/** The variables, name to value, in the order the file lists them. */
export function lookVariables(t: PageTokens): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const colour = (name: string, v: string) => {
    const ok = safeHex(v);
    if (ok) out.push([name, ok]);
  };
  const px = (name: string, v: number) => {
    const ok = safePx(v);
    if (ok !== null) out.push([name, `${ok}px`]);
  };
  colour("--yg-ground", t.ground);
  colour("--yg-surface", t.surface);
  colour("--yg-ink", t.ink);
  colour("--yg-muted", t.muted);
  colour("--yg-link", t.link);
  colour("--yg-accent", t.button.fill);
  colour("--yg-accent-text", t.button.ink);
  colour("--yg-band", t.band.ground);
  colour("--yg-band-ink", t.band.ink);
  colour("--yg-band-muted", t.band.muted);
  colour("--yg-border", t.border);
  colour("--yg-hairline", t.hairline);
  px("--yg-radius", t.radius);
  px("--yg-button-radius", t.buttonRadius);
  const heading = safeStack(t.headingFont);
  if (heading) out.push(["--yg-heading-font", heading]);
  const body = safeStack(t.bodyFont);
  if (body) out.push(["--yg-body-font", body]);
  if (safePx(t.headingWeight) !== null && t.headingWeight >= 100 && t.headingWeight <= 900) out.push(["--yg-heading-weight", String(t.headingWeight)]);
  out.push(["--yg-heading-case", t.headlineUpper ? "uppercase" : "none"]);
  return out;
}

/** `@font-face` rules for the brand's uploaded fonts, for Brand › Look's previews in the app only, never look.css. */
export function fontFacesCss(faces: ReadonlyArray<{ family: string; url: string }>): string {
  return faces
    .map((f) => ({ family: FAMILY.test(f.family) ? f.family : null, url: FONT_PATH.test(f.url) ? f.url : null }))
    .filter((f): f is { family: string; url: string } => f.family !== null && f.url !== null)
    .map((f) => `@font-face {\n  font-family: "${f.family}";\n  src: url("${f.url}");\n  font-display: swap;\n}\n`)
    .join("");
}

/**
 * The whole file: the variables only. The brand's uploaded font files stay out (a font's file name
 * is what lets anyone fetch it, and its licence may not allow that), so the font variables name the
 * brand's fonts first and a page that has them loads them itself.
 */
export function lookCss(t: PageTokens, label: string): string {
  const vars = lookVariables(t)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
  const name = /^[A-Za-z ]{1,40}$/.test(label) ? label : "Your look";
  return `/* ${name}, your brand's look from YouGrow. Change it on Brand › Look and this file follows. */\n:root {\n${vars}\n}\n`;
}
