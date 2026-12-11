import type { TenantContext } from "@/lib/tenant/types";
import type { RequiredContactDetail } from "@/lib/types/campaign";
import { isConsentWordingEnabled } from "./flags";
import { WORDING_WORDS } from "./words";

/**
 * Confirming by region (piece F3, decision 9): while CONSENT_WORDING_ENABLED is on, a NEW idea in a
 * brand whose data is kept in the EU starts with confirming on (`usesSignupVerification`), so each
 * person proves the address is theirs before any marketing email; other regions start as today, off.
 * It is a starting point the admin can untick, and ideas that exist never change. It follows the law
 * and the brand's region, never results: its line in the learning registry says none.
 */
export function newIdeaConfirms(ctx: Pick<TenantContext, "region">): boolean {
  return isConsentWordingEnabled() && ctx.region === "eu";
}

/** Why confirming is on, for an idea's settings under its toggle; null where the rule doesn't apply. */
export function confirmWhy(ctx: Pick<TenantContext, "region">): string | null {
  return newIdeaConfirms(ctx) ? WORDING_WORDS.confirmWhyEu : null;
}

/**
 * Whether the new idea form ticks confirming for the contact detail chosen: the region's default
 * (decision 9), never for a phone only list, whose sign-ups can't confirm by email. Pure.
 */
export function startsConfirming(regionDefault: boolean, contact: RequiredContactDetail): boolean {
  return regionDefault && contact !== "PHONE";
}
