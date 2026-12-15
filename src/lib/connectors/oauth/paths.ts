/**
 * The two addresses a sign in to an MCP server uses on this copy (ADR-0046), kept apart from
 * Sign in with Google's callback so a registered client lists only its own redirect address.
 */

/** Where the vendor's authorization server sends the browser back. */
export const MCP_CALLBACK_PATH = "/api/admin/connectors/mcp-callback";

/** This copy's client metadata document: its URL is the client id an authorization server fetches. */
export const CLIENT_METADATA_PATH = "/api/connectors/oauth/client";
