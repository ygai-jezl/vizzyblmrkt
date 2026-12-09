import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import { isSuppressed, isSuppressedFor } from "./suppression";
import { mayEmail } from "./consentCheck";
import type { UnsubscribeClaims, UnsubscribeClaimsV2 } from "./unsubscribeToken";

/**
 * What the hosted preferences page shows for a footer link: already unsubscribed from everything,
 * or from this link's category, or the button. Off: the opt-out rows, as before. With the consent
 * check on (F2) the record answers for the link's place, as a send would: the unsubscribe row is
 * kept when someone confirms again, so it alone would say "unsubscribed" to someone who is on again.
 */
export async function preferenceState(
  ctx: TenantContext,
  token: { version: 1; claims: UnsubscribeClaims } | { version: 2; claims: UnsubscribeClaimsV2 },
  deps: { db?: FirestoreLike } = {},
): Promise<{ allOff: boolean; categoryOff: boolean }> {
  const { claims } = token;
  if (!isConsentCheckEnabled()) {
    const allOff = await isSuppressed(ctx, claims.email, deps.db).catch(() => false);
    const categoryOff = token.version === 2 && !allOff ? await isSuppressedFor(ctx, claims.email, token.claims.category, deps.db).catch(() => false) : false;
    return { allOff, categoryOff };
  }
  const answer =
    token.version === 2
      ? await mayEmail(
          ctx,
          { email: claims.email, purpose: "product_email", scope: `product:${token.claims.connectionId}`, service: true, topic: token.claims.category, productAllows: true },
          deps,
        ).catch(() => null)
      : await mayEmail(ctx, { email: claims.email, purpose: "marketing_email", scope: `idea:${token.claims.campaignId}` }, deps).catch(() => null);
  if (!answer || answer.ok) return { allOff: false, categoryOff: false };
  const allOff = answer.why === "unsubscribed" || answer.why === "spam" || answer.why === "bounced";
  return { allOff, categoryOff: !allOff && answer.why === "topic_off" };
}
