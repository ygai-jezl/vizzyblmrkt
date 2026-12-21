import { isWhatsNewBlockEnabled } from "@/lib/lifecycle/flags";
import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isWhatsNewEnabled } from "./flags";

type LoadTenant = (id: string) => Promise<Tenant | null>;

/**
 * Whether this brand gets What's new: the switch (NEWSLETTER_WHATS_NEW_ENABLED) and the brand's own
 * access to `whats_new` (src/lib/plans/brandAccess.ts: GRANTED_ONLY_FEATURES, its grants, its plan).
 * Every screen, route and Vizzy answer that shows What's new asks this, so a brand without it sees
 * none of it, not only a refused draft. With GRANTED_ONLY_FEATURES empty and plans off (a
 * self-hosted copy's default), it is the switch alone. Reads the brand only when the feature is held
 * back; `load` lets a caller that already read it pass it. A failed read answers no.
 */
export async function brandHasWhatsNew(ctx: Pick<TenantContext, "tenantId">, load?: LoadTenant): Promise<boolean> {
  if (!isWhatsNewEnabled()) return false;
  return brandCanUse(ctx, "whats_new", load);
}

/** The What's new block in product journey emails (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED), for this brand. */
export async function brandHasWhatsNewBlock(ctx: Pick<TenantContext, "tenantId">, load?: LoadTenant): Promise<boolean> {
  if (!isWhatsNewBlockEnabled()) return false;
  return brandCanUse(ctx, "whats_new", load);
}
