import { GRANT_URL_MAX } from "@/lib/types/dataConnection";
import { httpsUrl, oauthRequest, textField, textList, type OAuthDeps } from "./http";

/**
 * Finding where to sign in to an MCP server (ADR-0046), from the server's own metadata:
 *
 * 1. The protected resource metadata (RFC 9728): the address a 401 from the MCP server names in
 *    its WWW-Authenticate `resource_metadata`, else the well-known address with the server's path
 *    (/.well-known/oauth-protected-resource/<path>), else the one at the root. Every candidate is
 *    on the MCP server's own origin: a pointer elsewhere is refused. Its `resource` must be the
 *    MCP server's address or a part of it on the same origin, and becomes the resource indicator
 *    every token request names (RFC 8707). Its first https `authorization_servers` entry is the
 *    issuer; a manifest that pins its issuer takes only that one, and refuses a server that
 *    doesn't list it.
 * 2. The authorization server's metadata (RFC 8414, then OpenID Connect discovery), at the
 *    well-known addresses its issuer gives. The metadata's `issuer` must equal that issuer exactly,
 *    character for character, or nothing is used. The authorization and token endpoints are
 *    required and https; registration and revocation endpoints are kept only when https.
 * 3. PKCE S256 must be listed in `code_challenge_methods_supported`: a server that lists only
 *    plain, or lists nothing, is refused.
 * 4. When the metadata says `authorization_response_iss_parameter_supported`, the server always
 *    names itself on the way back (RFC 9207), so a callback without `iss` is refused.
 *
 * Every request goes through oauthRequest: https only, public addresses only, no redirects.
 */

export interface AuthServer {
  /** Exactly as the server's metadata names it. */
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  revocationEndpoint: string | null;
  /** It takes a client metadata document's URL as a client id. */
  cimd: boolean;
  /** How a client may prove itself at its token endpoint; client_secret_basic when it says nothing. */
  authMethods: string[];
  /** It names itself as `iss` on every callback (RFC 9207), so a callback without one is refused. */
  issRequired: boolean;
}

export interface Discovered {
  /** The resource indicator for every token request. */
  resource: string;
  server: AuthServer;
}

export type DiscoveryFailure = "no_resource_metadata" | "no_issuer" | "no_server_metadata" | "wrong_issuer" | "no_s256" | "too_long";
export type DiscoveryResult = { ok: true; value: Discovered } | { ok: false; why: DiscoveryFailure };

const PRM_PATH = "/.well-known/oauth-protected-resource";
const MCP_PROTOCOL_VERSION = "2025-06-18";

/** The address a 401's WWW-Authenticate names in resource_metadata, or null. */
export function resourceMetadataUrlFrom(header: string | null): string | null {
  const m = /resource_metadata="([^"\s]{1,2000})"/i.exec(header ?? "");
  return m ? m[1]! : null;
}

/** The path without its trailing slash, "" for the root. */
const pathOf = (url: URL) => url.pathname.replace(/\/+$/, "");

/** Ask the MCP server without a token: a 401 names where its metadata is. */
async function pointerFrom401(mcp: URL, deps: OAuthDeps): Promise<string | null> {
  const r = await oauthRequest(
    mcp.toString(),
    {
      method: "POST",
      json: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "YouGrow", version: "1" } } },
      headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": MCP_PROTOCOL_VERSION },
    },
    deps,
  );
  if (!r.ok || r.status !== 401) return null;
  const pointer = httpsUrl(resourceMetadataUrlFrom(r.headers.get("www-authenticate")));
  // Only on the MCP server's own origin: a pointer elsewhere could send discovery anywhere.
  return pointer && pointer.origin === mcp.origin ? pointer.toString() : null;
}

/**
 * The protected resource metadata: its resource and issuer, read from the first candidate that
 * answers. With a pinned issuer, that one only, when the metadata lists it.
 */
async function resourceMetadata(mcp: URL, pinned: string | null, deps: OAuthDeps): Promise<{ resource: string; issuer: string } | DiscoveryFailure> {
  const pointer = await pointerFrom401(mcp, deps);
  const path = pathOf(mcp);
  const candidates = [...(pointer ? [pointer] : []), ...(path ? [`${mcp.origin}${PRM_PATH}${path}`] : []), `${mcp.origin}${PRM_PATH}`];
  for (const candidate of [...new Set(candidates)]) {
    const r = await oauthRequest(candidate, { method: "GET" }, deps);
    if (!r.ok || r.status !== 200 || !r.body || typeof r.body !== "object") continue;
    const declared = textField(r.body, "resource");
    const resource = declared ? httpsUrl(declared) : mcp;
    // The resource is this MCP server, or a part of its address, on its own origin.
    if (!resource || resource.origin !== mcp.origin || !`${pathOf(mcp)}/`.startsWith(`${pathOf(resource)}/`)) continue;
    const listed = textList(r.body, "authorization_servers") ?? [];
    if (pinned) return listed.includes(pinned) ? { resource: declared ?? mcp.toString(), issuer: pinned } : "wrong_issuer";
    const issuer = listed.find((s) => httpsUrl(s) !== null);
    if (!issuer) return "no_issuer";
    return { resource: declared ?? mcp.toString(), issuer };
  }
  return "no_resource_metadata";
}

/** The well-known addresses an issuer's metadata may be at, in the order they are tried. */
export function serverMetadataUrls(issuer: string): string[] {
  const url = new URL(issuer);
  const path = pathOf(url);
  return [...new Set([
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    ...(path ? [`${url.origin}${path}/.well-known/openid-configuration`] : []),
  ])];
}

function serverFrom(body: unknown, issuer: string): AuthServer | DiscoveryFailure {
  if (textField(body, "issuer") !== issuer) return "wrong_issuer";
  const authorizationEndpoint = httpsUrl(textField(body, "authorization_endpoint"));
  const tokenEndpoint = httpsUrl(textField(body, "token_endpoint"));
  if (!authorizationEndpoint || !tokenEndpoint) return "no_server_metadata";
  if (!(textList(body, "code_challenge_methods_supported") ?? []).includes("S256")) return "no_s256";
  const flag = (name: string) => !!body && typeof body === "object" && (body as Record<string, unknown>)[name] === true;
  const revocationEndpoint = httpsUrl(textField(body, "revocation_endpoint"))?.toString() ?? null;
  // What the grant keeps must fit it: a longer address is refused here, in plain words, never at the save.
  if ([issuer, tokenEndpoint.toString(), revocationEndpoint ?? ""].some((u) => u.length > GRANT_URL_MAX)) return "too_long";
  return {
    issuer,
    authorizationEndpoint: authorizationEndpoint.toString(),
    tokenEndpoint: tokenEndpoint.toString(),
    registrationEndpoint: httpsUrl(textField(body, "registration_endpoint"))?.toString() ?? null,
    revocationEndpoint,
    cimd: flag("client_id_metadata_document_supported"),
    authMethods: textList(body, "token_endpoint_auth_methods_supported") ?? ["client_secret_basic"],
    issRequired: flag("authorization_response_iss_parameter_supported"),
  };
}

/** Where and how to sign in to the MCP server at `mcpUrl`; `issuer` is the manifest's pin, when it has one. */
export async function discover(mcpUrl: string, deps: OAuthDeps = {}, pin: { issuer?: string | null } = {}): Promise<DiscoveryResult> {
  const mcp = httpsUrl(mcpUrl);
  if (!mcp) return { ok: false, why: "no_resource_metadata" };
  const prm = await resourceMetadata(mcp, pin.issuer ?? null, deps);
  if (typeof prm === "string") return { ok: false, why: prm };
  let failure: DiscoveryFailure = "no_server_metadata";
  for (const candidate of serverMetadataUrls(prm.issuer)) {
    const r = await oauthRequest(candidate, { method: "GET" }, deps);
    if (!r.ok || r.status !== 200 || !r.body || typeof r.body !== "object") continue;
    const server = serverFrom(r.body, prm.issuer);
    // A server that answers for another issuer, without S256 or with addresses too long to keep, is refused outright: no other address is tried.
    if (typeof server === "string") {
      failure = server;
      if (server === "wrong_issuer" || server === "no_s256" || server === "too_long") break;
      continue;
    }
    if (prm.resource.length > GRANT_URL_MAX) return { ok: false, why: "too_long" };
    return { ok: true, value: { resource: prm.resource, server } };
  }
  return { ok: false, why: failure };
}
