import { isAiDraftsKeptEnabled } from "@/lib/aiDrafts/flags";
import { isLoopsEnabled } from "@/lib/loops/flags";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { LOOP_SWITCHES } from "@/lib/loops/switches";

/**
 * Flags for the Create pillar's intake wizard. Server-side, read at runtime: pages pass
 * what they decide to the browser as props.
 */

/**
 * "Suggest an angle": a new workflow's Spark (its angle / thesis) suggested from what the
 * brand has already said (the brand map and its knowledge). Off: the Spark field is exactly
 * as before.
 */
export function isSuggestAngleEnabled(): boolean {
  return process.env.CREATE_SUGGEST_ANGLE_ENABLED === "true";
}

/**
 * Keep Vizzy's draft of a LinkedIn or X post (`aiDraft` on the node) when a person edits it,
 * and carry it to the scheduled post, so Distribute can show what changed before posting.
 * Off: the node keeps only its current text, exactly as before.
 */
export function isAiDraftKeptEnabled(): boolean {
  return process.env.CONTENT_AI_DRAFT_KEPT_ENABLED === "true";
}

/**
 * Keep the AI original of every piece a writer makes (the article, its teaser, promo and posts),
 * with the prompt, model and sources that made it, and how a person changed it before approving
 * it (ai_originals). Off: nothing is kept and nothing changes.
 */
export function isAiOriginalsEnabled(): boolean {
  return process.env.CONTENT_AI_ORIGINALS_ENABLED === "true";
}

/**
 * Article learning (BLOG_EDITS_LEARNING_ENABLED, Work task 55): learnings from how the team changed
 * approved articles, which the next article follows. It reads the AI originals' pairs and counts
 * what it makes, so it needs CONTENT_AI_ORIGINALS_ENABLED and LOOPS_ENABLED too. Off: articles are
 * written as before.
 */
export function isArticleLearningOn(): boolean {
  return isAiOriginalsEnabled() && isLoopsEnabled() && LOOP_SWITCHES.BLOG_EDITS_LEARNING_ENABLED();
}

/**
 * Angle learning (ANGLE_LEARNING_ENABLED, Work task 54): learnings from the angles the team turned
 * down or changed, which the next suggestion follows. It needs Suggest an angle itself, LOOPS_ENABLED,
 * AI_DRAFTS_KEPT_ENABLED, which keeps each angle beside what became of it, and PICKS_KEPT_ENABLED,
 * which keeps the angles turned down before the one used. Off: angles are suggested as before.
 */
export function isAngleLearningOn(): boolean {
  return isSuggestAngleEnabled() && isLoopsEnabled() && isAiDraftsKeptEnabled() && isPicksKeptEnabled() && LOOP_SWITCHES.ANGLE_LEARNING_ENABLED();
}

/**
 * Keep each workflow email and hub piece a person approves (or a blog article found live) as an
 * example of the brand's own writing, and let the email and hub writers follow the nearest ones
 * (performance_exemplars, src/lib/content/create/approvedExamples.ts). Off: nothing is kept and
 * the writers read exactly what they read before.
 */
export function isApprovedExamplesEnabled(): boolean {
  return process.env.CONTENT_APPROVED_EXAMPLES_ENABLED === "true";
}
