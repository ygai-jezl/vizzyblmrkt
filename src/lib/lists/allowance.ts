import { getOrganisation, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { checkAllowance, type UsageDeps } from "@/lib/plans/usage";
import { planById } from "@/lib/plans/catalog";
import { readListsSetting } from "./definitions";
import { limitNotice } from "./words";

/**
 * The plan's lists allowance (piece E, group 3): Free keeps 3 lists in use per brand; Pro, Ultra,
 * Enterprise and self-hosted have no plan limit. Archived lists don't count (decision 8). It is
 * checked before making a list or bringing one back (List settings, or a restore in Settings ›
 * History), and nowhere else: never on adding people,
 * moving cards, a sign-up or an event, so a brand over the limit after a plan change keeps every
 * list working and only a new list waits. Plans off, or a count that fails, lets everything through.
 */

/** The brand's lists in use, from its one list_definitions document (one read). */
export async function countListsInUse(brand: Pick<TenantContext, "tenantId" | "region">, db?: FirestoreLike): Promise<number> {
  const ctx: TenantContext = { tenantId: brand.tenantId, region: brand.region, source: "system" };
  const { items } = await readListsSetting(ctx, db);
  return items.filter((l) => !l.archivedAt).length;
}

export type ListsRoom = { ok: true; used: number | null; limit: number | null } | { ok: false; used: number; limit: number; plan: string | null; message: string };

/** The plan's name for the notice, read only when the brand is at its limit. Null when it can't be read. */
async function planNameOf(ctx: TenantContext, deps: UsageDeps): Promise<string | null> {
  try {
    const tenant = await (deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db)))(ctx.tenantId);
    const org = tenant?.organisationId ? await getOrganisation(tenant.organisationId, deps.db) : null;
    return org ? (planById(org.plan)?.name ?? null) : null;
  } catch {
    return null;
  }
}

/** Whether the brand may have `more` (one unless said) more lists in use, with the notice to show when it may not. */
export async function roomForAList(ctx: TenantContext, deps: UsageDeps = {}, more = 1): Promise<ListsRoom> {
  const r = await checkAllowance(ctx, "lists", more, deps);
  if (r.allowed || r.used === null || r.limit === null) return { ok: true, used: r.used, limit: r.limit };
  const plan = await planNameOf(ctx, deps);
  return { ok: false, used: r.used, limit: r.limit, plan, message: limitNotice(plan ?? "Your plan", r.limit, r.used) };
}
