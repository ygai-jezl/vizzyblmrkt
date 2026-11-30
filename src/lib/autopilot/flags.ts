import { isBrandMapPagesEnabled } from "@/lib/brandMap/flags";

/**
 * Next article autopilot (src/lib/autopilot, src/lib/nextUp).
 *
 * - BRAND_MAP_NEXT_UP_ENABLED: Next up (the three best next questions), find and sort what buyers
 *   ask, and Vizzy's get_next_up. Per brand: the next_up feature (src/lib/plans/brandAccess.ts).
 * - CREATE_RESEARCH_CONTEXT_ENABLED: blog research and the writer read the context pack, in every
 *   run, manual ones too (needs BRAND_CONTEXT_ENABLED).
 * - CREATE_ARTICLE_AUTOPILOT_ENABLED (needs Next up): the scheduled run, its settings and Review
 *   rows. Draft runs per brand: the article_autopilot feature.
 * - CREATE_AUTOPILOT_LEARNING_ENABLED (needs Next up): the Learned list feeds picks and the judge.
 * - NEXT_UP_KEEP_UP_ENABLED (needs Next up and BRAND_MAP_PAGES_ENABLED): Next up keeps up with what
 *   the brand writes. Its refill of an empty list runs in the autopilot lane, so that part also
 *   needs CREATE_ARTICLE_AUTOPILOT_ENABLED.
 */
export function isNextUpEnabled(): boolean {
  return process.env.BRAND_MAP_NEXT_UP_ENABLED === "true";
}

/**
 * Stop repeats (needs Next up): before a question is offered, it is matched by meaning against the
 * brand's articles. One a live article already answers is linked as answered; one an article being
 * written covers is left out; one close to a live article is offered as "Add to that article". Off:
 * Next up picks exactly as before.
 */
export function isNextUpRepeatsEnabled(): boolean {
  return isNextUpEnabled() && process.env.NEXT_UP_REPEATS_ENABLED === "true";
}

export function isResearchContextEnabled(): boolean {
  return process.env.CREATE_RESEARCH_CONTEXT_ENABLED === "true";
}

export function isAutopilotEnabled(): boolean {
  return isNextUpEnabled() && process.env.CREATE_ARTICLE_AUTOPILOT_ENABLED === "true";
}

export function isAutopilotLearningEnabled(): boolean {
  return isNextUpEnabled() && process.env.CREATE_AUTOPILOT_LEARNING_ENABLED === "true";
}

/**
 * Next up keeps up (needs Next up and BRAND_MAP_PAGES_ENABLED): a pick leaves the list for Done
 * lately once its question has an article (written, then live), the chips' numbers are worked out
 * again at most hourly when the card is read, the autopilot never takes a pick that is already
 * written, and Review's next article rows close when another article answers their question. An
 * empty list gets new picks once a day from the autopilot lane, which runs only with
 * CREATE_ARTICLE_AUTOPILOT_ENABLED. Off: Next up behaves exactly as before.
 */
export function isNextUpKeepUpEnabled(): boolean {
  return isNextUpEnabled() && isBrandMapPagesEnabled() && process.env.NEXT_UP_KEEP_UP_ENABLED === "true";
}
