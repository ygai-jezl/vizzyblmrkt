import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { ROOT_SERVER, SIGN_IN_RESOURCES, isSignInServerOn, resourceUrl, serverOfPath } from "./resources";
import { SIGN_IN_SERVERS, type SignInServer } from "./types";

/**
 * The public documents an app reads before it signs in (website builder 9):
 *
 * - each server's own (RFC 9728) at `/.well-known/oauth-protected-resource` plus the server's path,
 *   naming exactly the address the app called, since apps check that; the bare root names Sites,
 *   for apps that read only the root;
 * - YouGrow's sign in (RFC 8414) at `/.well-known/oauth-authorization-server`, with this copy's
 *   address as the issuer.
 *
 * And the 401's header that says where they are.
 *
 * A copy that sets its own address (NEXT_PUBLIC_PLATFORM_ORIGIN) offers sign in there only: a token
 * names one of this copy's addresses as its server, and the sign in page can't tell whether another
 * host is this copy, so on any other host the servers ask for a key as before.
 */

export const PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";
export const AUTHORIZATION_SERVER_PATH = "/.well-known/oauth-authorization-server";

/** A host YouGrow would put in a document or a header: letters, digits, dots and dashes, or [IPv6]. */
const PLAIN_HOST = /^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])$/;

function cleanOrigin(raw: string): string {
  // A # or ? anywhere means the headers carried more than a scheme and a host.
  if (/[#?]/.test(raw)) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return PLAIN_HOST.test(url.hostname) && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash ? url.origin : "";
  } catch {
    return "";
  }
}

/** The address a request came to, scheme and host only; "" when its headers don't make one. */
export function requestOrigin(req: Pick<Request, "headers">): string {
  return cleanOrigin(originFromHeaders(req.headers));
}

/**
 * Who signs people in: this copy's own address (NEXT_PUBLIC_PLATFORM_ORIGIN), or where the request
 * came to on a copy that doesn't set one. Every answer names it (RFC 9207).
 */
export function issuerOf(req: Pick<Request, "headers">): string {
  return cleanOrigin(platformOrigin()) || requestOrigin(req);
}

/**
 * Whether this request came to where sign in is offered: anywhere on a copy with no address of its
 * own, else that address only.
 */
export function signInHere(req: Pick<Request, "headers">): boolean {
  const own = cleanOrigin(platformOrigin());
  return own === "" || own === requestOrigin(req);
}

/** Whether a server offers sign in to this request: its switches on, and the request where sign in is. */
export function offersSignIn(req: Pick<Request, "headers">, server: SignInServer): boolean {
  return isSignInServerOn(server) && signInHere(req);
}

/** This copy's addresses an app may name a server by: its own, and the one the request came to. */
export function copyOrigins(req: Pick<Request, "headers">): string[] {
  return [...new Set([issuerOf(req), requestOrigin(req)].filter(Boolean))];
}

/** The server a protected resource document's path is for: the root names Sites; null for others. */
export function serverOfDocumentPath(segments: readonly string[]): SignInServer | null {
  if (segments.length === 0) return ROOT_SERVER;
  return serverOfPath(`/${segments.join("/")}`);
}

/** Where a server's own document is, on a copy at `origin`. */
export function resourceDocumentUrl(origin: string, server: SignInServer): string {
  return `${origin}${PROTECTED_RESOURCE_PATH}${SIGN_IN_RESOURCES[server].path}`;
}

/** A server's own document (RFC 9728), naming the address the app reached it on. */
export function protectedResourceDocument(server: SignInServer, resourceOrigin: string, issuer: string): Record<string, unknown> {
  const r = SIGN_IN_RESOURCES[server];
  return {
    resource: resourceUrl(resourceOrigin, server),
    authorization_servers: [issuer],
    scopes_supported: [r.scope],
    bearer_methods_supported: ["header"],
    resource_name: r.name,
  };
}

/**
 * YouGrow's sign in (RFC 8414): apps sign in with no secret (`none`) and PKCE S256, by their own
 * page or by registering, get a refresh token, and find the issuer on every answer.
 */
export function authorizationServerDocument(issuer: string): Record<string, unknown> {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...SIGN_IN_SERVERS.map((s) => SIGN_IN_RESOURCES[s].scope), "offline_access"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/**
 * The 401's WWW-Authenticate while sign in is on: the realm the servers send today, then where the
 * server's own document is and the one scope to ask for (RFC 9728 section 5.1). `invalid_token`
 * when a token was sent and isn't good (RFC 6750 section 3.1).
 */
export function signInChallenge(server: SignInServer, realm: string, resourceOrigin: string, error?: "invalid_token"): string {
  const parts = [`Bearer realm="${realm}"`];
  if (error) parts.push(`error="${error}"`);
  parts.push(`resource_metadata="${resourceDocumentUrl(resourceOrigin, server)}"`, `scope="${SIGN_IN_RESOURCES[server].scope}"`);
  return parts.join(", ");
}
