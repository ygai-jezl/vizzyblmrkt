import { forgetConnectorOAuthClient, getConnectorOAuthClient, keepConnectorOAuthClient } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { GRANT_CLIENT_ID_MAX, type DataConnection, type McpOAuthGrant } from "@/lib/types/dataConnection";
import { checkedConnectorsOrigin, pinnedConnectorsOrigin } from "../google";
import type { McpOAuth } from "../manifest";
import type { AuthServer } from "./discovery";
import { oauthRequest, textField, type OAuthDeps } from "./http";
import { clientMetadataPath, mcpCallbackPath } from "./paths";

/**
 * The client YouGrow signs in to an MCP server's authorization server as (ADR-0046), in this order:
 *
 * 1. Registered ahead: the manifest names the environment variables holding the client's id and,
 *    when it has one, its secret (a deployment's Secret Manager), and the issuer it was registered
 *    with. Used whenever its id is set and discovery found that issuer; when it found another, the
 *    sign in doesn't start (a client registered with one server is never offered to another).
 * 2. A client metadata document: when the server says it takes one
 *    (client_id_metadata_document_supported), the client id is the URL of this copy's document for
 *    this connector, served from CONNECTORS_OAUTH_ORIGIN (never the request's address, never written
 *    in code). Each connector has its own, listing only its own redirect address, so another
 *    vendor's server can't use it to send a code back to this connector's sign in.
 * 3. Registered on the spot (RFC 7591), once per connector, issuer and redirect address, and kept
 *    in the control database for every brand on this copy: never once per sign in. A registration
 *    the server refuses, or answers with a secret it would want sent back, is not used.
 *
 * The last two are public clients: no secret, PKCE S256, so this copy holds no new key for them.
 */

export type ClientKind = McpOAuthGrant["client"];
export type ClientAuth = McpOAuthGrant["auth"];

export interface OAuthClient {
  clientId: string;
  kind: ClientKind;
  auth: ClientAuth;
}

export type ClientResult = { ok: true; client: OAuthClient } | { ok: false; why: "registration_refused" | "no_client" | "client_other_server" | "client_id_too_long" };

export interface ClientDeps extends OAuthDeps {
  /** The control database, where clients registered on the spot are kept. */
  controlDb?: FirestoreLike;
}

/**
 * What YouGrow calls itself to an authorization server, for one connector: "YouGrow for Acme". The
 * vendor's name on its own consent screen, so a screen reached through another connector's server
 * names the connector it is really for.
 */
export const clientNameFor = (connectorName: string) => `YouGrow for ${connectorName}`.slice(0, 100);

/** This copy's origin for its client metadata document: CONNECTORS_OAUTH_ORIGIN when it is an https origin; else null. */
export function clientMetadataOrigin(): string | null {
  const origin = checkedConnectorsOrigin(pinnedConnectorsOrigin());
  return origin && origin.startsWith("https://") ? origin : null;
}

/** A connector's client metadata document's URL, which is also its client id; null when this copy can't serve one. */
export function clientMetadataUrl(connectorId: string): string | null {
  const origin = clientMetadataOrigin();
  return origin ? `${origin}${clientMetadataPath(connectorId)}` : null;
}

/** A connector's client metadata document: a public client with PKCE, named for the connector, coming back only to its callback. */
export function clientMetadataDocument(origin: string, connector: { id: string; name: string }) {
  return {
    client_id: `${origin}${clientMetadataPath(connector.id)}`,
    client_name: clientNameFor(connector.name),
    client_uri: origin,
    redirect_uris: [`${origin}${mcpCallbackPath(connector.id)}`],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/** A client registered ahead, by the manifest's environment variable names: its id, and its secret when set. */
export function registeredClient(oauth: Pick<McpOAuth, "client">, env: NodeJS.ProcessEnv = process.env): { clientId: string; secret: string | null } | null {
  if (!oauth.client) return null;
  const clientId = (env[oauth.client.idEnv] ?? "").trim();
  if (!clientId) return null;
  const secret = oauth.client.secretEnv ? (env[oauth.client.secretEnv] ?? "").trim() : "";
  return { clientId, secret: secret || null };
}

/**
 * How a connection proves its client now, from what it signed in as and what this copy has set:
 * nothing to prove for a public client (a client metadata document, or registered on the spot);
 * for a client registered ahead, its secret, or a problem. The client set here is another one (its
 * id rotated, removed, or registered with another issuer): the sign in was for a client this copy
 * no longer uses, so it must be done again (signin_again, which shows Sign in again). The same
 * client with its secret missing here: this copy's setup (oauth_unconfigured).
 */
export function mcpClientProof(
  oauth: Pick<McpOAuth, "client">,
  grant: Pick<McpOAuthGrant, "client" | "clientId" | "auth" | "issuer">,
  env: NodeJS.ProcessEnv = process.env,
): { secret: string | null; problem: "signin_again" | "oauth_unconfigured" | null } {
  if (grant.client !== "registered") return { secret: null, problem: null };
  const registered = registeredClient(oauth, env);
  if (!registered || registered.clientId !== grant.clientId || oauth.client?.issuer !== grant.issuer) return { secret: null, problem: "signin_again" };
  if (grant.auth === "none") return { secret: null, problem: null };
  return registered.secret ? { secret: registered.secret, problem: null } : { secret: null, problem: "oauth_unconfigured" };
}

/** How a registered client with a secret proves itself: in the form when the server takes that, else Basic. */
function secretAuth(server: Pick<AuthServer, "authMethods">): ClientAuth {
  return server.authMethods.includes("client_secret_post") ? "client_secret_post" : "client_secret_basic";
}

/** The client to sign in as, for this connector at this server, coming back to `redirectUri`. */
export async function resolveClient(input: { connectorId: string; connectorName: string; oauth: McpOAuth; server: AuthServer; redirectUri: string }, deps: ClientDeps = {}): Promise<ClientResult> {
  const registered = registeredClient(input.oauth);
  if (registered && registered.clientId.length > GRANT_CLIENT_ID_MAX) return { ok: false, why: "client_id_too_long" };
  if (registered) {
    if (input.server.issuer !== input.oauth.client?.issuer) return { ok: false, why: "client_other_server" };
    return { ok: true, client: { clientId: registered.clientId, kind: "registered", auth: registered.secret ? secretAuth(input.server) : "none" } };
  }

  const cimd = clientMetadataUrl(input.connectorId);
  // The document lists one redirect address, this connector's on its own origin: only a sign in coming back there may use it.
  if (input.server.cimd && cimd && input.redirectUri === `${clientMetadataOrigin()}${mcpCallbackPath(input.connectorId)}`) {
    return { ok: true, client: { clientId: cimd, kind: "cimd", auth: "none" } };
  }

  if (!input.server.registrationEndpoint) return { ok: false, why: "no_client" };
  const now = deps.now ?? new Date();
  const kept = await getConnectorOAuthClient(input.connectorId, input.server.issuer, input.redirectUri, now, deps.controlDb);
  if (kept) return { ok: true, client: { clientId: kept.clientId, kind: "dcr", auth: "none" } };
  const r = await oauthRequest(
    input.server.registrationEndpoint,
    {
      method: "POST",
      json: {
        client_name: clientNameFor(input.connectorName),
        client_uri: new URL(input.redirectUri).origin,
        redirect_uris: [input.redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
    },
    deps,
  );
  if (!r.ok || r.status < 200 || r.status >= 300) return { ok: false, why: "registration_refused" };
  const clientId = textField(r.body, "client_id");
  const method = textField(r.body, "token_endpoint_auth_method");
  // A public client only: a server that hands back a secret, or another way to prove the client
  // (even with "none" beside it, or no method at all), wants a confidential client, so it isn't used.
  const secretSent = !!r.body && typeof r.body === "object" && "client_secret" in r.body;
  if (!clientId || clientId.length > GRANT_CLIENT_ID_MAX || secretSent || (method !== null && method !== "none")) return { ok: false, why: "registration_refused" };
  const saved = await keepConnectorOAuthClient({ connectorId: input.connectorId, issuer: input.server.issuer, redirectUri: input.redirectUri, clientId, registeredAt: now.toISOString() }, deps.controlDb);
  return { ok: true, client: { clientId: saved.clientId, kind: "dcr", auth: "none" } };
}

/**
 * Forget a client registered on the spot that the server no longer knows, so the next sign in, for
 * any brand, registers again. Keyed by the redirect address the sign in used (kept on its grant),
 * never one rebuilt from a request. Only while it is still the client kept; never throws.
 */
export async function forgetRegisteredOnTheSpot(connectorId: string, grant: Pick<McpOAuthGrant, "client" | "issuer" | "clientId" | "redirectUri">, deps: ClientDeps = {}): Promise<void> {
  if (grant.client !== "dcr") return;
  await forgetConnectorOAuthClient(connectorId, grant.issuer, grant.redirectUri, grant.clientId, deps.controlDb).catch(() => undefined);
}

/** What the same client check reads: a brand's connections, by connector and status. */
export interface SameClientConnections {
  find(q: { where: Array<[string, "==", string]>; limit: number }): Promise<DataConnection[]>;
}

/**
 * Whether this brand keeps another connection to this connector signed in as the same client at
 * the same server (any connection but `exceptId`). While it does, nothing of this grant is revoked:
 * a vendor that ends a whole grant on revoke, as Google does, would end that connection too.
 */
export async function sameGrantKept(conns: SameClientConnections, connectorId: string, grant: Pick<McpOAuthGrant, "issuer" | "clientId">, exceptId: string | null = null): Promise<boolean> {
  const rows = await conns.find({
    where: [
      ["connectorId", "==", connectorId],
      ["status", "==", "connected"],
    ],
    limit: 50,
  });
  return rows.some((c) => c.id !== exceptId && c.method === "mcp_oauth" && c.oauth?.issuer === grant.issuer && c.oauth.clientId === grant.clientId);
}
