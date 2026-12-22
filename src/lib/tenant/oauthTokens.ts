import { getDb, isAlreadyExists } from "./firestore";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type { FirestoreLike } from "./types";
import { OAuthTokenSchema, SIGN_IN_SERVERS, type OAuthToken, type SignInServer } from "@/lib/oauth/types";

/**
 * The tokens Sign in with YouGrow's connections hold (website builder 9): `oauth_tokens/{fingerprint}`
 * in the control plane, under the SHA-256 of the token, never the token itself.
 *
 * - Read by id on every call (the servers cache it a minute), and by equality on `grantId` to end a
 *   connection: one field, so no composite index.
 * - A refresh token gives the next pair once: `spendRefreshToken` marks it used in a transaction and
 *   says whether a second use is a race (within the window, once, while it is unexpired) or a reuse
 *   (after it, or any use past the one race).
 * - Each row goes by the TTL policy on `ttlAt`, a Date at its expiry.
 */

export const OAUTH_TOKENS = "oauth_tokens";

const ID = /^[0-9a-f]{64}$/;
const PAGE = 300;

function controlDb(db?: FirestoreLike): FirestoreLike {
  return db ?? (getDb() as unknown as FirestoreLike);
}

/** Keep tokens under their fingerprints. Throws TenantIsolationError if one is taken. */
export async function saveOAuthTokens(rows: ReadonlyArray<{ id: string; token: OAuthToken }>, db?: FirestoreLike): Promise<void> {
  const store = controlDb(db);
  for (const { id, token } of rows) {
    if (typeof id !== "string" || !ID.test(id)) throw new TenantValidationError("bad_oauth_token:id");
    const r = OAuthTokenSchema.safeParse(token);
    if (!r.success) throw new TenantValidationError(`bad_oauth_token:${r.error.issues[0]?.path.join(".") ?? "shape"}`);
    try {
      await store.collection(OAUTH_TOKENS).doc(id).create({ ...r.data, ttlAt: new Date(r.data.expiresAt) });
    } catch (err) {
      if (isAlreadyExists(err)) throw new TenantIsolationError(`${OAUTH_TOKENS} id already exists`);
      throw err;
    }
  }
}

/** A token by its fingerprint, or null. */
export async function getOAuthToken(id: string, db?: FirestoreLike): Promise<OAuthToken | null> {
  if (typeof id !== "string" || !ID.test(id)) return null;
  const snap = await controlDb(db).collection(OAUTH_TOKENS).doc(id).get();
  const r = snap.exists ? OAuthTokenSchema.safeParse(snap.data()) : null;
  return r && r.success ? r.data : null;
}

export type RefreshUse =
  | { state: "missing" | "expired" }
  /** First use: it is marked used now. */
  | { state: "fresh"; token: OAuthToken }
  /** Used once before, within the race window: two calls refreshed at once. It is marked raced now. */
  | { state: "race"; token: OAuthToken }
  /** Used before, after the window, or a third time: as a stolen token would be. */
  | { state: "reused"; token: OAuthToken };

/** Use a refresh token, in one transaction. */
export async function spendRefreshToken(id: string, now: Date, raceMs: number, db?: FirestoreLike): Promise<RefreshUse> {
  if (typeof id !== "string" || !ID.test(id)) return { state: "missing" };
  const store = controlDb(db);
  const ref = store.collection(OAUTH_TOKENS).doc(id);
  return store.runTransaction(async (txn): Promise<RefreshUse> => {
    const snap = await txn.get(ref);
    const r = snap.exists ? OAuthTokenSchema.safeParse(snap.data()) : null;
    if (!r || !r.success || r.data.kind !== "refresh") return { state: "missing" };
    const token = r.data;
    const expired = Date.parse(token.expiresAt) <= now.getTime();
    if (token.usedAt !== null) {
      // One race only, so a copy replayed inside the window can't keep a chain of its own.
      if (now.getTime() - Date.parse(token.usedAt) > raceMs || token.racedAt || expired) return { state: "reused", token };
      const racedAt = now.toISOString();
      txn.update(ref, { racedAt });
      return { state: "race", token: { ...token, racedAt } };
    }
    if (expired) return { state: "expired" };
    const usedAt = now.toISOString();
    txn.update(ref, { usedAt });
    return { state: "fresh", token: { ...token, usedAt } };
  });
}

/** Remove one token, as an app handing it back does. True when there was one. */
export async function deleteOAuthToken(id: string, db?: FirestoreLike): Promise<boolean> {
  if (typeof id !== "string" || !ID.test(id)) return false;
  const ref = controlDb(db).collection(OAUTH_TOKENS).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.delete();
  return true;
}

/**
 * Remove every token a connection holds, a page at a time, or only those for one server (an app
 * handing back its refresh token for that server). Returns how many went.
 */
export async function deleteOAuthTokensOfGrant(grantId: string, db?: FirestoreLike, server?: SignInServer): Promise<number> {
  if (typeof grantId !== "string" || !/^wk_[a-z2-7]{20}$/.test(grantId)) throw new TenantValidationError("bad_oauth_token:grant");
  if (server !== undefined && !(SIGN_IN_SERVERS as readonly string[]).includes(server)) throw new TenantValidationError("bad_oauth_token:server");
  const store = controlDb(db);
  let gone = 0;
  for (;;) {
    let q = store.collection(OAUTH_TOKENS).where("grantId", "==", grantId);
    if (server !== undefined) q = q.where("server", "==", server);
    const snap = await q.limit(PAGE).get();
    if (!snap.docs.length) return gone;
    for (const d of snap.docs) await store.collection(OAUTH_TOKENS).doc(d.id).delete();
    gone += snap.docs.length;
    if (snap.docs.length < PAGE) return gone;
  }
}
