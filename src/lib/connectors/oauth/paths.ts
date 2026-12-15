/**
 * The addresses a sign in to an MCP server uses on this copy (ADR-0046), one pair per connector and
 * kept apart from Sign in with Google's callback. Each connector's client lists only its own
 * redirect address, so an authorization server for one connector can never send a code meant for
 * another connector's sign in back to it (a mix-up): the other vendor refuses the address, and a
 * code that comes back to the wrong connector's address is refused here.
 */

/** Where every connector's callback sits; a connector's own is this plus its id. */
export const MCP_CALLBACK_BASE = "/api/admin/connectors/mcp-callback";
/** Where every connector's client metadata document sits; a connector's own is this plus its id. */
export const CLIENT_METADATA_BASE = "/api/connectors/oauth/client";

export type McpCallbackPath = `${typeof MCP_CALLBACK_BASE}/${string}`;

/** A connector id as it may appear in these addresses: the manifest's own form. */
const SAFE_ID = /^[a-z][a-z0-9-]{1,39}$/;

function idFor(connectorId: string): string {
  if (!SAFE_ID.test(connectorId)) throw new Error("not a connector id");
  return connectorId;
}

/** Where the vendor's authorization server sends the browser back, for this connector. */
export function mcpCallbackPath(connectorId: string): McpCallbackPath {
  return `${MCP_CALLBACK_BASE}/${idFor(connectorId)}`;
}

/** This connector's client metadata document: its URL is the client id an authorization server fetches. */
export function clientMetadataPath(connectorId: string): string {
  return `${CLIENT_METADATA_BASE}/${idFor(connectorId)}`;
}
