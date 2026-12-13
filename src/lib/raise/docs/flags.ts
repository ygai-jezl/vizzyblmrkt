/**
 * Switches for the Raise kit (Content › Raise kit): decks for investors and packs for lenders.
 * Each is off unless "true": listed "false" in apphosting.yaml and turned on per deployment.
 * Server switches only: pages pass what is on to their client components. Off, nothing reads or
 * writes a deck, no route answers but 503, no page but 404, and search feeds no decks.
 */

/** The store, Content › Raise kit, the studio, Present, Save as PDF, the admin API, the search feeder and the help page. */
export function isRaiseKitEnabled(): boolean {
  return process.env.RAISE_KIT_ENABLED === "true";
}

/** Vizzy drafting and revising decks from chat, and reading them (needs RAISE_KIT_ENABLED). */
export function isVizzyRaiseEnabled(): boolean {
  return isRaiseKitEnabled() && process.env.VIZZY_RAISE_ENABLED === "true";
}

/**
 * Real numbers in decks (needs RAISE_KIT_ENABLED): every number in the measure registry, what
 * investors and lenders look for (evidence.ts) as the model's menu and as Needs, the fix pass on
 * words that claim more than their number, and typed numbers that say what they are and when.
 * Off, decks fill and parse as S1 did.
 */
export function isRaiseNumbersEnabled(): boolean {
  return isRaiseKitEnabled() && process.env.RAISE_NUMBERS_ENABLED === "true";
}

/**
 * More currencies on decks and investor updates (needs RAISE_KIT_ENABLED): Canadian, Australian,
 * New Zealand and Singapore dollars and Indian rupees beside pounds, dollars and euros, each shown
 * with its own sign. Off, only those three are offered and newly chosen; a deck or update already
 * holding another keeps it and still shows it.
 */
export function isRaiseMoreCurrenciesEnabled(): boolean {
  return isRaiseKitEnabled() && process.env.RAISE_MORE_CURRENCIES_ENABLED === "true";
}
