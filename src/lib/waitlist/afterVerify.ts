import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { syncSignupToAudience } from "@/lib/mailchimp";
import { enrolSignupInWaitlistJourney } from "@/lib/journey/router";
import { recordSignupContact } from "@/lib/crm/contactService";
import { consentOnSignup, type SignupWords } from "@/lib/consent/record";
import type { FirestoreLike } from "@/lib/tenant/types";

/**
 * What happens once a signup is newly confirmed, wherever it was confirmed (the
 * confirmation link, or the Confirm subscription page for a site sign-up): keep the
 * marketing audience in sync, enrol them into the launch's journey (so anyone who
 * confirms after it went live still gets it), and refresh the CRM contact.
 *
 * Best-effort, INDEPENDENT steps: each is isolated so one failing can't skip the
 * others, and none can fail the confirmation. `resubscribe`: they unsubscribed
 * before and just confirmed again (src/lib/mailchimp/sync.ts).
 *
 * The order matters (piece F2): the CRM contact first, since the consent record lives on it; then
 * the agreement (`consent`, CONSENT_RECORD_ENABLED), so the journey and the sync that follow find
 * it; then the audience sync and the journey.
 */
export async function afterVerify(
  ctx: TenantContext,
  campaign: Campaign,
  signup: Signup,
  opts: {
    resubscribe?: boolean;
    /**
     * The agreement this confirm records: how it was confirmed, for a confirm again its moment, and
     * (F3) the words the Confirm page showed; a confirm by the email's link keeps the sign-up's own.
     */
    consent?: { source: "confirm_link" | "site_confirm"; nowIso?: string; db?: FirestoreLike; words?: SignupWords };
  } = {},
): Promise<void> {
  // Force verified state: the caller only gets here once the signup is confirmed,
  // so don't depend on the row it read being fresh.
  try {
    await recordSignupContact(ctx, campaign, { ...signup, status: "verified_active", verified: true });
  } catch (err) {
    console.warn(`[crm] contact upsert on verify failed for ${campaign.id}:`, err);
  }
  // Never fails the confirmation (consentOnSignup is best-effort).
  if (opts.consent) await consentOnSignup(ctx, signup, opts.consent.source, { db: opts.consent.db, nowIso: opts.consent.nowIso, ...(opts.consent.words ? { words: opts.consent.words } : {}) });
  try {
    // A confirm is a verified agreement: only a spam report or a bounce holds this sync back.
    await syncSignupToAudience(ctx, campaign, signup, { resubscribe: opts.resubscribe, withAgreement: true });
  } catch (err) {
    console.warn(`[mailchimp] audience sync on verify failed for ${campaign.id}:`, err);
  }
  try {
    await enrolSignupInWaitlistJourney(ctx, campaign.id, signup);
  } catch (err) {
    console.warn(`[journey] enrollment on verify failed for ${campaign.id}:`, err);
  }
}
