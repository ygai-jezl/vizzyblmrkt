import { isSitesMcpEnabled } from "@/lib/sites/flags";
import { isMcpSignInEnabled, isWorkKeysEnabled } from "@/lib/work/flags";
import { SIGN_IN_SERVERS, type SignInServer } from "./types";

/**
 * YouGrow's two MCP servers an app can sign in to (website builder 9). Each has its own path, the one
 * scope it asks for, the name an app shows, and the switches it needs as well as
 * MCP_SIGN_IN_ENABLED. A token is made for one server and works on that one only (RFC 8707).
 */

export interface SignInResource {
  server: SignInServer;
  /** Where the server answers on this copy. */
  path: string;
  /** The one scope it asks for, the server's own name. */
  scope: SignInServer;
  /** What an app shows for it. */
  name: string;
}

export const SIGN_IN_RESOURCES: Readonly<Record<SignInServer, SignInResource>> = {
  sites: { server: "sites", path: "/api/mcp/sites", scope: "sites", name: "YouGrow Sites" },
  work: { server: "work", path: "/api/mcp/work", scope: "work", name: "YouGrow Work" },
};

/** The server a public document's root names: Sites, the one the plugin listing is for. */
export const ROOT_SERVER: SignInServer = "sites";

/** Whether an app may sign in to this server now: the sign in switch, and the server's own. */
export function isSignInServerOn(server: SignInServer): boolean {
  if (!isMcpSignInEnabled()) return false;
  return server === "sites" ? isSitesMcpEnabled() : isWorkKeysEnabled();
}

/** The server whose path this is, exactly; null for any other path. */
export function serverOfPath(path: string): SignInServer | null {
  for (const server of SIGN_IN_SERVERS) {
    if (SIGN_IN_RESOURCES[server].path === path) return server;
  }
  return null;
}

/** A server's address on a copy at `origin`, as an app names it (the resource, RFC 8707). */
export function resourceUrl(origin: string, server: SignInServer): string {
  return `${origin}${SIGN_IN_RESOURCES[server].path}`;
}

/**
 * The server an app named by its address, when that address is one of this copy's (`origins`): the
 * address exactly, with no query or fragment. Null for anything else, so a token is never made for
 * another site's server.
 */
export function serverOfResource(resource: string, origins: readonly string[]): SignInServer | null {
  let url: URL;
  try {
    url = new URL(resource);
  } catch {
    return null;
  }
  if (url.search || url.hash || url.username || url.password) return null;
  if (!origins.some((o) => o !== "" && o.toLowerCase() === url.origin.toLowerCase())) return null;
  const server = serverOfPath(url.pathname);
  return server && url.href === resourceUrl(url.origin, server) ? server : null;
}

/**
 * The servers a scope string asks for, in YouGrow's own scopes. `offline_access` and scopes YouGrow
 * doesn't know are left out: a server may ignore what it doesn't grant (RFC 6749 section 3.3).
 */
export function serversOfScope(scope: string | null | undefined): SignInServer[] {
  if (!scope) return [];
  const asked = new Set(scope.split(" ").filter(Boolean));
  return SIGN_IN_SERVERS.filter((s) => asked.has(SIGN_IN_RESOURCES[s].scope));
}
