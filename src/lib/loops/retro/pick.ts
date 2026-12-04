import { RETRO_CARD_ORDER, RETRO_CARD_SIGNALS, RETRO_FAMILIES, type RetroCardSignal, type RetroFamily } from "./types";

/**
 * How the weekly retro picks its cards (rule decision `retro_pick` in src/lib/loops/registry.ts,
 * learning loops step 6). Rules pick, never a model:
 * - families in order: a person's Work, then Vizzy (6b), then learning, then the repo, then the
 *   registry; within a family, the card signals in RETRO_CARD_ORDER;
 * - at most 1 card per family a week, LOOP_RULES.retroSuggestions a week, and LOOP_RULES.openCards
 *   open at once;
 * - a signal open in Review, or added and not yet checked, is listed, not suggested; Not now brings
 *   it back after 30 days, and any other reason keeps it away while the signal is the same;
 * - a kind whose cards were dismissed or expired more than half the time over 4 weeks rests 4 weeks
 *   (LOOP_RULES.noticeOnly), waking early once its number reaches LOOP_RULES.restWakeFactor times
 *   its number when the rest began, or its firing line if that is larger.
 *
 * Pure.
 */

/** Where a family comes in the pick: Work first. */
export function familyRank(family: RetroFamily): number {
  return RETRO_FAMILIES.indexOf(family);
}

/** Card signals in the order they are picked: by family, then by their order within it. */
export function compareCardSignals(a: RetroCardSignal, b: RetroCardSignal): number {
  return familyRank(RETRO_CARD_SIGNALS[a].family) - familyRank(RETRO_CARD_SIGNALS[b].family) || RETRO_CARD_ORDER.indexOf(a) - RETRO_CARD_ORDER.indexOf(b);
}
