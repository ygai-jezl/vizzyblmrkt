import { randomBytes } from "node:crypto";
import { changeDataConnection, claimDataConnection, consumeConnectionState, createConnectionState, createDataConnection, forTenant, STATE_VALID_MS, type TenantContext } from "@/lib/tenant";
import { isRateLimited, type RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { FirestoreLike } from "@/lib/tenant/types";
import { generatePkce } from "@/lib/social/x/oauth";
import { GRANT_URL_MAX, type DataConnection, type McpOAuthGrant } from "@/lib/types/dataConnection";
import { isMcpOAuthEnabled } from "../flags";
import { can, type ConnectorActor } from "../grants";
import { VERIFY_HOOKS } from "../handlers";
import { healthyAt } from "../health";
import { mcpOAuthOf, type McpOAuth } from "../manifest";
import { connectorMessage, MCP_SIGN_IN_BUSY, onePerBrandMessage, SIGNIN_REASONS, type SignInReason } from "../messages";
import { getConnector, knownConnector } from "../registry";
import { changePropertyPlan, newDataConnectionId, onePerBrandConnectionId, type ServiceDeps, type ServiceResult } from "../service";
import { connectorsOrigin, COOKIE_MAX_AGE_SEC, cookieValue, FUTURE_SKEW_MS, readState, sameText, StartBodySchema, stateCookieName, stateIdOf, type StartedSignIn } from "../signIn";
import { ACCESS_SLOT, REFRESH_SLOT } from "../tokenKeeper";
import { isVaultConfigured, openConnectorSecret, sealConnectorSecret, signConnectorState, VaultOpenError, verifyConnectorState } from "../vault";
import { forgetRegisteredOnTheSpot, mcpClientProof, resolveClient, sameGrantKept } from "./clients";
import { discover } from "./discovery";
import { type OAuthDeps } from "./http";
import { mcpCallbackPath } from "./paths";
import { exchangeCode, revokeAtSource } from "./tokens";

/**
 * Signing in to a vendor's MCP server with OAuth (ADR-0046). It binds a sign in exactly as Sign in
 * with Google does (src/lib/connectors/signIn.ts, ADR-0011), with the same pieces:
 *
 * 1. A state signed with the vault's state key, naming the brand, the connector, the admin and a
 *    nonce, valid for 10 minutes.
 * 2. The browser: an httpOnly cookie holding the nonce and the PKCE verifier, one per attempt,
 *    SameSite=Lax, path scoped to this connector's own callback (mcpCallbackPath).
 * 3. A single use server record in data_connection_states, claimed in a transaction and deleted.
 *    For an MCP sign in it also holds what discovery found at the start (the issuer, the token
 *    and revocation endpoints, the client, the resource, the redirect address and whether the
 *    server always names itself), so the callback swaps the code only at the token endpoint of the
 *    server the sign in started with.
 * 4. PKCE S256, which discovery requires the server to list.
 *
 * Against a mix-up (one vendor's server sending a sign in on to another's), every connector has
 * its own callback address and client metadata document: a code that comes back to another
 * connector's address than the state names is refused before anything is claimed. When the
 * callback names an issuer (RFC 9207 `iss`), it must equal the one the sign in started with,
 * exactly, and when that server's metadata says it always names itself, a callback without `iss`
 * is refused. After the swap every scope asked for must be granted (when the server says what it
 * granted), and a refresh token must come back. The connector's verify tool must pass before
 * anything is saved: a sign in that reads several accounts takes the only one, or waits for an admin
 * to pick (the picker), and the account is pinned to the connection and filled into every call.
 * The tokens are sealed with the brand, the connection and the slot bound in. An MCP connector is
 * never shared across an organisation's brands, so there is no organisation sign in here.
 */

export interface McpSignInDeps extends ServiceDeps, OAuthDeps {
  /** The control database, where clients registered on the spot are kept. */
  controlDb?: FirestoreLike;
}

/** A scope name safe for a log line: letters, digits and _ . : / - only, up to 100 characters. */
const SCOPE_NAME = /^[A-Za-z0-9_.:/-]{1,100}$/;

/** An attempt's nonce, and its PKCE verifier, as the start makes them: 32 random bytes in base64url. */
const NONCE_RE = /^[A-Za-z0-9_-]{43}$/;

/** The purpose an MCP sign in's signed state carries, so a state signed for another flow is refused here. */
const MCP_STATE_PURPOSE = "mcp";

/** A URL's path, or "" when it isn't one. */
function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

/** The start's words when this copy's own client id for the connector is longer than any client id YouGrow keeps. */
export const CLIENT_ID_TOO_LONG = "This copy of YouGrow has its own app for this tool, but its client id is too long to keep, so nothing was started. Ask whoever runs it to check.";

/** The start's words when this copy's sign in address makes a callback address too long to keep. */
export const ORIGIN_TOO_LONG = "This copy of YouGrow's sign in address is too long, so nothing was started. Ask whoever runs it to set a shorter CONNECTORS_OAUTH_ORIGIN.";

/** The start's words when this copy's own client for the connector was registered with another server than the one found. */
export const CLIENT_OTHER_SERVER = "This copy of YouGrow has its own app for this tool, set up for another sign in server than the one the tool names now, so nothing was started. Ask whoever runs it to check.";

/**
 * How many sign ins one brand may start, across its MCP connectors: a few a minute, and enough an
 * hour for a team signing in to several tools. Each start may register a client at the vendor, so
 * a loop of starts can't turn into a flood of registrations there.
 */
export const MCP_SIGN_IN_LIMIT: RateLimitConfig = { prefix: "connector_mcp_signin", burstLimit: 5, hourlyLimit: 30 };

const refused = (status: 400 | 403 | 404 | 409 | 429 | 502 | 503, error: string, message?: string): ServiceResult<never> => ({ ok: false, status, error, ...(message ? { message } : {}) });

/** Whether a connector signs in to its MCP server with OAuth, on this copy now. */
export function isMcpSignInConnector(connectorId: string): boolean {
  const m = knownConnector(connectorId);
  return !!m && mcpOAuthOf(m) !== null;
}

/** Whether the brand has a connected connection of this connector. */
async function hasConnection(ctx: TenantContext, connectorId: string, deps: { db?: FirestoreLike }): Promise<boolean> {
  const found = await forTenant(ctx, deps.db).dataConnections.find({ where: [["connectorId", "==", connectorId], ["status", "==", "connected"]], limit: 1 });
  return found.length > 0;
}

/** Start a sign in to a connector's MCP server, or for one of its connections to sign in again. Admins only. */
export async function startMcpSignIn(ctx: TenantContext, actor: ConnectorActor, connectorId: string, body: unknown, headers: Headers, deps: McpSignInDeps = {}): Promise<ServiceResult<StartedSignIn>> {
  const m = getConnector(connectorId);
  if (!m) return refused(404, "not_found");
  if (actor.kind !== "human" || !actor.uid || !can(actor, "connect")) return refused(403, "forbidden");
  const method = mcpOAuthOf(m);
  if (!method || !isMcpOAuthEnabled()) return refused(400, "method_not_supported");
  const limit = deps.limit ?? ((subject: string, config: RateLimitConfig) => isRateLimited(subject, config));
  if (await limit(`tenant:${ctx.tenantId}`, MCP_SIGN_IN_LIMIT)) return refused(429, "rate_limited", MCP_SIGN_IN_BUSY);
  const parsed = StartBodySchema.safeParse(body ?? {});
  if (!parsed.success) return refused(400, "invalid_input");
  if (!isVaultConfigured()) return refused(503, "vault_unconfigured", connectorMessage("vault_unconfigured"));
  const origin = connectorsOrigin(headers);
  if (!origin) return refused(503, "signin_unconfigured", "This copy of YouGrow has no sign in address set (CONNECTORS_OAUTH_ORIGIN). Ask whoever runs it to set one.");

  const connectionId = parsed.data.connectionId ?? null;
  // A connector a brand connects only once: a new sign in is refused while one is connected; signing in again on it stays open.
  if (!connectionId && m.onePerBrand && (await hasConnection(ctx, m.id, deps))) return refused(409, "one_per_brand", onePerBrandMessage(m.name));
  if (connectionId) {
    const conn = await forTenant(ctx, deps.db).dataConnections.getById(connectionId);
    if (!conn || conn.connectorId !== m.id || conn.status !== "connected") return refused(404, "not_found");
    if (conn.source) return refused(409, "managed_by_organisation", connectorMessage("managed_by_organisation"));
    if (conn.method !== "mcp_oauth" || !conn.oauth) return refused(400, "method_not_supported");
  }

  const found = await discover(method.url, deps, { issuer: method.auth.issuer });
  if (!found.ok) return refused(502, "discovery_failed", SIGNIN_REASONS.discovery_failed);
  const callbackPath = mcpCallbackPath(m.id);
  const redirectUri = `${origin}${callbackPath}`;
  if (redirectUri.length > GRANT_URL_MAX) return refused(503, "signin_unconfigured", ORIGIN_TOO_LONG);
  const client = await resolveClient({ connectorId: m.id, connectorName: m.name, oauth: method.auth, server: found.value.server, redirectUri }, deps);
  if (!client.ok && client.why === "client_other_server") return refused(503, "oauth_unconfigured", CLIENT_OTHER_SERVER);
  if (!client.ok && client.why === "client_id_too_long") return refused(503, "oauth_unconfigured", CLIENT_ID_TOO_LONG);
  if (!client.ok) return refused(502, "registration_refused", SIGNIN_REASONS.registration_refused);
  const grant: McpOAuthGrant = {
    issuer: found.value.server.issuer,
    tokenEndpoint: found.value.server.tokenEndpoint,
    revocationEndpoint: found.value.server.revocationEndpoint,
    clientId: client.client.clientId,
    client: client.client.kind,
    auth: client.client.auth,
    resource: found.value.resource,
    redirectUri,
    issRequired: found.value.server.issRequired,
  };

  const now = deps.now ?? new Date();
  const nonce = randomBytes(32).toString("base64url");
  const { verifier, challenge } = generatePkce();
  await createConnectionState(ctx, { id: stateIdOf(nonce), connectorId: m.id, uid: actor.uid, connectionId, oauth: grant, createdAt: now.toISOString() }, deps.db);
  // The vendor sees only the nonce, an opaque random value: the signed state with the brand and the
  // admin goes in this attempt's own cookie, which is sent only to this connector's callback. Its
  // purpose (k) marks it as an MCP sign in's, which the finish requires; Google's state has none.
  const signed = signConnectorState({ t: ctx.tenantId, c: m.id, n: nonce, u: actor.uid, ts: now.getTime(), k: MCP_STATE_PURPOSE });
  const url = new URL(found.value.server.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", grant.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  if (method.auth.scopes.length) url.searchParams.set("scope", method.auth.scopes.join(" "));
  url.searchParams.set("state", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", grant.resource);
  return {
    ok: true,
    status: 200,
    value: {
      url: url.toString(),
      cookie: { name: stateCookieName(nonce), value: `${verifier}.${signed}`, path: callbackPath, maxAge: COOKIE_MAX_AGE_SEC, secure: origin.startsWith("https:"), httpOnly: true, sameSite: "lax" },
    },
  };
}

export type FinishedMcpSignIn =
  | { ok: true; connectorId: string; connectionId: string; reconnected: boolean; cookieName: string }
  | { ok: false; reason: SignInReason; connectorId: string | null; cookieName: string | null };

/**
 * Finish a sign in where the vendor sent the browser back to `connectorId`'s callback. The state on
 * the way back is the attempt's nonce only; this browser's cookie for it (named from the nonce)
 * holds the PKCE verifier and the signed state. Checks, in order: the nonce, the cookie, the signed
 * state in it (an MCP sign in's, the same nonce, this callback's connector, its brand, its admin,
 * its age), the switch, the
 * server's own answer, the connector, then claims the server record once,
 * then the issuer named in the callback (or its absence); only then swaps the code,
 * checks the scopes and the refresh token, runs the verify tool and saves. Never throws for a
 * refusal; each comes back as a reason.
 */
export async function finishMcpSignIn(
  ctx: TenantContext,
  actor: ConnectorActor,
  input: { connectorId: string; query: URLSearchParams; cookieHeader: string | null },
  deps: McpSignInDeps = {},
): Promise<FinishedMcpSignIn> {
  const now = deps.now ?? new Date();
  const nonce = input.query.get("state") ?? "";
  if (!NONCE_RE.test(nonce)) return { ok: false, reason: "bad_state", connectorId: null, cookieName: null };
  const cookieName = stateCookieName(nonce);
  // The cookie: the PKCE verifier (43 base64url characters, no dots), then the signed state.
  const cookie = cookieValue(input.cookieHeader, cookieName) ?? "";
  const dot = cookie.indexOf(".");
  const verifier = dot > 0 ? cookie.slice(0, dot) : "";
  const signed = dot > 0 ? cookie.slice(dot + 1) : "";
  const here = knownConnector(input.connectorId) ? input.connectorId : null;
  if (!NONCE_RE.test(verifier) || !signed) return { ok: false, reason: "wrong_browser", connectorId: here, cookieName };
  const state = readState(signed);
  if (!state || verifyConnectorState(signed)?.k !== MCP_STATE_PURPOSE || !sameText(state.n, nonce)) return { ok: false, reason: "bad_state", connectorId: null, cookieName };
  const connectorId = knownConnector(state.c) ? state.c : null;
  const fail = (reason: SignInReason): FinishedMcpSignIn => ({ ok: false, reason, connectorId, cookieName });

  // A code that came back to another connector's address than the one its sign in started for is a mix-up.
  if (state.c !== input.connectorId) return fail("bad_state");
  // An MCP connector is never signed in to for an organisation.
  if (state.t !== ctx.tenantId || state.o) return fail("bad_state");
  const uid = actor.kind === "human" ? actor.uid : "";
  if (!uid || !can(actor, "connect")) return fail("forbidden");
  if (!sameText(state.u, uid)) return fail("wrong_admin");
  if (now.getTime() - state.ts > STATE_VALID_MS || state.ts - now.getTime() > FUTURE_SKEW_MS) return fail("state_expired");

  const stateId = stateIdOf(state.n);
  if (!isMcpOAuthEnabled()) return fail("connector_off");
  const providerError = input.query.get("error");
  if (providerError) {
    // The state is used up. An `error` here is never taken as the server refusing the client (a
    // server must not send people back for a client it doesn't know, and anyone can type this
    // address): only the token endpoint's own refusal forgets a client registered on the spot.
    await consumeConnectionState(ctx, stateId, { connectorId: state.c, uid, organisationId: null }, now, deps.db).catch(() => null);
    return fail(providerError === "access_denied" ? "provider_denied" : "provider_stopped");
  }
  const m = getConnector(state.c);
  const method = m ? mcpOAuthOf(m) : null;
  if (!m || !method || !isMcpOAuthEnabled()) return fail("connector_off");
  const code = input.query.get("code");
  if (!code || code.length > 4096) return fail("provider_no_code");

  const claimed = await consumeConnectionState(ctx, stateId, { connectorId: m.id, uid, organisationId: null }, now, deps.db);
  if (!claimed.ok) return fail(claimed.why === "expired" ? "state_expired" : claimed.why === "mismatch" ? "bad_state" : "state_used");
  const grant = claimed.state.oauth;
  if (!grant || pathOf(grant.redirectUri) !== mcpCallbackPath(m.id)) return fail("bad_state");
  // RFC 9207: the issuer the server names on its way back is the one the sign in started with, and
  // a server that said it always names itself must have.
  const iss = input.query.get("iss");
  if (iss === null ? grant.issRequired : iss !== grant.issuer) return fail("wrong_issuer");

  if (!isVaultConfigured()) return fail("vault_unconfigured");
  // The address the sign in started with, as it was sent to the server: never rebuilt from this request.
  const redirectUri = grant.redirectUri;
  // A client registered ahead must still be the one set here, with its secret when it has one.
  const proof = mcpClientProof(method.auth, grant);
  if (proof.problem) return fail("oauth_unconfigured");

  const swapped = await exchangeCode({ grant, secret: proof.secret, code, redirectUri, codeVerifier: verifier }, deps);
  if (!swapped.ok) {
    if (swapped.clientRefused) await forgetRegisteredOnTheSpot(m.id, grant, deps);
    return fail("provider_exchange_failed");
  }
  const tokens = swapped.tokens;
  const conns = forTenant(ctx, deps.db).dataConnections;
  /**
   * A refusal from here on throws away tokens the server just gave, so they are revoked there
   * first, best effort. Except while this brand keeps a connection to this connector signed in as
   * the same client at the same server: a vendor that ends a whole grant on revoke would end that
   * connection's sign in too.
   */
  const dropped = async (reason: SignInReason): Promise<FinishedMcpSignIn> => {
    const shared = await sameGrantKept(conns, m.id, grant).catch(() => true);
    if (!shared) await revokeAtSource(grant, proof.secret, { refreshToken: tokens.refreshToken, accessToken: tokens.accessToken }, deps);
    return fail(reason);
  };
  if (tokens.scopes && !method.auth.scopes.every((s) => tokens.scopes!.includes(s))) return dropped("provider_scope_not_granted");
  // A wider grant than the scopes asked for is the server's own choice and is kept; the extra scope
  // names are logged (plain scope names only, at most 10), never a token.
  const extra = method.auth.scopes.length ? (tokens.scopes ?? []).filter((s) => !method.auth.scopes.includes(s) && SCOPE_NAME.test(s)).slice(0, 10) : [];
  if (extra.length) (deps.log ?? ((line: string) => console.warn(line)))(`[connectors] oauth ${new URL(grant.issuer).hostname} wider_grant ${m.id} ${extra.join(" ")}`);
  if (!tokens.refreshToken) return dropped("provider_no_refresh");
  const refreshToken = tokens.refreshToken;

  const prior = claimed.state.connectionId ? await conns.getById(claimed.state.connectionId) : null;
  if (prior?.source) return dropped("bad_state");
  const again = prior && prior.connectorId === m.id && prior.method === "mcp_oauth" && prior.oauth && prior.status === "connected" ? prior : null;
  // A connector a brand connects only once has one fixed id, so a sign in racing another claims the same document.
  const id = again ? again.id : m.onePerBrand ? onePerBrandConnectionId(ctx.tenantId, m.id) : (deps.newId ?? newDataConnectionId)();

  const verify = VERIFY_HOOKS[m.verify.hook];
  if (!verify) return dropped("connector_off");
  const checked = await verify({ manifest: m, connection: { id, tenantId: ctx.tenantId, pausedAt: null, health: healthyAt(now) }, account: again?.account ?? "", token: tokens.accessToken }, deps);
  if (!checked.ok) return dropped(checked.code === "account_refused" && again?.account ? "account_gone" : "check_failed");
  const at = now.toISOString();
  const signedIn = {
    secrets: {
      [ACCESS_SLOT]: sealConnectorSecret(ctx.tenantId, id, ACCESS_SLOT, tokens.accessToken, now),
      [REFRESH_SLOT]: sealConnectorSecret(ctx.tenantId, id, REFRESH_SLOT, refreshToken, now),
    },
    // Whether the account's id is a number goes with it, so calls fill it as the tool gave it.
    oauth: checked.accountIsNumber ? { ...grant, accountIsNumber: true as const } : grant,
    tokenExpiresAt: tokens.expiresAt,
    refresh: { leaseId: null, leaseUntil: null },
    health: healthyAt(now),
  };

  if (again) {
    // A connection that never picked, whose sign in now sees exactly one account, takes it, as a
    // first sign in does, unless another connection of this brand reads it already.
    const takes = !again.account && checked.account ? checked.account : null;
    const taken = takes
      ? (await conns.find({ where: [["connectorId", "==", m.id], ["account", "==", takes], ["status", "==", "connected"]], limit: 3 }).catch(() => [{ id: "" }])).some((c) => c.id !== id)
      : false;
    // The old sign in as the save read it, so a refresh that rotated its refresh token meanwhile is
    // the one revoked.
    const replaced: { record?: Pick<DataConnection, "oauth" | "secrets"> } = {};
    const r = await changeDataConnection(
      ctx,
      id,
      (cur) => {
        if (cur.status !== "connected") return null;
        replaced.record = { oauth: cur.oauth, secrets: cur.secrets };
        const first = takes && !taken && !cur.account ? changePropertyPlan(cur, takes, { now, by: uid, leaseId: "", ...(checked.label ? { label: checked.label } : {}) }) : null;
        const picked = first?.kind === "plan" ? first.plan : null;
        // Whoever signs in again is the signer now: only they list and pick what their login sees.
        return { patch: { ...(picked?.patch ?? {}), ...signedIn, ownerUid: uid }, activity: [{ kind: "connected", by: uid, at, code: "signed_in_again" }, ...(picked?.activity ?? [])] };
      },
      deps.db,
    ).catch(() => null);
    if (!r?.ok) return dropped("check_failed");
    if (replaced.record) await endOldGrant(ctx, { id, connectorId: m.id, ...replaced.record }, grant, refreshToken, method.auth, deps);
    return { ok: true, connectorId: m.id, connectionId: id, reconnected: true, cookieName };
  }
  // A connector a brand connects only once: one already connected keeps it.
  if (m.onePerBrand && (await hasConnection(ctx, m.id, deps).catch(() => true))) return dropped("one_per_brand");
  // One connection per account a brand reads: another already reading it keeps it.
  if (checked.account) {
    const existing = await conns.find({
      where: [
        ["connectorId", "==", m.id],
        ["account", "==", checked.account],
        ["status", "==", "connected"],
      ],
      limit: 1,
    });
    if (existing.length) return dropped("account_taken");
  }
  const fresh = {
    label: checked.label ?? m.name,
    account: checked.account ?? "",
    ownerUid: uid,
    grants: [],
    ...signedIn,
    pausedAt: null,
    pausedBy: null,
    status: "connected" as const,
    disconnectedAt: null,
  };
  try {
    if (m.onePerBrand) {
      // Its one document, claimed in a transaction: two sign ins that finish together save only the
      // first, and one disconnected before starts again as new, with no grants.
      const r = await claimDataConnection(
        ctx,
        { id, connectorId: m.id, method: "mcp_oauth", ...fresh, createdAt: at, updatedAt: at },
        [{ kind: "connected", by: uid, at }],
        (cur) => (cur.connectorId !== m.id || cur.method !== "mcp_oauth" || cur.source || cur.status === "connected" ? null : { patch: { ...fresh, updatedAt: at }, activity: [{ kind: "connected", by: uid, at }] }),
        deps.db,
      );
      if (!r.ok) return dropped("one_per_brand");
    } else {
      await createDataConnection(ctx, { id, connectorId: m.id, method: "mcp_oauth", ...fresh, createdAt: at, updatedAt: at }, [{ kind: "connected", by: uid, at }], deps.db);
    }
  } catch {
    return dropped("save_failed");
  }
  return { ok: true, connectorId: m.id, connectionId: id, reconnected: false, cookieName };
}

/**
 * After a sign in again: the old sign in's refresh token, which nothing keeps any more, is revoked
 * at its own server, best effort, when it was for another client or another server than the new
 * one. Not when it was the same client at the same server, nor while another connection of this
 * brand still signs in as the old client there: a vendor that ends a whole grant on revoke would
 * end the sign in just made, or that other connection. `old` is the record as the sign in again's
 * own save read it.
 */
async function endOldGrant(
  ctx: TenantContext,
  old: Pick<DataConnection, "id" | "connectorId" | "oauth" | "secrets">,
  grant: McpOAuthGrant,
  newRefresh: string,
  auth: McpOAuth,
  deps: McpSignInDeps,
): Promise<void> {
  const before = old.oauth;
  const sealed = old.secrets[REFRESH_SLOT];
  if (!before || !sealed || (before.issuer === grant.issuer && before.clientId === grant.clientId)) return;
  if (await sameGrantKept(forTenant(ctx, deps.db).dataConnections, old.connectorId, before, old.id).catch(() => true)) return;
  let refreshToken: string;
  try {
    refreshToken = openConnectorSecret(ctx.tenantId, old.id, REFRESH_SLOT, sealed);
  } catch (err) {
    if (err instanceof VaultOpenError) return;
    throw err;
  }
  if (refreshToken === newRefresh) return;
  await revokeAtSource(before, mcpClientProof(auth, before).secret, { refreshToken, accessToken: null }, deps);
}
