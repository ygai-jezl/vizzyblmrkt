import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { suppressEmail, suppressEmailCategory } from "@/lib/email/suppression";
import { resolveMailchimpConfig, archiveMember } from "@/lib/mailchimp";
import type { UnsubscribeClaims, UnsubscribeClaimsV2 } from "@/lib/email/unsubscribeToken";
import { enqueueConnectionWebhook } from "@/lib/lifecycle/webhooksOut";
import { consentOnStop } from "@/lib/consent/record";

/**
 * `ok` is whether the opt-out stands. `gone`: the brand has been deleted (src/lib/brands/delete.ts), so
 * nothing is recorded and nothing more is sent. Not ok: the brand couldn't be read, so it is worth another try.
 */
export type UnsubscribeOutcome = { ok: true; tenant: Tenant } | { ok: true; tenant: null; gone: true } | { ok: false; tenant: null };

const GONE: UnsubscribeOutcome = { ok: true, tenant: null, gone: true };
const UNREAD: UnsubscribeOutcome = { ok: false, tenant: null };

/**
 * Apply a TENANT-WIDE unsubscribe from verified token claims — the single write
 * path shared by the /api/unsubscribe route (one-click header + page button):
 *   1. record the opt-out in `email_suppressions` (blocks Mandrill/journey sends),
 *   2. stamp `unsubscribedAt` on the signup (CRM/analytics view — best-effort),
 *   3. archive the address from the MailChimp audience (stops broadcasts too).
 * Idempotent and best-effort on the side-effects (a re-click / replay is a no-op).
 */
export async function applyUnsubscribe(
  claims: UnsubscribeClaims,
  source: string,
  /** How it reached us, for the consent record (CONSENT_RECORD_ENABLED): an inbox's one-click POST, or the page's button. */
  opts: { oneClick?: boolean } = {},
): Promise<UnsubscribeOutcome> {
  const tenant = await getTenantById(claims.tenantId).catch(() => undefined);
  if (!tenant) return tenant === null ? GONE : UNREAD;

  const ctx: TenantContext = {
    tenantId: tenant.id,
    region: tenant.region,
    source: "system",
  };

  await suppressEmail(ctx, {
    email: claims.email,
    reason: "unsubscribe",
    source,
    campaignId: claims.campaignId || null,
    signupId: claims.signupId || null,
  });

  if (claims.signupId) {
    await forTenant(ctx)
      .signups.update(claims.signupId, { unsubscribedAt: new Date().toISOString() })
      .catch(() => {});
  }

  const cfg = resolveMailchimpConfig(tenant);
  if (cfg.ok) {
    await archiveMember(cfg.config, claims.email).catch(() => {});
  }

  // Consent in one place: a stop on everything, as its own event. Never fails the unsubscribe.
  await consentOnStop(ctx, claims.email, "brand", "unsubscribed", opts.oneClick ? "one_click" : "unsubscribe_link", claims.signupId ? { signupId: claims.signupId } : null);

  return { ok: true, tenant };
}

/**
 * Apply a LIFECYCLE (v2 token) unsubscribe for a connected product's user.
 *  - `category` (the one-click default): stop only this category (e.g.
 *    onboarding tips) — no tenant-wide suppression, no MailChimp archive.
 *  - `all` (only from the hosted page): the tenant-wide opt-out, as a v1 token.
 * Either way the product is told (a signed `email_preferences.updated` webhook,
 * carrying the product's own user id, never the email) so it can mirror it.
 * Idempotent: a repeat click records nothing new and queues no second webhook.
 */
export async function applyLifecycleUnsubscribe(
  claims: UnsubscribeClaimsV2,
  scope: "category" | "all",
  source: string,
  db?: FirestoreLike,
): Promise<UnsubscribeOutcome> {
  const tenant = await getTenantById(claims.tenantId, db).catch(() => undefined);
  if (!tenant) return tenant === null ? GONE : UNREAD;
  const ctx: TenantContext = { tenantId: tenant.id, region: tenant.region, source: "system" };

  if (scope === "all") {
    await suppressEmail(ctx, { email: claims.email, reason: "unsubscribe", source }, db);
    const cfg = resolveMailchimpConfig(tenant);
    if (cfg.ok) await archiveMember(cfg.config, claims.email).catch(() => {});
  } else {
    await suppressEmailCategory(
      ctx,
      {
        email: claims.email,
        category: claims.category,
        source,
        connectionId: claims.connectionId,
        recipientId: claims.recipientId,
      },
      db,
    );
  }

  // Consent in one place: everything, or the category alone, recorded as one-click when the inbox
  // sent it (the List-Unsubscribe header) and as the unsubscribe link from the page. Never fails it.
  const consentSource = source === "list-unsubscribe" ? "one_click" : "unsubscribe_link";
  if (scope === "all") await consentOnStop(ctx, claims.email, "brand", "unsubscribed", consentSource, { connectionId: claims.connectionId }, { db });
  else await consentOnStop(ctx, claims.email, `topic:${claims.category}`, "unsubscribed_topic", consentSource, { connectionId: claims.connectionId }, { db, productUserId: claims.recipientId });

  const user = await forTenant(ctx, db).productUsers.getById(claims.recipientId).catch(() => null);
  if (user && user.connectionId === claims.connectionId) {
    await enqueueConnectionWebhook(
      ctx,
      {
        connectionId: claims.connectionId,
        type: "email_preferences.updated",
        data: { userId: user.externalUserId, category: claims.category, subscribed: false, scope, source },
        dedupeKey: `unsub:${claims.recipientId}:${claims.category}:${scope}`,
      },
      db,
    ).catch((err) => {
      console.warn(`[unsubscribe] webhook enqueue failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    });
  }
  return { ok: true, tenant };
}
