import { readBytesCapped, safeFetch } from "@/lib/security/ssrf";
import { getOAuthClient, saveClientDocument } from "@/lib/tenant/oauthClients";
import type { FirestoreLike } from "@/lib/tenant/types";
import { keptRedirectUris } from "./redirects";
import { SIGN_IN_LIMITS, isRegisteredClientId, type OAuthClient } from "./types";

/**
 * How an app says who it is (website builder 9). Most apps publish a page about themselves, and use
 * its https address as their id (OAuth Client ID Metadata Document, an IETF draft the MCP spec
 * prefers): Claude, Claude Code, ChatGPT, VS Code, Antigravity. YouGrow reads that page through the
 * guard against private addresses, at most 5 KB, waiting 5 seconds, following no redirect, and keeps
 * it a day. The page must name its own address as its id. Its host is the one thing YouGrow can
 * check about the app, and the Allow screen shows it.
 *
 * Apps that register themselves (/oauth/register) have a `ygc_` id instead, and show as Unverified.
 */

/** Why an app can't sign in, for the error page; never sent back to the app's address. */
export type ClientRefusal = "unknown_app" | "app_page_unreadable" | "app_page_wrong";

export type ClientLookup = { ok: true; client: OAuthClient } | { ok: false; why: ClientRefusal };

/** Reads an app's page; the guard's safeFetch unless a test hands in another. */
export type AppPageFetcher = (url: string) => Promise<Response>;

export interface ClientDeps {
  db?: FirestoreLike;
  now?: () => Date;
  fetchPage?: AppPageFetcher;
}

/**
 * Whether an app id is the address of its own page, as the draft says one must be: https, a path
 * past `/`, no `.` or `..` segment, no fragment, no user name or password.
 */
export function isClientDocumentId(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > SIGN_IN_LIMITS.uriChars) return false;
  if (/[\s\u0000-\u001f\u007f#]/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return false;
  const path = value.slice(value.indexOf("//") + 2).replace(/^[^/?]*/, "").split("?")[0] ?? "";
  if (path.length <= 1) return false;
  return !path.split("/").some((seg) => {
    const plain = seg.replace(/%2e/gi, ".");
    return plain === "." || plain === "..";
  });
}

/**
 * An app's name as shown: one line, no control or direction characters (so a name can't reverse
 * the text around it), spaces folded, at most SIGN_IN_LIMITS.nameChars. Empty when it has none.
 */
export function cleanAppName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const flat = raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(flat).slice(0, SIGN_IN_LIMITS.nameChars).join("").trim();
}

function defaultFetch(url: string): Promise<Response> {
  return safeFetch(url, { headers: { accept: "application/json" } }, { maxRedirects: 0, timeoutMs: SIGN_IN_LIMITS.appPageMs });
}

/**
 * An app's page, read and checked now. Refused when it can't be read (private address, not 200,
 * a redirect, too big, too slow, not JSON) or says something YouGrow can't take: another id, a
 * secret, a way to sign in other than none, or no return address YouGrow would use.
 */
export async function readClientDocument(clientId: string, deps: ClientDeps = {}): Promise<ClientLookup> {
  if (!isClientDocumentId(clientId)) return { ok: false, why: "unknown_app" };
  let body: Buffer | null;
  try {
    const res = await (deps.fetchPage ?? defaultFetch)(clientId);
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, why: "app_page_unreadable" };
    }
    body = await readBytesCapped(res, SIGN_IN_LIMITS.appPageBytes);
  } catch {
    return { ok: false, why: "app_page_unreadable" };
  }
  if (!body) return { ok: false, why: "app_page_unreadable" };
  let doc: unknown;
  try {
    doc = JSON.parse(body.toString("utf8"));
  } catch {
    return { ok: false, why: "app_page_unreadable" };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { ok: false, why: "app_page_wrong" };
  const d = doc as Record<string, unknown>;
  if (d.client_id !== clientId) return { ok: false, why: "app_page_wrong" };
  if ("client_secret" in d || "client_secret_expires_at" in d) return { ok: false, why: "app_page_wrong" };
  if (d.token_endpoint_auth_method !== undefined && d.token_endpoint_auth_method !== "none") return { ok: false, why: "app_page_wrong" };
  const redirectUris = keptRedirectUris(d.redirect_uris);
  if (redirectUris.length === 0) return { ok: false, why: "app_page_wrong" };
  const host = new URL(clientId).hostname.toLowerCase();
  const now = (deps.now ?? (() => new Date()))();
  return {
    ok: true,
    client: {
      clientId,
      kind: "document",
      name: cleanAppName(d.client_name),
      redirectUris,
      host,
      createdAt: now.toISOString(),
      usedAt: null,
    },
  };
}

/**
 * The app an id names: one that registered itself, by its `ygc_` id, or an app's own page, from the
 * copy read within the day or read again now. Anything else is unknown. A page that can't be read
 * now is refused even when an older copy is kept: the copy is only a cache.
 */
export async function findClient(clientId: unknown, deps: ClientDeps = {}): Promise<ClientLookup> {
  if (isRegisteredClientId(clientId)) {
    const client = await getOAuthClient(clientId, deps.db);
    return client && client.kind === "registered" ? { ok: true, client } : { ok: false, why: "unknown_app" };
  }
  if (!isClientDocumentId(clientId)) return { ok: false, why: "unknown_app" };
  const now = (deps.now ?? (() => new Date()))();
  const kept = await getOAuthClient(clientId, deps.db);
  if (kept && kept.kind === "document" && now.getTime() - Date.parse(kept.createdAt) < SIGN_IN_LIMITS.appPageKeepMs) {
    return { ok: true, client: kept };
  }
  const read = await readClientDocument(clientId, { ...deps, now: () => now });
  if (!read.ok) return read;
  await saveClientDocument(read.client, deps.db);
  return read;
}
