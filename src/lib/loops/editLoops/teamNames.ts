import { namesToHide } from "@/lib/team/names";
import { forTenant, getOrganisation, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

/** The most people whose names one learn reads, as namesToHide reads at most 100; the drafts' own people come first. */
const TEAM_MAX = 100;

/**
 * The brand's team by name, for the loops that take a teammate out of what they show wherever one is
 * named: whoever used these drafts, though they left since, whoever made the brand and its
 * organisation's owners, on this brand or not, and everyone with a membership row. Anyone else who
 * first signed in with this brand has no row, so they are known only once they use a draft. A read
 * that fails throws, so the learner tries again rather than learning with fewer names known. Server only.
 */
export async function teamNames(ctx: TenantContext, people: ReadonlyArray<string | null>, db?: FirestoreLike): Promise<string[]> {
  const [tenant, rows] = await Promise.all([getTenantById(ctx.tenantId, db), forTenant(ctx, db).members.find({ limit: TEAM_MAX })]);
  const org = tenant?.organisationId ? await getOrganisation(tenant.organisationId, db) : null;
  const names = await namesToHide(ctx, [...people, tenant?.ownerId, ...(org?.ownerIds ?? []), ...rows.map((r) => r.userId)]);
  if (!names) throw new Error("team_names_unread");
  return names;
}
