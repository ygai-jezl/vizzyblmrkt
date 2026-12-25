import { A_TEAM_MEMBER, teamMembersNow } from "@/lib/team/names";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

/** The most team members whose names one learn reads, as teamMembersNow reads at most 100; the drafts' own people come first. */
const TEAM_MAX = 100;

/**
 * The brand's team by name, for the loops that take a teammate out of what they show however the
 * name is written: whoever used these drafts, and everyone with a membership row. A read that fails
 * throws, so the learner tries again rather than learning with fewer names known. Server only.
 */
export async function teamNames(ctx: TenantContext, people: ReadonlyArray<string | null>, db?: FirestoreLike): Promise<string[]> {
  const rows = await forTenant(ctx, db).members.find({ limit: TEAM_MAX });
  const team = await teamMembersNow(ctx, [...people, ...rows.map((r) => r.userId)], { ...(db ? { db } : {}), addresses: false });
  if (!team) throw new Error("team_names_unread");
  return Object.values(team.names).filter((n) => n !== A_TEAM_MEMBER);
}
