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

/** An uploaded font's absolute address on the YouGrow that serves the look, or null. */
export function fontUrl(path: string, origin: string): string | null {
  if (!FONT_PATH.test(path)) return null;
  try {
    const u = new URL(path, origin);
    return u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1" ? u.toString() : null;
  } catch {
    return null;
  }
}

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

/**
 * `@font-face` rules for the brand's uploaded fonts. With an origin the addresses are absolute
 * (look.css on someone else's page); without one they stay relative (Brand › Look's previews).
 */
export function fontFacesCss(faces: ReadonlyArray<{ family: string; url: string }>, origin?: string): string {
  return faces
    .map((f) => ({ family: FAMILY.test(f.family) ? f.family : null, url: origin ? fontUrl(f.url, origin) : FONT_PATH.test(f.url) ? f.url : null }))
    .filter((f): f is { family: string; url: string } => f.family !== null && f.url !== null)
    .map((f) => `@font-face {\n  font-family: "${f.family}";\n  src: url("${f.url}");\n  font-display: swap;\n}\n`)
    .join("");
}

/** The whole file. `origin` is the YouGrow serving it, for absolute font addresses. */
export function lookCss(t: PageTokens, label: string, origin: string): string {
  const faces = fontFacesCss(t.fontFaces, origin);
  const vars = lookVariables(t)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
  const name = /^[A-Za-z ]{1,40}$/.test(label) ? label : "Your look";
  return `/* ${name}, your brand's look from YouGrow. Change it on Brand › Look and this file follows. */\n${faces}:root {\n${vars}\n}\n`;
}
