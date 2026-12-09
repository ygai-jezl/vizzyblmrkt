import { isOneViewEnabled } from "@/lib/audience/flags";
import { isOntologyPersonIdsEnabled } from "@/lib/ontology/flags";

/**
 * Consent in one place (piece F, CONSENT_RECORD_ENABLED): one record per person, purpose and
 * place, written by every source through src/lib/tenant/consent.ts with each change as a
 * consent.recorded event, and read by the person page's Consent card, its Proof, the timeline,
 * People's Can email and Vizzy's brief. Needs the one People list and the person ids, so every
 * event is filed under the person it is about. Server only, off unless "true". Off: nothing is
 * written and every screen is as before. Sends don't read it until F2.
 */
export function isConsentRecordEnabled(): boolean {
  return isOneViewEnabled() && isOntologyPersonIdsEnabled() && process.env.CONSENT_RECORD_ENABLED === "true";
}

/**
 * F2's check (CONSENT_CHECK_ENABLED, needs the record): `mayEmail` decides every send, each skip
 * keeps its reason, broadcasts leave out the brand's Mailchimp stop tag, an unsubscribe row is no
 * longer lifted when someone confirms again, and the screens that say whether someone can be
 * emailed read the record. With the record off it behaves as off. Server only, off unless "true".
 */
export function isConsentCheckEnabled(): boolean {
  return isConsentRecordEnabled() && process.env.CONSENT_CHECK_ENABLED === "true";
}

/**
 * F2's shadow (CONSENT_CHECK_SHADOW_ENABLED, needs the record): every send also asks `mayEmail`
 * beside its own check and changes nothing; only the disagreements are logged, as counts. It
 * matters only while the check is off. Server only, off unless "true".
 */
export function isConsentCheckShadowEnabled(): boolean {
  return isConsentRecordEnabled() && process.env.CONSENT_CHECK_SHADOW_ENABLED === "true";
}

/** How sends use the record now: not at all, beside their own check, or as the check. */
export type ConsentCheckMode = "off" | "shadow" | "check";

export function consentCheckMode(): ConsentCheckMode {
  if (isConsentCheckEnabled()) return "check";
  if (isConsentCheckShadowEnabled()) return "shadow";
  return "off";
}
