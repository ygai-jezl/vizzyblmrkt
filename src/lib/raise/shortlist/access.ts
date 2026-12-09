import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import { isRaiseShortlistEnabled } from "./flags";

/**
 * Investors that fit is on for this brand: the switch (and every switch it needs) on, and the brand
 * granted the Raise kit. Every part of it asks this: the fit read, a list card from firms when it is
 * proposed and again when it is added, a list draft keeping firms, and the card a saved draft puts
 * in Review. A brand that lost the grant adds nobody. The grant is read only with the switch on.
 */
export async function shortlistOnFor(ctx: TenantContext, granted: (c: TenantContext) => Promise<boolean> = (c) => brandCanUse(c, "raise_kit")): Promise<boolean> {
  if (!isRaiseShortlistEnabled()) return false;
  return granted(ctx).catch(() => false);
}
