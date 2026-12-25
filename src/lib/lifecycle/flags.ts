import { isCountedOn } from "@/lib/loops/picks/flags";

/**
 * Flags for connected-product lifecycle journeys. Pure + client-safe (no server
 * imports), so the sidebar (client) and the routes/pages (server) can share them.
 * Each is off unless "true": listed "false" in apphosting.yaml and turned on per
 * deployment.
 */

/** Server flag — the Products/Lifecycle admin APIs 503 and pages notFound() when off. */
export function isLifecycleEnabled(): boolean {
  return process.env.LIFECYCLE_ENABLED === "true";
}

/** Client mirror — the sidebar only shows the Lifecycle group when this is on. */
export function isLifecycleUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_LIFECYCLE_ENABLED === "true";
}

/**
 * The highest delivery mode any lifecycle send may use in this environment:
 * `test` < `shadow` < `live`. Unset or unknown means `test` (the safest), so a
 * misconfigured prod can never send to real users. Our dev and prod: live
 * (prod since milestone M7).
 */
export function lifecycleModeCeiling(): "test" | "shadow" | "live" {
  const v = process.env.LIFECYCLE_MODE_CEILING;
  return v === "live" || v === "shadow" ? v : "test";
}

/** Server flag — per-person AI lines (prepared ahead, staff-approved). Off: standard emails only. */
export function isLifecycleAiDraftsEnabled(): boolean {
  return process.env.LIFECYCLE_AI_DRAFTS_ENABLED === "true";
}

/**
 * Server flag: Review asks about a journey email whose AI lines a team keeps turning down
 * (LIFECYCLE_PICKS_LEARNING_ENABLED, Work task 54), counted from the answers picks keep, with no
 * model. Needs journeys and AI lines on. Off: every email asks for its AI line as its setting says,
 * and nothing asks about it.
 */
export function isLinesTurnedDownOn(): boolean {
  return isLifecycleEnabled() && isLifecycleAiDraftsEnabled() && isCountedOn("LIFECYCLE_PICKS_LEARNING_ENABLED");
}

/** Server flag — Vizzy can draft and edit lifecycle journeys from the chat (drafts only). */
export function isLifecycleChatAuthoringEnabled(): boolean {
  return process.env.LIFECYCLE_CHAT_AUTHORING_ENABLED === "true";
}

/**
 * Server flag — consent decides which marketing someone gets. A marketing email
 * that's due without consent is skipped (off: held until consent arrives, however
 * late); a journey can admit only people with marketing consent; and the
 * "Marketing consent granted" trigger enrols people who opt in later.
 */
export function isLifecycleConsentAtSendEnabled(): boolean {
  return process.env.LIFECYCLE_CONSENT_AT_SEND === "true";
}

/**
 * Server flag — going live reaches recent sign-ups, never late. Enrolment uses the
 * effective mode (the journey's, capped by the ceiling); when a sign-up journey can
 * first email everyone, the tick enrols the people inside its window; and an
 * enrolment held for its mode that never started exits once its window passes.
 */
export function isLifecycleGoLiveSweepEnabled(): boolean {
  return process.env.LIFECYCLE_GO_LIVE_SWEEP === "true";
}

/**
 * Server flag — "Marketing consent granted" is for people who opt in after
 * signing up. An opt-in while a sign-up journey could still take the person (the
 * longest sign-up window, 72 hours without one) is sign-up consent: the sign-up
 * journeys take them and the trigger doesn't fire, even when the product's first
 * write came before its consent step. Off: only a user's first write counts as
 * sign-up consent.
 */
export function isLifecycleOptInAfterSignupEnabled(): boolean {
  return process.env.LIFECYCLE_OPT_IN_AFTER_SIGNUP === "true";
}

/**
 * Server flag — a journey can continue from another journey. Its "Starts when" can
 * name a journey instead of a product event; when someone reaches the end of that
 * journey the runner enrols them here, and this journey's clock starts then. Off:
 * nothing is handed on, and the editor, the new-journey form and Vizzy don't offer it.
 */
export function isLifecycleJourneyLinksEnabled(): boolean {
  return process.env.LIFECYCLE_JOURNEY_LINKS_ENABLED === "true";
}

/**
 * Server flag — a journey can start when a date passes: "Starts when" names one of the
 * catalog's date facts and a number of days ("last active more than 14 days ago"), and a daily
 * check enrols whoever has crossed the line. It stops when their date moves on, and they can
 * enter again after a new quiet spell. Needs date facts (CONNECT_DATE_FACTS). Off: the check
 * doesn't run, and the editor and Vizzy don't offer it.
 */
export function isLifecycleDateStartEnabled(): boolean {
  return process.env.LIFECYCLE_DATE_START === "true" && process.env.CONNECT_DATE_FACTS === "true";
}

/**
 * Server flag — opens and clicks for product journeys. A new product journey starts with both
 * tracked; publishing copies a journey's tracking setting onto the journey itself, so it reaches
 * people already part-way through; each send keeps the subject and AI line that went out; and
 * engagement is recorded per entry, so a second spell in a journey people can enter again has
 * its own opens and clicks. Off: every enrolment tracks as its version was published.
 */
export function isLifecycleSendTrackingEnabled(): boolean {
  return process.env.LIFECYCLE_SEND_TRACKING === "true";
}

/**
 * Server flag (Work task 39, piece 3): product journey emails' `{{block.whats_new}}` shows the
 * journey's product's What's new section approved in the last 14 days, and the editor and the
 * journey writer offer the block. Needs What's new itself (NEWSLETTER_WHATS_NEW_ENABLED). Off: the
 * renderer still knows the block and renders it empty, so an email that has it still sends.
 */
export function isWhatsNewBlockEnabled(): boolean {
  return process.env.LIFECYCLE_WHATS_NEW_BLOCK_ENABLED === "true" && process.env.NEWSLETTER_WHATS_NEW_ENABLED === "true";
}
