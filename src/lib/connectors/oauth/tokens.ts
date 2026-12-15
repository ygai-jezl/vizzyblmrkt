import type { McpOAuthGrant } from "@/lib/types/dataConnection";
import type { ConnectorErrorCode } from "../messages";
import { oauthRequest, textField, type OAuthDeps } from "./http";

/**
 * The token endpoint and revocation of an MCP server's authorization server (ADR-0046): any
 * issuer, from what the connection keeps (its grant). Every request names the resource (RFC 8707)
 * and proves the client the way it signed in: a public client sends its id, a registered client
 * with a secret sends it in the form or as Basic. Requests go through oauthRequest. A code, a
 * token or a secret is never logged; a refusal keeps its status and its `error` field, never the
 * rest of the body.
 */

/** Used when the server leaves out expires_in. */
const DEFAULT_EXPIRES_SEC = 3600;

export interface OAuthTokens {
  accessToken: string;
  /** Null when the server sent none (a refresh often doesn't). */
  refreshToken: string | null;
  /** Canonical ISO instant. */
  expiresAt: string;
  /** What was granted, when the server said; null when it left scope out. */
  scopes: string[] | null;
}

export type TokenResult = { ok: true; tokens: OAuthTokens } | { ok: false; code: ConnectorErrorCode; retryAfterSec: number | null; clientRefused?: true };

type Client = Pick<McpOAuthGrant, "clientId" | "auth">;

/** The form fields and headers that prove the client. */
function proof(client: Client, secret: string | null): { form: Record<string, string>; headers: Record<string, string> } {
  if (client.auth === "client_secret_basic" && secret) {
    const basic = Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(secret)}`).toString("base64");
    return { form: {}, headers: { authorization: `Basic ${basic}` } };
  }
  if (client.auth === "client_secret_post" && secret) return { form: { client_id: client.clientId, client_secret: secret }, headers: {} };
  return { form: { client_id: client.clientId }, headers: {} };
}

/** The code for a refused token request: the sign in ended or the client is unknown is "sign in again"; else soft. */
export function tokenFailureCode(status: number, body: unknown): { code: ConnectorErrorCode; clientRefused?: true } {
  const error = textField(body, "error") ?? "";
  if (error === "invalid_grant") return { code: "signin_again" };
  if (error === "invalid_client" || error === "unauthorized_client" || status === 401) return { code: "signin_again", clientRefused: true };
  if (status === 429) return { code: "rate_limited" };
  if (status >= 500) return { code: "provider_error" };
  return { code: "provider_error" };
}

function tokensFrom(body: unknown, now: Date): OAuthTokens | null {
  const accessToken = textField(body, "access_token");
  if (!accessToken || accessToken.length > 8192) return null;
  const tokenType = textField(body, "token_type");
  if (tokenType && tokenType.toLowerCase() !== "bearer") return null;
  const b = body as { expires_in?: unknown; scope?: unknown };
  const expiresIn = typeof b.expires_in === "number" && Number.isFinite(b.expires_in) && b.expires_in > 0 ? Math.min(b.expires_in, 366 * 86_400) : DEFAULT_EXPIRES_SEC;
  const refreshToken = textField(body, "refresh_token");
  return {
    accessToken,
    refreshToken: refreshToken && refreshToken.length <= 8192 ? refreshToken : null,
    expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
    scopes: typeof b.scope === "string" ? b.scope.split(/\s+/).filter(Boolean) : null,
  };
}

async function tokenCall(endpoint: string, client: Client, secret: string | null, form: Record<string, string>, deps: OAuthDeps): Promise<TokenResult> {
  const p = proof(client, secret);
  const r = await oauthRequest(endpoint, { method: "POST", form: { ...form, ...p.form }, headers: p.headers }, deps);
  if (!r.ok) return { ok: false, code: r.code, retryAfterSec: null };
  if (r.status < 200 || r.status >= 300) {
    const failed = tokenFailureCode(r.status, r.body);
    (deps.log ?? ((line: string) => console.warn(line)))(`[connectors] oauth ${new URL(endpoint).hostname} ${failed.code} ${r.status}`);
    return { ok: false, code: failed.code, retryAfterSec: r.retryAfterSec, ...(failed.clientRefused ? { clientRefused: true as const } : {}) };
  }
  const tokens = tokensFrom(r.body, deps.now ?? new Date());
  return tokens ? { ok: true, tokens } : { ok: false, code: "bad_response", retryAfterSec: null };
}

/** Swap the code the server sent back for tokens, with the PKCE verifier. */
export function exchangeCode(
  input: { grant: Pick<McpOAuthGrant, "tokenEndpoint" | "clientId" | "auth" | "resource">; secret: string | null; code: string; redirectUri: string; codeVerifier: string },
  deps: OAuthDeps = {},
): Promise<TokenResult> {
  return tokenCall(
    input.grant.tokenEndpoint,
    input.grant,
    input.secret,
    { grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri, code_verifier: input.codeVerifier, resource: input.grant.resource },
    deps,
  );
}

/** A new access token from a refresh token, at the connection's own token endpoint. */
export function refreshTokens(grant: Pick<McpOAuthGrant, "tokenEndpoint" | "clientId" | "auth" | "resource">, secret: string | null, refreshToken: string, deps: OAuthDeps = {}): Promise<TokenResult> {
  return tokenCall(grant.tokenEndpoint, grant, secret, { grant_type: "refresh_token", refresh_token: refreshToken, resource: grant.resource }, deps);
}

/**
 * Revoke a sign in at the server's revocation endpoint (RFC 7009): the refresh token when there is
 * one (which ends the grant), else the access token. True when the server answered 200. False,
 * without a request, when it lists no revocation endpoint.
 */
export async function revokeAtSource(
  grant: Pick<McpOAuthGrant, "revocationEndpoint" | "clientId" | "auth">,
  secret: string | null,
  tokens: { refreshToken: string | null; accessToken: string | null },
  deps: OAuthDeps = {},
): Promise<boolean> {
  const token = tokens.refreshToken ?? tokens.accessToken;
  if (!grant.revocationEndpoint || !token) return false;
  const p = proof(grant, secret);
  const r = await oauthRequest(grant.revocationEndpoint, { method: "POST", form: { token, token_type_hint: tokens.refreshToken ? "refresh_token" : "access_token", ...p.form }, headers: p.headers }, deps);
  if (r.ok && r.status === 200) return true;
  (deps.log ?? ((line: string) => console.warn(line)))(`[connectors] oauth ${new URL(grant.revocationEndpoint).hostname} revoke_failed${r.ok ? ` ${r.status}` : ` ${r.code}`}`);
  return false;
}
