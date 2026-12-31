import { glyphLookup, readTables } from "@/lib/content/imageStyle/render/sfntInfo";
import { neighboursIn } from "./neighbours";
import { outlineReader, type Segment } from "./outlines";

/**
 * A brand's font file, opened for drawing slides. It gives the shapes of the letters, and the same
 * numbers say where each letter goes, so what the layout measures is what gets drawn.
 *
 * Why not hand the file to the drawing library and ask for text? It finds fonts by name, in a list
 * each of its threads makes once. A font that arrives after a thread's first slide is not on that
 * thread's list, so the slide comes out in another font with no error; and two brands whose files
 * say the same name would share one. Shapes come from the file itself, so neither can happen.
 */

export interface SlideFont {
  /** How far the letters reach above and below the line they stand on, as a share of the size. */
  readonly ascent: number;
  readonly descent: number;
  /** From the first letter to the end of the last, in pixels. `tracking` is the extra space between letters, as a share of the size. */
  width(text: string, size: number, tracking?: number): number;
  /** One line of words as SVG paths, one for each piece (a piece is a change of colour). It starts at `x` and stands on `baseline`. */
  paths(pieces: string[], size: number, x: number, baseline: number, tracking?: number): string[];
  /** The characters this font can't draw as they should look. */
  missing(text: string): string[];
}

/**
 * Scripts that read right when each letter is drawn after the last. In the others letters join,
 * stack or run from the right (Arabic, Hebrew, Hindi, Thai), so their characters count as missing:
 * better to say so than to draw them wrong. So does an accent with no letter of its own to sit in.
 */
const LETTER_BY_LETTER =
  /^[\p{Script=Common}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u;
/** Marks with no look of their own, such as the one a phone adds after ©. */
const UNSEEN = /\p{Default_Ignorable_Code_Point}/u;
const SPACE = /^\s$/u;
/** A font keeps its rules by script. A line follows the first of these it uses, else Latin. */
const SCRIPTS: [tag: string, letters: RegExp][] = [
  ["latn", /\p{Script=Latin}/u],
  ["cyrl", /\p{Script=Cyrillic}/u],
  ["grek", /\p{Script=Greek}/u],
];

/** Null when the file isn't a font we can draw with. */
export function openFont(bytes: Uint8Array): SlideFont | null {
  try {
    return readFont(bytes);
  } catch {
    return null;
  }
}

function readFont(bytes: Uint8Array): SlideFont | null {
  const tables = readTables(bytes);
  const [head, hhea, hmtx, cmap] = ["head", "hhea", "hmtx", "cmap"].map((name) => tables?.get(name));
  if (!tables || !head || !hhea || !hmtx || !cmap) return null;
  const outlineOf = outlineReader(tables);
  const glyphOf = glyphLookup(cmap);
  const unitsPerEm = head.getUint16(18);
  const widths = hhea.getUint16(34);
  if (!outlineOf || !glyphOf || unitsPerEm === 0 || widths === 0 || hmtx.byteLength < widths * 4) return null;
  const advanceOf = (glyph: number) => hmtx.getUint16(Math.min(glyph, widths - 1) * 4);

  // Most files say how tall their letters are here; a few only in the Windows table.
  let ascent = hhea.getInt16(4);
  let descent = -hhea.getInt16(6);
  const os2 = tables.get("OS/2");
  if (ascent === 0 && descent === 0 && os2 && os2.byteLength >= 72) {
    ascent = os2.getInt16(68);
    descent = -os2.getInt16(70);
  }

  const shapes = new Map<number, Segment[] | null>();
  /** Null for a glyph with nothing to draw or that can't be read (one bad letter doesn't lose the font), and for 0, the box that stands for a letter a font lacks. */
  const shapeOf = (glyph: number): Segment[] | null => {
    let shape = shapes.get(glyph);
    if (shape === undefined) {
      try {
        shape = glyph === 0 ? null : outlineOf(glyph);
      } catch {
        shape = null;
      }
      if (!shape?.length) shape = null;
      shapes.set(glyph, shape);
    }
    return shape;
  };

  const found = new Map<string, number | null>();
  /** The glyph that draws a character as it should look, or null. A few fonts list a character and hold nothing for it. */
  const glyphFor = (character: string): number | null => {
    let glyph = found.get(character);
    if (glyph === undefined) {
      try {
        const space = SPACE.test(character);
        const own = glyphOf(character.codePointAt(0)!) || (space ? glyphOf(0x20) : 0);
        glyph = space || (LETTER_BY_LETTER.test(character) && shapeOf(own)) ? own : null;
      } catch {
        glyph = null;
      }
      found.set(character, glyph);
    }
    return glyph;
  };
  const characters = (text: string) => [...text.normalize("NFC")].filter((c) => !UNSEEN.test(c));

  const neighbours = neighboursIn(tables);
  /** A line's glyphs, each with how far it sits from the start, in the font's units. Letters lean on their neighbours across a change of colour too. */
  const set = (pieces: string[], spaced: boolean) => {
    const script = SCRIPTS.find(([, letters]) => letters.test(pieces.join("")))?.[0] ?? "latn";
    let at = 0;
    let before: number | null = null;
    const line = pieces.map((text) => {
      const own = characters(text).map((c) => glyphFor(c) ?? 0);
      const settled = neighbours.settle(own, script, spaced);
      const drawable = settled.every((glyph) => own.includes(glyph) || shapeOf(glyph));
      return (drawable ? settled : own).map((glyph) => {
        if (before !== null) at += advanceOf(before) + neighbours.space(before, glyph, script);
        before = glyph;
        return { glyph, at };
      });
    });
    return { line, end: before === null ? 0 : at + advanceOf(before) };
  };

  return {
    ascent: ascent / unitsPerEm,
    descent: descent / unitsPerEm,
    width: (text, size, tracking = 0) => {
      const { line, end } = set([text], tracking !== 0);
      return size * (end / unitsPerEm + Math.max(0, line[0]!.length - 1) * tracking);
    },
    paths: (pieces, size, x, baseline, tracking = 0) => {
      const scale = size / unitsPerEm;
      let letters = 0;
      return set(pieces, tracking !== 0).line.map((glyphs) => {
        let d = "";
        for (const { glyph, at } of glyphs) {
          const pen = x + at * scale + letters++ * tracking * size;
          for (const [command, ...point] of shapeOf(glyph) ?? []) {
            d += command + point.map((n, i) => (i % 2 ? place(baseline - n * scale) : place(pen + n * scale))).join(" ");
          }
        }
        return d;
      });
    },
    missing: (text) => [...new Set(characters(text).filter((c) => glyphFor(c) === null))],
  };
}

/** A hundredth of a pixel is finer than anyone can see, and keeps the path short. */
const place = (n: number) => String(Math.round(n * 100) / 100);
