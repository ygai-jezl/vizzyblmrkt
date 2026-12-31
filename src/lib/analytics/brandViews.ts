import type { TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import { errorKind } from "./anonymise";
import { mirrorTable, mirrorTarget, runMirrorQuery, type MirrorTarget } from "./bigquery";

/**
 * The views of a brand's forms, for Delete a brand (Work task 81, src/lib/brands/delete.ts): the rows
 * the app writes to `widget_views` itself. The mirror of its sign-ups and email events isn't here:
 * those follow their Firestore rows (./anonymise.ts).
 *
 * BigQuery can't delete a row in its first 30 minutes. A brand has been stopped for a day by then and
 * takes no views, so none is that new.
 */

type Brand = Pick<TenantContext, "tenantId" | "region">;

export interface BrandViewsStore {
  /** Whether this copy keeps views for the region. */
  ready(region: Region): boolean;
  count(brand: Brand): Promise<number>;
  /** Throws when any is left. */
  deleteAll(brand: Brand): Promise<void>;
}

/** The project and the brand's region's dataset, as the app has them. */
function targetOf(brand: Brand): MirrorTarget {
  if (!brand.tenantId) throw new Error("views_need_a_brand");
  const target = mirrorTarget(brand.region);
  if (!target) throw new Error("views_not_configured");
  return target;
}

export const brandViewsStore: BrandViewsStore = {
  ready: (region) => mirrorTarget(region) !== null,

  async count(brand) {
    const target = targetOf(brand);
    try {
      const [row] = await runMirrorQuery(target, `SELECT COUNT(*) AS views FROM ${mirrorTable(target, "widget_views")} WHERE tenant_id = @tenant_id`, { tenant_id: brand.tenantId });
      return Number(row?.views ?? 0);
    } catch (err) {
      // The table was never made, so nothing was ever written to it. A dataset that isn't there is an error.
      if (errorKind(err) === "no_table") return 0;
      throw err;
    }
  },

  async deleteAll(brand) {
    if (!(await this.count(brand))) return;
    const target = targetOf(brand);
    await runMirrorQuery(target, `DELETE FROM ${mirrorTable(target, "widget_views")} WHERE tenant_id = @tenant_id`, { tenant_id: brand.tenantId });
    if (await this.count(brand)) throw new Error("views_left");
  },
};
