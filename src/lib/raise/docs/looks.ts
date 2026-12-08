import { deckThemeFor, type DeckTheme, type ThemeInput } from "./theme";
import { LOOK_KEY } from "./types";

export { LOOK_KEY };

/**
 * Deck looks (RAISE_REASONS_ENABLED, decision 9): how a deck is drawn. Every look reads the same
 * brand kit (colours, fonts and logo from Brand) and changes only the layout's feel, so a look is a
 * function from the kit to theme tokens. A new look is one entry in DECK_LOOKS: its key is stored on
 * each deck and each version, so a sent version is always drawn in the look it was sent in.
 *
 * Keys are fixed forever once shipped (learning which looks do better counts by key). A key this
 * build doesn't know, or none (decks made before looks), draws as Clean. Pure, but server side
 * (theme.ts reads Brand): pages pass lookChoices() to their client components.
 */

export interface DeckLook {
  key: string;
  label: string;
  /** One line for the Look panel. */
  line: string;
  theme: (input: ThemeInput) => DeckTheme;
}

export const CLEAN_LOOK = "clean";

/** The looks a deck can use, in the order the Look panel lists them. Today one: Clean. */
export const DECK_LOOKS: readonly DeckLook[] = Object.freeze([
  Object.freeze({ key: CLEAN_LOOK, label: "Clean", line: "White slides in your accent colour, fonts and logo.", theme: deckThemeFor }),
]);

/** The look for a key, Clean for one this build doesn't know. */
export function lookOf(key: string | null | undefined, looks: readonly DeckLook[] = DECK_LOOKS): DeckLook {
  return looks.find((l) => l.key === key) ?? looks.find((l) => l.key === CLEAN_LOOK) ?? DECK_LOOKS[0]!;
}

/** Whether a key names a look a deck can be changed to. */
export function isLookKey(key: unknown, looks: readonly DeckLook[] = DECK_LOOKS): key is string {
  return typeof key === "string" && looks.some((l) => l.key === key);
}

/** The key a deck or version is drawn in: its own when known, else Clean. */
export function lookKeyOf(stored: string | null | undefined, looks: readonly DeckLook[] = DECK_LOOKS): string {
  return lookOf(stored, looks).key;
}

/** The brand's default look for new decks and fund copies: its setting when known, else Clean. */
export function defaultLookOf(tenant: { raiseDeckLook?: unknown } | null | undefined, looks: readonly DeckLook[] = DECK_LOOKS): string {
  const v = tenant?.raiseDeckLook;
  return isLookKey(v, looks) ? v : CLEAN_LOOK;
}

/** The theme a deck or version is drawn with. */
export function lookTheme(key: string | null | undefined, input: ThemeInput, looks: readonly DeckLook[] = DECK_LOOKS): DeckTheme {
  return lookOf(key, looks).theme(input);
}

/** The looks as the Look panel lists them. */
export function lookChoices(looks: readonly DeckLook[] = DECK_LOOKS): Array<{ key: string; label: string; line: string }> {
  return looks.map((l) => ({ key: l.key, label: l.label, line: l.line }));
}
