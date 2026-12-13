import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { listLogos } from "@/lib/admin/brandLogos";
import { listBrandFonts } from "@/lib/admin/brandFonts";
import { brandFontPublicUrl, brandLogoPublicUrl } from "@/lib/content/brandKit";
import { fontStackFor, sanitizeFontFamily } from "@/lib/content/fonts";
import { inkOn, luminance, rgb } from "@/lib/content/imageStyle/render/templates/shared";
import type { BrandFont } from "@/lib/types/brandFont";
import type { BrandLogo } from "@/lib/types/brandLogo";
import type { BrandKit, BrandTypography, Tenant } from "@/lib/types/tenant";
import { MAX_WORDS } from "./layouts";

/**
 * The Clean look: white slides in the brand's accent colour, its fonts and its primary logo, read
 * from Brand on each page load (tokens only, no stored CSS, like the email themes). Other looks are
 * registered in looks.ts and draw from the same brand kit (RAISE_REASONS_ENABLED).
 */

export interface DeckTheme {
  /** Clean: white. Another look may set its own ground, surface, ink and muted grey. */
  ground: string;
  surface: string;
  ink: string;
  muted: string;
  /** The brand's own colour, as it is. */
  accent: string;
  /** The accent darkened until it reads on white (at least 3 to 1), for text and lines. */
  accentText: string;
  /** Text on an accent fill. */
  accentInk: string;
  /** Chart lines, first the accent. */
  chart: string[];
  headingFont: string;
  bodyFont: string;
  /** The brand's uploaded fonts the deck uses, for @font-face rules. */
  fontFaces: Array<{ family: string; url: string }>;
  logoUrl: string | null;
  /** Shown in the heading font where there is no logo. */
  brandName: string;
  maxWords: typeof MAX_WORDS;
  // What a look may change beyond colour (RAISE_DECK_LOOKS_ENABLED): heading weight, capitals and
  // rules, never the brand's fonts, logo or the slide layouts. Clean keeps every value it drew with.
  /** Headings' weight. Clean: 700. */
  headingWeight: number;
  /** Headlines in capitals (Bold). Never numbers. */
  headlineUpper: boolean;
  /** Bars, point marks and the rules of three points and a strong column. Clean: the accent. */
  mark: string;
  /** The rule above a headline. Clean: a 56 by 6 bar with round ends. */
  rule: { width: number; height: number; radius: number };
  /** Fine lines between rows and on charts. Clean: #E4E4E0. */
  hairline: string;
  /** A white plate behind the logo, so a logo reads on a dark or filled slide. Clean: none. */
  logoPlate: boolean;
  /** The layouts drawn on the accent (Bold: the cover and statements). Clean: none. */
  fill: string[];
  /** The tokens a filled layout is drawn with, over the rest (slideTheme.ts). */
  filled: FilledTokens | null;
}

/** What a slide filled with the accent draws with instead. */
export type FilledTokens = Pick<DeckTheme, "ground" | "surface" | "ink" | "muted" | "accentText" | "mark" | "hairline" | "logoPlate" | "chart">;

export const DEFAULT_ACCENT = "#2F5BEA";
const INK = "#141414";
const HEX = /^#[0-9a-fA-F]{6}$/;

const toHex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
/** Two colours mixed, t of the second, as a six digit hex. The page looks (src/lib/looks) mix with it too. */
export const mixHex = (a: string, b: string, t: number) => {
  const x = rgb(a);
  const y = rgb(b);
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
};
/** Contrast against white, as WCAG works it out. */
export const contrastOnWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);
/** Contrast between two colours, as WCAG works it out. */
export function contrastBetween(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** The accent moved toward ink, a step at a time, until it is at least 3 to 1 on white. */
export function readableOnWhite(accent: string): string {
  let c = accent.toUpperCase();
  for (let t = 0.1; contrastOnWhite(c) < 3 && t <= 1.0001; t += 0.1) c = mixHex(accent, INK, Math.min(1, t));
  return c;
}

/** The weakest contrast a colour has on any of these grounds (a slide's ground and its surface). */
const weakest = (c: string, grounds: readonly string[]) => Math.min(...grounds.map((g) => contrastBetween(c, g)));

/**
 * The accent moved toward white, a step at a time, until it is at least 3 to 1 on a dark ground and
 * on every other one given (its surface, where a strong column's title sits): readableOnWhite's
 * mirror, for the Dark look.
 */
export function readableOnDark(accent: string, ground: string, ...more: string[]): string {
  const grounds = [ground, ...more];
  let c = accent.toUpperCase();
  for (let t = 0.1; weakest(c, grounds) < 3 && t <= 1.0001; t += 0.1) c = mixHex(accent, "#FFFFFF", Math.min(1, t));
  return c;
}

/** The accent moved toward ink until it is at least 3 to 1 on a light ground that isn't white, and its surface (Paper). */
export function readableOnLight(accent: string, ground: string, ...more: string[]): string {
  const grounds = [ground, ...more];
  let c = accent.toUpperCase();
  for (let t = 0.1; weakest(c, grounds) < 3 && t <= 1.0001; t += 0.1) c = mixHex(accent, INK, Math.min(1, t));
  return c;
}

/**
 * Muted words on a filled slide (the brand's name in the corner, the version footer: small text):
 * the ink moved toward the fill only while it still reads at least 4.5 to 1, else the ink itself.
 */
export function mutedOn(ink: string, ground: string): string {
  let muted = ink.toUpperCase();
  for (let t = 0.05; t <= 0.3001; t += 0.05) {
    const next = mixHex(ink, ground, t);
    if (contrastBetween(next, ground) < 4.5) break;
    muted = next;
  }
  return muted;
}

function accentOf(kit: BrandKit | null | undefined): string {
  const palette = (kit?.palette ?? []).filter((c) => HEX.test(c.hex ?? ""));
  const byRole = (role: string) => palette.find((c) => (c.role ?? "").toLowerCase() === role);
  return (byRole("primary") ?? byRole("accent") ?? palette[0])?.hex.toUpperCase() ?? DEFAULT_ACCENT;
}

function familyFor(typography: BrandTypography | null | undefined, roles: string[]): string | null {
  for (const role of roles) {
    const f = (typography?.styles ?? []).find((s) => s.role === role && s.fontFamily?.trim())?.fontFamily;
    if (f) return sanitizeFontFamily(f) || null;
  }
  return null;
}

export interface ThemeInput {
  tenantId: string;
  brandName?: string | null;
  brandKit?: BrandKit | null;
  brandTypography?: BrandTypography | null;
  logo?: Pick<BrandLogo, "filename"> | null;
  fonts?: Array<Pick<BrandFont, "family" | "filename">>;
}

/** The look from the brand kit. Pure. */
export function deckThemeFor(input: ThemeInput): DeckTheme {
  const accent = accentOf(input.brandKit);
  const accentText = readableOnWhite(accent);
  const kitFonts = (input.brandKit?.fonts ?? []).map((f) => sanitizeFontFamily(f)).filter(Boolean);
  const heading = familyFor(input.brandTypography, ["title", "heading"]) ?? kitFonts[0] ?? "Inter";
  const body = familyFor(input.brandTypography, ["body"]) ?? kitFonts[1] ?? kitFonts[0] ?? "Inter";
  const used = new Set([heading, body].map((f) => f.toLowerCase()));
  const fontFaces = (input.fonts ?? [])
    .map((f) => ({ family: sanitizeFontFamily(f.family), url: brandFontPublicUrl(input.tenantId, f.filename) }))
    .filter((f) => f.family && used.has(f.family.toLowerCase()));
  return {
    ground: "#FFFFFF",
    surface: "#F5F5F3",
    ink: "#141414",
    muted: "#5C5C5C",
    accent,
    accentText,
    accentInk: inkOn(accent),
    chart: [accentText, "#5C5C5C", "#A3A3A3"],
    headingFont: fontStackFor(heading),
    bodyFont: fontStackFor(body),
    fontFaces,
    logoUrl: input.logo ? brandLogoPublicUrl(input.tenantId, input.logo.filename) : null,
    brandName: (input.brandName ?? "").trim().slice(0, 80),
    maxWords: MAX_WORDS,
    headingWeight: 700,
    headlineUpper: false,
    mark: accent,
    rule: { width: 56, height: 6, radius: 3 },
    hairline: "#E4E4E0",
    logoPlate: false,
    fill: [],
    filled: null,
  };
}

// ----- More looks (RAISE_DECK_LOOKS_ENABLED) ------------------------------------------------------
// Each starts from Clean, so it takes the same accent, fonts and logo from Brand, and changes only
// colour, heading weight, capitals and rules. Fixed colours: a slide draws the same in either theme.

/**
 * The accent as a slide's fill, with the ink that reads on it: the accent as it is when its ink
 * reads at least 4.5 to 1, else moved a step at a time away from its ink until it does (a mid green
 * under white text goes a little darker). Most brand colours stay exactly as they are.
 */
export function fillOf(accent: string): { ground: string; ink: string } {
  const ink = inkOn(accent);
  const away = luminance(ink) > 0.5 ? INK : "#FFFFFF";
  let ground = accent.toUpperCase();
  for (let t = 0.1; contrastBetween(ink, ground) < 4.5 && t <= 1.0001; t += 0.1) ground = mixHex(accent, away, Math.min(1, t));
  return { ground, ink };
}

/** Bold: white slides with the accent filling the cover and statements, headlines in capitals. */
export function boldThemeFor(input: ThemeInput): DeckTheme {
  const clean = deckThemeFor(input);
  const { ground, ink } = fillOf(clean.accent);
  return {
    ...clean,
    headingWeight: 800,
    headlineUpper: true,
    fill: ["cover", "statement"],
    filled: {
      ground,
      surface: mixHex(ground, ink, 0.12),
      ink,
      muted: mutedOn(ink, ground),
      accentText: ink,
      mark: ink,
      hairline: mixHex(ground, ink, 0.3),
      logoPlate: true,
      chart: [ink, mixHex(ink, ground, 0.35), mixHex(ink, ground, 0.6)],
    },
  };
}

const DARK = { ground: "#111318", surface: "#1C1F26", ink: "#F2F3F5", muted: "#A9AEBB", hairline: "#2A2E38", faint: "#6B7180" } as const;

/** Dark: near black slides, the accent lightened until it reads, the logo on a white plate. */
export function darkThemeFor(input: ThemeInput): DeckTheme {
  const clean = deckThemeFor(input);
  const accentText = readableOnDark(clean.accent, DARK.ground, DARK.surface);
  return {
    ...clean,
    ground: DARK.ground,
    surface: DARK.surface,
    ink: DARK.ink,
    muted: DARK.muted,
    accentText,
    chart: [accentText, DARK.muted, DARK.faint],
    mark: accentText,
    hairline: DARK.hairline,
    logoPlate: true,
  };
}

const PAPER = { ground: "#F4F4F1", surface: "#EAEAE5", ink: "#1E1E1E", muted: "#55554F", hairline: "#D9D9D2", faint: "#A3A39B" } as const;

/** Paper: soft grey paper, thin ink rules, lighter headlines, the accent on numbers only. */
export function paperThemeFor(input: ThemeInput): DeckTheme {
  const clean = deckThemeFor(input);
  const accentText = readableOnLight(clean.accent, PAPER.ground, PAPER.surface);
  return {
    ...clean,
    ground: PAPER.ground,
    surface: PAPER.surface,
    ink: PAPER.ink,
    muted: PAPER.muted,
    accentText,
    chart: [accentText, PAPER.muted, PAPER.faint],
    headingWeight: 600,
    mark: PAPER.ink,
    rule: { width: 96, height: 2, radius: 0 },
    hairline: PAPER.hairline,
  };
}

export interface ThemeDeps {
  loadTenant?: (id: string) => Promise<Tenant | null>;
  logos?: (ctx: TenantContext) => Promise<BrandLogo[]>;
  fonts?: (ctx: TenantContext) => Promise<BrandFont[]>;
}

/** What a look reads from Brand: the tenant's kit and typography, its primary logo and uploaded fonts. Every read fails soft. */
export async function loadThemeInput(ctx: TenantContext, deps: ThemeDeps = {}): Promise<ThemeInput & { tenant: Tenant | null }> {
  const [tenant, logos, fonts] = await Promise.all([
    (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null),
    (deps.logos ?? listLogos)(ctx).catch(() => [] as BrandLogo[]),
    (deps.fonts ?? listBrandFonts)(ctx).catch(() => [] as BrandFont[]),
  ]);
  // The flagged primary, else the newest, as Brand picks it (getPrimaryLogo).
  const logo = logos.find((l) => l.isPrimary) ?? logos[0] ?? null;
  return { tenantId: ctx.tenantId, brandName: tenant?.tenantName, brandKit: tenant?.brandKit, brandTypography: tenant?.brandTypography, logo, fonts, tenant };
}

/** The Clean look for this brand. */
export async function loadDeckTheme(ctx: TenantContext, deps: ThemeDeps = {}): Promise<DeckTheme> {
  const { tenant: _tenant, ...input } = await loadThemeInput(ctx, deps);
  return deckThemeFor(input);
}
