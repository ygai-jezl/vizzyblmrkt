import { brandCanUse } from "@/lib/plans/brandAccess";
import { getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isCarouselsEnabled } from "./flags";

/**
 * Whether this brand may make LinkedIn carousels, and the posts that stand on their own to hold them
 * (CAROUSELS_ENABLED, then the brand's plan or its grant). Every screen, route and tool of Vizzy's
 * that makes or changes one asks here. A brand that may not keeps the carousels already on its posts.
 */
export async function mayMakeCarousels(ctx: Pick<TenantContext, "tenantId">, db?: FirestoreLike, read: (id: string) => Promise<Tenant | null> = (id) => getTenantById(id, db)): Promise<boolean> {
  return isCarouselsEnabled() && (await brandCanUse(ctx, "carousels", read));
}
