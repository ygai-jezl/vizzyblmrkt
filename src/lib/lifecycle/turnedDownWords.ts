import { LOOP_RULES } from "@/lib/loops/registry";

/**
 * The words of Review's card about a journey email whose AI lines a team keeps turning down
 * (LIFECYCLE_PICKS_LEARNING_ENABLED, Work task 54), quoted by the help pages too. Plain words, no
 * dashes (writingRules). Pure and client safe.
 */
export const TURNED_DOWN_WORDS = {
  section: "AI lines your team turns down",
  sectionLine: `Journey emails whose AI lines your team mostly swaps for the standard version or skips. Open the email to turn its AI line off, or press Not now and the card stays away for ${LOOP_RULES.quietDays} days. Nothing changes until an admin publishes the journey.`,
  title: (email: string, journey: string) => `“${email}” in ${journey}`,
  /** Only the ones a person decided count: a line sent as the standard version by itself was nobody's answer. */
  why: (c: { down: number; of: number }) => `Of the last ${c.of} AI lines your team decided for this email, ${c.down} were swapped for the standard version or skipped.`,
  open: "Open the email",
  notNow: "Not now",
  /** Not now couldn't be saved. */
  notNowFailed: "Couldn't save that. Try again.",
} as const;
