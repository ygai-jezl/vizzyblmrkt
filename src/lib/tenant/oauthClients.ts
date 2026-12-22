import { getDb, isAlreadyExists } from "./firestore";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type { FirestoreLike } from "./types";
import { OAuthClientSchema, SIGN_IN_LIMITS, fingerprint, type OAuthClient } from "@/lib/oauth/types";

/**
 * The apps Sign in with YouGrow knows (website builder 9): `oauth_clients/{fingerprint}` in the
 * control plane, the fingerprint being the SHA-256 of the app's id, so an app's own page address
 * never becomes a document path.
 *
 * - An app that registered itself (`registered`) is made with an atomic create, so its id is never
 *   reused. Nobody signs in with it: it goes a day after it was made. Once used, a year after its
 *   last use, so an app that keeps its id can sign in again.
 * - An app's own page (`document`) is kept as read and written over at each fresh read. A sign in
 *   a day after the read reads it again; the copy itself goes 30 days after it, so it can still
 *   stand in while everyone's fresh reads are past their cap (src/lib/oauth/clientMetadata.ts).
 * - Read by id only. `ttlAt` is a Date for the TTL policy (infra/lifecycle/setup.sh ttl).
 *
 * Holds no secret: apps sign in with no secret, and their tokens are kept in oauth_tokens.
 */

export const OAUTH_CLIENTS = "oauth_clients";

function controlDb(db?: FirestoreLike): FirestoreLike {
  return db ?? (getDb() as unknown as FirestoreLike);
}

function parsed(data: Record<string, unknown> | undefined): OAuthClient | null {
  if (!data) return null;
  const r = OAuthClientSchema.safeParse(data);
  return r.success ? r.data : null;
}

function checked(client: OAuthClient): OAuthClient {
  const r = OAuthClientSchema.safeParse(client);
  if (!r.success) throw new TenantValidationError(`bad_oauth_client:${r.error.issues[0]?.path.join(".") ?? "shape"}`);
  return r.data;
}

/** Keep an app that registered itself. Throws TenantIsolationError if its id is taken. */
export async function createRegisteredClient(client: OAuthClient, db?: FirestoreLike): Promise<OAuthClient> {
  const c = checked(client);
  if (c.kind !== "registered") throw new TenantValidationError("bad_oauth_client:kind");
  const ttlAt = new Date(Date.parse(c.createdAt) + SIGN_IN_LIMITS.unusedAppMs);
  try {
    await controlDb(db).collection(OAUTH_CLIENTS).doc(fingerprint(c.clientId)).create({ ...c, ttlAt });
  } catch (err) {
    if (isAlreadyExists(err)) throw new TenantIsolationError(`${OAUTH_CLIENTS} id already exists`);
    throw err;
  }
  return c;
}

/** Keep an app's own page as just read, over any older read of it. */
export async function saveClientDocument(client: OAuthClient, db?: FirestoreLike): Promise<OAuthClient> {
  const c = checked(client);
  if (c.kind !== "document") throw new TenantValidationError("bad_oauth_client:kind");
  const ttlAt = new Date(Date.parse(c.createdAt) + SIGN_IN_LIMITS.appPageStoreMs);
  await controlDb(db).collection(OAUTH_CLIENTS).doc(fingerprint(c.clientId)).set({ ...c, ttlAt });
  return c;
}

/** An app by its id, or null when there is none or it doesn't read as one. */
export async function getOAuthClient(clientId: string, db?: FirestoreLike): Promise<OAuthClient | null> {
  if (typeof clientId !== "string" || !clientId || clientId.length > SIGN_IN_LIMITS.uriChars) return null;
  const snap = await controlDb(db).collection(OAUTH_CLIENTS).doc(fingerprint(clientId)).get();
  const c = snap.exists ? parsed(snap.data()) : null;
  return c && c.clientId === clientId ? c : null;
}

/**
 * Note that someone signed in with an app that registered itself, so it is kept a year from now.
 * An app's own page keeps its 30 days from its read. Gone apps change nothing.
 */
export async function noteClientUsed(clientId: string, at: Date, db?: FirestoreLike): Promise<void> {
  const ref = controlDb(db).collection(OAUTH_CLIENTS).doc(fingerprint(clientId));
  const snap = await ref.get();
  const c = snap.exists ? parsed(snap.data()) : null;
  if (!c || c.clientId !== clientId) return;
  const usedAt = at.toISOString();
  await ref.update(c.kind === "registered" ? { usedAt, ttlAt: new Date(at.getTime() + SIGN_IN_LIMITS.connectionMs) } : { usedAt });
}
