import type { Region } from "@/lib/types/tenant";
import type { TenantRole } from "@/lib/types/tenantUser";
import { adminAuth } from "./adminAuth";

/**
 * The accounts of one brand's own people, for stopping the brand (src/lib/brands/stop.ts) and
 * deleting it (src/lib/brands/delete.ts). An account's own brand is in its claims, which nothing can
 * search, so finding them reads every account the copy has, a page at a time. Someone who only
 * joined the brand has another one of their own: they aren't listed, and the brand simply leaves
 * their list.
 */

const PAGE = 1000;

/** The accounts whose own brand this is, by user id. Throws when Auth can't be read, so nobody is left out unsaid. */
export async function accountsOfBrand(tenantId: string): Promise<string[]> {
  const auth = adminAuth();
  const found: string[] = [];
  let next: string | undefined;
  do {
    const page = await auth.listUsers(PAGE, next);
    for (const user of page.users) if (user.customClaims?.tenant_id === tenantId) found.push(user.uid);
    next = page.pageToken;
  } while (next);
  return found;
}

/** End every sign-in of these accounts, on every device. One that fails doesn't keep the rest signed in. */
export async function signOutAccounts(uids: readonly string[]): Promise<{ signedOut: number; failed: number; code?: string }> {
  const auth = adminAuth();
  let failed = 0;
  let code: string | undefined;
  for (const uid of uids) {
    try {
      await auth.revokeRefreshTokens(uid);
    } catch (err) {
      const why = (err as { code?: unknown } | null)?.code;
      // Deleted since it was listed: no session is left to end.
      if (why === "auth/user-not-found") continue;
      failed += 1;
      code = typeof why === "string" ? why : "unknown";
    }
  }
  return { signedOut: uids.length - failed, failed, ...(code ? { code } : {}) };
}

/** The brand an account belongs to next, as its claims name it. */
export interface NextHome {
  tenantId: string;
  region: Region;
  role: TenantRole;
}

/**
 * Take an account away from a brand that is being deleted: make `to` its own brand, or delete it
 * when it has nowhere else to be. "left": it is gone already, or its own brand is another one by now,
 * so it is left as it is.
 */
export async function rehomeAccount(uid: string, from: string, to: NextHome | null): Promise<"moved" | "deleted" | "left"> {
  const auth = adminAuth();
  try {
    const { customClaims } = await auth.getUser(uid);
    if (customClaims?.tenant_id !== from) return "left";
    if (!to) {
      await auth.deleteUser(uid);
      return "deleted";
    }
    // Its other claims say how it signs in, and stay.
    await auth.setCustomUserClaims(uid, { ...customClaims, tenant_id: to.tenantId, region: to.region, role: to.role });
    return "moved";
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "auth/user-not-found") return "left";
    throw err;
  }
}
