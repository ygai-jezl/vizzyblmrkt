import { publisherErrorText } from "./words";

/**
 * The words Suggested publishers shows (PUBLISHER_SUGGEST_ENABLED), in one place so the help page can
 * quote them word for word. Pure and client safe.
 */

/** The section's heading on the Publishers tab. */
export const SUGGESTED_HEADING = "Suggested";

/** No suggestions yet: where they come from. */
export const NO_SUGGESTIONS = "No suggestions yet. They come from the pages AI answers cite, Google's top 10 for your questions, and sites you marked Not a competitor.";

/** The button on a site the brand marked Not a competitor. */
export const WATCH_AS_PUBLISHER = "Watch as a publisher";

const n = (v: number) => v.toLocaleString("en-US");

/** "AI answers cite it 9 times for your monitored prompts". */
export const aiAnswersText = (citations: number): string => `AI answers cite it ${n(citations)} ${citations === 1 ? "time" : "times"} for your monitored prompts`;

/** "In Google's top 10 for 7 of your questions". */
export const googleTopText = (questions: number): string => `In Google's top 10 for ${n(questions)} of your questions`;

/** "Cited in Google's AI Overview for 3 of your questions". */
export const googleOverviewText = (questions: number): string => `Cited in Google's AI Overview for ${n(questions)} of your questions`;

/** A site the brand marked Not a competitor. */
export const NOT_COMPETITOR_TEXT = "You marked it Not a competitor";

/** What the suggestions API answers, in words; anything else falls back to the Publishers messages. */
export const SUGGEST_ERRORS: Record<string, string> = {
  publisher_suggest_disabled: "Suggested publishers isn't switched on in this environment.",
  site_invalid: "That doesn't look like a site's address.",
};

/** A suggestions API error as words; Watch's errors are the Publishers API's own (too_many says the plan's number). */
export function suggestErrorText(data: unknown): string {
  const error = ((data ?? {}) as { error?: string }).error;
  return (error && SUGGEST_ERRORS[error]) || publisherErrorText(data);
}
