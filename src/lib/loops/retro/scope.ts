import type { TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import { zoneOf } from "@/lib/work/schedule";
import type { WorkBrand, WorkScope } from "@/lib/work/scope";

/**
 * The Work scope the weekly retro checks its cards with (learning loops step 6, decision 2 of the
 * plan): a card is checked as an add would be, in the home brand's region, before it is written.
 *
 * - The home brand's context, built from its registry record and never from a request, with
 *   `source: "system"`, so the tenant layer reads it as the system's own.
 * - The organisation view: a card may be a whole business task, as an owner's may.
 * - `operator: true`, since the retro runs for the people LOOPS_OPERATOR_EMAILS names and its
 *   measures may count this copy's own purposes, types and loop kinds.
 * - User id RETRO_USER_ID, which no person has: Work keeps a card's task as added by the person who
 *   adds it, so no row stores the retro as a person. It never deletes or imports, and isn't an owner.
 *
 * Pure: the caller reads the organisation and its brands (readHomeBrands) and passes them in.
 */

/** The user id the retro's scope carries: never a person's, and never stored as one. */
export const RETRO_USER_ID = "retro";

/** One of the home organisation's brands whose Work is kept under it, as readHomeBrands gives it. */
export interface RetroScopeBrand {
  id: string;
  name: string;
  region: Region;
  timeZone: string | null;
  suspended: boolean;
}

/**
 * The scope for the home organisation, or null when the home brand isn't among its brands or is
 * suspended. `org` is the organisation's record, or null for a brand on its own (org_<brandId>).
 * The home brand comes first; suspended brands are left out, with what is for them.
 */
export function retroScope(home: { organisationId: string; brandId: string }, org: { name: string; brandIds: readonly string[] } | null, brands: readonly RetroScopeBrand[]): WorkScope | null {
  const homeBrand = brands.find((b) => b.id === home.brandId);
  if (!homeBrand || homeBrand.suspended) return null;
  if (org && !org.brandIds.includes(home.brandId)) return null;
  const asWork = (b: RetroScopeBrand): WorkBrand => ({ id: b.id, name: b.name, region: b.region, timeZone: zoneOf(b.timeZone), repos: [] });
  const session = asWork(homeBrand);
  const others = brands.filter((b) => b.id !== home.brandId && (!org || org.brandIds.includes(b.id)));
  const ctx: TenantContext = { tenantId: homeBrand.id, region: homeBrand.region, source: "system", userId: RETRO_USER_ID };
  return {
    ctx,
    actor: { kind: "person" },
    userId: RETRO_USER_ID,
    organisationId: home.organisationId,
    organisationName: org?.name ?? null,
    standalone: org === null,
    owner: false,
    view: "organisation",
    oneBrand: org ? org.brandIds.length === 1 : true,
    session,
    brands: [session, ...others.filter((b) => !b.suspended).map(asWork)],
    stoppedBrandIds: others.filter((b) => b.suspended).map((b) => b.id),
    canDelete: false,
    canImport: false,
    operator: true,
  };
}
