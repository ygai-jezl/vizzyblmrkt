import { UPDATE_ERRORS } from "./words";

/** The errors that mean the update changed elsewhere since the page read it. */
const CHANGED_ELSEWHERE = new Set(["stale_version", "comparisons_changed", "changed_since_viewed"]);

/**
 * What the update page does when the server refuses a save or a Send. An update changed elsewhere
 * keeps the person's edits on screen with a banner and a Reload button: it never reads the update
 * again by itself. Any other refusal is an error line. Pure and client safe.
 */
export function refusalOf(code: string | null | undefined): { banner: string | null; error: string | null; readAgain: false } {
  const c = code ?? "invalid_input";
  if (CHANGED_ELSEWHERE.has(c)) return { banner: UPDATE_ERRORS[c] ?? UPDATE_ERRORS.stale_version!, error: null, readAgain: false };
  return { banner: null, error: UPDATE_ERRORS[c] ?? UPDATE_ERRORS.invalid_input!, readAgain: false };
}
