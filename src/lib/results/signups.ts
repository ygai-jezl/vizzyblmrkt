import { forTenant, type WhereClause } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ResultWeek } from "./week";

/**
 * Whose sign-ups a brand's one number counts (BRAND_RESULT_ENABLED): everybody who joined one of its
 * waitlists, however they did. Investors who asked for its updates join a launch too (the updates
 * list, src/lib/raise/updates/list.ts), but they aren't customers, so they are never in it.
 *
 * Deleting somebody deletes their sign-up, so nobody has to be taken off again.
 */

/** The brand's launches whose people are investors: its updates list, and any it has put away. */
export async function investorLaunches(ctx: TenantContext, db?: FirestoreLike): Promise<ReadonlySet<string>> {
  return new Set((await forTenant(ctx, db).campaigns.findFields([], { where: [["raiseUpdates", "==", true]], limit: 50 })).map((c) => c.id));
}

/** How many signed up in the week. Throws when they couldn't be counted. */
export async function countSignups(ctx: TenantContext, week: Pick<ResultWeek, "start" | "end">, db?: FirestoreLike): Promise<number> {
  const { signups } = forTenant(ctx, db);
  const inWeek: WhereClause[] = [["createdAt", ">=", week.start], ["createdAt", "<", week.end]];
  const [all, investors] = await Promise.all([
    signups.count(inWeek),
    // One launch's sign-ups are only indexed newest first, so that is how they are counted.
    investorLaunches(ctx, db).then((launches) => Promise.all([...launches].map((id) => signups.count([["campaignId", "==", id], ...inWeek], [["createdAt", "desc"]])))),
  ]);
  return Math.max(0, all - investors.reduce((sum, n) => sum + n, 0));
}
