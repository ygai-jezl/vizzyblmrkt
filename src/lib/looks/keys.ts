/**
 * The look keys (SITES_LOOKS_ENABLED), with no imports, so the brand record's store
 * (src/lib/tenant/control.ts) can check a key without loading the look code. Keys are fixed
 * forever once shipped: the brand stores one, and decks store the four deck keys.
 */

export const PAGE_LOOK_KEYS = ["clean", "bold", "dark", "paper", "showcase", "friendly"] as const;
export type PageLookKey = (typeof PAGE_LOOK_KEYS)[number];

/** The looks decks draw too: picking one of these on Brand › Look also sets where new decks start. */
export const DECK_LOOK_KEYS: readonly PageLookKey[] = Object.freeze(["clean", "bold", "dark", "paper"]);

/** Whether a value is one of the six keys. */
export function isPageLookKey(key: unknown): key is PageLookKey {
  return typeof key === "string" && (PAGE_LOOK_KEYS as readonly string[]).includes(key);
}

/** Whether decks draw this look too. */
export function isDeckLookKey(key: unknown): boolean {
  return isPageLookKey(key) && DECK_LOOK_KEYS.includes(key);
}
