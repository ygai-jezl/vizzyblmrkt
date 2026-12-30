/**
 * The switches of the learning loops (src/lib/loops/registry.ts): one per loop that learns for a
 * brand. A `learns(...)` or `counted(...)` line names one of these keys, so its switch can only be one
 * listed here.
 *
 * Each entry is one exact `=== "true"` read of its own variable, written out in full in this file
 * so the switch scan (scripts/config/feature-switches.mjs) finds it, and the variable is listed
 * in the switch list, src/lib/switches/switches.json (the add-a-switch skill).
 * It is a new variable, never one of the switches from before the loops
 * (testing/switchesBeforeLoops.ts), and no other file reads it, so each loop turns on and off on
 * its own. src/lib/loops/registry.test.ts checks each of these.
 *
 * A feature reads its loop's switch through its own flags file, which adds the switches the loop
 * needs (isImageStyleVersionsOn in src/lib/content/imageStyle/flags.ts). Pure and client safe.
 */
export const LOOP_SWITCHES = {
  /** Image style versions (learning loops step 4): looks learned from votes kept as versions in the brand's region. */
  IMAGE_STYLE_VERSIONS_ENABLED: () => process.env.IMAGE_STYLE_VERSIONS_ENABLED === "true",
  /** Intro learning (Work task 32, piece 2): rules learned from how a team changes Vizzy's intro drafts, per channel, kept as versions. */
  RAISE_INTRO_LEARNING_ENABLED: () => process.env.RAISE_INTRO_LEARNING_ENABLED === "true",
  /** Article learning (Work task 55): learnings from how a team changes the articles YouGrow drafts before approving them, kept as versions. */
  BLOG_EDITS_LEARNING_ENABLED: () => process.env.BLOG_EDITS_LEARNING_ENABLED === "true",
  /** What's new learning (Work task 55): learnings from how a team changes the What's new lines YouGrow drafts before approving them, kept as versions. */
  WHATS_NEW_LEARNING_ENABLED: () => process.env.WHATS_NEW_LEARNING_ENABLED === "true",
  /** What's new picks learning (Work task 54): learnings from the pull requests a team ticks in or out of a What's new draft before approving it, kept as versions. */
  WHATS_NEW_PICKS_LEARNING_ENABLED: () => process.env.WHATS_NEW_PICKS_LEARNING_ENABLED === "true",
  /** Angle learning (Work task 54): learnings from the angles a team turns down or changes in Create, kept as versions. */
  ANGLE_LEARNING_ENABLED: () => process.env.ANGLE_LEARNING_ENABLED === "true",
  /** Work draft learning (Work task 55): learnings from how a team changes the tasks Vizzy suggests and the Log notes it drafts before adding or saving them, kept as versions. */
  WORK_DRAFT_LEARNING_ENABLED: () => process.env.WORK_DRAFT_LEARNING_ENABLED === "true",
  /** Decision learning (Work task 54): learnings from the decisions Vizzy drafts where a team overrules its pick, kept as versions. */
  WORK_DECISION_LEARNING_ENABLED: () => process.env.WORK_DECISION_LEARNING_ENABLED === "true",
  /** Kind of win learning (Work task 54): the kind of win a team keeps setting for tasks like this one is suggested, counted from its own choices. */
  WORK_KIND_LEARNING_ENABLED: () => process.env.WORK_KIND_LEARNING_ENABLED === "true",
  /** Image style learning (Work task 54): the style a team keeps picking for a channel is offered as that channel's own, counted from its own choices. */
  IMAGE_PICKS_LEARNING_ENABLED: () => process.env.IMAGE_PICKS_LEARNING_ENABLED === "true",
  /** Notes taken out (Work task 54): a note a team took out of 2 articles rests until someone uses it again, counted from its own choices. */
  NOTES_REMOVED_REST_ENABLED: () => process.env.NOTES_REMOVED_REST_ENABLED === "true",
  /** AI lines turned down (Work task 54): Review asks about a journey email whose AI lines a team keeps swapping or skipping, counted from its own answers. */
  LIFECYCLE_PICKS_LEARNING_ENABLED: () => process.env.LIFECYCLE_PICKS_LEARNING_ENABLED === "true",
  /** Suggestion cut offs (Work task 53): how big a number a suggestion from Search Console needs is offered from what a team used and dismissed, and an admin accepts it. */
  SIGNAL_CUTOFF_LEARNING_ENABLED: () => process.env.SIGNAL_CUTOFF_LEARNING_ENABLED === "true",
  /** Refresh reasons (Work task 53): a reason that makes a live article due now is offered as look soon, from how often a team found nothing to change, and an admin accepts it. */
  REFRESH_REASON_LEARNING_ENABLED: () => process.env.REFRESH_REASON_LEARNING_ENABLED === "true",
  /** Quiet after (Work task 53): the days before someone on an investor board is quiet, a brand's own, with a longer one offered from how many quiet follow-ups a team dismissed, and an admin accepts it. */
  INVESTOR_QUIET_LEARNING_ENABLED: () => process.env.INVESTOR_QUIET_LEARNING_ENABLED === "true",
} as const satisfies Record<string, () => boolean>;

export type LoopSwitch = keyof typeof LOOP_SWITCHES;
