import type { SlideFont } from "./draw/fonts";
import type { Mark } from "./draw/paint";
import { ruler, type Ruler } from "./measure";
import { SLIDE_SIZE } from "./types";

/** Sets a slide's words: which font, how large, on how many lines, and exactly where each line stands. */

/** Only a picture goes nearer an edge of the slide than this. */
export const MARGIN = 72;
export const COLUMN = SLIDE_SIZE.width - 2 * MARGIN;

/** What each of the brand's fonts is for. One file may do for several. */
export const FONT_ROLES = ["title", "figure", "headline", "name", "body", "caption"] as const;
export type FontRole = (typeof FONT_ROLES)[number];

export interface Style {
  font: FontRole;
  /** The extra space between letters, and the height of a line, as shares of the size. */
  tracking: number;
  leading: number;
}
export const TITLE: Style = { font: "title", tracking: -0.05, leading: 0.9 };
export const FIGURE: Style = { font: "figure", tracking: -0.04, leading: 1 };
export const HEADLINE: Style = { font: "headline", tracking: -0.03, leading: 1.06 };
export const NAME: Style = { font: "name", tracking: -0.01, leading: 1.2 };
/** The smaller headline of the last slide's second thing. */
export const SECOND: Style = { font: "name", tracking: -0.02, leading: 1.2 };
export const BODY: Style = { font: "body", tracking: 0, leading: 1.38 };
/** The line under a number slide's title. */
export const LEAD: Style = { font: "body", tracking: -0.01, leading: 1.25 };
export const CAPTION: Style = { font: "caption", tracking: 0.04, leading: 1.2 };
/** In capitals. */
export const LABEL: Style = { font: "caption", tracking: 0.06, leading: 1.35 };

export interface At {
  size: number;
  color: string;
  top: number;
  x?: number;
  /** No line is wider. */
  width?: number;
  anchor?: "start" | "middle" | "end";
}

/** Some marks, and where the last of them ends. */
export interface Block {
  marks: Mark[];
  bottom: number;
}

export type Typesetter = ReturnType<typeof typesetter>;

export function typesetter(fonts: Record<FontRole, SlideFont>) {
  const missing = new Set<string>();
  const rulers = new Map<Style, Ruler>();
  const measure = (style: Style): Ruler => {
    const known = rulers.get(style) ?? ruler(fonts[style.font], style.tracking);
    rulers.set(style, known);
    return known;
  };
  /** The characters of a text that its font can't draw. */
  const lost = (style: Style, text: string): string[] => {
    const characters = fonts[style.font].missing(text);
    for (const character of characters) missing.add(character);
    return characters;
  };
  const drawable = (style: Style, text: string): string => {
    const without = lost(style, text);
    return [...text.normalize("NFC")].filter((c) => !without.includes(c)).join("").trim();
  };

  /** One line. `top` is the top of its line, as a browser counts it. */
  const line = (style: Style, pieces: { text: string; color: string }[], { size, top, x = MARGIN, anchor = "start" }: Omit<At, "color" | "width">): Mark => {
    const { ascent, descent } = fonts[style.font];
    return { kind: "words", font: style.font, size, x, baseline: top + (size * (style.leading + ascent - descent)) / 2, anchor, tracking: style.tracking, pieces };
  };

  /** Words on as many lines as they need. */
  const block = (style: Style, text: string | undefined, { size, top, color, width = COLUMN, ...at }: At): Block => {
    const clean = drawable(style, text ?? "");
    if (!clean) return { marks: [], bottom: top };
    const { lines, evenLines, words } = measure(style);
    let set = lines(clean, size, width);
    // One word alone on the last line looks left behind.
    if (set.length > 1 && words(set[set.length - 1]!).length < 2) set = evenLines(clean, size, width);
    const height = style.leading * size;
    return {
      marks: set.flatMap((text, i) => (text ? [line(style, [{ text, color }], { ...at, size, top: top + i * height })] : [])),
      bottom: top + set.length * height,
    };
  };

  /** The size, up to `size`, at which a text fits on one line. */
  const oneLineSize = (style: Style, text: string, size: number, width: number): number => {
    const clean = drawable(style, text);
    return clean ? Math.min(size, width / measure(style).width(clean, 1)) : size;
  };
  /** Words kept on one line, smaller when they are too long for it. */
  const oneLine = (style: Style, text: string, { size, width = COLUMN, color, ...at }: At): Mark[] => {
    const clean = drawable(style, text).replace(/\s+/g, " ");
    return clean ? [line(style, [{ text: clean, color }], { ...at, size: oneLineSize(style, clean, size, width) })] : [];
  };

  return { missing, lost, measure, drawable, line, block, oneLine, oneLineSize };
}

/** A headline's words with single spaces and no empty lines, without the letters in `lost`; and for each letter whether `*stars*` mark it. */
export function readMarks(raw: string, lost: string[] = []): { text: string; marked: boolean[] } {
  let text = "";
  const marked: boolean[] = [];
  const drop = () => {
    text = text.slice(0, -1);
    marked.pop();
  };
  raw.normalize("NFC").split(/\*([^*]+)\*/).forEach((part, i) => {
    for (const letter of part) {
      if (lost.includes(letter)) continue;
      const space = /[^\S\u00a0\u202f]/u.test(letter);
      if (letter === "\n" && text.endsWith(" ")) drop();
      if (space && (!text || /[ \n]$/.test(text))) continue;
      const kept = space && letter !== "\n" ? " " : letter;
      text += kept;
      for (let k = 0; k < kept.length; k++) marked.push(i % 2 === 1);
    }
  });
  while (/[ \n]$/.test(text)) drop();
  return { text, marked };
}
