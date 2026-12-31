import type { SlideFont } from "./draw/fonts";

/**
 * Where a text's lines break, measured from the font file that will draw them. No browser lays a
 * slide out, so what is measured here is what gets drawn.
 */
export interface Ruler {
  readonly font: SlideFont;
  readonly tracking: number;
  /** One line's width, in pixels. */
  width(text: string, size: number): number;
  /** The text in lines no wider than `max`, broken at its spaces. A word too wide for a line of its own is broken too. */
  lines(text: string, size: number, max: number): string[];
  /** As many lines, as close to the same width as they can be. */
  evenLines(text: string, size: number, max: number): string[];
  /** Its widest word. One wider than a line has to be broken. */
  widestWord(text: string, size: number): number;
}

/** Any space but the ones that hold two words together. */
const SPACES = /[^\S\u00a0\u202f]+/u;
/** Where a word that has to be broken reads best: a hyphen, or the parts of an address. */
const JOINTS = ["-", "/", "_", ".", "@"];

/** `tracking` is the extra space between letters, as a share of the size. */
export function ruler(font: SlideFont, tracking = 0): Ruler {
  // A width grows with the size, so each piece of text is measured once, at size 1.
  const widths = new Map<string, number>();
  const width = (text: string, size: number) => {
    let one = widths.get(text);
    // Never less than nothing, whatever a broken file says about its letters.
    if (one === undefined) widths.set(text, (one = Math.max(0, font.width(text, 1, tracking) || 0)));
    return one * size;
  };

  /** A word in parts that fit. The last one may have room for the next word. */
  const parts = (word: string, size: number, max: number): string[] => {
    const out: string[] = [];
    const rest = [...word];
    const fits = (letters: number) => width(rest.slice(0, letters).join(""), size) <= max;
    while (rest.length > 1 && !fits(rest.length)) {
      let letters = Math.min(rest.length - 1, Math.max(1, Math.floor((rest.length * max) / width(rest.join(""), size))));
      while (letters > 1 && !fits(letters)) letters--;
      while (letters < rest.length - 1 && fits(letters + 1)) letters++;
      const joint = Math.max(...JOINTS.map((mark) => rest.lastIndexOf(mark, letters - 1)));
      out.push(rest.splice(0, joint > 0 ? joint + 1 : letters).join(""));
    }
    return [...out, rest.join("")];
  };

  const words = (text: string) => text.split(SPACES).filter(Boolean);
  const widestWord = (text: string, size: number) => Math.max(0, ...words(text).map((word) => width(word, size)));

  const lines = (text: string, size: number, max: number): string[] =>
    text.split("\n").flatMap((paragraph) => {
      const out: string[] = [];
      let line = "";
      for (const word of words(paragraph)) {
        const longer = line ? `${line} ${word}` : word;
        if (width(longer, size) <= max) {
          line = longer;
          continue;
        }
        if (line) out.push(line);
        const broken = parts(word, size, max);
        line = broken.pop()!;
        out.push(...broken);
      }
      return [...out, line];
    });

  const evenLines = (text: string, size: number, max: number): string[] => {
    const full = lines(text, size, max);
    let [narrow, wide] = [Math.max(max / 2, widestWord(text, size)), max];
    if (full.length < 2 || narrow > max) return full;
    for (let tries = 0; tries < 9; tries++) {
      const middle = (narrow + wide) / 2;
      if (lines(text, size, middle).length <= full.length) wide = middle;
      else narrow = middle;
    }
    return lines(text, size, wide);
  };

  return { font, tracking, width, lines, evenLines, widestWord };
}
