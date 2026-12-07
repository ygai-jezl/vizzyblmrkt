import type { TenantRole } from "@/lib/types/tenantUser";
import { adminAuth } from "./adminAuth";

/**
 * An account as Firebase Auth holds it now, read live (K's Work slice, plan decision 5): whether it
 * is turned off, and the brand and role its claims give it (the brand it first signed in with, which
 * has no `tenant_users` row). A Work key reads this on every call for its home brand, because a
 * session's claims last up to 5 days and no role can be lowered today (ADR-0003 P2).
 *
 * Reads only: nothing here verifies a token, makes a session or sets a claim (ADR-0014's one door
 * stays src/lib/auth/session.ts).
 */
export interface LiveAccount {
  disabled: boolean;
  /** The brand its claims put it on, or null. */
  tenantId: string | null;
  role: TenantRole | null;
}

/** Reads an account by user id: null when Auth has no such account. */
export type LiveAccountLookup = (uid: string) => Promise<LiveAccount | null>;

/** The account now, or null when Auth has none. Throws when Auth can't be read, so nothing is decided on it. */
export const liveAccountOf: LiveAccountLookup = async (uid) => {
  try {
    const u = await adminAuth().getUser(uid);
    const claims = (u.customClaims ?? {}) as { tenant_id?: unknown; role?: unknown };
    return {
      disabled: u.disabled === true,
      tenantId: typeof claims.tenant_id === "string" ? claims.tenant_id : null,
      role: claims.role === "admin" || claims.role === "member" ? claims.role : null,
    };
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "auth/user-not-found") return null;
    throw err;
  }
};

/** Reads an account's verified address by user id: null when it has none Auth vouches for. */
export type LiveAddressLookup = (uid: string) => Promise<string | null>;

/**
 * An account's address as Firebase Auth holds it now, only when Auth says the address was verified
 * and the account is turned on: null for no account, no address, an unverified one or a turned off
 * account. Throws when Auth can't be read, so nothing is decided on it. For the weekly retro
 * (learning loops step 6), which checks each run that the person who picked where it writes still
 * runs the copy (isLoopsOperatorUser in src/lib/loops/operators.ts). Apart from liveAccountOf, so a
 * Work key's check (src/lib/work/keys/auth.ts) never reads or keeps an address.
 */
export const liveAddressOf: LiveAddressLookup = async (uid) => {
  try {
    const u = await adminAuth().getUser(uid);
    if (u.disabled === true || u.emailVerified !== true || typeof u.email !== "string" || !u.email.trim()) return null;
    return u.email.trim();
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "auth/user-not-found") return null;
    throw err;
  }
};
