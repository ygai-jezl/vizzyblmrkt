import { isLoopsEnabled } from "@/lib/loops/flags";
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
