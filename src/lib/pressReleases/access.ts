import { brandCanUse } from "@/lib/plans/brandAccess";
import { getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isPressReleasesEnabled } from "./flags";

/**
 * Whether this brand may write press releases (PRESS_RELEASES_ENABLED, then the brand's plan or its
 * grant). Every screen, route and tool of Vizzy's that makes, changes or approves one asks here. A
 * brand that may not keeps the ones it has, to read and copy.
 */
export async function mayWriteReleases(ctx: Pick<TenantContext, "tenantId">, db?: FirestoreLike): Promise<boolean> {
  return isPressReleasesEnabled() && (await brandCanUse(ctx, "press_releases", (id) => getTenantById(id, db)));
}
