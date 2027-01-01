import { createHash, timingSafeEqual } from "node:crypto";
import { builderOfSignInHost, isClosedConnection } from "@/lib/connect/builders/signIn";
import { clientIp } from "@/lib/http/clientIp";
import { readRequestTextCapped } from "@/lib/http/readBody";
import { getWorkKey, isRateLimited, revokeWorkKey as revokeStoredWorkKey } from "@/lib/tenant";
import { endSignInTokens } from "@/lib/tenant/workKeys";
import { takeOAuthCode } from "@/lib/tenant/oauthCodes";
import { deleteOAuthToken, deleteOAuthTokensOfGrant, getOAuthToken, saveOAuthTokens, spendRefreshToken } from "@/lib/tenant/oauthTokens";
import type { FirestoreLike } from "@/lib/tenant/types";
import { forgetSignInToken, forgetSignInTokens, forgetWorkKey } from "@/lib/work/keys/auth";
import { isLiveWorkKey, keyOpens, signInEnding, type WorkKey } from "@/lib/work/keys/types";
import { copyOrigins } from "./metadata";
import { redirectHost } from "./redirects";
import { isSignInServerOn, serverOfResource, serversOfScope } from "./resources";
import { ACCESS_TOKEN_PREFIX, CODE_PREFIX, REFRESH_TOKEN_PREFIX, SIGN_IN_LIMITS, fingerprint, isSecretShape, newSecret, type SignInServer } from "./types";

/**
 * Sign in with YouGrow's tokens (website builder 9): /oauth/token trades a one time code, with the
 * PKCE secret only the app holds, for a token to call with (1 hour, `yga_`) and one to get the next
 * (`ygr_`), and trades a refresh token for a new pair. Only fingerprints are kept.
 *
 * - A refresh token works once. Used a second time within 30 seconds, it is two calls racing, and
 *   each gets a pair; the app keeps one. Used again after that, or a third time, or once the other
 *   pair's refresh token was used too, it is treated as stolen: the whole connection ends, every
 *   token with it.
 * - A code works once. Used again while it is still in its 10 minutes, by its app with its PKCE
 *   secret, it may have been redeemed by a thief first, so the tokens its connection holds for that
 *   server end (RFC 6749 section 4.1.2). Someone who only saw the code (in browser history, or on
 *   the screen where Antigravity has it pasted) can't end anything.
 * - A refresh token ends after 30 days unused, and no token outlives its connection, a year at most.
 * - Each token is for the one server its code was for; asking for another is refused.
 *
 * /oauth/revoke takes a token back (RFC 7009): a token to call with ends alone; a refresh token
 * ends with every token the connection holds for its server. It always answers 200.
 *
 * A code or token with a wrong shape or checksum is refused before anything else, so made up ones
 * cost nothing. The rest pass two limits before any read: for the address, and for everyone since
 * an address can be made up. There is none for an app: its id is public and every user of it
 * shares it, so anyone could fill that limit for them all.
 */

export interface TokenDeps {
  db?: FirestoreLike;
  now?: () => Date;
  log?: (line: Record<string, unknown>) => void;
  /** The rate limiter; the shared one unless a test hands in another. */
  limited?: (subject: string, prefix: string, perMinute: number) => Promise<boolean>;
}

const BODY_BYTES = 8_000;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

type Params = { get(name: string): string | null; repeated: boolean };

function answer(status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", pragma: "no-cache", ...extra } });
}

function oauthError(error: string, description: string, status = 400): Response {
  return answer(status, { error, error_description: description });
}

function sharedLimit(subject: string, prefix: string, perMinute: number): Promise<boolean> {
  return isRateLimited(subject, { prefix, burstLimit: perMinute, hourlyLimit: perMinute * 30 });
}

function tooMany(): Response {
  return answer(429, { error: "too_many_requests", error_description: "Too many token requests. Try again in a minute." }, { "retry-after": "60" });
}

/** Whether a token request is over a limit: the address's, then everyone's. */
async function overTokenLimits(req: Request, deps: TokenDeps): Promise<boolean> {
  const limited = deps.limited ?? sharedLimit;
  return (await limited(clientIp(req.headers), "oauth_token_ip", SIGN_IN_LIMITS.tokenAddressMinute)) || (await limited("everyone", "oauth_token_all", SIGN_IN_LIMITS.tokenAllMinute));
}

/** A form or JSON body, as one value per name; null when it is too big or doesn't read. */
async function readParams(req: Request): Promise<Params | null> {
  const text = await readRequestTextCapped(req, BODY_BYTES);
  if (text === null) return null;
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("application/json")) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return null;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const b = body as Record<string, unknown>;
    return { get: (n) => (typeof b[n] === "string" ? (b[n] as string) : null), repeated: false };
  }
  const form = new URLSearchParams(text);
  const names = [...form.keys()];
  return { get: (n) => form.get(n), repeated: names.length !== new Set(names).size };
}

/** The app's id: in the body, or as the user of a Basic header with no password. */
function clientIdOf(req: Request, p: Params): string | null {
  const inBody = p.get("client_id");
  if (inBody) return inBody;
  const auth = req.headers.get("authorization") ?? "";
  const m = /^basic\s+([A-Za-z0-9+/=]+)$/i.exec(auth.trim());
  if (!m) return null;
  const [user, pass = ""] = Buffer.from(m[1]!, "base64").toString("utf8").split(":");
  if (pass !== "" || !user) return null;
  try {
    return decodeURIComponent(user);
  } catch {
    return null;
  }
}

/** Whether the PKCE secret is the one the code's challenge was made from (S256). */
export function verifierMatches(verifier: string, challenge: string): boolean {
  if (!VERIFIER.test(verifier)) return false;
  const made = Buffer.from(createHash("sha256").update(verifier, "ascii").digest("base64url"));
  const want = Buffer.from(challenge);
  return made.length === want.length && timingSafeEqual(made, want);
}

/** A new pair for a connection on one server; neither outlives the connection. `parent` is the refresh token it replaces. */
async function issuePair(key: WorkKey, clientId: string, server: SignInServer, now: Date, deps: TokenDeps, parent: string | null = null): Promise<Record<string, unknown>> {
  const until = Date.parse(key.expiresAt);
  const accessUntil = Math.min(now.getTime() + SIGN_IN_LIMITS.accessMs, until);
  const refreshUntil = Math.min(now.getTime() + SIGN_IN_LIMITS.refreshIdleMs, until);
  const access = newSecret(ACCESS_TOKEN_PREFIX);
  const refresh = newSecret(REFRESH_TOKEN_PREFIX);
  const base = { grantId: key.id, clientId, server, createdAt: now.toISOString(), usedAt: null, ending: signInEnding(key, server) };
  await saveOAuthTokens(
    [
      { id: fingerprint(access), token: { ...base, kind: "access", expiresAt: new Date(accessUntil).toISOString() } },
      { id: fingerprint(refresh), token: { ...base, kind: "refresh", expiresAt: new Date(refreshUntil).toISOString(), parent } },
    ],
    deps.db,
  );
  return { access_token: access, token_type: "Bearer", expires_in: Math.max(1, Math.floor((accessUntil - now.getTime()) / 1000)), refresh_token: refresh, scope: server };
}

/**
 * The connection a token or code names, when it is live, this app's, open on the server, and not from an
 * app builder YouGrow takes no sign in from. A refresh token made before the server's tokens were last
 * ended (`token.ending` below the count) finds none.
 */
async function liveConnection(grantId: string, clientId: string, server: SignInServer, now: Date, deps: TokenDeps, token?: { ending?: number }): Promise<WorkKey | null> {
  const key = await getWorkKey(grantId, deps.db);
  if (!key || !key.signIn || key.signIn.client !== clientId || !isLiveWorkKey(key, now) || isClosedConnection(key) || !keyOpens(key, server)) return null;
  if (token && (token.ending ?? 0) < signInEnding(key, server)) return null;
  return key;
}

/**
 * End a connection's tokens for a server while it lives on: first the count, so every older token
 * is refused even if one is made while they go, then the tokens themselves.
 */
async function endServerTokens(grantId: string, server: SignInServer, deps: TokenDeps): Promise<number> {
  await endSignInTokens(grantId, server, deps.db);
  forgetWorkKey(grantId);
  const gone = await deleteOAuthTokensOfGrant(grantId, deps.db, server);
  forgetSignInTokens(grantId, server);
  return gone;
}

/**
 * Whether a token was made before its server's tokens were last ended, or is from an app builder
 * YouGrow takes no sign in from: it is refused everywhere already, so it is treated as gone. Handing
 * it back or using it again removes only that row, and ends nothing the person made since.
 */
async function endedAlready(t: { grantId: string; server: SignInServer; ending?: number }, deps: TokenDeps): Promise<boolean> {
  const key = await getWorkKey(t.grantId, deps.db);
  return key !== null && (isClosedConnection(key) || (t.ending ?? 0) < signInEnding(key, t.server));
}

/** End a connection whose refresh token came back after it was used: the record first, then every token. */
async function endStolen(grantId: string, now: Date, deps: TokenDeps): Promise<void> {
  const key = await getWorkKey(grantId, deps.db);
  if (key) await revokeStoredWorkKey(key.id, { by: key.userId, why: "lost", at: now.toISOString() }, deps.db);
  forgetWorkKey(grantId);
  await deleteOAuthTokensOfGrant(grantId, deps.db);
  forgetSignInTokens(grantId);
}

type CodeRefusal = "app" | "verifier" | "target" | "scope" | "off";
type RefreshRefusal = "app" | "target" | "scope" | "off";

/** Why a code wasn't taken, as the app hears it. */
function codeRefused(why: CodeRefusal): Response {
  if (why === "app") return oauthError("invalid_grant", "The code was made for another app or return address.");
  if (why === "verifier") return oauthError("invalid_grant", "The code_verifier doesn't match the code_challenge.");
  if (why === "off") return oauthError("invalid_target", "That server isn't on for this copy of YouGrow.");
  return oauthError(why === "target" ? "invalid_target" : "invalid_scope", "The code was made for another server.");
}

/** Why a refresh token wasn't spent, as the app hears it. */
function refreshRefused(why: RefreshRefusal): Response {
  if (why === "app") return oauthError("invalid_grant", "The refresh token was made for another app.");
  if (why === "off") return oauthError("invalid_target", "That server isn't on for this copy of YouGrow.");
  return oauthError(why === "target" ? "invalid_target" : "invalid_scope", "The refresh token was made for another server.");
}

/** Whether the resource and scope an app sent, if any, name only this server. */
function asksOnlyFor(server: SignInServer, p: Params, origins: readonly string[]): "ok" | "target" | "scope" {
  const resource = p.get("resource");
  if (resource !== null && serverOfResource(resource, origins) !== server) return "target";
  const scoped = serversOfScope(p.get("scope"));
  if (scoped.length > 0 && (scoped.length > 1 || scoped[0] !== server)) return "scope";
  return "ok";
}

/** POST /oauth/token. */
export async function tokenAnswer(req: Request, deps: TokenDeps = {}): Promise<Response> {
  const now = (deps.now ?? (() => new Date()))();
  const log = deps.log ?? ((line) => console.info(JSON.stringify(line)));
  const p = await readParams(req);
  if (!p) return oauthError("invalid_request", "Send a form or JSON body, at most 8 KB.");
  if (p.repeated) return oauthError("invalid_request", "Send each parameter once.");
  const clientId = clientIdOf(req, p);
  if (!clientId || clientId.length > SIGN_IN_LIMITS.uriChars) return oauthError("invalid_client", "Send the app's client_id.", 401);
  const origins = copyOrigins(req);
  const grant = p.get("grant_type");

  if (grant === "authorization_code") {
    const code = p.get("code");
    const verifier = p.get("code_verifier");
    if (!isSecretShape(code, CODE_PREFIX)) return oauthError("invalid_grant", "The code isn't one YouGrow gave.");
    if (!verifier || !VERIFIER.test(verifier)) return oauthError("invalid_request", "Send the code_verifier.");
    if (await overTokenLimits(req, deps)) return tooMany();
    const redirectUri = p.get("redirect_uri");
    // Checked before the code is taken: a caller who only saw the code can't use it up.
    const refuse = (c: { clientId: string; redirectUri: string; grantId: string | null; challenge: string; server: SignInServer }): CodeRefusal | null => {
      if (c.clientId !== clientId || (redirectUri !== null && redirectUri !== c.redirectUri) || !c.grantId) return "app";
      if (!verifierMatches(verifier, c.challenge)) return "verifier";
      const asks = asksOnlyFor(c.server, p, origins);
      if (asks !== "ok") return asks;
      if (!isSignInServerOn(c.server)) return "off";
      return null;
    };
    const taken = await takeOAuthCode(fingerprint(code), "code", now, deps.db, refuse);
    if (!taken.ok) {
      if (taken.why === "refused") return codeRefused(taken.reason as CodeRefusal);
      if (taken.why === "used") {
        const c = taken.code;
        const proven = c.grantId !== null && c.clientId === clientId && Date.parse(c.expiresAt) > now.getTime() && verifierMatches(verifier, c.challenge);
        const ended = proven ? await endServerTokens(c.grantId!, c.server, deps) : 0;
        log({ severity: "WARNING", message: "[oauth] code used again", event: "oauth_code_reused", keyId: c.grantId, server: c.server, ended });
      }
      return oauthError("invalid_grant", "The code was used, or is older than 10 minutes.");
    }
    const c = taken.code;
    if (!c.grantId) return codeRefused("app");
    // A code goes by where it was sent too, whatever its connection was made from.
    const key = builderOfSignInHost(redirectHost(c.redirectUri)) ? null : await liveConnection(c.grantId, clientId, c.server, now, deps);
    if (!key) return oauthError("invalid_grant", "The connection has ended.");
    const pair = await issuePair(key, clientId, c.server, now, deps);
    log({ severity: "INFO", message: "[oauth] tokens", event: "oauth_tokens", keyId: key.id, server: c.server, grant: "authorization_code" });
    return answer(200, pair);
  }

  if (grant === "refresh_token") {
    const refresh = p.get("refresh_token");
    if (!isSecretShape(refresh, REFRESH_TOKEN_PREFIX)) return oauthError("invalid_grant", "The refresh token isn't one YouGrow gave.");
    if (await overTokenLimits(req, deps)) return tooMany();
    // Checked before the token is spent: a call that fails them leaves it as it was.
    const refuse = (t: { clientId: string; server: SignInServer }): RefreshRefusal | null => {
      if (t.clientId !== clientId) return "app";
      const asks = asksOnlyFor(t.server, p, origins);
      if (asks !== "ok") return asks;
      if (!isSignInServerOn(t.server)) return "off";
      return null;
    };
    const use = await spendRefreshToken(fingerprint(refresh), now, SIGN_IN_LIMITS.raceMs, deps.db, refuse);
    if (!("token" in use)) return oauthError("invalid_grant", "The refresh token has ended. Sign in again.");
    if (use.state === "refused") return refreshRefused(use.reason as RefreshRefusal);
    if (use.state === "reused") {
      if (await endedAlready(use.token, deps)) {
        await deleteOAuthToken(fingerprint(refresh), deps.db);
        log({ severity: "INFO", message: "[oauth] ended refresh token came back", event: "oauth_refresh_reused_ended", keyId: use.token.grantId, server: use.token.server });
        return oauthError("invalid_grant", "The refresh token has ended. Sign in again.");
      }
      await endStolen(use.token.grantId, now, deps);
      log({ severity: "WARNING", message: "[oauth] refresh token used again", event: "oauth_refresh_reused", keyId: use.token.grantId, server: use.token.server });
      return oauthError("invalid_grant", "The refresh token was used before, so the connection has ended. Sign in again.");
    }
    const t = use.token;
    const key = await liveConnection(t.grantId, clientId, t.server, now, deps, t);
    if (!key) {
      // Ended along with the rest of its server's tokens: gone, so it can't be used again.
      if (await endedAlready(t, deps)) {
        await deleteOAuthToken(fingerprint(refresh), deps.db);
        log({ severity: "INFO", message: "[oauth] ended refresh token came back", event: "oauth_refresh_reused_ended", keyId: t.grantId, server: t.server });
      }
      return oauthError("invalid_grant", "The connection has ended. Sign in again.");
    }
    const pair = await issuePair(key, clientId, t.server, now, deps, fingerprint(refresh));
    log({ severity: "INFO", message: "[oauth] tokens", event: "oauth_tokens", keyId: key.id, server: t.server, grant: use.state === "race" ? "refresh_race" : "refresh_token" });
    return answer(200, pair);
  }

  return oauthError("unsupported_grant_type", "YouGrow takes authorization_code and refresh_token.");
}

/** POST /oauth/revoke: always 200, whatever the token, so nobody learns which tokens exist. */
export async function revokeAnswer(req: Request, deps: TokenDeps = {}): Promise<Response> {
  const p = await readParams(req);
  if (!p || p.repeated) return oauthError("invalid_request", "Send a form or JSON body with the token.");
  const token = p.get("token");
  // A token of no shape YouGrow gives is answered at once, with no limit counted and no read.
  if (!isSecretShape(token, ACCESS_TOKEN_PREFIX) && !isSecretShape(token, REFRESH_TOKEN_PREFIX)) return answer(200, {});
  const limited = deps.limited ?? sharedLimit;
  if ((await limited(clientIp(req.headers), "oauth_revoke", SIGN_IN_LIMITS.tokenAddressMinute)) || (await limited("everyone", "oauth_revoke_all", SIGN_IN_LIMITS.tokenAllMinute))) {
    return answer(429, { error: "too_many_requests", error_description: "Too many requests. Try again in a minute." }, { "retry-after": "60" });
  }
  const clientId = clientIdOf(req, p);
  const mine = (t: { clientId: string }) => clientId === null || t.clientId === clientId;
  if (isSecretShape(token, ACCESS_TOKEN_PREFIX)) {
    const id = fingerprint(token);
    const t = await getOAuthToken(id, deps.db);
    if (t && t.kind === "access" && mine(t)) {
      await deleteOAuthToken(id, deps.db);
      forgetSignInToken(id);
    }
  } else if (isSecretShape(token, REFRESH_TOKEN_PREFIX)) {
    const t = await getOAuthToken(fingerprint(token), deps.db);
    if (t && t.kind === "refresh" && mine(t) && (await endedAlready(t, deps))) {
      await deleteOAuthToken(fingerprint(token), deps.db);
    } else if (t && t.kind === "refresh" && mine(t)) {
      await endServerTokens(t.grantId, t.server, deps);
      (deps.log ?? ((line) => console.info(JSON.stringify(line))))({ severity: "INFO", message: "[oauth] revoked", event: "oauth_revoked", keyId: t.grantId, server: t.server });
    }
  }
  return answer(200, {});
}
