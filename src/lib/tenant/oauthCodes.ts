import { getDb, isAlreadyExists } from "./firestore";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type { FirestoreLike } from "./types";
import { OAuthCodeSchema, type OAuthCode } from "@/lib/oauth/types";

/**
 * Sign in with YouGrow's waiting Allow pages and one time codes (website builder 9):
 * `oauth_codes/{fingerprint}` in the control plane, under the SHA-256 of the secret the browser or
 * the app holds, never the secret itself.
 *
 * - A `request` is made when a signed in person sees an Allow page, and is taken once by their
 *   click. A `code` is made by that click and taken once by the app's token request.
 * - Taking one is a transaction: a used, expired or other kind of row gives nothing, and the first
 *   take marks it used, so two takes never both succeed.
 * - Read by id only. Each row goes by the TTL policy on `ttlAt`, a Date at its expiry.
 */

export const OAUTH_CODES = "oauth_codes";

const ID = /^[0-9a-f]{64}$/;

function controlDb(db?: FirestoreLike): FirestoreLike {
  return db ?? (getDb() as unknown as FirestoreLike);
}

function checkId(id: string): void {
  if (typeof id !== "string" || !ID.test(id)) throw new TenantValidationError("bad_oauth_code:id");
}

/** Keep a request or a code under its secret's fingerprint. */
export async function createOAuthCode(id: string, code: OAuthCode, db?: FirestoreLike): Promise<OAuthCode> {
  checkId(id);
  const r = OAuthCodeSchema.safeParse(code);
  if (!r.success) throw new TenantValidationError(`bad_oauth_code:${r.error.issues[0]?.path.join(".") ?? "shape"}`);
  try {
    await controlDb(db).collection(OAUTH_CODES).doc(id).create({ ...r.data, ttlAt: new Date(r.data.expiresAt) });
  } catch (err) {
    if (isAlreadyExists(err)) throw new TenantIsolationError(`${OAUTH_CODES} id already exists`);
    throw err;
  }
  return r.data;
}

export type TakenCode =
  | { ok: true; code: OAuthCode }
  | { ok: false; why: "missing" | "expired" }
  /** Taken before: the code it was, so a second use of a code can end what the first made. */
  | { ok: false; why: "used"; code: OAuthCode }
  /** Refused by the caller's check, and left as it was: `reason` is the check's answer. */
  | { ok: false; why: "refused"; reason: string; code: OAuthCode };

/**
 * Take a request or a code once, in a transaction. `refuse`, when given, looks at an unused,
 * unexpired one first: a reason leaves it untaken, so a caller who can't prove it is the app the
 * code was made for can't use it up.
 */
export async function takeOAuthCode(id: string, kind: OAuthCode["kind"], now: Date, db?: FirestoreLike, refuse?: (code: OAuthCode) => string | null): Promise<TakenCode> {
  if (typeof id !== "string" || !ID.test(id)) return { ok: false, why: "missing" };
  const store = controlDb(db);
  const ref = store.collection(OAUTH_CODES).doc(id);
  return store.runTransaction(async (txn): Promise<TakenCode> => {
    const snap = await txn.get(ref);
    const r = snap.exists ? OAuthCodeSchema.safeParse(snap.data()) : null;
    if (!r || !r.success || r.data.kind !== kind) return { ok: false, why: "missing" };
    if (r.data.usedAt !== null) return { ok: false, why: "used", code: r.data };
    if (Date.parse(r.data.expiresAt) <= now.getTime()) return { ok: false, why: "expired" };
    const reason = refuse ? refuse(r.data) : null;
    if (reason !== null) return { ok: false, why: "refused", reason, code: r.data };
    const usedAt = now.toISOString();
    txn.update(ref, { usedAt });
    return { ok: true, code: { ...r.data, usedAt } };
  });
}

/** A request or a code by id, without taking it: the Allow page reads its request to draw itself. */
export async function getOAuthCode(id: string, db?: FirestoreLike): Promise<OAuthCode | null> {
  if (typeof id !== "string" || !ID.test(id)) return null;
  const snap = await controlDb(db).collection(OAUTH_CODES).doc(id).get();
  const r = snap.exists ? OAuthCodeSchema.safeParse(snap.data()) : null;
  return r && r.success ? r.data : null;
}
