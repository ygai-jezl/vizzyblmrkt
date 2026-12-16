import { NextResponse } from "next/server";
import { isMcpOAuthEnabled } from "@/lib/connectors/flags";
import { mcpOAuthOf } from "@/lib/connectors/manifest";
import { clientMetadataDocument, clientMetadataOrigin } from "@/lib/connectors/oauth/clients";
import { getConnector } from "@/lib/connectors/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One connector's OAuth client metadata document (ADR-0046): an MCP server's authorization server
 * that takes one fetches this address, which is also YouGrow's client id there. Public and read
 * only: it names a public client (no secret, PKCE), its name for this connector, and the one address a sign in to this
 * connector comes back to, all from CONNECTORS_OAUTH_ORIGIN, never from the request. Each connector
 * has its own, so another vendor's server can't send a code back to this connector's sign in. 404
 * while CONNECTOR_MCP_OAUTH_ENABLED is off, this copy has no https origin set, or the connector
 * isn't one that signs in to its MCP server here. Cached for 5 minutes, so a change of origin or a
 * connector turned off is seen soon.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ connectorId: string }> }) {
  const { connectorId } = await params;
  const m = isMcpOAuthEnabled() ? getConnector(connectorId) : null;
  const origin = m && mcpOAuthOf(m) ? clientMetadataOrigin() : null;
  if (!m || !origin) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  return NextResponse.json(clientMetadataDocument(origin, m), { status: 200, headers: { "cache-control": "max-age=300" } });
}
