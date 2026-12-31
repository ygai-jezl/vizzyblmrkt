import { BUILDER_LIST, type Builder } from "@/lib/connect/builders";
import { SIGN_IN_LIMITS } from "./types";

/**
 * Where YouGrow may send a person back after Allow (website builder 9). An app's return address is
 * https, or plain http on this computer, which apps that run on it (Claude Code, Gemini CLI, VS Code)
 * listen on. Any other scheme (an app's own `cursor://` or `vscode://`) is dropped, as are addresses
 * with a fragment or a user name. A request must name one of its app's addresses exactly; this
 * computer's addresses match on any port, since the app picks a free one each time (RFC 8252
 * section 7.3, and the MCP spec).
 */

/** Hosts that are this computer, as URL writes them. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function parsed(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > SIGN_IN_LIMITS.uriChars) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(raw)) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/**
 * Whether YouGrow would ever send someone to this address: https with a host, or http on this
 * computer, with no fragment and no user name or password.
 */
export function isAllowedRedirectUri(raw: unknown): raw is string {
  const url = parsed(raw);
  if (!url || url.hash || (raw as string).includes("#") || url.username || url.password || !url.hostname) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && isLoopbackHost(url.hostname);
}

/**
 * An app's return addresses as YouGrow keeps them: the allowed ones, each once, in the app's order,
 * at most SIGN_IN_LIMITS.redirectUris. Anything else is dropped. Empty when none is allowed.
 */
export function keptRedirectUris(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const kept: string[] = [];
  for (const raw of list) {
    if (kept.length >= SIGN_IN_LIMITS.redirectUris) break;
    if (isAllowedRedirectUri(raw) && !kept.includes(raw)) kept.push(raw);
  }
  return kept;
}

/**
 * Whether a request's return address is one of its app's, exactly. An address on this computer
 * matches whatever its port, with the same scheme, host, path and query.
 */
export function redirectMatches(registered: readonly string[], requested: unknown): requested is string {
  if (!isAllowedRedirectUri(requested)) return false;
  if (registered.includes(requested)) return true;
  const want = parsed(requested)!;
  if (!isLoopbackHost(want.hostname)) return false;
  return registered.some((r) => {
    const have = parsed(r);
    return (
      have !== null &&
      isLoopbackHost(have.hostname) &&
      have.protocol === want.protocol &&
      have.hostname.toLowerCase() === want.hostname.toLowerCase() &&
      have.pathname === want.pathname &&
      have.search === want.search &&
      !have.hash &&
      !have.username &&
      !have.password
    );
  });
}

/** Where a return address sends people, for the Allow screen and the connection's record. */
export function redirectHost(redirectUri: string): string {
  const url = parsed(redirectUri);
  return url ? url.hostname.toLowerCase().slice(0, 253) : "";
}

/**
 * The app builder a return address belongs to (Work task 85), or null for any other app's. The whole
 * address must be the builder's own, exactly: what is sent there reaches only the builder, so this is the
 * one thing that says who is asking. An app's name never does, since each app picks its own.
 */
export function builderOfReturn(redirectUri: string): Builder | null {
  return BUILDER_LIST.find((b) => b.signInReturn !== undefined && b.signInReturn === redirectUri) ?? null;
}

/**
 * The app builder whose site a return address is on, anywhere on it, or null. A builder that moves its address
 * keeps its site. A host with a dot at the end is the same host.
 */
export function builderSiteOfReturn(redirectUri: string): Builder | null {
  const host = redirectHost(redirectUri).replace(/\.+$/, "");
  return BUILDER_LIST.find((b) => b.signInSite !== undefined && (host === b.signInSite || host.endsWith(`.${b.signInSite}`))) ?? null;
}
