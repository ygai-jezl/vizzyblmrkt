import { createHash } from "node:crypto";
import { forTenant } from "@/lib/tenant";
import { TenantIsolationError } from "@/lib/tenant/errors";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import type { EmailSuppressionReason } from "@/lib/types/emailSuppression";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { isPersonLinksEnabled } from "@/lib/audience/flags";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import type { StopTagBatch } from "@/lib/consent/mailchimpStop";

/**
 * The person record keeps the address's opt-outs (AUDIENCE_PERSON_LINKS_ENABLED), so
 * every change here re-syncs them. Loaded lazily: the person sync reads this module.
 */
async function personFollows(ctx: TenantContext, normalizedEmail: string, db?: FirestoreLike): Promise<void> {
  if (!isPersonLinksEnabled()) return;
  const { personAfterOptOut } = await import("@/lib/audience/personHooks");
  await personAfterOptOut(ctx, normalizedEmail, { db });
}

/**
 * With the consent check on (CONSENT_CHECK_ENABLED), every brand-wide opt-out puts the brand's
 * stop tag on the address in Mailchimp, so broadcasts leave it out (decision 7): an unsubscribe, a
 * spam report or a hard bounce, again each time, since the row may already be there. Loaded lazily:
 * the Mailchimp module reads the record, which reads this one.
 */
async function mailchimpFollows(ctx: TenantContext, email: string, db?: FirestoreLike, batch?: StopTagBatch): Promise<void> {
  if (!isConsentCheckEnabled()) return;
  // A batch (a webhook's many events) tags once per brand when it ends.
  if (batch) return batch.add(ctx, email);
  const { stopInMailchimp } = await import("@/lib/consent/mailchimpStop");
  await stopInMailchimp(ctx, email, { db });
}

/** The strongest block wins: a bounce, then a spam report, then an unsubscribe. Never downgraded. */
const REASON_RANK: Record<EmailSuppressionReason, number> = { unsubscribe: 1, spam: 2, hard_bounce: 3 };

/**
 * The row was there already: a spam report or a bounce after an unsubscribe upgrades its reason
 * (never the other way). With the consent check on, a repeat unsubscribe moves its time on, so it is
 * newer than a confirm that came between (the row is kept when someone confirms again), as `latestAt`. True when
 * the reason changed.
 */
async function updateOptOut(ctx: TenantContext, id: string, input: SuppressInput, db?: FirestoreLike): Promise<boolean> {
  const repo = forTenant(ctx, db).emailSuppressions;
  const existing = await repo.getById(id);
  if (!existing) return false;
  if (REASON_RANK[input.reason] > REASON_RANK[existing.reason]) {
    await repo.update(id, { reason: input.reason, source: input.source });
    return true;
  }
  if (input.reason === "unsubscribe" && existing.reason === "unsubscribe" && isConsentCheckEnabled()) {
    await repo.update(id, { latestAt: new Date().toISOString(), source: input.source });
  }
  return false;
}

/**
 * Tenant-wide email suppression: the send-time opt-out enforcement behind the
 * footer's Unsubscribe. `suppressEmail` records an opt-out (idempotent);
 * `isSuppressed` is checked before every Mandrill marketing send (journey
 * worker). Broadcasts are additionally enforced by removing the address from the
 * MailChimp audience. See lib/types/emailSuppression.ts.
 */

/** Deterministic per-(tenant, email) doc id — dedupes replays AND prevents two
 *  tenants sharing a region from colliding on the same address. */
export function suppressionDocId(tenantId: string, email: string): string {
  const hash = createHash("sha256")
    .update(`${tenantId}\n${normalizeEmail(email)}`)
    .digest("hex")
    .slice(0, 40);
  return `sup_${hash}`;
}

/** Deterministic per-(tenant, email, category) id for a CATEGORY opt-out. */
export function categorySuppressionDocId(tenantId: string, email: string, category: string): string {
  const hash = createHash("sha256")
    .update(`${tenantId}\n${normalizeEmail(email)}\n${category}`)
    .digest("hex")
    .slice(0, 40);
  return `supc_${hash}`;
}

export interface SuppressInput {
  email: string;
  reason: EmailSuppressionReason;
  /** Where the opt-out came from (e.g. "footer", "list-unsubscribe", a webhook). */
  source: string;
  campaignId?: string | null;
  signupId?: string | null;
}

/** Idempotently record a tenant-wide opt-out. Safe to call repeatedly. */
export async function suppressEmail(
  ctx: TenantContext,
  input: SuppressInput,
  db?: FirestoreLike,
  /** With the consent check on: gather the Mailchimp stop tag in this batch instead of calling now. */
  opts: { stopTags?: StopTagBatch } = {},
): Promise<void> {
  const normalizedEmail = normalizeEmail(input.email);
  if (!normalizedEmail) return;
  const id = suppressionDocId(ctx.tenantId, normalizedEmail);
  try {
    await forTenant(ctx, db).emailSuppressions.create(id, {
      normalizedEmail,
      email: input.email.trim(),
      reason: input.reason,
      source: input.source,
      campaignId: input.campaignId ?? null,
      signupId: input.signupId ?? null,
      scope: "all",
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    // Already suppressed (same tenant + email) — the deterministic id collided.
    if (err instanceof TenantIsolationError) {
      // There already: upgrade it when this block is stronger, and (kept with the check on after
      // they confirmed again) a new stop still tags them.
      if (await updateOptOut(ctx, id, input, db)) await personFollows(ctx, normalizedEmail, db);
      await mailchimpFollows(ctx, normalizedEmail, db, opts.stopTags);
      return;
    }
    throw err;
  }
  await personFollows(ctx, normalizedEmail, db);
  await mailchimpFollows(ctx, normalizedEmail, db, opts.stopTags);
}

/** Whether an address is currently suppressed for this tenant. */
export async function isSuppressed(
  ctx: TenantContext,
  email: string | null | undefined,
  db?: FirestoreLike,
): Promise<boolean> {
  if (!email) return false;
  const id = suppressionDocId(ctx.tenantId, email);
  const doc = await forTenant(ctx, db).emailSuppressions.getById(id);
  return doc != null;
}

/**
 * Idempotently record a CATEGORY opt-out (lifecycle email in one category, e.g.
 * "onboarding"). Other marketing to the address is unaffected.
 */
export async function suppressEmailCategory(
  ctx: TenantContext,
  input: { email: string; category: string; source: string; connectionId?: string | null; recipientId?: string | null },
  db?: FirestoreLike,
): Promise<void> {
  const normalizedEmail = normalizeEmail(input.email);
  if (!normalizedEmail) return;
  try {
    await forTenant(ctx, db).emailSuppressions.create(
      categorySuppressionDocId(ctx.tenantId, normalizedEmail, input.category),
      {
        normalizedEmail,
        email: input.email.trim(),
        reason: "unsubscribe",
        source: input.source,
        scope: "category",
        category: input.category,
        connectionId: input.connectionId ?? null,
        recipientId: input.recipientId ?? null,
        createdAt: new Date().toISOString(),
      },
    );
  } catch (err) {
    if (err instanceof TenantIsolationError) return; // already opted out of this category
    throw err;
  }
  await personFollows(ctx, normalizedEmail, db);
}

/** Whether the address opted out of this category (or of everything). */
export async function isSuppressedFor(
  ctx: TenantContext,
  email: string | null | undefined,
  category: string,
  db?: FirestoreLike,
): Promise<boolean> {
  if (!email) return false;
  const repo = forTenant(ctx, db).emailSuppressions;
  const [all, cat] = await Promise.all([
    repo.getById(suppressionDocId(ctx.tenantId, email)),
    repo.getById(categorySuppressionDocId(ctx.tenantId, email, category)),
  ]);
  return all != null || cat != null;
}

/** Why an address is suppressed brand-wide, or null when it isn't. */
export async function suppressionReasonOf(
  ctx: TenantContext,
  email: string | null | undefined,
  db?: FirestoreLike,
): Promise<EmailSuppressionReason | null> {
  if (!email) return null;
  const doc = await forTenant(ctx, db).emailSuppressions.getById(suppressionDocId(ctx.tenantId, email));
  return doc?.reason ?? null;
}

/**
 * Lift a brand-wide UNSUBSCRIBE because the person confirmed again by email (a site
 * sign-up, LAUNCH_SITE_SIGNUPS_ENABLED). Only an unsubscribe is ever lifted: a spam
 * report or a hard bounce stays for good. True when a row was removed.
 */
export async function liftUnsubscribe(
  ctx: TenantContext,
  email: string,
  db?: FirestoreLike,
): Promise<boolean> {
  const repo = forTenant(ctx, db).emailSuppressions;
  const id = suppressionDocId(ctx.tenantId, email);
  const doc = await repo.getById(id);
  if (!doc || doc.reason !== "unsubscribe") return false;
  await repo.delete(id);
  await personFollows(ctx, normalizeEmail(email), db);
  return true;
}
