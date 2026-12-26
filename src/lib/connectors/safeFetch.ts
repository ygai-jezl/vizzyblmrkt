import { isRateLimited, type RateLimitConfig } from "@/lib/tenant";
import { readBytesUpTo, safeFetch as ssrfSafeFetch } from "@/lib/security/ssrf";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { ConnectorManifest } from "./manifest";
import { isCallPaused } from "./health";
import type { ConnectorErrorCode } from "./messages";

/**
 * The one outbound fetch for connector API calls. Every call a connector makes goes through here:
 *
 * - The URL's host must be one of the manifest's declared hosts, exactly, over https on 443,
 *   before any request is made.
 * - A paused connection is refused before any request.
 * - Rate limits per connection and per brand for this connector (isRateLimited, keyed by a hash),
 *   and for a brand's part of an organisation's connection (Connectors 3) a third, per organisation
 *   connection (`connector-src:<connector>`), from the manifest's limits.source. They fail open, so
 *   the pause on the record is the hard stop.
 * - It calls src/lib/security/ssrf.ts safeFetch with maxRedirects 0 and allowedPorts [443].
 *   That helper follows redirects itself and copies the same init, Authorization included, into
 *   every hop; with 0 any 3xx throws after one request, and any 3xx that comes back anyway is
 *   refused here, so a token is never sent to a second address.
 * - Its own timeout, and the body read up to the manifest's byte cap (512 KB at most).
 * - Logs name the host and the code, never the path, query, body or token.
 * - A protocol that isn't plain JSON (an MCP server, ADR-0019, answers JSON or an event stream and
 *   names its session in a header) asks for the body as text and the response headers it needs,
 *   and may send headers of its own beside Authorization, never instead of it.
 */

export interface ConnectorCall {
  manifest: Pick<ConnectorManifest, "id" | "api"> & Partial<Pick<ConnectorManifest, "connect">>;
  /** The connection (or, while connecting, the one about to be saved). A part names its source. */
  connection: Pick<DataConnection, "id" | "tenantId" | "pausedAt" | "health"> & { source?: Pick<NonNullable<DataConnection["source"]>, "organisationId" | "connectionId"> };
  url: string;
  method: "GET" | "POST" | "DELETE";
  /** A JSON body, sent as application/json. */
  json?: unknown;
  /** The token, added as the Authorization header here and nowhere else, the way the manifest says (auth.scheme). */
  token: string;
  /** What to accept, when not JSON alone. */
  accept?: string;
  /** Headers a protocol needs (an MCP session id). Authorization, cookies and the host are never taken from here. */
  headers?: Readonly<Record<string, string>>;
  /**
   * Read the body as text, whatever its type: an empty body is fine. For an event stream,
   * `untilEvent` is asked about each event as it completes and ends the read once one is enough
   * (a stream the server leaves open). `headers` names the response headers to give back, in
   * lower case; content-type always comes back.
   */
  text?: { headers?: readonly string[]; untilEvent?: (event: string) => boolean };
}

export type ConnectorResponse =
  | { ok: true; status: number; body: unknown; headers?: Record<string, string> }
  | { ok: false; code: ConnectorErrorCode; status: number | null; body: unknown; retryAfterSec: number | null };

/** Headers a call may never set for itself: safe fetch sets Authorization, and the rest belong to the transport. */
const OWN_HEADERS = /^(?:authorization|proxy-authorization|cookie|host|content-length|transfer-encoding|connection)$/i;

/** How a request goes out: src/lib/security/ssrf.ts safeFetch, or a stub in tests. */
export type Transport = (url: string, init: RequestInit, opts: { maxRedirects: number; allowedPorts: number[]; timeoutMs: number }) => Promise<Response>;

export interface ConnectorFetchDeps {
  transport?: Transport;
  limit?: (subject: string, config: RateLimitConfig) => Promise<boolean>;
  log?: (line: string) => void;
  now?: Date;
}

/** The URL, if it is https on 443 to one of the declared hosts; else null. */
export function declaredUrl(raw: string, hosts: readonly string[]): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  return hosts.includes(url.hostname) ? url : null;
}

/** A 429's Retry-After in seconds, capped at an hour, or null. */
export function retryAfter(res: Response): number | null {
  const raw = res.headers.get("retry-after");
  if (!raw) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return Math.min(n, 3600);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : Math.max(0, Math.min(3600, Math.round((at - Date.now()) / 1000)));
}

function codeForStatus(status: number): ConnectorErrorCode {
  if (status === 401 || status === 403) return "token_refused";
  if (status === 404) return "account_refused";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_error";
  return "query_refused";
}

/** Our own URL checks' refusals, thrown before any call: each is host_not_allowed, ours, and fails closed. */
const URL_REFUSED: ReadonlySet<string> = new Set(["invalid_url", "scheme_not_https", "host_blocked", "port_blocked", "origin_blocked"]);

/** The code for a request that threw: a refused address, a redirect, a timeout or the network. */
export function codeForThrow(err: unknown): ConnectorErrorCode {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : "";
  if (message === "too_many_redirects") return "redirect_refused";
  if (URL_REFUSED.has(message)) return "host_not_allowed";
  if (addressRefused(err)) return "address_private";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  return "network";
}

/**
 * Whether our own address check refused the call: a listed host that resolves to a private address.
 * The check runs inside the DNS lookup at connect time, so fetch reports it as "fetch failed" with
 * our "ssrf_blocked:" error as its cause, as deep as the layers between wrap it. The whole chain is
 * walked, each error once, so a cause that loops back ends the walk, and at most MAX_CAUSES errors.
 * It counts as a failure like the network, but says what it is.
 */
const MAX_CAUSES = 16;
function addressRefused(err: unknown): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e instanceof Error && !seen.has(e) && seen.size < MAX_CAUSES) {
    // An error's message is text only by convention: one in the chain set to anything else is passed over, never thrown on.
    if (typeof e.message === "string" && e.message.startsWith("ssrf_blocked:")) return true;
    seen.add(e);
    e = (e as Error & { cause?: unknown }).cause;
  }
  return false;
}

export const defaultTransport: Transport = (url, init, opts) => ssrfSafeFetch(url, init, opts);

/** The Authorization header: the token as Bearer, or as the user name of a Basic sign in with no password where the manifest says so. */
function authorization(manifest: ConnectorCall["manifest"], token: string): string {
  const basic = manifest.connect?.some((c) => c.method === "token_fields" && c.auth.scheme === "Basic");
  return basic ? `Basic ${Buffer.from(`${token}:`, "utf8").toString("base64")}` : `Bearer ${token}`;
}

/** Make one connector API call. Never throws; a refusal or failure comes back as a code. */
export async function connectorFetch(call: ConnectorCall, deps: ConnectorFetchDeps = {}): Promise<ConnectorResponse> {
  const log = deps.log ?? ((line: string) => console.warn(line));
  const { manifest, connection } = call;
  const fail = (code: ConnectorErrorCode, status: number | null = null, body: unknown = null, retryAfterSec: number | null = null): ConnectorResponse => {
    log(`[connectors] ${manifest.id} ${hostOf(call.url)} ${code}${status ? ` ${status}` : ""}`);
    return { ok: false, code, status, body, retryAfterSec };
  };

  const url = declaredUrl(call.url, manifest.api.hosts);
  if (!url) return fail("host_not_allowed");
  if (isCallPaused(connection, deps.now ?? new Date())) return fail("paused");

  const limit = deps.limit ?? ((subject: string, config: RateLimitConfig) => isRateLimited(subject, config));
  const { connection: perConnection, brand } = manifest.api.limits;
  const overConnection = await limit(`${connection.tenantId}:${connection.id}`, { prefix: `connector-conn:${manifest.id}`, burstLimit: perConnection.perMinute, hourlyLimit: perConnection.perHour });
  if (overConnection) return fail("busy");
  const overBrand = await limit(`${connection.tenantId}`, { prefix: `connector-brand:${manifest.id}`, burstLimit: brand.perMinute, hourlyLimit: brand.perHour });
  if (overBrand) return fail("busy");
  const shared = manifest.api.limits.source;
  if (connection.source && shared) {
    // Every brand's part of one organisation connection draws on one budget, as the provider counts it.
    const overSource = await limit(`${connection.source.organisationId}:${connection.source.connectionId}`, { prefix: `connector-src:${manifest.id}`, burstLimit: shared.perMinute, hourlyLimit: shared.perHour });
    if (overSource) return fail("busy");
  }

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(call.headers ?? {})) if (!OWN_HEADERS.test(name) && !/[\r\n]/.test(value)) headers[name.toLowerCase()] = value;
  headers.authorization = authorization(manifest, call.token);
  headers.accept = call.accept ?? "application/json";
  if (call.json !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await (deps.transport ?? defaultTransport)(url.toString(), { method: call.method, headers, body: call.json === undefined ? undefined : JSON.stringify(call.json) }, {
      maxRedirects: 0,
      allowedPorts: [443],
      timeoutMs: manifest.api.timeoutMs,
    });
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

  let body: unknown = null;
  let readCode: ConnectorErrorCode | null = null;
  try {
    if (call.text) {
      const stream = (res.headers.get("content-type") ?? "").toLowerCase().includes("text/event-stream");
      const { text, truncated } = await readTextUpTo(res, manifest.api.maxBytes, stream ? call.text.untilEvent : undefined);
      if (truncated) readCode = "body_too_large";
      else body = text;
    } else {
      const { bytes, truncated } = await readBytesUpTo(res, manifest.api.maxBytes);
      if (truncated) readCode = "body_too_large";
      else body = bytes.length ? JSON.parse(bytes.toString("utf8")) : null;
    }
  } catch (err) {
    readCode = codeForThrow(err) === "timeout" ? "timeout" : "bad_response";
  }

  if (res.status < 200 || res.status >= 300) return fail(codeForStatus(res.status), res.status, readCode ? null : body, res.status === 429 ? retryAfter(res) : null);
  if (readCode) return fail(readCode, res.status);
  if (call.text) {
    const kept: Record<string, string> = { "content-type": res.headers.get("content-type") ?? "" };
    for (const name of call.text.headers ?? []) {
      const value = res.headers.get(name);
      if (value !== null) kept[name.toLowerCase()] = value;
    }
    return { ok: true, status: res.status, body, headers: kept };
  }
  if (body === null) return fail("bad_response", res.status);
  return { ok: true, status: res.status, body };
}

/** Where an event stream's events end: a blank line. */
const EVENT_END = /\r?\n\r?\n|\r\r/;

/**
 * A body as UTF-8 text up to `maxBytes`, saying whether it was cut there. For an event stream,
 * `untilEvent` is asked about each event once, as it completes, and ends the read once one is
 * enough, so a stream the server leaves open never waits for the timeout.
 */
async function readTextUpTo(res: Response, maxBytes: number, untilEvent?: (event: string) => boolean): Promise<{ text: string; truncated: boolean }> {
  if (!untilEvent) {
    const { bytes, truncated } = await readBytesUpTo(res, maxBytes);
    return { text: bytes.toString("utf8"), truncated };
  }
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  /** What came after the last completed event. */
  let pending = "";
  let total = 0;
  const stop = async () => {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await stop();
      return { text, truncated: true };
    }
    const piece = decoder.decode(value, { stream: true });
    text += piece;
    pending += piece;
    const events = pending.split(EVENT_END);
    pending = events.pop() ?? "";
    if (events.some((e) => untilEvent(e))) {
      await stop();
      return { text, truncated: false };
    }
  }
  return { text: text + decoder.decode(), truncated: false };
}

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return "(bad url)";
  }
}
