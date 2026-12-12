import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { teamMembersNow, type TeamUser } from "./names";

/**
 * Whether an address belongs to someone on this brand's team now: a Firebase Auth user with that
 * address who has a `tenant_users` row for the brand, or whose verified sign-in claims put them on
 * it (the same test as src/lib/team/names.ts). Used so a test sign-up's confirm email only ever
 * goes to the team's own inbox. Never throws: an answer it can't get counts as no.
 */

/** Looks a user up by address. The default asks Firebase Auth; tests pass their own. */
export type AddressLookup = (email: string) => Promise<TeamUser | null>;

async function firebaseByEmail(email: string): Promise<TeamUser | null> {
  const { adminAuth } = await import("@/lib/auth/adminAuth");
  try {
    const u = await adminAuth().getUserByEmail(email);
    const claimed = (u.customClaims as { tenant_id?: unknown } | undefined)?.tenant_id;
    return { uid: u.uid, displayName: u.displayName ?? null, email: u.email ?? null, tenantId: typeof claimed === "string" ? claimed : null };
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "auth/user-not-found") return null;
    throw err;
  }
}

export async function isTeamAddress(
  ctx: TenantContext,
  email: string | null | undefined,
  opts: { db?: FirestoreLike; byEmail?: AddressLookup } = {},
): Promise<boolean> {
  const address = email?.trim().toLowerCase();
  if (!address || !address.includes("@")) return false;
  try {
    const user = await (opts.byEmail ?? firebaseByEmail)(address);
    if (!user || user.email?.trim().toLowerCase() !== address) return false;
    const now = await teamMembersNow(ctx, [user.uid], { db: opts.db, lookup: async () => [user] });
    return now?.onTeam.has(user.uid) ?? false;
  } catch (err) {
    console.warn(`[team] address lookup failed for ${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    return false;
  }
}
