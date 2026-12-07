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
