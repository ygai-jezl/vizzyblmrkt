import { siteAddressOwner, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { siteAddressFrom, siteAddressProblem } from "@/lib/types/siteAddress";

/**
 * The address name offered to a brand that has none yet (learning line site_address_name): its own
 * name in plain letters, with a number after it when another brand has that one. A person can change
 * it before they take it. "" when the brand's name has no plain letters to make one from, or the
 * names can't be looked up: then the person types their own.
 */
export async function suggestSiteAddress(ctx: Pick<TenantContext, "tenantId">, brand: Pick<Tenant, "tenantName"> | null, deps: { controlDb?: FirestoreLike } = {}): Promise<string> {
  const base = siteAddressFrom(brand?.tenantName ?? "");
  if (!base) return "";
  try {
    for (const name of [base, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base}-${n}`)]) {
      if (siteAddressProblem(name)) continue;
      const owner = await siteAddressOwner(name, deps.controlDb);
      if (owner === null || owner === ctx.tenantId) return name;
    }
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[site_addresses] no name suggested", tenantId: ctx.tenantId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
  return "";
}
