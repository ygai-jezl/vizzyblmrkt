/**
 * What a post, teaser, promo or any other piece was written without, by the code kept on its warnings (postGaps.ts).
 * What happened comes before the first ":", which is all the small canvas card has room for.
 * Client-safe.
 */
export const POST_GAP_WORDS = {
  post_link_left_out: "The link was left out: the hub had no web address when this was written. Set Article address on the hub, then press Regenerate here, or add the link yourself.",
  post_detail_left_out: "A sentence was left out: it needed a detail this workflow doesn't have, such as how many people subscribe. Add it yourself if you want it.",
  // Posts written before post_link_left_out carry this for a hub with no address too: it has to be true of both.
  promo_missing_link: "This has no link to the hub: set Article address on the hub if it has none, then press Regenerate here, or add the link yourself.",
  ideas_unread: "Your ideas couldn't be read just now: this was written without what they are, what they cost and which claims have no proof yet. Press Regenerate to try again, or check those yourself.",
} as const;

export type PostGap = keyof typeof POST_GAP_WORDS;

const isPostGap = (code: string): code is PostGap => Object.prototype.hasOwnProperty.call(POST_GAP_WORDS, code);

/** A warning's words when it is one of these, else null. */
export const postGapWords = (code: string): string | null => (isPostGap(code) ? POST_GAP_WORDS[code] : null);
