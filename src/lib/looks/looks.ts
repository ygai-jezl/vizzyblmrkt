import {
  boldThemeFor,
  darkThemeFor,
  deckThemeFor,
  mixHex,
  paperThemeFor,
  readableOnLight,
  type DeckTheme,
  type ThemeInput,
} from "@/lib/raise/docs/theme";
import { PAGE_LOOK_WORDS } from "./words";

/**
 * The brand's look (SITES_LOOKS_ENABLED, website builder 3 of 11): six ways to draw the brand's own
 * colour, fonts and logo, for pages and decks alike. Clean, Bold, Dark and Paper are the deck looks
 * (src/lib/raise/docs/looks.ts) called as they are, so a look is the same thing on a page and in a
 * deck and a deck in Clean draws exactly as before. Showcase and Friendly are pages only for now.
 *
 * A look is a function from the brand kit to theme tokens, never stored CSS. Keys are fixed forever
 * once shipped: they are stored on the brand (`look.key`) and decks store the four deck keys.
 * Page tokens, with every text colour checked at 4.5 to 1, are worked out in tokens.ts.
 */

export const PAGE_LOOK_KEYS = ["clean", "bold", "dark", "paper", "showcase", "friendly"] as const;
export type PageLookKey = (typeof PAGE_LOOK_KEYS)[number];

/** The looks decks draw too: picking one of these on Brand › Look also sets where new decks start. */
export const DECK_LOOK_KEYS: readonly PageLookKey[] = Object.freeze(["clean", "bold", "dark", "paper"]);

/** Corners: fields and cards, and the button (999 is a pill). */
export interface LookShape {
  radius: number;
  buttonRadius: number;
}

export interface PageLook {
  key: PageLookKey;
  label: string;
  line: string;
  /** Whether decks draw it too. */
  deck: boolean;
  shape: LookShape;
  theme: (input: ThemeInput) => DeckTheme;
}

/**
 * Showcase: white, with quiet panels tinted from the brand colour and firmer corners, so pictures
 * lead. Starts from Clean: the same colour, fonts and logo.
 */
export function showcaseThemeFor(input: ThemeInput): DeckTheme {
  const clean = deckThemeFor(input);
  return {
    ...clean,
    surface: mixHex(clean.accent, "#FFFFFF", 0.92),
    hairline: mixHex(clean.accent, "#FFFFFF", 0.8),
  };
}

/**
 * Friendly: a soft ground tinted from the brand colour, rounded corners and lighter headings.
 * Starts from Clean: the same colour, fonts and logo. The accent for lines is moved until it reads
 * 3 to 1 on the tinted ground, as Paper does on its own.
 */
export function friendlyThemeFor(input: ThemeInput): DeckTheme {
  const clean = deckThemeFor(input);
  const ground = mixHex(clean.accent, "#FFFFFF", 0.95);
  const surface = mixHex(clean.accent, "#FFFFFF", 0.88);
  const accentText = readableOnLight(clean.accent, ground, surface);
  return {
    ...clean,
    ground,
    surface,
    accentText,
    chart: [accentText, clean.muted, "#A3A3A3"],
    headingWeight: 600,
    mark: accentText,
    hairline: mixHex(clean.accent, "#FFFFFF", 0.72),
  };
}

const look = (key: PageLookKey, deck: boolean, shape: LookShape, theme: (input: ThemeInput) => DeckTheme): PageLook =>
  Object.freeze({ key, ...PAGE_LOOK_WORDS[key], deck, shape: Object.freeze(shape), theme });

/** Every look, in the order Brand › Look lists them. Clean first, as decks list it. */
export const PAGE_LOOKS: readonly PageLook[] = Object.freeze([
  look("clean", true, { radius: 8, buttonRadius: 8 }, deckThemeFor),
  look("bold", true, { radius: 4, buttonRadius: 4 }, boldThemeFor),
  look("dark", true, { radius: 8, buttonRadius: 8 }, darkThemeFor),
  look("paper", true, { radius: 2, buttonRadius: 2 }, paperThemeFor),
  look("showcase", false, { radius: 6, buttonRadius: 6 }, showcaseThemeFor),
  look("friendly", false, { radius: 16, buttonRadius: 999 }, friendlyThemeFor),
]);

/** Whether a value is one of the six keys. */
export function isPageLookKey(key: unknown): key is PageLookKey {
  return typeof key === "string" && (PAGE_LOOK_KEYS as readonly string[]).includes(key);
}

/** Whether decks draw this look too. */
export function isDeckLookKey(key: unknown): boolean {
  return isPageLookKey(key) && DECK_LOOK_KEYS.includes(key);
}

/** The look for a key, or null for none or one this build doesn't know. */
export function pageLookOf(key: unknown): PageLook | null {
  return isPageLookKey(key) ? (PAGE_LOOKS.find((l) => l.key === key) ?? null) : null;
}

/** The brand's look, from its record: the key when it is one this build knows, else null. */
export function brandLookKey(tenant: { look?: { key?: unknown } | null } | null | undefined): PageLookKey | null {
  const key = tenant?.look?.key;
  return isPageLookKey(key) ? key : null;
}
