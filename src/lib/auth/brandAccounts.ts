import type { Region, Tenant } from "@/lib/types/tenant";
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

/** A brand by its record, or by its id alone once that is gone. */
export type BrandOfAccounts = Pick<Tenant, "id"> & Partial<Pick<Tenant, "ownerId" | "signupLink">>;

/**
 * Whether this brand is an account's own. Its claims say which one is. A founder's name none when they
 * made their brand with a sign-up link and left before their sign-in was done: the brand's record says
 * that it is theirs, and the door puts it on them when they come back.
 */
function isItsOwn(brand: BrandOfAccounts, uid: string, claims: Readonly<Record<string, unknown>> | undefined): boolean {
  const named = claims?.tenant_id;
  return named ? named === brand.id : brand.signupLink !== undefined && brand.ownerId === uid;
}

/** The accounts whose own brand this is, by user id. Throws when Auth can't be read, so nobody is left out unsaid. */
export async function accountsOfBrand(brand: BrandOfAccounts): Promise<string[]> {
  const auth = adminAuth();
  const found: string[] = [];
  let next: string | undefined;
  do {
    const page = await auth.listUsers(PAGE, next);
    for (const user of page.users) if (isItsOwn(brand, user.uid, user.customClaims)) found.push(user.uid);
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
export async function rehomeAccount(uid: string, from: BrandOfAccounts, to: NextHome | null): Promise<"moved" | "deleted" | "left"> {
  const auth = adminAuth();
  try {
    const { customClaims } = await auth.getUser(uid);
    if (!isItsOwn(from, uid, customClaims)) return "left";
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
