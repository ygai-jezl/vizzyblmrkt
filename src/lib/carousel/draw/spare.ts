import type { SlideFont } from "./fonts";

/**
 * A brand's font with others behind it, for the letters it doesn't have: an arrow, or the Ł in a
 * name. Each letter comes from the first font that has it, as a browser does it.
 */
export function withSpares(font: SlideFont, spares: SlideFont[]): SlideFont {
  if (!spares.length) return font;
  const fonts = [font, ...spares];
  const owners = new Map<string, SlideFont>();
  const ownerOf = (character: string): SlideFont => {
    let owner = owners.get(character);
    if (!owner) owners.set(character, (owner = fonts.find((f) => !f.missing(character).length) ?? font));
    return owner;
  };

  /** The pieces of a line, cut again wherever the font changes. */
  const stretches = (pieces: string[]) => {
    const out: { font: SlideFont; parts: { piece: number; text: string }[] }[] = [];
    pieces.forEach((text, piece) => {
      for (const character of text.normalize("NFC")) {
        const owner = ownerOf(character);
        let stretch = out[out.length - 1];
        if (stretch?.font !== owner) out.push((stretch = { font: owner, parts: [] }));
        const part = stretch.parts[stretch.parts.length - 1];
        if (part?.piece === piece) part.text += character;
        else stretch.parts.push({ piece, text: character });
      }
    });
    return out;
  };
  const whole = (parts: { text: string }[]) => parts.map((part) => part.text).join("");

  return {
    ascent: font.ascent,
    descent: font.descent,
    width: (text, size, tracking = 0) =>
      stretches([text]).reduce((sum, s, i) => sum + (i ? tracking * size : 0) + s.font.width(whole(s.parts), size, tracking), 0),
    paths: (pieces, size, x, baseline, tracking = 0) => {
      const out = pieces.map(() => "");
      let at = x;
      for (const { font: owner, parts } of stretches(pieces)) {
        owner.paths(parts.map((part) => part.text), size, at, baseline, tracking).forEach((d, i) => (out[parts[i]!.piece] += d));
        at += owner.width(whole(parts), size, tracking) + tracking * size;
      }
      return out;
    },
    missing: (text) => font.missing(text).filter((character) => spares.every((spare) => spare.missing(character).length)),
  };
}
