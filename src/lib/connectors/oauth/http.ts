import { readBytesUpTo } from "@/lib/security/ssrf";
import type { ConnectorErrorCode } from "../messages";
import { codeForThrow, defaultTransport, retryAfter, type Transport } from "../safeFetch";

/**
 * The one outbound request for signing in to an MCP server (ADR-0046): discovery, registration,
 * the token endpoint and revocation. Every address comes from a vendor's metadata, so each request:
 *
 * - must be https on 443 with no user or password in it, checked here before anything is sent;
 * - goes through src/lib/security/ssrf.ts safeFetch, which connects only to public addresses
 *   (checked at connect time, so a name that resolves to a private address is refused);
 * - follows no redirect (maxRedirects 0, and any 3xx that comes back is refused);
 * - has its own timeout and reads at most OAUTH_MAX_BYTES of the answer.
 *
 * Logs name the host and a code, never a path, a query, a body, a code, a token or a secret.
 * Never throws: a refusal or failure comes back as a code.
 */

export const OAUTH_TIMEOUT_MS = 10_000;
export const OAUTH_MAX_BYTES = 256 * 1024;

export interface OAuthDeps {
  transport?: Transport;
  log?: (line: string) => void;
  now?: Date;
}

export type OAuthAnswer =
  | { ok: true; status: number; body: unknown; headers: Headers; retryAfterSec: number | null }
  | { ok: false; code: ConnectorErrorCode };

/** The URL when it is https on 443 with no user or password in it; else null. */
export function httpsUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
  if (url.port && url.port !== "443") return null;
  return url;
}

export interface OAuthRequest {
  method: "GET" | "POST";
  /** A form body (application/x-www-form-urlencoded). */
  form?: Record<string, string>;
  /** A JSON body. */
  json?: unknown;
  /** Extra headers: Authorization for a registered client's Basic proof, MCP's protocol headers. */
  headers?: Record<string, string>;
}

/** Make one request. JSON bodies are parsed; anything else comes back as a null body. */
export async function oauthRequest(raw: string, req: OAuthRequest, deps: OAuthDeps = {}): Promise<OAuthAnswer> {
  const log = deps.log ?? ((line: string) => console.warn(line));
  const url = httpsUrl(raw);
  const host = url?.hostname ?? "(bad url)";
  const fail = (code: ConnectorErrorCode, status?: number): OAuthAnswer => {
    log(`[connectors] oauth ${host} ${code}${status ? ` ${status}` : ""}`);
    return { ok: false, code };
  };
  if (!url) return fail("host_not_allowed");
  const headers: Record<string, string> = { accept: "application/json", ...(req.headers ?? {}) };
  let body: string | undefined;
  if (req.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(req.form).toString();
  } else if (req.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(req.json);
  }
  let res: Response;
  try {
    res = await (deps.transport ?? defaultTransport)(url.toString(), { method: req.method, headers, body }, { maxRedirects: 0, allowedPorts: [443], timeoutMs: OAUTH_TIMEOUT_MS });
  } catch (err) {
    return fail(codeForThrow(err));
  }
  if (res.status >= 300 && res.status < 400) {
    try {
      await res.body?.cancel();
    } catch {
      /* ignore */
    }
    return fail("redirect_refused", res.status);
  }
  let parsed: unknown = null;
  try {
    const { bytes, truncated } = await readBytesUpTo(res, OAUTH_MAX_BYTES);
    // A sign in server's answer this big is one YouGrow can't use, like one it can't parse: bad_response,
    // never body_too_large, whose words are about a data read ("ask for fewer days", "the cap table is too big").
    if (truncated) {
      log(`[connectors] oauth ${host} body_too_large ${res.status}`);
      return { ok: false, code: "bad_response" };
    }
    parsed = bytes.length ? JSON.parse(bytes.toString("utf8")) : null;
  } catch {
    parsed = null;
  }
  return { ok: true, status: res.status, body: parsed, headers: res.headers, retryAfterSec: res.status === 429 ? retryAfter(res) : null };
}

/** A string field of a JSON object, or null. */
export function textField(body: unknown, key: string): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const v = (body as Record<string, unknown>)[key];
  return typeof v === "string" && v ? v : null;
}

/** A list of strings field of a JSON object, or null when it isn't one. */
export function textList(body: unknown, key: string): string[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const v = (body as Record<string, unknown>)[key];
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
}
