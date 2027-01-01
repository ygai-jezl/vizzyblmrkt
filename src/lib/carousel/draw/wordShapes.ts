import type { SlideFont } from "./fonts";
import type { Mark } from "./paint";

/** A slide's lines of words as shapes, for whatever paints them: the server's picture, and the editor's. */

type Words = Extract<Mark, { kind: "words" }>;
type Fonts = Record<string, SlideFont>;

/** The most a slide's words may take, written out as shapes. The fullest slide takes about 600,000 characters, and 2 million with a headline that looks like chalk. */
const MAX_SHAPES = 8_000_000;

/** The brand's font has letters too detailed for a slide. Another font in Brand puts it right. */
export class FontTooDetailedError extends Error {
  constructor() {
    super("This slide's letters are too detailed to draw.");
  }
}

/** Where a line starts, how wide it is, and the font it's set in. */
export function lineOf({ font: name, size, x, anchor, tracking, pieces }: Words, fonts: Fonts): { font: SlideFont; x: number; width: number } {
  const font = fonts[name];
  if (!font) throw new Error(`This slide has no ${name} font.`);
  const width = font.width(pieces.map((piece) => piece.text).join(""), size, tracking);
  return { font, x: anchor === "end" ? x - width : anchor === "middle" ? x - width / 2 : x, width };
}

/** Turns one slide's lines into shapes, one shape for each colour of a line. Throws for a character its font can't draw, and when they come to more than a slide may take. */
export function wordShapes(fonts: Fonts): (line: Words) => { color: string; d: string }[] {
  let written = 0;
  return (line) => {
    const { font, x } = lineOf(line, fonts);
    const texts = line.pieces.map((piece) => piece.text);
    // Piece by piece, as they are drawn: an accent at the start of one can't join the letter before it.
    const missing = [...new Set(texts.flatMap((text) => font.missing(text)))];
    if (missing.length) throw new Error(`The ${line.font} font can't draw ${missing.join(" ")}`);
    const shapes = font.paths(texts, line.size, x, line.baseline, line.tracking).map((d, i) => ({ color: line.pieces[i]!.color, d }));
    written += shapes.reduce((sum, { d }) => sum + d.length, 0);
    if (written > MAX_SHAPES) throw new FontTooDetailedError();
    return shapes;
  };
}
