/**
 * Switches for the Raise kit (Content › Raise kit): decks for investors and packs for lenders.
 * Each is off unless "true": listed "false" in apphosting.yaml and turned on per deployment.
 * Server switches only: pages pass what is on to their client components. Off, nothing reads or
 * writes a deck, no route answers but 503, no page but 404, and search feeds no decks.
 */

import { isGoogleDriveConnectorEnabled } from "@/lib/connectors/flags";
import { isContentLanguageEnabled } from "@/lib/i18n/flags";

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

/**
 * Save to Google Slides (needs RAISE_KIT_ENABLED and CONNECTOR_GOOGLE_DRIVE_ENABLED): an admin who
 * signed in to a Google Drive connection saves a deck version as a new Slides file in their Drive,
 * and the deck lists its copies. YouGrow never changes or deletes a file it made. Off, no button,
 * the save route answers 503, the chart picture route 404, and copies already listed still show.
 */
export function isRaiseSlidesExportEnabled(): boolean {
  return (
    isRaiseKitEnabled() && isGoogleDriveConnectorEnabled() && process.env.RAISE_SLIDES_EXPORT_ENABLED === "true"
  );
}

/**
 * Decks in the brand's language (needs RAISE_KIT_ENABLED and CONTENT_LANGUAGE_ENABLED): New deck
 * offers the brand's languages and English, starting on its default, and the deck keeps the one
 * picked. It is written, its numbers and dates are shown, and its checks run in that language
 * (language.ts). Off, a language sent with a request is ignored, every new deck is English, and
 * every prompt is byte for byte as before; a deck saved in another language still draws in it.
 */
/**
 * What Vizzy's chat envelope says about decks in the brand's language (`raiseDeckLanguages`): "1"
 * while on; "" while Vizzy's deck tools are on and this isn't, so a chat that had it loses it;
 * nothing while those tools are off.
 */
export function deckLanguagesForVizzy(): string | undefined {
  if (!isVizzyRaiseEnabled()) return undefined;
  return isRaiseDeckLanguagesEnabled() ? "1" : "";
}

export function isRaiseDeckLanguagesEnabled(): boolean {
  return isRaiseKitEnabled() && isContentLanguageEnabled() && process.env.RAISE_DECK_LANGUAGES_ENABLED === "true";
}

/**
 * Pitch scripts (needs RAISE_KIT_ENABLED): a 1 minute and a 3 minute script on a deck's Talk track
 * tab, written by one model call from one version of the deck, with its numbers as the deck's own;
 * Rehearse, Copy and Write again (scripts.ts). Off, no card, the script route answers 404, Vizzy's
 * script change answers that it isn't switched on, and scripts already kept stay on the deck unshown.
 */
export function isRaiseScriptsEnabled(): boolean {
  return isRaiseKitEnabled() && process.env.RAISE_SCRIPTS_ENABLED === "true";
}

/**
 * What Vizzy's chat envelope says about pitch scripts (`raiseScripts`): "1" while on; "" while
 * Vizzy's deck tools are on and this isn't, so a chat that had it loses it; nothing while those are off.
 */
export function scriptsForVizzy(): string | undefined {
  if (!isVizzyRaiseEnabled()) return undefined;
  return isRaiseScriptsEnabled() ? "1" : "";
}
