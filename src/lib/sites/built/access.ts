import { brandCanUse, tenantMayUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isSitesHostingEnabled } from "../flags";

/**
 * Whether a brand may save and host a page it built (SITES_HOSTING_ENABLED and the plan feature
 * `site_hosting`), the one place it is asked. A hosted page is other people's code on an address
 * near the app, so a copy that hosts for others names `site_hosting` in GRANTED_ONLY_FEATURES and
 * grants it brand by brand.
 */
export function tenantMayHost(tenant: Pick<Tenant, "grantedFeatures" | "orgPlan"> | null): boolean {
  return isSitesHostingEnabled() && tenant !== null && tenantMayUse(tenant, "site_hosting");
}

/** The same for a signed-in brand, read when it has to be. */
export async function brandMayHost(ctx: Pick<TenantContext, "tenantId">, load?: (id: string) => Promise<Tenant | null>): Promise<boolean> {
  return isSitesHostingEnabled() && (await brandCanUse(ctx, "site_hosting", load));
}
