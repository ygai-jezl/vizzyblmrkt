import { chartSeries, isSeriesBlock, pointsCap, SLIDE_SIZE } from "../layouts";
import { chartSource } from "../chartGeometry";
import { slideTheme } from "../slideTheme";
import { deckDir, isEnglishDeck } from "../language";
import { captionWords, footerWords, labelWords, lenderHeads, renderText } from "../text";
import type { DeckTheme } from "../theme";
import { RAISE_DOC_LIMITS, type DeckAudience, type DeckStage, type DeckWords, type MetricBlock, type Slide } from "../types";
import { SLIDES_WORDS } from "../words";

/**
 * A deck version as Google Slides requests (Save to Google Slides): pure, no I/O. Each slide is
 * drawn as the studio draws it in Present, on the 1280 by 720 frame, then scaled to the page size
 * Google gave the new file (0.5625 points a pixel on its 720 point wide page):
 *
 * - Real text in text boxes, with bullets for a list, a table for Compare, and shapes for the rules,
 *   plates and the team's circles. Page and text colours from the deck's look (slideTheme).
 * - Each box's height comes from its own text, worked out from its length with a generous width per
 *   character, so text never runs into the next box: Slides can't be told to shrink text to fit.
 * - A number with no figure is left out, as in Present and the PDF. Needs go in the slide's speaker
 *   notes under "Still to add", after its own notes. Bold headlines go in capitals.
 * - Pictures (a chart drawn by YouGrow, the brand's logo) are their own batch, so a copy can be
 *   saved without them: each logo then falls back to the brand's name.
 *
 * A deck in another language (RAISE_DECK_LANGUAGES_ENABLED) fills its captions, labels, lender
 * headings and footer in it, and puts capitals in its own case rules. A right to left deck's text
 * runs right to left inside each box; the layout stays as it is (the corner and footer too), where
 * the studio, Present and the PDF run parts side by side from the right (SlideView.tsx).
 *
 * Object ids are "yg" with the slide's number and the element's, 5 to 50 characters as Slides asks.
 */

type Rgb = { red: number; green: number; blue: number };
export type SlidesRequest = Record<string, unknown>;

export interface BuildFonts {
  heading: string;
  body: string;
}

export interface BuildInput {
  /** The deck's name, for the cover when its headline is empty. */
  deckTitle: string;
  audience: DeckAudience;
  stage: DeckStage;
  version: { n: number; at: string; slides: readonly Slide[] };
  /** The version's look (lookTheme of its own look); each slide takes slideTheme of it. */
  theme: DeckTheme;
  fonts: BuildFonts;
  /** The logo's public https address, or null to use the brand's name. */
  logoUrl: string | null;
  /** The link Google fetches a chart's picture from, or null to leave pictures out. */
  chartUrl: ((slide: Slide, block: MetricBlock, size: { width: number; height: number }) => string | null) | null;
  /** The page size Google gave the new file, in points. */
  page: { width: number; height: number };
  /** CONNECTOR_MONTHS_ENABLED: a chart draws the longest run of its number. */
  monthRows: boolean;
  now: Date;
  /** The deck's language; left out, English. */
  language?: string;
  /** A deck in another language: its lender headings in it. */
  languageWords?: DeckWords | null;
}

export interface BuiltSlide {
  objectId: string;
  /** The speaker notes: the slide's notes, then its Needs under "Still to add". */
  notes: string;
}

export interface BuiltDeck {
  slides: BuiltSlide[];
  /** Batch 1: the slides, their backgrounds, shapes, text and tables. */
  requests: SlidesRequest[];
  /** Batch 3: the chart pictures. */
  charts: SlidesRequest[];
  /** Batch 3 too: the logos. */
  logos: SlidesRequest[];
  /** Instead of the logos, when Google couldn't fetch them: the brand's name in their place. */
  logoFallback: SlidesRequest[];
  /** How many slides have Needs, for the line before saving. */
  slidesWithNeeds: number;
  /** How many slides draw a chart, with or without its picture. */
  charted: number;
}

// ----- Drawing on the frame ---------------------------------------------------------------------

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Font = "heading" | "body";

interface TextEl {
  kind: "text";
  box: Box;
  text: string;
  font: Font;
  size: number;
  weight: number;
  colour: string;
  lineHeight: number;
  align?: "START" | "CENTER" | "END";
  bullets?: boolean;
  /** A right to left deck's own text: its paragraphs run right to left. */
  rtl?: boolean;
}
interface ShapeEl {
  kind: "shape";
  box: Box;
  shape: "RECTANGLE" | "ROUND_RECTANGLE" | "ELLIPSE";
  fill: string | null;
  outline?: { colour: string; weight: number };
  /** Text inside the shape, centred: the team's initials. */
  text?: { text: string; font: Font; size: number; weight: number; colour: string };
}
interface TableEl {
  kind: "table";
  box: Box;
  columns: Array<{ title: string; cells: string[]; strong: boolean }>;
  rowHeights: number[];
  rtl?: boolean;
}
interface ImageEl {
  kind: "image";
  role: "chart" | "logo";
  box: Box;
  url: string;
  /** For a logo: its brand name text, drawn instead when the logo can't be fetched. */
  fallback?: TextEl;
}
type El = TextEl | ShapeEl | TableEl | ImageEl;

const W = SLIDE_SIZE.width;
const H = SLIDE_SIZE.height;
const LEFT = 88;
const TOP = 72;
const BOTTOM = H - 64;
const CONTENT_W = W - LEFT * 2;
/** A text box's own inner margins in Slides, in frame pixels (7.2 by 3.6 points). */
const INSET_X = 13;
const INSET_Y = 7;
/** Generous widths per character, in ems, so a box is never too short for its text. */
const CHAR_EM = { regular: 0.55, bold: 0.6, upper: 0.72 } as const;
/** Characters a full em wide: Chinese, Japanese and Korean, and full width forms. */
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/g;

/** Lines `text` takes at `size` in `width`, by word, with a generous width for each character. */
export function linesFor(text: string, size: number, width: number, em: number): number {
  const room = Math.max(1, width - 4);
  let lines = 0;
  for (const para of text.split("\n")) {
    let used = 0;
    lines += 1;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      // A wide character takes a whole em; text with none is measured exactly as before.
      const wide = word.match(WIDE)?.length ?? 0;
      const w = wide ? (word.length - wide) * size * em + wide * size : word.length * size * em;
      const add = used ? size * 0.3 + w : w;
      if (used && used + add > room) {
        lines += 1 + Math.floor(w / room);
        used = w % room;
      } else if (!used && w > room) {
        lines += Math.floor(w / room);
        used = w % room;
      } else used += add;
    }
  }
  return Math.max(1, lines);
}

function textEl(t: Omit<TextEl, "kind" | "box">, x: number, y: number, w: number): TextEl {
  // Capitals in any cased script (Latin, Cyrillic, Greek) take the wider measure.
  const em = t.text === t.text.toUpperCase() && /\p{Lu}/u.test(t.text) ? CHAR_EM.upper : t.weight >= 600 ? CHAR_EM.bold : CHAR_EM.regular;
  const lines = linesFor(t.text, t.size, w, em);
  return { kind: "text", ...t, box: { x, y, w, h: lines * t.size * t.lineHeight } };
}

/** A column of parts with a gap, top first; each part draws at a y and says how tall it is. */
type Part = { h: number; draw: (y: number) => El[] };
function column(parts: Array<Part | null>, gap: number, at: number): { els: El[]; h: number } {
  let y = at;
  const els: El[] = [];
  const shown = parts.filter((p): p is Part => !!p && p.h > 0);
  shown.forEach((p, i) => {
    els.push(...p.draw(y));
    y += p.h + (i < shown.length - 1 ? gap : 0);
  });
  return { els, h: y - at };
}
/** How tall a column is, without drawing it (drawing a chart seals its link). */
function heightOf(parts: Array<Part | null>, gap: number): number {
  const shown = parts.filter((p): p is Part => !!p && p.h > 0);
  return shown.reduce((a, p) => a + p.h, 0) + gap * Math.max(0, shown.length - 1);
}
/** Laid out from the top, or centred in the body's height. */
function body(parts: Array<Part | null>, gap: number, center = false): El[] {
  const y = center ? TOP + Math.max(0, (BOTTOM - TOP - heightOf(parts, gap)) / 2) : TOP;
  return column(parts, gap, y).els;
}
const part = (els: (y: number) => El[], h: number): Part => ({ h, draw: els });
const textPart = (t: Omit<TextEl, "kind" | "box">, x: number, w: number): Part => {
  // Nothing to say takes no room, so the column closes up as the studio's does.
  if (!t.text.trim()) return part(() => [], 0);
  const probe = textEl(t, x, 0, w);
  return part((y) => [textEl(t, x, y, w)], probe.box.h);
};

// ----- What a slide says ------------------------------------------------------------------------

const said = (slide: Slide, text: string) => renderText(text, slide.blocks).trim();
/** The numbers a slide shows outside the studio: one with no figure is left out. */
const shown = (slide: Slide) => slide.blocks.filter((b) => b.value !== null);

function headlineText(theme: DeckTheme, text: string, lang?: string): string {
  if (!theme.headlineUpper) return text;
  // Capitals by the deck's own rules (Turkish i to İ); English as before.
  return isEnglishDeck(lang) ? text.toUpperCase() : text.toLocaleUpperCase(lang);
}

/** The rule and the headline under it, as the studio's Headline draws them. */
function headline(theme: DeckTheme, text: string, size: number, maxW = CONTENT_W, lang?: string): Part | null {
  if (!text) return null;
  const t = { text: headlineText(theme, text, lang), font: "heading" as const, size, weight: theme.headingWeight, colour: theme.ink, lineHeight: 1.12 };
  const probe = textEl(t, LEFT, 0, maxW);
  const ruleH = theme.rule.height + 28;
  return part(
    (y) => [
      { kind: "shape", box: { x: LEFT, y, w: theme.rule.width, h: theme.rule.height }, shape: theme.rule.radius ? "ROUND_RECTANGLE" : "RECTANGLE", fill: theme.mark },
      textEl(t, LEFT, y + ruleH, maxW),
    ],
    ruleH + probe.box.h,
  );
}

const bodyText = (theme: DeckTheme, text: string, size: number, muted = false) => ({ text, font: "body" as const, size, weight: 400, colour: muted ? theme.muted : theme.ink, lineHeight: 1.35 });

/** A big number: its figure, its name and where it came from, as BigBlock draws it. */
function bigBlock(theme: DeckTheme, b: MetricBlock, x: number, w: number, size: number, now: Date, lang?: string): Part {
  const parts = [
    textPart({ text: b.display || "…", font: "heading", size, weight: theme.headingWeight, colour: theme.accentText, lineHeight: 1.05 }, x, w),
    textPart(bodyText(theme, captionWords(b, lang), 24), x, w),
    textPart(bodyText(theme, labelWords(b, now, lang), 18, true), x, w),
  ];
  const h = heightOf(parts, 10);
  return part((y) => column(parts, 10, y).els, h);
}

/** Widths of n columns sharing `total` with a gap between. */
const split = (n: number, total: number, gap: number) => (total - gap * (n - 1)) / n;

// ----- The layouts, as the studio's layouts/*.tsx draw them --------------------------------------

function cover(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const name = said(slide, slide.headline) || input.deckTitle;
  const line = slide.points.map((p) => said(slide, p)).find(Boolean) ?? "";
  const brand =
    theme.brandName && theme.brandName !== name
      ? textPart({ text: theme.brandName, font: "heading", size: 34, weight: theme.headingWeight, colour: theme.accentText, lineHeight: 1.12 }, LEFT, CONTENT_W)
      : null;
  const logo: Part | null = input.logoUrl
    ? part((y) => [{ kind: "image", role: "logo", box: { x: LEFT, y, w: 480, h: 120 }, url: input.logoUrl!, ...(brand ? { fallback: brand.draw(y)[0] as TextEl } : {}) }], 120)
    : brand;
  return body([logo, headline(theme, name, 76, CONTENT_W, input.language), line ? textPart(bodyText(theme, line, 32, true), LEFT, 960) : null], 36, true);
}

function statement(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const point = slide.points.map((p) => said(slide, p)).find(Boolean);
  return body([headline(theme, said(slide, slide.headline), 62, 1040, input.language), point ? textPart(bodyText(theme, point, 30, true), LEFT, 960) : null], 36, true);
}

function threePoints(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const points = slide.points.map((p) => said(slide, p)).filter(Boolean).slice(0, pointsCap(slide.layout, slide.section, input.stage));
  const n = points.length;
  const w = n ? split(n, CONTENT_W, 32) : 0;
  const cols = points.map((p, i) => {
    const x = LEFT + i * (w + 32);
    const num = textPart({ text: String(i + 1).padStart(2, "0"), font: "body", size: 20, weight: 700, colour: theme.accentText, lineHeight: 1.35 }, x, w);
    const text = textPart(bodyText(theme, p, n > 3 ? 24 : 27), x, w);
    const inner = heightOf([num, text], 16);
    return { x, inner, parts: [num, text] };
  });
  const tallest = Math.max(0, ...cols.map((c) => c.inner));
  const row: Part | null = n
    ? part(
        (y) =>
          cols.flatMap((c) => [
            { kind: "shape" as const, box: { x: c.x, y, w, h: 4 }, shape: "RECTANGLE" as const, fill: theme.mark },
            ...column(c.parts, 16, y + 4 + 22).els,
          ]),
        4 + 22 + tallest,
      )
    : null;
  return body([headline(theme, said(slide, slide.headline), 50, CONTENT_W, input.language), row], 56);
}

function bigNumber(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const blocks = shown(slide).slice(0, 3);
  const point = slide.points.map((p) => said(slide, p)).find(Boolean);
  const w = blocks.length ? split(blocks.length, CONTENT_W, 56) : 0;
  const cells = blocks.map((b, i) => bigBlock(theme, b, LEFT + i * (w + 56), w, blocks.length > 2 ? 76 : 96, input.now, input.language));
  const row: Part | null = cells.length ? part((y) => cells.flatMap((c) => c.draw(y)), Math.max(...cells.map((c) => c.h))) : null;
  return body([headline(theme, said(slide, slide.headline), 48, CONTENT_W, input.language), row, point ? textPart(bodyText(theme, point, 26, true), LEFT, 980) : null], 52);
}

/** The chart's picture box: the studio's chart without its 32 pixel source line. */
export const CHART_BOX = { wide: { width: 1100, height: 328 }, narrow: { width: 760, height: 328 } } as const;

function chart(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const blocks = shown(slide);
  const series = chartSeries(blocks, input.monthRows);
  const big = blocks.find((b) => b !== series && !isSeriesBlock(b)) ?? null;
  const point = slide.points.map((p) => said(slide, p)).find(Boolean);
  const size = big ? CHART_BOX.narrow : CHART_BOX.wide;
  const bigW = CONTENT_W - size.width - 48;
  const bigPart = big ? bigBlock(theme, big, LEFT + size.width + 48, bigW, 80, input.now, input.language) : null;
  const chartH = series ? size.height + 32 : 0;
  const rowH = Math.max(chartH, bigPart ? bigPart.h + 40 : 0);
  const row: Part | null = rowH
    ? part((y) => {
        const els: El[] = [];
        if (series) {
          const url = input.chartUrl?.(slide, series, size) ?? null;
          const top = y + rowH - chartH;
          if (url) els.push({ kind: "image", role: "chart", box: { x: LEFT, y: top, w: size.width, h: size.height }, url });
          // The source line is real text under the picture, as the studio's chart draws it.
          els.push(textEl({ text: chartSource(series, input.language), font: "body", size: 17, weight: 400, colour: theme.muted, lineHeight: 1.35 }, LEFT, top + size.height + 4, size.width));
        }
        // Aligned to the row's foot, as the studio's flex-end row does.
        if (bigPart) els.push(...bigPart.draw(y + rowH - 40 - bigPart.h));
        return els;
      }, rowH)
    : null;
  return body([headline(theme, said(slide, slide.headline), 46, CONTENT_W, input.language), row, point ? textPart(bodyText(theme, point, 24, true), LEFT, 1000) : null], 36);
}

function compare(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const c = slide.compare;
  const rows = (c?.rows ?? []).slice(0, RAISE_DOC_LIMITS.compareRows).map((r) => ({ left: said(slide, r.left), right: said(slide, r.right) }));
  const colW = CONTENT_W / 2;
  // Each row as tall as its longer cell, with the cell's own padding.
  const rowH = (a: string, b: string, size: number, em: number) => Math.max(linesFor(a, size, colW - 64, em), linesFor(b, size, colW - 64, em)) * size * 1.35 + 24;
  const heights = c ? [rowH(c.leftTitle, c.rightTitle, 22, CHAR_EM.bold) + 12, ...rows.map((r) => rowH(r.left, r.right, 25, CHAR_EM.regular))] : [];
  const table: Part | null = c
    ? part(
        (y) => [
          {
            kind: "table",
            box: { x: LEFT, y, w: CONTENT_W, h: heights.reduce((a, b) => a + b, 0) },
            columns: [
              { title: c.leftTitle, cells: rows.map((r) => r.left), strong: false },
              { title: c.rightTitle, cells: rows.map((r) => r.right), strong: true },
            ],
            rowHeights: heights,
          },
          // The strong column's ring, over the table.
          { kind: "shape", box: { x: LEFT + colW, y, w: colW, h: heights.reduce((a, b) => a + b, 0) }, shape: "ROUND_RECTANGLE", fill: null, outline: { colour: theme.mark, weight: 3 } },
        ],
        heights.reduce((a, b) => a + b, 0),
      )
    : null;
  return body([headline(theme, said(slide, slide.headline), 46, CONTENT_W, input.language), table], 44);
}

function team(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const people = (slide.people ?? []).slice(0, RAISE_DOC_LIMITS.people);
  const n = people.length;
  const w = n ? split(n, CONTENT_W, 36) : 0;
  const cols = people.map((p, i) => {
    const x = LEFT + i * (w + 36);
    const initials = p.name.trim().split(/\s+/).filter(Boolean);
    const letters = (initials.length > 1 ? [initials[0]!, initials.at(-1)!] : initials.slice(0, 1)).map((s) => s[0]!.toUpperCase()).join("") || "?";
    const circle = part(
      (y) => [{ kind: "shape", box: { x, y, w: 96, h: 96 }, shape: "ELLIPSE", fill: theme.accent, text: { text: letters, font: "heading", size: 34, weight: theme.headingWeight, colour: theme.accentInk } }],
      96,
    );
    const parts = [
      circle,
      textPart({ ...bodyText(theme, p.name, 26), weight: 700 }, x, w),
      textPart(bodyText(theme, p.role, 20, true), x, w),
      textPart(bodyText(theme, p.line, 20), x, w),
    ];
    return { parts, h: heightOf(parts, 12) };
  });
  const row: Part | null = n ? part((y) => cols.flatMap((c) => column(c.parts, 12, y).els), Math.max(...cols.map((c) => c.h))) : null;
  return body([headline(theme, said(slide, slide.headline), 46, CONTENT_W, input.language), row], 56);
}

function ask(slide: Slide, theme: DeckTheme, input: BuildInput): El[] {
  const amount = shown(slide)[0] ?? null;
  const points = slide.points.map((p) => said(slide, p)).filter(Boolean);
  const buys = points.slice(0, 3);
  const close = points[3] ?? "";
  const lender = input.audience === "lender";
  // In another language, the headings the draft wrote in it; one it left out takes no room.
  const heads = lenderHeads(input.language, input.languageWords);
  const head = (text: string, x: number, w: number) => textPart({ text, font: "body", size: 20, weight: 700, colour: theme.accentText, lineHeight: 1.35 }, x, w);
  // The amount takes what its figure needs, up to 440 wide, as the studio's flex: none box does.
  const amountW = amount ? Math.min(440, Math.max(200, (amount.display || "…").length * 92 * CHAR_EM.bold + 8)) : 0;
  const amountPart = amount ? bigBlock(theme, amount, LEFT, amountW, 92, input.now, input.language) : null;
  const listX = amount ? LEFT + amountW + 64 : LEFT;
  const listW = LEFT + CONTENT_W - listX;
  const listParts = [lender && buys.length ? head(heads.useOfFunds, listX, listW) : null, buys.length ? bulletsPart(theme, buys, listX, listW) : null];
  const rowH = Math.max(amountPart?.h ?? 0, heightOf(listParts, 18));
  const row: Part | null = rowH ? part((y) => [...(amountPart ? amountPart.draw(y) : []), ...column(listParts, 18, y).els], rowH) : null;
  const closePart = close
    ? (() => {
        const parts = [lender ? head(heads.repayment, LEFT, CONTENT_W) : null, textPart(bodyText(theme, close, 28), LEFT, 1040)];
        return part((y) => column(parts, 10, y).els, heightOf(parts, 10));
      })()
    : null;
  return body([headline(theme, said(slide, slide.headline), 48, CONTENT_W, input.language), row, closePart], 40);
}

/** A list as one text box with real bullets. */
function bulletsPart(theme: DeckTheme, items: string[], x: number, w: number): Part {
  const t = { ...bodyText(theme, items.join("\n"), 26), bullets: true };
  // Bullets take about 1.4 em of each line, and Points puts 18 pixels between items.
  const probe = textEl(t, x, 0, w - 26 * 1.4);
  const h = probe.box.h + (items.length - 1) * 18;
  return part((y) => [{ ...textEl(t, x, y, w), box: { x, y, w, h } }], h);
}

/** The corner: the logo, or the brand's name, top right, on every slide but the cover. */
function corner(theme: DeckTheme, logoUrl: string | null): El[] {
  const name = theme.brandName ? textEl({ text: theme.brandName, font: "heading", size: 18, weight: 700, colour: theme.muted, lineHeight: 1.2, align: "END" }, W - 40 - 360, 32, 360) : null;
  if (logoUrl) return [{ kind: "image", role: "logo", box: { x: W - 40 - 180, y: 32, w: 180, h: 34 }, url: logoUrl, ...(name ? { fallback: name } : {}) }];
  return name ? [name] : [];
}

// ----- Notes --------------------------------------------------------------------------------------

/** The slide's notes with its numbers in, then its Needs under "Still to add". */
export function speakerNotes(slide: Slide): string {
  const notes = said(slide, slide.notes ?? "");
  const needs = slide.needs.map((n) => n.text.trim()).filter(Boolean);
  if (!needs.length) return notes;
  const still = [SLIDES_WORDS.stillToAdd, ...needs.map((n) => `• ${n}`)].join("\n");
  return notes ? `${notes}\n\n${still}` : still;
}

// ----- To Slides requests -------------------------------------------------------------------------

export function rgbOf(colour: string): Rgb {
  const hex = colour.trim().replace(/^#/, "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  if (/^[0-9a-fA-F]{6}$/.test(full)) {
    const n = parseInt(full, 16);
    return { red: ((n >> 16) & 255) / 255, green: ((n >> 8) & 255) / 255, blue: (n & 255) / 255 };
  }
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(colour.trim());
  if (m) return { red: Number(m[1]) / 255, green: Number(m[2]) / 255, blue: Number(m[3]) / 255 };
  return { red: 0, green: 0, blue: 0 };
}

const solid = (colour: string) => ({ solidFill: { color: { rgbColor: rgbOf(colour) } } });
const round = (n: number) => Math.round(n * 100) / 100;

interface Scale {
  k: number;
  dx: number;
  dy: number;
}

const pt = (n: number, s: Scale) => ({ magnitude: round(n * s.k), unit: "PT" });
function placed(pageObjectId: string, box: Box, s: Scale) {
  return {
    pageObjectId,
    size: { width: pt(Math.max(box.w, 1), s), height: pt(Math.max(box.h, 1), s) },
    transform: { scaleX: 1, scaleY: 1, translateX: round(box.x * s.k + s.dx), translateY: round(box.y * s.k + s.dy), unit: "PT" },
  };
}

function textStyle(fonts: BuildFonts, t: { font: Font; size: number; weight: number; colour: string }, s: Scale) {
  return {
    style: {
      weightedFontFamily: { fontFamily: t.font === "heading" ? fonts.heading : fonts.body, weight: Math.min(900, Math.max(100, Math.round(t.weight / 100) * 100)) },
      fontSize: pt(t.size, s),
      foregroundColor: { opaqueColor: { rgbColor: rgbOf(t.colour) } },
    },
    fields: "weightedFontFamily,fontSize,foregroundColor",
  };
}

/** A text box placed so its text starts where the studio's does: Slides keeps its own inner margins. */
function textRequests(id: string, page: string, t: TextEl, fonts: BuildFonts, s: Scale): SlidesRequest[] {
  // Slides refuses to insert no text.
  if (!t.text) return [];
  const box = { x: t.box.x - INSET_X, y: t.box.y - INSET_Y, w: t.box.w + INSET_X * 2, h: t.box.h + INSET_Y * 2 };
  const out: SlidesRequest[] = [
    { createShape: { objectId: id, shapeType: "TEXT_BOX", elementProperties: placed(page, box, s) } },
    { insertText: { objectId: id, insertionIndex: 0, text: t.text } },
    { updateTextStyle: { objectId: id, textRange: { type: "ALL" }, ...textStyle(fonts, t, s) } },
    {
      updateParagraphStyle: {
        objectId: id,
        textRange: { type: "ALL" },
        // Slides' single spacing is about 1.2 em.
        style: { alignment: t.align ?? "START", lineSpacing: Math.round((t.lineHeight / 1.2) * 100), ...(t.bullets ? { spaceBelow: pt(18, s) } : {}), ...(t.rtl ? { direction: "RIGHT_TO_LEFT" } : {}) },
        fields: [t.bullets ? "alignment,lineSpacing,spaceBelow" : "alignment,lineSpacing", ...(t.rtl ? ["direction"] : [])].join(","),
      },
    },
    { updateShapeProperties: { objectId: id, shapeProperties: { contentAlignment: "TOP" }, fields: "contentAlignment" } },
  ];
  if (t.bullets) out.push({ createParagraphBullets: { objectId: id, textRange: { type: "ALL" }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } });
  return out;
}

function shapeRequests(id: string, page: string, el: ShapeEl, fonts: BuildFonts, s: Scale): SlidesRequest[] {
  const props: Record<string, unknown> = {
    shapeBackgroundFill: el.fill ? solid(el.fill) : { propertyState: "NOT_RENDERED" },
    outline: el.outline ? { outlineFill: solid(el.outline.colour), weight: pt(el.outline.weight, s) } : { propertyState: "NOT_RENDERED" },
  };
  const fields = [el.fill ? "shapeBackgroundFill.solidFill.color" : "shapeBackgroundFill.propertyState", el.outline ? "outline.outlineFill.solidFill.color,outline.weight" : "outline.propertyState"];
  if (el.text) {
    props.contentAlignment = "MIDDLE";
    fields.push("contentAlignment");
  }
  const out: SlidesRequest[] = [
    { createShape: { objectId: id, shapeType: el.shape, elementProperties: placed(page, el.box, s) } },
    { updateShapeProperties: { objectId: id, shapeProperties: props, fields: fields.join(",") } },
  ];
  if (el.text) {
    out.push(
      { insertText: { objectId: id, insertionIndex: 0, text: el.text.text } },
      { updateTextStyle: { objectId: id, textRange: { type: "ALL" }, ...textStyle(fonts, el.text, s) } },
      { updateParagraphStyle: { objectId: id, textRange: { type: "ALL" }, style: { alignment: "CENTER" }, fields: "alignment" } },
    );
  }
  return out;
}

function tableRequests(id: string, page: string, el: TableEl, theme: DeckTheme, fonts: BuildFonts, s: Scale): SlidesRequest[] {
  const rows = el.rowHeights.length;
  const cols = el.columns.length;
  const colW = el.box.w / cols;
  const out: SlidesRequest[] = [{ createTable: { objectId: id, elementProperties: placed(page, el.box, s), rows, columns: cols } }];
  el.columns.forEach((c, ci) => {
    out.push({ updateTableColumnProperties: { objectId: id, columnIndices: [ci], tableColumnProperties: { columnWidth: pt(Math.max(colW, 57), s) }, fields: "columnWidth" } });
    out.push({
      updateTableCellProperties: {
        objectId: id,
        tableRange: { location: { rowIndex: 0, columnIndex: ci }, rowSpan: rows, columnSpan: 1 },
        tableCellProperties: { tableCellBackgroundFill: solid(c.strong ? theme.surface : theme.ground), contentAlignment: "MIDDLE" },
        fields: "tableCellBackgroundFill.solidFill.color,contentAlignment",
      },
    });
    [c.title, ...c.cells].forEach((text, ri) => {
      if (!text) return;
      const cell = { rowIndex: ri, columnIndex: ci };
      const style = ri === 0 ? { font: "body" as const, size: 22, weight: 700, colour: c.strong ? theme.accentText : theme.muted } : { font: "body" as const, size: 25, weight: 400, colour: theme.ink };
      out.push({ insertText: { objectId: id, cellLocation: cell, insertionIndex: 0, text } });
      out.push({ updateTextStyle: { objectId: id, cellLocation: cell, textRange: { type: "ALL" }, ...textStyle(fonts, style, s) } });
      if (el.rtl) out.push({ updateParagraphStyle: { objectId: id, cellLocation: cell, textRange: { type: "ALL" }, style: { direction: "RIGHT_TO_LEFT" }, fields: "direction" } });
    });
  });
  el.rowHeights.forEach((h, ri) => {
    out.push({ updateTableRowProperties: { objectId: id, rowIndices: [ri], tableRowProperties: { minRowHeight: pt(h, s) }, fields: "minRowHeight" } });
  });
  // Fine lines between rows only, as the studio draws them.
  const all = { location: { rowIndex: 0, columnIndex: 0 }, rowSpan: rows, columnSpan: cols };
  out.push({
    updateTableBorderProperties: { objectId: id, tableRange: all, borderPosition: "ALL", tableBorderProperties: { tableBorderFill: { solidFill: { color: { rgbColor: rgbOf(theme.ground) }, alpha: 0 } } }, fields: "tableBorderFill" },
  });
  if (rows > 1) {
    out.push({
      updateTableBorderProperties: {
        objectId: id,
        tableRange: all,
        borderPosition: "INNER_HORIZONTAL",
        tableBorderProperties: { tableBorderFill: solid(theme.hairline), weight: pt(1, s), dashStyle: "SOLID" },
        fields: "tableBorderFill.solidFill.color,weight,dashStyle",
      },
    });
  }
  return out;
}

function imageRequest(id: string, page: string, el: ImageEl, s: Scale): SlidesRequest {
  return { createImage: { objectId: id, url: el.url, elementProperties: placed(page, el.box, s) } };
}

const LAYOUT_ELS: Record<Slide["layout"], (slide: Slide, theme: DeckTheme, input: BuildInput) => El[]> = {
  cover,
  statement,
  three_points: threePoints,
  big_number: bigNumber,
  chart,
  compare,
  team,
  ask,
};

/** A right to left deck's own text, marked to run right to left (not the corner or the footer). */
const rightToLeft = (els: El[]): El[] =>
  els.map((el) => (el.kind === "text" || el.kind === "table" ? { ...el, rtl: true } : el.kind === "image" && el.fallback ? { ...el, fallback: { ...el.fallback, rtl: true } } : el));

/** The page's scale and offset: the frame fitted to the page, centred if its shape differs. */
function scaleFor(page: { width: number; height: number }): Scale {
  const k = Math.min(page.width / W, page.height / H);
  return { k, dx: (page.width - W * k) / 2, dy: (page.height - H * k) / 2 };
}

export const slideObjectId = (i: number) => `ygs${String(i + 1).padStart(2, "0")}`;

/** The whole version as requests. */
export function buildDeck(input: BuildInput): BuiltDeck {
  const s = scaleFor(input.page);
  const requests: SlidesRequest[] = [];
  const charts: SlidesRequest[] = [];
  const logos: SlidesRequest[] = [];
  const logoFallback: SlidesRequest[] = [];
  const slides: BuiltSlide[] = [];
  const total = input.version.slides.length;
  const rtl = deckDir(input.language) === "rtl";
  input.version.slides.forEach((slide, i) => {
    const page = slideObjectId(i);
    const theme = slideTheme(input.theme, slide.layout);
    requests.push(
      { createSlide: { objectId: page, insertionIndex: i, slideLayoutReference: { predefinedLayout: "BLANK" } } },
      { updatePageProperties: { objectId: page, pageProperties: { pageBackgroundFill: solid(theme.ground) }, fields: "pageBackgroundFill.solidFill.color" } },
    );
    const own = (LAYOUT_ELS[slide.layout] ?? LAYOUT_ELS.statement)(slide, theme, input);
    const els: El[] = [...(slide.layout !== "cover" ? corner(theme, input.logoUrl) : []), ...(rtl ? rightToLeft(own) : own)];
    if (i === total - 1) {
      els.push(textEl(bodyText(theme, footerWords(input.version.n, input.version.at, input.now, input.language), 14, true), LEFT, H - 26 - 14 * 1.35, 600));
    }
    let n = 0;
    const next = () => `${page}_e${String(++n).padStart(2, "0")}`;
    for (const el of els) {
      const id = next();
      if (el.kind === "text") requests.push(...textRequests(id, page, el, input.fonts, s));
      else if (el.kind === "shape") requests.push(...shapeRequests(id, page, el, input.fonts, s));
      else if (el.kind === "table") requests.push(...tableRequests(id, page, el, theme, input.fonts, s));
      else if (el.role === "chart") charts.push(imageRequest(id, page, el, s));
      else {
        logos.push(imageRequest(id, page, el, s));
        // The brand's name, if the logo can't go in, takes the logo's own id: Google refuses whichever
        // of the two arrives second, so a corner never has both.
        if (el.fallback) logoFallback.push(...textRequests(id, page, el.fallback, input.fonts, s));
      }
    }
    slides.push({ objectId: page, notes: speakerNotes(slide) });
  });
  const charted = input.version.slides.filter((sl) => sl.layout === "chart" && chartSeries(shown(sl), input.monthRows)).length;
  return { slides, requests, charts, logos, logoFallback, slidesWithNeeds: input.version.slides.filter((sl) => sl.needs.length > 0).length, charted };
}
