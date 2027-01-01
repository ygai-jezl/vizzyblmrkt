import { isNavIdeasEnabled } from "@/lib/nav/flags";

/**
 * Ideas (piece D): a launch is an idea being tested, with a hypothesis, a status (who set it and
 * when), an outcome and a hand-off to the product it became; ideas side by side; and People's
 * "in more than one launch". Off = launches behave exactly as before: no card, no badge, no
 * compare, and the idea route answers 404. Server only: pages and routes read it and pass the
 * answer down.
 */
export function isIdeasEnabled(): boolean {
  return process.env.LAUNCH_IDEAS_ENABLED === "true";
}

/**
 * The screens say Idea where they said Launch: nav v2 phase 3, NEXT_PUBLIC_NAV_IDEAS_ENABLED and
 * LAUNCH_IDEAS_ENABLED all on. Ideas on with the words off is a valid setting: the features work
 * and still say Launch. Worked out on the server (half of it is a server switch): the admin layout
 * passes the answer to the shell and to WordsProvider, and server pages call it themselves.
 */
export function isIdeaWordsEnabled(): boolean {
  return isNavIdeasEnabled() && isIdeasEnabled();
}

/**
 * An idea says what it is (Work task 87): five lines in the founder's own words, drafted from one
 * sentence, that everything our AI writes for the idea reads. Off: nobody is asked, nothing new is
 * stored, and lines already saved are read by nothing. Needs ideas.
 */
export function isIdeaOfferEnabled(): boolean {
  return process.env.IDEA_OFFER_ENABLED === "true" && isIdeasEnabled();
}

/**
 * An idea counts what happens after the waitlist (Work task 87): questions that ask a price or take
 * several answers, answers added up, steps that count real orders or bookings, and counts typed by
 * hand. Off: none of it shows and no new one can be made. A question of a kind already asked still
 * signs people up, as its page is live. Needs the idea's lines.
 */
export function isIdeaSignalsEnabled(): boolean {
  return process.env.IDEA_SIGNALS_ENABLED === "true" && isIdeaOfferEnabled();
}
