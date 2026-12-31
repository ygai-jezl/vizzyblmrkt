import { glyphLookup, readTables } from "@/lib/content/imageStyle/render/sfntInfo";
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
  const advanceOf = (glyph: number) => hmtx.getUint16(Math.min(glyph, widths - 1) * 4) / unitsPerEm;

  // Most files say how tall their letters are here; a few only in the Windows table.
  let ascent = hhea.getInt16(4);
  let descent = -hhea.getInt16(6);
  const os2 = tables.get("OS/2");
  if (ascent === 0 && descent === 0 && os2 && os2.byteLength >= 72) {
    ascent = os2.getInt16(68);
    descent = -os2.getInt16(70);
  }

  interface Letter {
    /** Its width, as a share of the size. */
    advance: number;
    shape: Segment[];
    known: boolean;
  }
  const letters = new Map<string, Letter>();
  const letter = (character: string): Letter => {
    const seen = letters.get(character);
    if (seen) return seen;
    let made: Letter;
    try {
      const space = SPACE.test(character);
      const glyph = glyphOf(character.codePointAt(0)!) || (space ? glyphOf(0x20) : 0);
      const shape = space ? [] : outlineOf(glyph);
      // A few fonts list a character and hold nothing for it.
      made = { advance: advanceOf(glyph), shape, known: space || (glyph !== 0 && shape.length > 0 && LETTER_BY_LETTER.test(character)) };
    } catch {
      made = { advance: advanceOf(0), shape: [], known: false }; // one bad letter doesn't lose the font
    }
    letters.set(character, made);
    return made;
  };
  const read = (text: string) => [...text.normalize("NFC")].filter((c) => !UNSEEN.test(c)).map((c) => ({ character: c, ...letter(c) }));

  return {
    ascent: ascent / unitsPerEm,
    descent: descent / unitsPerEm,
    width: (text, size, tracking = 0) => {
      const line = read(text);
      const spaces = Math.max(0, line.length - 1) * tracking;
      return size * line.reduce((sum, l) => sum + l.advance, spaces);
    },
    paths: (pieces, size, x, baseline, tracking = 0) => {
      const scale = size / unitsPerEm;
      let pen = x;
      return pieces.map((text) => {
        let d = "";
        for (const l of read(text)) {
          for (const [command, ...at] of l.shape) {
            d += command + at.map((n, i) => (i % 2 ? place(baseline - n * scale) : place(pen + n * scale))).join(" ");
          }
          pen += (l.advance + tracking) * size;
        }
        return d;
      });
    },
    missing: (text) => [...new Set(read(text).filter((l) => !l.known).map((l) => l.character))],
  };
}

/** A hundredth of a pixel is finer than anyone can see, and keeps the path short. */
const place = (n: number) => String(Math.round(n * 100) / 100);
