import { brandWorkHome, getOrganisation, getTenantById, isBrandAdminByRow } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Organisation } from "@/lib/types/organisation";
import type { Tenant } from "@/lib/types/tenant";
import { isPlansEnabled } from "@/lib/plans/flags";
import { isLoopsOperatorUser } from "../operators";
import type { RetroHomeLost, RetroLaneDoc } from "./types";

/**
 * Where the weekly retro writes (learning loops step 6, decision 2 of the plan): one home
 * organisation, picked in Settings › Loops by one of its owners who runs the copy (or, on a copy
 * with plans off or for a brand on its own, the brand's admin), and checked again every run.
 * Server only; every read is through src/lib/tenant, and nothing here writes.
 */

export type RetroHome = NonNullable<RetroLaneDoc["home"]>;

/** Why a person can't pick a brand as where the retro writes. */
export type HomePickRefusal = "no_brand" | "no_work_home" | "not_owner";

/**
 * Whether this person may pick their session brand as where the retro writes: the brand is live and
 * its Work is kept under an organisation, and they own that organisation, or are the brand's admin
 * on a copy with plans off or for a brand on its own. The caller has checked they run the copy
 * (an operator). Answers the organisation it would write into.
 */
export async function mayPickRetroHome(
  person: { userId: string; tenantId: string; role?: "admin" | "member" },
  db?: FirestoreLike,
): Promise<{ ok: true; organisationId: string; organisationName: string; brandName: string } | { ok: false; why: HomePickRefusal }> {
  const brand = await getTenantById(person.tenantId, db);
  if (!brand || brand.status === "suspended") return { ok: false, why: "no_brand" };
  const organisationId = await brandWorkHome(brand, db);
  if (!organisationId) return { ok: false, why: "no_work_home" };
  if (!brand.organisationId) {
    return person.role === "admin" ? { ok: true, organisationId, organisationName: brand.tenantName, brandName: brand.tenantName } : { ok: false, why: "not_owner" };
  }
  const org = await getOrganisation(organisationId, db);
  if (!org || !org.brandIds.includes(brand.id)) return { ok: false, why: "no_work_home" };
  const may = org.ownerIds.includes(person.userId) || (!isPlansEnabled() && person.role === "admin");
  return may ? { ok: true, organisationId, organisationName: org.name, brandName: brand.tenantName } : { ok: false, why: "not_owner" };
}

/** The home as a run found it: the brand's record and its organisation's (null for a brand on its own). */
export type HomeChecked = { ok: true; brand: Tenant; organisation: Organisation | null } | { ok: false; lost: RetroHomeLost };

/** The setter is the brand's admin: a `tenant_users` row with role admin, or the brand's own owner. */
async function brandAdmin(userId: string, brand: Tenant, db?: FirestoreLike): Promise<boolean> {
  return brand.ownerId === userId || (await isBrandAdminByRow(userId, brand.id, db));
}

/**
 * The home checked again, as every run does: the brand is still there and live, its Work is still
 * kept under the home organisation, the person who picked it is still an owner of it (or the brand's
 * admin, where that was enough to pick it), and still runs the copy (their verified address is one
 * LOOPS_OPERATOR_EMAILS names, read live). Any of these failing loses the home, with why. Throws
 * when a store or Auth can't be read, so a home is never lost on a failed read.
 */
export async function checkRetroHome(home: RetroHome, deps: { controlDb?: FirestoreLike; operatorLookup?: (uid: string) => Promise<string | null> } = {}): Promise<HomeChecked> {
  const db = deps.controlDb;
  const brand = await getTenantById(home.brandId, db);
  if (!brand || brand.status === "suspended") return { ok: false, lost: "brand_missing" };
  if ((await brandWorkHome(brand, db)) !== home.organisationId) return { ok: false, lost: "brand_moved" };
  let organisation: Organisation | null = null;
  let owner: boolean;
  if (brand.organisationId) {
    organisation = await getOrganisation(home.organisationId, db);
    if (!organisation || !organisation.brandIds.includes(brand.id)) return { ok: false, lost: "brand_moved" };
    owner = organisation.ownerIds.includes(home.setBy) || (!isPlansEnabled() && (await brandAdmin(home.setBy, brand, db)));
  } else {
    owner = await brandAdmin(home.setBy, brand, db);
  }
  if (!owner) return { ok: false, lost: "not_owner" };
  if (!(await isLoopsOperatorUser(home.setBy, deps.operatorLookup))) return { ok: false, lost: "not_operator" };
  return { ok: true, brand, organisation };
}
