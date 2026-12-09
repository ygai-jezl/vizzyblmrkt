import { isRaiseDeckLooksEnabled } from "@/lib/raise/said/flags";
import { boldThemeFor, darkThemeFor, deckThemeFor, paperThemeFor, type DeckTheme, type ThemeInput } from "./theme";
import { slideTheme } from "./slideTheme";
import { LOOK_KEY } from "./types";
import { LOOK_WORDS } from "./words";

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
 *
 * Every shipped look always draws (lookOf, lookKeyOf, lookTheme), so a version sent in Bold stays
 * Bold whatever the switches say. What a deck can change to, the brand's default and Vizzy's list
 * are the offered looks: all four with RAISE_DECK_LOOKS_ENABLED, else Clean only.
 */

export interface DeckLook {
  key: string;
  label: string;
  /** One line for the Look panel. */
  line: string;
  theme: (input: ThemeInput) => DeckTheme;
}

export const CLEAN_LOOK = "clean";

/** Every look this build draws, in the order the Look panel lists them. Clean first, as it always was. */
export const DECK_LOOKS: readonly DeckLook[] = Object.freeze([
  Object.freeze({ key: CLEAN_LOOK, ...LOOK_WORDS.clean, theme: deckThemeFor }),
  Object.freeze({ key: "bold", ...LOOK_WORDS.bold, theme: boldThemeFor }),
  Object.freeze({ key: "dark", ...LOOK_WORDS.dark, theme: darkThemeFor }),
  Object.freeze({ key: "paper", ...LOOK_WORDS.paper, theme: paperThemeFor }),
]);

/** The looks a deck can change to, the brand's default can be and Vizzy is offered: all with RAISE_DECK_LOOKS_ENABLED, else Clean. */
export function offeredLooks(): readonly DeckLook[] {
  return isRaiseDeckLooksEnabled() ? DECK_LOOKS : DECK_LOOKS.filter((l) => l.key === CLEAN_LOOK);
}

/** The look for a key, Clean for one this build doesn't know. */
export function lookOf(key: string | null | undefined, looks: readonly DeckLook[] = DECK_LOOKS): DeckLook {
  return looks.find((l) => l.key === key) ?? looks.find((l) => l.key === CLEAN_LOOK) ?? DECK_LOOKS[0]!;
}

/** Whether a key names a look a deck can be changed to (an offered one). */
export function isLookKey(key: unknown, looks: readonly DeckLook[] = offeredLooks()): key is string {
  return typeof key === "string" && looks.some((l) => l.key === key);
}

/** The key a deck or version is drawn in: its own when known, else Clean. */
export function lookKeyOf(stored: string | null | undefined, looks: readonly DeckLook[] = DECK_LOOKS): string {
  return lookOf(stored, looks).key;
}

/** The brand's default look for new decks and fund copies: its setting when offered, else Clean. */
export function defaultLookOf(tenant: { raiseDeckLook?: unknown } | null | undefined, looks: readonly DeckLook[] = offeredLooks()): string {
  const v = tenant?.raiseDeckLook;
  return isLookKey(v, looks) ? v : CLEAN_LOOK;
}

/** The theme a deck or version is drawn with. */
export function lookTheme(key: string | null | undefined, input: ThemeInput, looks: readonly DeckLook[] = DECK_LOOKS): DeckTheme {
  return lookOf(key, looks).theme(input);
}

/** The offered looks as the Look panel lists them. */
export function lookChoices(looks: readonly DeckLook[] = offeredLooks()): Array<{ key: string; label: string; line: string }> {
  return looks.map((l) => ({ key: l.key, label: l.label, line: l.line }));
}

/** A look's small cover for the Look panel, from the brand kit: its cover slide's own tokens. */
export interface LookPreview {
  ground: string;
  ink: string;
  mark: string;
  headingFont: string;
  headingWeight: number;
  upper: boolean;
  rule: { width: number; height: number; radius: number };
}

export interface LookChoice {
  key: string;
  label: string;
  line: string;
  /** Whether a deck can change to it now. A look the switch hides is listed only when it is the deck's own, never offered. */
  offered: boolean;
  /** With RAISE_DECK_LOOKS_ENABLED: how its cover draws in this brand's colours and fonts. */
  preview?: LookPreview;
  /** With RAISE_LOOK_RESULTS_ENABLED, on opening the deck: where the people sent this look are now, in words. */
  result?: string;
}

/**
 * The Look panel's choices: the offered looks, and the deck's own when the switch hides it (so the
 * panel still shows what it is in). With more looks on, each comes with its cover's preview.
 */
export function lookPanelChoices(current: string, input: ThemeInput): LookChoice[] {
  const offered = offeredLooks();
  const list = offered.some((l) => l.key === current) ? offered : [...offered, lookOf(current)];
  const withPreview = isRaiseDeckLooksEnabled();
  return list.map((l) => {
    const choice: LookChoice = { key: l.key, label: l.label, line: l.line, offered: offered.includes(l) };
    if (!withPreview) return choice;
    const t = slideTheme(l.theme(input), "cover");
    return { ...choice, preview: { ground: t.ground, ink: t.ink, mark: t.mark, headingFont: t.headingFont, headingWeight: t.headingWeight, upper: t.headlineUpper, rule: t.rule } };
  });
}
