import { PlanIdSchema, type PlanId } from "@/lib/types/organisation";
import { isCompetitorsEnabled } from "@/lib/competitors/flags";
import { isPublishersEnabled } from "@/lib/publishers/flags";
import type { WatchList } from "./catalog";

/**
 * Organisations and plans (src/lib/plans). Each switch is off unless "true": listed "false" in
 * apphosting.yaml and turned on per deployment. Off, a copy is self-hosted: every brand may use
 * every feature its switch turns on, and organisation records and plan copies are ignored.
 */

/**
 * The plan layer in brand access and monthly caps, an organisation for each brand made in the
 * app, and the figures behind Plan and usage.
 */
export function isPlansEnabled(): boolean {
  return process.env.PLANS_ENABLED === "true";
}

/**
 * Brands in the organisation (Connectors 3 group 4, ADR-0015): the Brands section on Settings ›
 * Organisation, where an owner brings in a brand they run from another organisation they own, or
 * moves one out to an organisation of its own on the same plan. Both need a real tenant_users row
 * with role admin for the brand, never the session's claims. Needs PLANS_ENABLED. Ending the
 * brand's parts from the organisation it leaves, and disconnecting an emptied organisation's
 * connections, run on every move whatever sharing says. Off, moves stay operator scripts
 * (scripts/move-brand.ts), and moves already made stay.
 */
export function isOrganisationJoinEnabled(): boolean {
  return isPlansEnabled() && process.env.ORGANISATION_JOIN_ENABLED === "true";
}

/**
 * Client mirror (build time): the Plan and usage tab, its breadcrumb and Cmd K words, the New
 * brand note, and the /help/plan-and-usage page. Changing it needs a new build.
 */
export function isPlansUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_PLANS_ENABLED === "true";
}

/**
 * The plan an organisation made in the app starts on (the PLANS_NEW_ORGANISATION_PLAN setting).
 * Unset, empty or unknown gives self_hosted, so a copy that turns plans on stays open. Server
 * only: read when PLANS_ENABLED is on.
 */
export function newOrganisationPlan(): PlanId {
  const parsed = PlanIdSchema.safeParse((process.env.PLANS_NEW_ORGANISATION_PLAN ?? "").trim().toLowerCase());
  return parsed.success ? parsed.data : "self_hosted";
}

/**
 * The usage meter (src/lib/plans/meter.ts): every paid resource a brand uses (web searches for
 * research, AI model use, images, and the older counters) is counted per brand per month, and a
 * capped one stops at the brand's cap. Off: nothing is counted or capped, as before.
 */
export function isUsageMeterEnabled(): boolean {
  return process.env.USAGE_METER_ENABLED === "true";
}

/** Client mirror (build time): the usage rows on Plan and usage, and their help. */
export function isUsageMeterUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_USAGE_METER_ENABLED === "true";
}

/**
 * AI credits (ADR-0033, src/lib/plans/credits.ts): each paid action is counted on the brand's
 * monthly meter as it finishes, credits are worked out from the price table when read, and the per
 * brand checks on company lookups, AI lines, learning an app again from its repo and sign-up voice
 * chats are read (CREDIT_CHECKED_FEATURES). Needs the usage meter and plans. Nothing is charged and
 * nothing stops at the allowance (decision 29). Off: nothing is counted as credits and every brand
 * keeps those four, whatever its plan says (decision 34).
 */
export function isAiCreditsEnabled(): boolean {
  return isUsageMeterEnabled() && isPlansEnabled() && process.env.AI_CREDITS_ENABLED === "true";
}

/** Client mirror (build time): the AI credits row, What things cost and their help. */
export function isAiCreditsUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_AI_CREDITS_ENABLED === "true";
}

/**
 * Watch limits per plan: how many competitors a brand watches, and how many of their articles are
 * read a month, follow its plan's `watch` block (src/lib/plans/catalog.ts), and Free and Pro may
 * watch competitors. Needs PLANS_ENABLED. Off: every plan's access and caps are as before, and a
 * brand watches up to 10 competitors.
 */
export function isWatchLimitsEnabled(): boolean {
  return isPlansEnabled() && watchLimitsSwitch();
}

/**
 * WATCH_LIMITS_ENABLED on its own. The plan change dry runs (src/lib/plans/preview.ts) work a plan
 * out as on whatever PLANS_ENABLED says, so they read this; everything else asks
 * isWatchLimitsEnabled.
 */
export function watchLimitsSwitch(): boolean {
  return process.env.WATCH_LIMITS_ENABLED === "true";
}

/**
 * Whether a watched list exists in this copy: Competitors (COMPETITORS_ENABLED) or Publishers
 * (PUBLISHERS_ENABLED). Plan and usage shows a list's watched row, and a plan move's dry run its
 * watched change, only where the list is switched on, so a list that is off changes nothing.
 */
export function watchListOn(list: WatchList): boolean {
  return list === "competitors" ? isCompetitorsEnabled() : isPublishersEnabled();
}
