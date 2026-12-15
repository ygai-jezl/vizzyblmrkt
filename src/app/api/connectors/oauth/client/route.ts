import { NextResponse } from "next/server";
import { isMcpOAuthEnabled } from "@/lib/connectors/flags";
import { clientMetadataDocument, clientMetadataOrigin } from "@/lib/connectors/oauth/clients";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * This copy's OAuth client metadata document (ADR-0046): an MCP server's authorization server that
 * takes one fetches this address, which is also YouGrow's client id there. Public and read only:
 * it names a public client (no secret, PKCE), its name, and the one address a sign in comes back
 * to, all from CONNECTORS_OAUTH_ORIGIN, never from the request. 404 while
 * CONNECTOR_MCP_OAUTH_ENABLED is off or this copy has no https origin set.
 */
export async function GET() {
  const origin = isMcpOAuthEnabled() ? clientMetadataOrigin() : null;
  if (!origin) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  return NextResponse.json(clientMetadataDocument(origin), { status: 200, headers: { "cache-control": "public, max-age=3600" } });
}
