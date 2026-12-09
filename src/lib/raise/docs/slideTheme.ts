import type { DeckTheme } from "./theme";

/**
 * The theme one slide is drawn with (RAISE_DECK_LOOKS_ENABLED): the deck's own, or on a look that
 * fills some layouts with the brand's accent (Bold: the cover and statements), that layout's filled
 * tokens over it. Pure and client safe, so the studio, Present, the print root and thumbnails all
 * draw a slide the same way. Clean fills nothing, so it gets its theme back unchanged.
 */
export function slideTheme(theme: DeckTheme, layout: string): DeckTheme {
  if (!theme.filled || !theme.fill.includes(layout)) return theme;
  return { ...theme, ...theme.filled };
}
