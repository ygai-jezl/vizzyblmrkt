import { isFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isRuleOfferOn } from "@/lib/loops/picks/flags";
import type { QuietAfter } from "@/lib/types/ruleNumbers";
import type { Tenant } from "@/lib/types/tenant";
import { QUIET_AFTER_DAYS } from "./due";

/**
 * Switches for the investor and funding board (S2a). Server only: pages pass what is on to their
 * client components. Each is off unless exactly "true", listed "false" in apphosting.yaml and turned
 * on per deployment. Off: the routes answer 404 (Vizzy's 503 `unavailable`), the tab, the setup box,
 * the Review section and the tick lane are gone, and stored fields, values and follow-ups stay.
 */

/**
 * The investor and funding board (RAISE_PIPELINE_ENABLED): Set up for raising or funding, the board on
 * People, the Passed reasons and Vizzy's get_raise_pipeline. Needs fields (AUDIENCE_FIELDS_ENABLED).
 */
export function isRaisePipelineEnabled(): boolean {
  return isFieldsEnabled() && process.env.RAISE_PIPELINE_ENABLED === "true";
}

/** Follow-ups from the board (RAISE_FOLLOWUPS_ENABLED): the tick lane and its Review kind. Needs the board. */
export function isRaiseFollowupsEnabled(): boolean {
  return isRaisePipelineEnabled() && process.env.RAISE_FOLLOWUPS_ENABLED === "true";
}

/**
 * A brand's own Quiet after (INVESTOR_QUIET_LEARNING_ENABLED, Work task 53, ADR-0060): its admins
 * pick 7, 14, 21 or 30 days on the board, and are offered the next one up when their team dismissed
 * most of its newest quiet follow-ups. Needs the board, picks and rules' results kept
 * (isRuleOfferOn). Off, it is YouGrow's 14 for every brand, whatever one picked, and nothing is offered.
 */
export function isInvestorQuietLearningEnabled(): boolean {
  return isRaisePipelineEnabled() && isRuleOfferOn("INVESTOR_QUIET_LEARNING_ENABLED");
}

/** The days without a touch before someone on this brand's board is quiet. */
export function quietAfterOf(tenant: Pick<Tenant, "ruleNumbers"> | null | undefined): QuietAfter {
  return (isInvestorQuietLearningEnabled() ? tenant?.ruleNumbers?.quietAfterDays : undefined) ?? QUIET_AFTER_DAYS;
}
