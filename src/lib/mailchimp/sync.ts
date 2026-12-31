import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import type { Tenant } from "@/lib/types/tenant";
import { resolveMailchimpConfig } from "./config";
import { hasOwnMailchimpKey } from "./keyBox";
import { upsertMember, archiveMember } from "./client";
import type { MailchimpResult, ResolvedMailchimpConfig, UpsertMemberInput } from "./types";
import { isConsentCheckEnabled } from "@/lib/consent/flags";

/**
 * With the consent check on (CONSENT_CHECK_ENABLED): the sync never sets a stopped address back to
 * subscribed. A sync that comes with a verified agreement (`withAgreement`: a confirm link or the
 * site's Confirm page, just recorded) is held back only by a spam report or a hard bounce; any other
 * (a sign-up that needed no confirming, the weekly step, a backfill) asks the record for the launch.
 * Never throws: a record it can't read holds the sync. Loaded lazily (the consent module uses the
 * tags here).
 */
async function consentHolds(ctx: TenantContext, email: string, campaignId: string, withAgreement: boolean): Promise<MailchimpResult | null> {
  if (!isConsentCheckEnabled()) return null;
  try {
    const { syncAllowed } = await import("@/lib/consent/mailchimpStop");
    const r = await syncAllowed(ctx, email, campaignId, { withAgreement });
    return r.ok ? null : { ok: false, reason: `consent_${r.why}` };
  } catch {
    return { ok: false, reason: "consent_unreadable" };
  }
}

/**
 * Stable per-launch tag. Used both to tag synced subscribers and to scope
 * Broadcasts / Journeys to a single launch's audience.
 */
export function campaignTag(campaignId: string): string {
  return `waitlist-${campaignId}`;
}

/**
 * Stable per-launch WEEKLY-newsletter tag. Applied when a subscriber reaches a
 * "weekly" Exit node; scopes the recurring weekly-newsletter Broadcast to the
 * opt-in subset (vs. campaignTag, which is the whole launch). A MailChimp tag
 * IS a static segment, so tagging the first member makes it findable.
 */
export function weeklyTag(campaignId: string): string {
  return `weekly-${campaignId}`;
}

/** What deleting a launch leaves in Mailchimp: its people, who can be found by these tags. */
export interface LeftInMailchimp {
  /** In the brand's own account, or else in the one everybody on this copy shares. */
  own: boolean;
  tags: string[];
}

/** That, for the box that deletes one. Deleting never touches Mailchimp. Null for a brand that sends nobody there. */
export function leftInMailchimp(tenant: Tenant | null, campaignId: string): LeftInMailchimp | null {
  // A key that can't be opened any more still put people there.
  const own = hasOwnMailchimpKey(tenant?.mailchimpConfig);
  return own || resolveMailchimpConfig(tenant).ok ? { own, tags: [campaignTag(campaignId), weeklyTag(campaignId)] } : null;
}

/**
 * Merge fields pushed to MailChimp. We deliberately do NOT push waitlist RANK
 * here — rank changes constantly and computing it per-signup is a full scan;
 * it's resolved at email-send time instead (see src/lib/email/mergeVars.ts).
 */
function mergeFieldsFor(signup: Signup): Record<string, string | number> {
  const fields: Record<string, string | number> = {
    REFCOUNT: signup.amountReferred ?? 0,
  };
  if (signup.firstName) fields.FNAME = signup.firstName;
  if (signup.lastName) fields.LNAME = signup.lastName;
  if (signup.referralLink) fields.REFLINK = signup.referralLink;
  return fields;
}

/**
 * Upsert a member; with `resubscribe`, someone who unsubscribed in Mailchimp and has
 * just confirmed again with us (a site sign-up). Mailchimp won't set such a member
 * back to subscribed ("Member In Compliance State"), so they're set to pending
 * instead and Mailchimp asks them once more itself.
 */
async function upsertOrAskAgain(
  cfg: ResolvedMailchimpConfig,
  input: UpsertMemberInput,
  resubscribe: boolean,
): Promise<MailchimpResult> {
  const res = await upsertMember(cfg, input);
  if (res.ok || !resubscribe || !/compliance/i.test(res.reason ?? "")) return res;
  return upsertMember(cfg, { ...input, status: "pending" });
}

/**
 * Best-effort: upsert a verified signup into the tenant's MailChimp audience,
 * tagged by launch so Broadcasts & Journeys can target it. Never throws — the
 * caller's flow (signup / verify) must not fail on a sync hiccup.
 */
export async function syncSignupToAudience(
  ctx: TenantContext,
  campaign: Campaign,
  signup: Signup,
  /** `withAgreement`: this sync comes with a verified agreement just recorded (consent check). */
  opts: { resubscribe?: boolean; withAgreement?: boolean } = {},
): Promise<MailchimpResult> {
  if (!signup.email) return { ok: false, reason: "no_email" };
  // A link only list's people (investors on an updates list) never go to the marketing audience.
  if (campaign.linkOnly) return { ok: false, reason: "link_only" };
  const held = await consentHolds(ctx, signup.email, campaign.id, opts.withAgreement === true);
  if (held) return held;
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  const resolved = resolveMailchimpConfig(tenant);
  if (!resolved.ok) {
    console.warn(
      `[mailchimp] audience sync skipped (${resolved.reason}) for ${campaign.id}`,
    );
    return { ok: false, reason: resolved.reason };
  }
  return upsertOrAskAgain(
    resolved.config,
    { email: signup.email, status: "subscribed", mergeFields: mergeFieldsFor(signup), tags: [campaignTag(campaign.id)] },
    opts.resubscribe === true,
  );
}

/**
 * Best-effort: subscribe a verified signup to the launch's WEEKLY-newsletter
 * audience by adding the weekly tag. Additive — does NOT remove the waitlist
 * tag. Idempotent (upsertMember is a PUT by subscriber hash; addTags sets
 * status:"active"). Never throws, so a worker retry re-tags harmlessly.
 */
export async function syncSignupToWeekly(
  ctx: TenantContext,
  campaign: Campaign,
  signup: Signup,
  opts: { resubscribe?: boolean; withAgreement?: boolean } = {},
): Promise<MailchimpResult> {
  if (!signup.email) return { ok: false, reason: "no_email" };
  if (campaign.linkOnly) return { ok: false, reason: "link_only" };
  // The weekly step comes with no new agreement, unless they just confirmed again.
  const held = await consentHolds(ctx, signup.email, campaign.id, opts.withAgreement === true);
  if (held) return held;
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  const resolved = resolveMailchimpConfig(tenant);
  if (!resolved.ok) {
    console.warn(
      `[mailchimp] weekly sync skipped (${resolved.reason}) for ${campaign.id}`,
    );
    return { ok: false, reason: resolved.reason };
  }
  return upsertOrAskAgain(
    resolved.config,
    { email: signup.email, status: "subscribed", mergeFields: mergeFieldsFor(signup), tags: [weeklyTag(campaign.id)] },
    opts.resubscribe === true,
  );
}

/** Best-effort: archive a member when they're offboarded / deleted. */
export async function removeSignupFromAudience(
  ctx: TenantContext,
  email: string | null | undefined,
): Promise<MailchimpResult> {
  if (!email) return { ok: false, reason: "no_email" };
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  const resolved = resolveMailchimpConfig(tenant);
  if (!resolved.ok) return { ok: false, reason: resolved.reason };
  return archiveMember(resolved.config, email);
}
