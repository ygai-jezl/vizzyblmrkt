/**
 * Gaps Vizzy leaves in a draft for the founder to fill ("[Add: whether you have a pilot in Japan]"),
 * where the brand's decks and FAQ answers don't say. Pure and client safe.
 *
 * A gap opens with [, ( or their full width forms, then "add" as a word: "[Add: x]", "[Add x]",
 * "(Add: x)", "［Add： x］", any case or spacing. An answer with one never reaches an
 * investor's page or the FAQ, an FAQ answer with one is never one Ask the room may quote, and a gap's
 * words are never read as a claim (a figure inside it is the founder's to fill, not Vizzy's).
 */

const OPEN = "[\\[\\uff3b(\\uff08]";
const CLOSE = "[\\]\\uff3d)\\uff09]";
const GAP = new RegExp(`${OPEN}\\s*add\\b`, "giu");
// A gap with no close is taken out only to the end of its line: "[Add context" never hides the lines after it.
const SPAN = new RegExp(`${OPEN}\\s*add\\b[^\\]\\uff3d)\\uff09\\n]*${CLOSE}?`, "giu");

/** How many gaps a draft or an answer still has. */
export function gapsIn(text: string): number {
  return (text.match(GAP) ?? []).length;
}

/** The text with each gap taken out whole (an unclosed one to the end of its line), for a check that reads claims. */
export function withoutGaps(text: string): string {
  return text.replace(SPAN, "");
}
