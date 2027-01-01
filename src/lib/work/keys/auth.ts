import { isClosedConnection } from "@/lib/connect/builders/signIn";
import { getTenantById, getTenantMembership, getWorkKey, touchWorkKey, type TenantContext } from "@/lib/tenant";
import { getOAuthToken } from "@/lib/tenant/oauthTokens";
import type { FirestoreLike } from "@/lib/tenant/types";
import { ACCESS_TOKEN_PREFIX, fingerprint, isSecretShape, type OAuthToken, type SignInServer } from "@/lib/oauth/types";
import { liveAccountOf, type LiveAccount, type LiveAccountLookup } from "@/lib/auth/liveAccount";
import type { Tenant } from "@/lib/types/tenant";
import type { TenantRole } from "@/lib/types/tenantUser";
import { isMcpSignInEnabled } from "../flags";
import { bearerOf, checkWorkKeySecret, parseWorkKey } from "./token";
import { keyOpens, signInEnding, type WorkKey, type WorkKeyPermission } from "./types";
import { WORK_KEY_MESSAGES, type WorkKeyRefusal } from "./words";

/**
 * Who a Work key is (K's Work slice, plan decisions 2 and 5), read live on every call, never from
 * the request beyond the key itself:
 *
 * 1. The Bearer key's length, characters and checksum, with no read (a bad one is key_invalid).
 * 2. The key's record by id, cached 60 seconds; an unknown id is cached 10 seconds, as
 *    KEY_CACHE_MS and UNKNOWN_KEY_CACHE_MS in src/lib/connect/connectionAuth.ts.
 * 3. Its hash, checked in constant time. An unknown id and a wrong secret get the same answer.
 * 4. Only then its state: revoked or expired, each with its own code.
 * 5. Its brand, read now: missing or suspended is brand_unavailable.
 * 6. The person's account and their place on the brand's team. The account is read through
 *    Firebase Auth and cached 60 seconds, as the key is: a turned off account is account_disabled
 *    and one Auth no longer has is not_on_team, whatever brand rows it still has. Then the role: a
 *    `tenant_users` row, or for the brand they first signed in with (which has no row) the
 *    account's claims. Never the session's claims, which last up to 5 days.
 *
 * The answer is a TenantContext with `source: "work_key"`, the person's user id and role, and no
 * address: a key's context is never a loops operator's (isLoopsOperator needs a verified address).
 *
 * An app that signed in (website builder 9) sends a token to call with in place of a key, and only
 * to an MCP server that asks for it (`signIn`), while MCP_SIGN_IN_ENABLED is on. The token is
 * looked up by its fingerprint (cached as a key is), must be for that server and unexpired, then
 * its connection, a Work key record with `signIn`, is read through the key cache and checked as a
 * key is from step 4 on. A connection from an app builder whose AI connects with a key has ended
 * (src/lib/connect/builders/signIn.ts). Every token refusal is sign_in_ended, so nobody learns which
 * tokens exist.
 * With the switch off, or on a door that takes keys only, a token is refused as any string that
 * isn't a key is.
 * The limits come after this (the gate, src/lib/work/keys/http.ts), so a bad secret never uses up a
 * real key's allowance. Throws when the control plane or Auth can't be read: the caller answers 503.
 */

const KEY_CACHE_MS = 60_000;
const UNKNOWN_KEY_CACHE_MS = 10_000;
const MAX_CACHE_ENTRIES = 5_000;

const keyCache = new Map<string, { key: WorkKey | null; until: number }>();
/** Sign in tokens to call with, by fingerprint, cached as keys are. */
const tokenCache = new Map<string, { token: OAuthToken | null; until: number }>();
/** Each person's account as Auth gave it, by user id, cached as long as a key. */
const accountCache = new Map<string, { account: LiveAccount | null; until: number }>();

function remember(id: string, key: WorkKey | null, until: number): void {
  if (!keyCache.has(id) && keyCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = keyCache.keys().next().value;
    if (oldest !== undefined) keyCache.delete(oldest);
  }
  keyCache.set(id, { key, until });
}

/** Drop a key from this instance's cache (after a revoke). Other instances drop it within a minute. */
export function forgetWorkKey(keyId: string): void {
  keyCache.delete(keyId);
}

/**
 * Drop a connection's sign in tokens from this instance's cache (after they were deleted): on one
 * server, or all when none is named. Other instances drop them within a minute.
 */
export function forgetSignInTokens(grantId: string, server?: SignInServer): void {
  for (const [id, hit] of tokenCache) {
    if (hit.token && hit.token.grantId === grantId && (!server || hit.token.server === server)) tokenCache.delete(id);
  }
}

/** Drop one sign in token from this instance's cache (after a revoke). */
export function forgetSignInToken(id: string): void {
  tokenCache.delete(id);
}

/** Test helper. */
export function __resetWorkKeyCaches(): void {
  keyCache.clear();
  accountCache.clear();
  tokenCache.clear();
}

export interface WorkKeyAuthDeps {
  controlDb?: FirestoreLike;
  /** Reads an account as Firebase Auth holds it now (tests pass their own). */
  account?: LiveAccountLookup;
  now?: () => Date;
}

export type WorkKeyAuthStatus = 401 | 403;

export type WorkKeyAuth =
  /** `via`: a key, or a token an app got by signing in. */
  | { ok: true; key: WorkKey; brand: Tenant; ctx: TenantContext; via: "key" | "sign_in" }
  | { ok: false; status: WorkKeyAuthStatus; error: WorkKeyRefusal; message: string };

const STATUS: Record<"key_invalid" | "key_expired" | "key_revoked" | "account_disabled" | "not_on_team" | "brand_unavailable" | "sign_in_ended", WorkKeyAuthStatus> = {
  key_invalid: 401,
  sign_in_ended: 401,
  key_expired: 401,
  key_revoked: 401,
  account_disabled: 401,
  not_on_team: 403,
  brand_unavailable: 403,
};

function refused(error: keyof typeof STATUS): Extract<WorkKeyAuth, { ok: false }> {
  return { ok: false, status: STATUS[error], error, message: WORK_KEY_MESSAGES[error] };
}

async function keyById(id: string, nowMs: number, db?: FirestoreLike): Promise<WorkKey | null> {
  const hit = keyCache.get(id);
  if (hit && hit.until > nowMs) return hit.key;
  const key = await getWorkKey(id, db);
  remember(id, key, nowMs + (key ? KEY_CACHE_MS : UNKNOWN_KEY_CACHE_MS));
  return key;
}

/** The person's account as Auth holds it, read at most once a minute on each instance. */
async function accountOf(userId: string, nowMs: number, deps: WorkKeyAuthDeps): Promise<LiveAccount | null> {
  const hit = accountCache.get(userId);
  if (hit && hit.until > nowMs) return hit.account;
  const account = await (deps.account ?? liveAccountOf)(userId);
  if (!accountCache.has(userId) && accountCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = accountCache.keys().next().value;
    if (oldest !== undefined) accountCache.delete(oldest);
  }
  accountCache.set(userId, { account, until: nowMs + KEY_CACHE_MS });
  return account;
}

/**
 * The person's role on the brand, read live, or why they have none. Their account comes first, for
 * every brand: a turned off or deleted account stops the key even where a `tenant_users` row is
 * left, as the keys page shows it stopped.
 */
async function roleOn(userId: string, brandId: string, nowMs: number, deps: WorkKeyAuthDeps): Promise<{ ok: true; role: TenantRole } | { ok: false; why: "account_disabled" | "not_on_team" }> {
  const [row, account] = await Promise.all([getTenantMembership(userId, brandId, deps.controlDb), accountOf(userId, nowMs, deps)]);
  if (!account) return { ok: false, why: "not_on_team" };
  if (account.disabled) return { ok: false, why: "account_disabled" };
  if (row) return { ok: true, role: row.role };
  if (account.tenantId !== brandId) return { ok: false, why: "not_on_team" };
  return { ok: true, role: account.role ?? "member" };
}

async function tokenById(id: string, nowMs: number, db?: FirestoreLike): Promise<OAuthToken | null> {
  const hit = tokenCache.get(id);
  if (hit && hit.until > nowMs) return hit.token;
  const token = await getOAuthToken(id, db);
  if (!tokenCache.has(id) && tokenCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
  tokenCache.set(id, { token, until: nowMs + (token ? KEY_CACHE_MS : UNKNOWN_KEY_CACHE_MS) });
  return token;
}

/** Steps 5 and 6 for a key or a connection: its brand, then its person's place there, read live. */
async function actingAs(key: WorkKey, now: Date, deps: WorkKeyAuthDeps, via: "key" | "sign_in"): Promise<WorkKeyAuth> {
  const brand = await getTenantById(key.brandId, deps.controlDb);
  if (!brand || brand.status === "suspended") return refused("brand_unavailable");
  const place = await roleOn(key.userId, brand.id, now.getTime(), deps);
  if (!place.ok) return refused(place.why);
  return { ok: true, key, brand, ctx: { tenantId: brand.id, region: brand.region, userId: key.userId, role: place.role, source: "work_key" }, via };
}

/**
 * A sign in token for `server`, to its connection. A token made since the connection was last read here
 * may come from a sign in that changed it, so it is read again once: a second server's token works on
 * every instance at once, and so does what the person chose this time (its access, Products).
 */
async function authenticateSignIn(bearer: string, server: SignInServer, now: Date, deps: WorkKeyAuthDeps): Promise<WorkKeyAuth> {
  const nowMs = now.getTime();
  const token = await tokenById(fingerprint(bearer), nowMs, deps.controlDb);
  if (!token || token.kind !== "access" || token.server !== server || Date.parse(token.expiresAt) <= nowMs) return refused("sign_in_ended");
  let key = await keyById(token.grantId, nowMs, deps.controlDb);
  const readAt = (keyCache.get(token.grantId)?.until ?? nowMs) - KEY_CACHE_MS;
  if (key && (!keyOpens(key, server) || Date.parse(token.createdAt) > readAt)) {
    key = await getWorkKey(token.grantId, deps.controlDb);
    remember(token.grantId, key, nowMs + (key ? KEY_CACHE_MS : UNKNOWN_KEY_CACHE_MS));
  }
  if (!key || !key.signIn || key.signIn.client !== token.clientId || isClosedConnection(key) || key.revokedAt !== null || key.hash === "" || Date.parse(key.expiresAt) <= nowMs || !keyOpens(key, server)) {
    return refused("sign_in_ended");
  }
  // Made before this server's tokens were last ended: refused, even if it outran the deletes.
  if ((token.ending ?? 0) < signInEnding(key, server)) return refused("sign_in_ended");
  return actingAs(key, now, deps, "sign_in");
}

/**
 * An `Authorization` header to the key, its live brand and a context that acts as its person. With
 * `signIn`, an MCP server's own name, a sign in token for that server is taken too while
 * MCP_SIGN_IN_ENABLED is on.
 */
export async function authenticateWorkKey(authorization: string | null, deps: WorkKeyAuthDeps = {}, o: { signIn?: SignInServer } = {}): Promise<WorkKeyAuth> {
  const bearer = bearerOf(authorization);
  if (o.signIn && isSecretShape(bearer, ACCESS_TOKEN_PREFIX) && isMcpSignInEnabled()) {
    return authenticateSignIn(bearer, o.signIn, (deps.now ?? (() => new Date()))(), deps);
  }
  const parts = parseWorkKey(bearer);
  if (!parts) return refused("key_invalid");
  const now = (deps.now ?? (() => new Date()))();
  const key = await keyById(parts.keyId, now.getTime(), deps.controlDb);
  if (!key) return refused("key_invalid");
  const secret = checkWorkKeySecret(key, parts.keyId, parts.secret);
  if (secret === "wrong") return refused("key_invalid");
  if (secret === "revoked" || key.revokedAt !== null) return refused("key_revoked");
  if (Date.parse(key.expiresAt) <= now.getTime()) return refused("key_expired");
  return actingAs(key, now, deps, "key");
}

/**
 * Note a call on the key: lastUsedAt and lastTool, at most every 15 minutes a key (the store
 * decides from what the cache holds, so no read). Never fails the call: a failed write is logged.
 */
export async function noteWorkKeyUse(key: WorkKey, tool: string, deps: Pick<WorkKeyAuthDeps, "controlDb" | "now"> = {}): Promise<void> {
  const at = (deps.now ?? (() => new Date()))();
  try {
    const wrote = await touchWorkKey(key.id, { at, tool, known: key.lastUsedAt }, deps.controlDb);
    if (!wrote) return;
    const hit = keyCache.get(key.id);
    if (hit?.key) keyCache.set(key.id, { key: { ...hit.key, lastUsedAt: at.toISOString(), lastTool: tool }, until: hit.until });
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_keys] last used not written", keyId: key.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}

/**
 * Who a key (or a sign in's connection) acts as now, by its id alone: for a short pass YouGrow gave
 * out in its name (src/lib/sites/built/pass.ts), so the pass stops when the key does. The id must
 * come from something this app signed, never from a request as it is. Its state, its brand and its
 * person are read live, as on a call.
 */
export async function actingKeyNow(keyId: string, need: WorkKeyPermission, deps: WorkKeyAuthDeps = {}): Promise<WorkKeyAuth> {
  const now = deps.now?.() ?? new Date();
  const key = await keyById(keyId, now.getTime(), deps.controlDb);
  if (!key || !keyOpens(key, need)) return refused("key_invalid");
  // A revoke clears the hash first, so either mark means it has stopped.
  if (key.revokedAt !== null || key.hash === "") return refused(key.signIn ? "sign_in_ended" : "key_revoked");
  if (key.signIn && (!isMcpSignInEnabled() || isClosedConnection(key))) return refused("sign_in_ended");
  if (Date.parse(key.expiresAt) <= now.getTime()) return refused(key.signIn ? "sign_in_ended" : "key_expired");
  return actingAs(key, now, deps, key.signIn ? "sign_in" : "key");
}
