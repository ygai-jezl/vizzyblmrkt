import { clientIp } from "@/lib/http/clientIp";
import { readRequestTextCapped } from "@/lib/http/readBody";
import { isRateLimited } from "@/lib/tenant";
import { createRegisteredClient } from "@/lib/tenant/oauthClients";
import type { FirestoreLike } from "@/lib/tenant/types";
import { cleanAppName } from "./clientMetadata";
import { keptRedirectUris } from "./redirects";
import { SIGN_IN_LIMITS, newClientId, type OAuthClient } from "./types";

/**
 * Self registration at /oauth/register (RFC 7591), for apps that don't publish a page about
 * themselves: Grok Build (Cursor) and Gemini CLI today. An app gets an id and no secret, whatever
 * way to sign in it asked for, since YouGrow takes only apps with none (PKCE does that work). It
 * keeps its return addresses YouGrow would use and its name, both its own claim, so the Allow
 * screen marks it Unverified. Other fields are ignored. It goes a day later if nobody signs in
 * with it.
 */

/** The most a registration's body may be. */
const BODY_BYTES = 16_000;

export interface RegisterDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The rate limiter; the shared one unless a test hands in another. */
  limited?: (subject: string, prefix: string, perHour: number) => Promise<boolean>;
}

function answer(status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", pragma: "no-cache", ...extra } });
}

function refused(error: "invalid_client_metadata" | "invalid_redirect_uri", description: string): Response {
  return answer(400, { error, error_description: description });
}

function sharedLimit(subject: string, prefix: string, perHour: number): Promise<boolean> {
  return isRateLimited(subject, { prefix, burstLimit: perHour, hourlyLimit: perHour });
}

/** Register an app that asked. */
export async function registerApp(req: Request, deps: RegisterDeps = {}): Promise<Response> {
  const limited = deps.limited ?? sharedLimit;
  if (
    (await limited(clientIp(req.headers), "oauth_register", SIGN_IN_LIMITS.registerHour)) ||
    (await limited("everyone", "oauth_register_all", SIGN_IN_LIMITS.registerAllHour))
  ) {
    return answer(429, { error: "too_many_requests", error_description: "Too many apps registered. Try again in an hour." }, { "retry-after": "3600" });
  }
  const text = await readRequestTextCapped(req, BODY_BYTES);
  if (text === null) return refused("invalid_client_metadata", "The registration is too big.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return refused("invalid_client_metadata", "The registration isn't JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return refused("invalid_client_metadata", "The registration isn't a JSON object.");
  const asked = body as Record<string, unknown>;
  const redirectUris = keptRedirectUris(asked.redirect_uris);
  if (redirectUris.length === 0) {
    return refused("invalid_redirect_uri", "Give at least one return address that is https, or http on this computer.");
  }
  const now = (deps.now ?? (() => new Date()))();
  const base: Omit<OAuthClient, "clientId"> = {
    kind: "registered",
    name: cleanAppName(asked.client_name),
    redirectUris,
    host: null,
    createdAt: now.toISOString(),
    usedAt: null,
  };
  let client: OAuthClient | null = null;
  for (let attempt = 0; attempt < 2 && !client; attempt += 1) {
    try {
      client = await createRegisteredClient({ ...base, clientId: newClientId() }, deps.db);
    } catch (err) {
      if (attempt === 1) throw err;
    }
  }
  const c = client!;
  return answer(201, {
    client_id: c.clientId,
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    ...(c.name ? { client_name: c.name } : {}),
    redirect_uris: c.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
}
