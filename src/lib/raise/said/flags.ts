import { isRaiseKitEnabled, isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { isRaisePipelineEnabled } from "@/lib/raise/pipeline/flags";
import { isLoopsEnabled } from "@/lib/loops/flags";
import { LOOP_SWITCHES } from "@/lib/loops/switches";

/**
 * What investors said (RAISE_REASONS_ENABLED, S2c): a deck for each fund made from the brand's main
 * deck in its default look, an intro the admin sends from their own mailbox or LinkedIn, I sent it
 * (Stage, Last touch and Deck sent), the FAQ, looks a deck can change, and the Review card when
 * three funds pass for one reason on one deck version. Needs the Raise kit (decks) and the board
 * (Stage and Pass reason). Server only: pages pass what is on to their client components.
 *
 * Off, nothing new is written: no look is stored on a deck, every deck draws in Clean as before, the
 * routes answer 404 (Vizzy's 503 `unavailable`), and the panel, the FAQ card and the Review section
 * are gone. Stored looks, fund copies, Deck sent values and the FAQ stay as they were.
 */
export function isRaiseReasonsEnabled(): boolean {
  return isRaiseKitEnabled() && isRaisePipelineEnabled() && process.env.RAISE_REASONS_ENABLED === "true";
}

/** Vizzy's tools for it: a fund's deck, a look, the FAQ and what they said (needs VIZZY_RAISE_ENABLED too). */
export function isVizzyRaiseReasonsEnabled(): boolean {
  return isRaiseReasonsEnabled() && isVizzyRaiseEnabled();
}

/**
 * Three more deck looks, Bold, Dark and Paper, beside Clean (RAISE_DECK_LOOKS_ENABLED, S2e; needs
 * RAISE_REASONS_ENABLED). Off, only Clean is offered, on the Look panel, as the brand's default and to
 * Vizzy; a deck or version already in another look still draws in it, as a sent version must.
 */
export function isRaiseDeckLooksEnabled(): boolean {
  return isRaiseReasonsEnabled() && process.env.RAISE_DECK_LOOKS_ENABLED === "true";
}

/**
 * Which looks land (RAISE_LOOK_RESULTS_ENABLED, S2e PR 2; needs RAISE_DECK_LOOKS_ENABLED): per look,
 * where the people sent it are now, counted from Deck sent and the board when asked, on the Raise kit
 * page, the Look panel and for Vizzy. Off, no counts anywhere; nothing is stored either way.
 */
export function isRaiseLookResultsEnabled(): boolean {
  return isRaiseDeckLooksEnabled() && process.env.RAISE_LOOK_RESULTS_ENABLED === "true";
}

/**
 * Keeping intros (RAISE_INTRO_KEEP_ENABLED; needs RAISE_REASONS_ENABLED): the intro an admin drafts
 * on a person's Intro is saved on their record as they type, so a reload brings it back, and I sent
 * it keeps the words sent beside Vizzy's own draft (src/lib/raise/said/kept.ts). They show under
 * Intro, on the person's timeline and in Vizzy's read of the person. Off, nothing is kept, the draft
 * lives only in the open tab as before, and intros already kept are not shown.
 */
export function isRaiseIntroKeepEnabled(): boolean {
  return isRaiseReasonsEnabled() && process.env.RAISE_INTRO_KEEP_ENABLED === "true";
}

/**
 * Intros written before the numbers changed (RAISE_STALE_INTROS_ENABLED; needs
 * RAISE_INTRO_KEEP_ENABLED): a new draft keeps the deck's numbers it was given
 * (src/lib/raise/said/oldNumbers.ts), and one that still says an old figure after its deck moved on is
 * named on the Intro panel, on the investor board for admins and in an admin's chat with Vizzy. Off,
 * no numbers are kept and nothing is said; a draft kept with its numbers stays as it is.
 */
export function isStaleIntrosEnabled(): boolean {
  return isRaiseIntroKeepEnabled() && process.env.RAISE_STALE_INTROS_ENABLED === "true";
}

/**
 * Messages to a person (RAISE_MESSAGE_HISTORY_ENABLED; needs RAISE_INTRO_KEEP_ENABLED): every I sent
 * it keeps one message in their own store (`person_messages`, src/lib/raise/said/messages.ts), with or
 * without words: the channel, the deck that went, the words sent and the words Vizzy offered beside
 * them. When their record showed nothing sent before the first one kept, the oldest is their first
 * message and the rest are follow-ups. A Vizzy intro keeps its loop stamp on the draft, and I sent it
 * counts it kept or edited. Intros kept on the contact before stay there and are read beside the
 * store. Off, only intros with words are kept, the newest 10 on the contact, as before; messages
 * already kept stay in the store and are not shown.
 */
export function isRaiseMessageHistoryEnabled(): boolean {
  return isRaiseIntroKeepEnabled() && process.env.RAISE_MESSAGE_HISTORY_ENABLED === "true";
}

/**
 * Follow-ups drafted for you (RAISE_FOLLOWUP_DRAFTS_ENABLED; needs RAISE_MESSAGE_HISTORY_ENABLED):
 * once a message to someone is kept, the Intro panel drafts a follow-up instead of another first
 * intro, from what went before, what changed on the deck since and any news the admin types
 * (src/lib/raise/said/followUp.ts), and a quiet reminder in Review opens on that panel. The admin
 * presses for each one, and YouGrow never sends it. Off, the panel drafts first intros only, the
 * route answers 404 for a follow-up, and one already kept stays on the panel as it is.
 */
export function isFollowUpDraftsEnabled(): boolean {
  return isRaiseMessageHistoryEnabled() && process.env.RAISE_FOLLOWUP_DRAFTS_ENABLED === "true";
}

/**
 * Intro learning (RAISE_INTRO_LEARNING_ENABLED, Work task 32 piece 2; needs
 * RAISE_MESSAGE_HISTORY_ENABLED and LOOPS_ENABLED): rules learned per channel from how the team
 * changed Vizzy's intro drafts before I sent it (src/lib/loops/learners/edits.ts), kept as versions
 * with Undo, Edit, Forget and Pause, and followed by the next intro on that channel. Off, no rules
 * are learned or followed and nothing shows; intros are still metered under raise_intro, stamped
 * and counted per channel (intro.email, intro.linkedin), and drafted on raise.intro_draft v2 with
 * its rules slot empty.
 */
export function isIntroLearningOn(): boolean {
  return isRaiseMessageHistoryEnabled() && isLoopsEnabled() && LOOP_SWITCHES.RAISE_INTRO_LEARNING_ENABLED();
}
