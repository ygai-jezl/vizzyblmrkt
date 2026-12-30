import { LOOP_RULES } from "@/lib/loops/registry";
import type { RefreshDueReason } from "@/lib/types/articleRefresh";

/**
 * The words of the Refresh clock's reasons a brand may move between due now and look soon
 * (REFRESH_REASON_LEARNING_ENABLED, Work task 53), quoted by the help pages too. Counts of the team's
 * own answers only. Plain words, no dashes (writingRules). Pure and client safe.
 */
export const REASON_NAMES: Record<RefreshDueReason, string> = {
  losing_clicks: "Losing clicks",
  old_figure: "Old figures",
  their_new_points: "A competitor's new points",
  newer_source: "A newer source",
};

export const REASON_WORDS = {
  heading: "What makes an article due",
  now: "due now",
  soon: "look soon",
  /** The offer beside a reason that is due now. */
  asks: (o: { hits: number; of: number }) => `${o.hits} of the last ${o.of} needed no change. Move to look soon?`,
  move: "Move to look soon",
  keep: "Keep due now",
  back: "Move back to due now",
  saving: "Saving…",
  moved: (r: RefreshDueReason) => `${REASON_NAMES[r]}: look soon, from the next daily look. An article with another strong reason, or past its clock, is still due.`,
  kept: (r: RefreshDueReason) => `${REASON_NAMES[r]}: still due now. YouGrow won't ask again until your team has answered ${LOOP_RULES.offerRest} more.`,
  movedBack: (r: RefreshDueReason) => `${REASON_NAMES[r]}: due now again, from the next daily look.`,
  /** What was offered, or where the reason was, changed while the page was open. */
  changed: "That changed since this page was opened. Refresh the page to see how it is now.",
  failed: "Couldn't save that. Try again.",
} as const;
