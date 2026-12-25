import { isLoopsEnabled } from "@/lib/loops/flags";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { LOOP_SWITCHES } from "@/lib/loops/switches";

/**
 * What's new from pull requests (Work task 39). Server switches, read at runtime. Off unless "true"
 * (listed in the switch list, turned on per deployment).
 */

/**
 * Server switch: a product's What's new setting, the read of its merged pull requests, the draft
 * (sort, write, meaning check), the Weekly newsletter card and Vizzy's two tools. Off: the
 * setting is refused, nothing is read or drafted, and every screen is as before.
 */
export function isWhatsNewEnabled(): boolean {
  return process.env.NEWSLETTER_WHATS_NEW_ENABLED === "true";
}

/**
 * What's new learning (WHATS_NEW_LEARNING_ENABLED, Work task 55): learnings from how the team
 * changed the lines of approved drafts, which the next draft's lines follow. It needs What's new
 * itself and LOOPS_ENABLED, which counts what it makes. Off: lines are written as before.
 */
export function isWhatsNewLearningOn(): boolean {
  return isWhatsNewEnabled() && isLoopsEnabled() && LOOP_SWITCHES.WHATS_NEW_LEARNING_ENABLED();
}

/**
 * What's new picks learning (WHATS_NEW_PICKS_LEARNING_ENABLED, Work task 54): learnings from the pull
 * requests the team ticked in or out of approved drafts, which the next draft's sorting follows. It
 * needs What's new itself, LOOPS_ENABLED and PICKS_KEPT_ENABLED, which keeps the default beside each
 * tick. Off: pull requests are sorted and picked as before.
 */
export function isWhatsNewPicksLearningOn(): boolean {
  return isWhatsNewEnabled() && isLoopsEnabled() && isPicksKeptEnabled() && LOOP_SWITCHES.WHATS_NEW_PICKS_LEARNING_ENABLED();
}
