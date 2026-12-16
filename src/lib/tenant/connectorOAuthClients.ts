import { createHash } from "node:crypto";
import { getDb } from "./firestore";
import type { FirestoreLike } from "./types";

/**
 * The OAuth clients this copy registered on the spot with an MCP server's authorization server
 * (dynamic client registration, ADR-0046), one per connector, issuer and redirect address, in the
 * control database. Not a brand's data: every brand on this copy signs in to that server as the
 * same public client (no secret, PKCE S256), so a sign in never registers a client of its own.
 *
 * - The id is a hash of the connector, the issuer and the redirect address, so a client is reused
 *   only for exactly the issuer it was registered with, and a copy whose address changes registers
 *   again.
 * - The first registration kept wins: two sign ins registering at once both use the one kept.
 * - A registration older than CLIENT_KEEP_DAYS is registered again, and one the provider no longer
 *   knows (invalid_client at its token endpoint) is forgotten, so the next sign in registers again.
 *   A connection keeps the client id it signed in with, so either leaves it working.
 *
 * Read and written by id only, here only, so no index is needed.
 */

export const CONNECTOR_OAUTH_CLIENTS = "connector_oauth_clients";
/** How long a registration is reused before the next sign in registers again. */
export const CLIENT_KEEP_DAYS = 90;

export interface ConnectorOAuthClient {
  connectorId: string;
  /** The authorization server's issuer, exactly as its metadata named it. */
  issuer: string;
  redirectUri: string;
  clientId: string;
  /** Canonical ISO instant. */
  registeredAt: string;
}

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

/** The record's id: the SHA-256 of the connector, issuer and redirect address. */
export function connectorOAuthClientDocId(connectorId: string, issuer: string, redirectUri: string): string {
  return createHash("sha256").update(JSON.stringify([connectorId, issuer, redirectUri])).digest("hex");
}

function readClient(data: Record<string, unknown> | undefined, connectorId: string, issuer: string, redirectUri: string): ConnectorOAuthClient | null {
  if (!data || data.connectorId !== connectorId || data.issuer !== issuer || data.redirectUri !== redirectUri) return null;
  if (typeof data.clientId !== "string" || !data.clientId || data.clientId.length > 1000 || typeof data.registeredAt !== "string") return null;
  return { connectorId, issuer, redirectUri, clientId: data.clientId, registeredAt: data.registeredAt };
}

/** The client kept for this connector, issuer and redirect address, while it is younger than CLIENT_KEEP_DAYS; else null. */
export async function getConnectorOAuthClient(connectorId: string, issuer: string, redirectUri: string, now: Date, db: FirestoreLike = defaultDb()): Promise<ConnectorOAuthClient | null> {
  const snap = await db.collection(CONNECTOR_OAUTH_CLIENTS).doc(connectorOAuthClientDocId(connectorId, issuer, redirectUri)).get();
  const kept = snap.exists ? readClient(snap.data(), connectorId, issuer, redirectUri) : null;
  if (!kept) return null;
  const at = Date.parse(kept.registeredAt);
  return Number.isFinite(at) && now.getTime() - at < CLIENT_KEEP_DAYS * 86_400_000 ? kept : null;
}

/**
 * Keep a registration. The first one kept wins: when another sign in kept one first, that one comes
 * back instead. A registration past CLIENT_KEEP_DAYS is replaced.
 */
export async function keepConnectorOAuthClient(client: ConnectorOAuthClient, db: FirestoreLike = defaultDb()): Promise<ConnectorOAuthClient> {
  const ref = db.collection(CONNECTOR_OAUTH_CLIENTS).doc(connectorOAuthClientDocId(client.connectorId, client.issuer, client.redirectUri));
  return db.runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const kept = snap.exists ? readClient(snap.data(), client.connectorId, client.issuer, client.redirectUri) : null;
    const at = kept ? Date.parse(kept.registeredAt) : Number.NaN;
    const fresh = kept && Number.isFinite(at) && Date.parse(client.registeredAt) - at < CLIENT_KEEP_DAYS * 86_400_000;
    if (kept && fresh) return kept;
    txn.set(ref, { ...client });
    return client;
  });
}

/** Forget a registration the provider no longer knows, only while it is still the one kept. */
export async function forgetConnectorOAuthClient(connectorId: string, issuer: string, redirectUri: string, clientId: string, db: FirestoreLike = defaultDb()): Promise<void> {
  const ref = db.collection(CONNECTOR_OAUTH_CLIENTS).doc(connectorOAuthClientDocId(connectorId, issuer, redirectUri));
  await db.runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (snap.exists && snap.data()?.clientId === clientId) txn.delete(ref);
  });
}
