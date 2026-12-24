import type { HookFailure } from "../handlers/types";
import { mcpMethod, type ConnectorManifest } from "../manifest";
import type { ConnectorErrorCode } from "../messages";
import { connectorFetch, type ConnectorCall, type ConnectorFetchDeps } from "../safeFetch";
import { jsonIn, valueAt } from "./result";

/**
 * A small client for a remote MCP server over Streamable HTTP (ADR-0019), written here so no
 * dependency is added: JSON-RPC 2.0 over POST, as the MCP specification describes it
 * (modelcontextprotocol.io/specification, Transports and Lifecycle).
 *
 * - A session starts with `initialize` (the client's protocol version, no capabilities, its name),
 *   then the `notifications/initialized` notification; then `tools/list` and `tools/call`.
 * - Every request accepts `application/json` and `text/event-stream`: the server may answer with
 *   one JSON message (or a batch) or an event stream whose `data:` lines carry messages. The answer
 *   is the message with this request's id; anything else on the stream (progress, logging, a
 *   request to the client) is left alone, as YouGrow offers the server no capabilities.
 * - A server that names a session in `Mcp-Session-Id` gets it back on every later request, with
 *   `MCP-Protocol-Version` set to the version agreed; a session is closed with DELETE when done.
 * - Every request goes through the connector's safe fetch (src/lib/connectors/safeFetch.ts): the
 *   manifest's hosts only, its rate limits, no redirects, its timeout and byte cap, and the key
 *   only in Authorization. Failures come back as codes, never the server's words. A refused key
 *   (401 or 403) is token_refused, which marks the connection broken ("access lost").
 */

/** The protocol versions this client speaks; it asks for the first. */
export const MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2025-11-25"] as const;
export const MCP_CLIENT = { name: "YouGrow", version: "1.0.0" } as const;
const ACCEPT = "application/json, text/event-stream";
const SESSION = "mcp-session-id";
/** tools/list is read at most this many pages. */
const MAX_TOOL_PAGES = 3;

/**
 * Where a session calls: the manifest, the connection and the key, as every connector call needs,
 * and the manifest's sign in methods where the caller has them, for reading a refusing tool's reason.
 */
export type McpTarget = Pick<ConnectorCall, "connection" | "token"> & { manifest: ConnectorCall["manifest"] & Partial<Pick<ConnectorManifest, "connect">>; url: string };

type Fail = HookFailure;
/** A tool's own slow down names no wait, and limits are counted by the minute: calls wait one minute. */
const TOOL_RATE_WAIT_SEC = 60;
const failed = (code: ConnectorErrorCode, retryAfterSec: number | null = null): Fail => ({ ok: false, code, retryAfterSec });

/** A tool's result, as MCP gives it: its content blocks, its structured content, its `_meta`, and whether it is an error. */
export interface McpToolResult {
  content: unknown[];
  structuredContent?: unknown;
  meta?: unknown;
  isError: boolean;
}

/** Every JSON-RPC message in an event stream's `data:` lines, in order. Lines that aren't JSON are skipped. */
export function eventStreamMessages(text: string): unknown[] {
  const out: unknown[] = [];
  for (const event of text.split(/\r?\n\r?\n|\r\r/)) {
    const data = event
      .split(/\r?\n|\r/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    try {
      out.push(JSON.parse(data));
    } catch {
      /* not a JSON message: skipped */
    }
  }
  return out;
}

/** The messages of an answer: one JSON message or a batch, or an event stream's. Null when it is neither. */
export function answerMessages(contentType: string, text: string): unknown[] | null {
  const type = contentType.toLowerCase();
  if (type.includes("text/event-stream")) return eventStreamMessages(text);
  if (type.includes("application/json") || type.includes("+json")) {
    try {
      const parsed: unknown = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return null;
    }
  }
  return null;
}

type RpcAnswer = { result: unknown } | { error: { code: number; data?: unknown } };

/** The response to request `id` among the messages, or null when none answers it. */
export function responseTo(messages: readonly unknown[], id: number): RpcAnswer | null {
  for (const m of messages.flatMap((x) => (Array.isArray(x) ? x : [x]))) {
    if (!m || typeof m !== "object") continue;
    const msg = m as { id?: unknown; result?: unknown; error?: unknown };
    if (msg.id !== id) continue;
    if ("result" in msg) return { result: msg.result };
    if (msg.error && typeof msg.error === "object") {
      const { code, data } = msg.error as { code?: unknown; data?: unknown };
      return { error: { code: Number(code), ...(data !== undefined ? { data } : {}) } };
    }
  }
  return null;
}

/** True once an event of an event stream is the response to `id`, so the read can end there. */
const answered = (id: number) => (event: string) => responseTo(eventStreamMessages(event), id) !== null;

/** An MCP answer's HTTP failure in the platform's codes: a lost session or missing endpoint is the provider's, not an account. */
function mcpCode(code: ConnectorErrorCode, status: number | null): ConnectorErrorCode {
  if (status === 404) return "provider_error";
  if (status === 405 || status === 406 || status === 415) return "query_refused";
  return code;
}

/**
 * Why a tool refused, in the platform's codes, from the reason its answer names where the manifest
 * says (toolErrors: in its text, or in the result's own `_meta`): a plan without the API, a key
 * turned down or missing a permission, or a call too many. Anything else, or no reason found, is the
 * provider refusing the question. Only the reason's code is read; the provider's words are never kept.
 */
export function toolRefusal(manifest: Partial<Pick<ConnectorManifest, "connect">>, content: readonly unknown[], meta?: unknown): ConnectorErrorCode {
  const rules = rulesOf(manifest);
  if (!rules) return "query_refused";
  const reason = reasonIn(rules, content, undefined, meta);
  if (typeof reason !== "string") return "query_refused";
  return codeOf(rules, reason, fieldIn(rules, content)) ?? "query_refused";
}

/**
 * Why a server answered a request with a JSON-RPC error, in the platform's codes, from the reason
 * its `data` names where the manifest says (toolErrors.data). Anything else, an unknown tool or
 * method, or arguments the server doesn't take, is the question refused. Its message is never read.
 */
export function rpcRefusal(manifest: Partial<Pick<ConnectorManifest, "connect">>, data: unknown): ConnectorErrorCode {
  const rules = rulesOf(manifest);
  const reason = rules?.data ? firstText(data, rules.data) : undefined;
  return (rules && reason !== undefined ? codeOf(rules, reason) : null) ?? "query_refused";
}

const rulesOf = (manifest: Partial<Pick<ConnectorManifest, "connect">>) => (manifest.connect ? mcpMethod({ connect: manifest.connect })?.toolErrors : undefined);

/**
 * The reason a tool's answer names where the manifest says: from its structured content or its first
 * text block's JSON (`code`), else from the result's `_meta` (`meta`), at the first of the
 * manifest's paths that holds text.
 */
function reasonIn(rules: NonNullable<ReturnType<typeof rulesOf>>, content: readonly unknown[], structured?: unknown, meta?: unknown): unknown {
  const said = rules.code ? textAt(rules.code, content, structured) : undefined;
  return said ?? (rules.meta ? firstText(meta, rules.meta) : undefined);
}

/** The first text at one of the paths in a value, or undefined. */
function firstText(data: unknown, where: string | readonly string[]): string | undefined {
  return (typeof where === "string" ? [where] : where).map((p) => valueAt(data, p)).find((v): v is string => typeof v === "string");
}

/** The argument a refusal says it is about, where the manifest says (accountField), or undefined. */
function fieldIn(rules: NonNullable<ReturnType<typeof rulesOf>>, content: readonly unknown[], structured?: unknown): string | undefined {
  if (!rules.accountField) return undefined;
  const v = textAt(rules.accountField.at, content, structured);
  return typeof v === "string" ? v : undefined;
}

/** The first text at one of the paths, in the structured content, else in the first text block's JSON. */
function textAt(where: string | readonly string[], content: readonly unknown[], structured?: unknown): unknown {
  const fromStructured = structured !== undefined ? firstText(structured, where) : undefined;
  if (fromStructured !== undefined) return fromStructured;
  const block = content.find((c): c is { type: "text"; text: string } => !!c && typeof c === "object" && (c as { type?: unknown }).type === "text" && typeof (c as { text?: unknown }).text === "string");
  return block ? firstText(jsonIn(block.text), where) : undefined;
}

/**
 * A refusal a server sent as an ordinary result (no isError): only a reason the manifest lists
 * counts, so a row that happens to hold the same path never does. Null for any other result.
 */
export function silentRefusal(manifest: Partial<Pick<ConnectorManifest, "connect">>, content: readonly unknown[], structured?: unknown, meta?: unknown): ConnectorErrorCode | null {
  const rules = rulesOf(manifest);
  if (!rules) return null;
  const reason = reasonIn(rules, content, structured, meta);
  return typeof reason === "string" ? codeOf(rules, reason, fieldIn(rules, content, structured)) : null;
}

/**
 * The code for a reason the manifest lists, or null. A refusal about the argument that carries the
 * account (accountField) is about the account only for the reasons it lists (not found, say), never
 * for one about the argument's shape, and never ahead of the plan, the key, the pace, the role or
 * the provider's own fault.
 */
function codeOf(rules: NonNullable<ReturnType<typeof rulesOf>>, reason: string, field?: string): ConnectorErrorCode | null {
  if (rules.plan?.includes(reason)) return "plan_refused";
  if (rules.token?.includes(reason)) return "token_refused";
  if (rules.rate?.includes(reason)) return "rate_limited";
  if (rules.quota?.includes(reason)) return "quota_used";
  if (rules.role?.includes(reason)) return "role_refused";
  if (rules.server?.includes(reason)) return "provider_error";
  // About the argument that carries the account, and a reason that says it isn't found or can't be had there (never an argument's shape).
  if (field !== undefined && rules.accountField?.names.includes(field) && rules.accountField.codes.includes(reason)) return "account_refused";
  if (rules.account?.includes(reason)) return "account_refused";
  if (rules.missing?.includes(reason)) return "item_not_found";
  return null;
}

/** One MCP session: opened with `openMcpSession`, used for a few calls, then closed. */
export class McpSession {
  private nextId = 2;
  constructor(
    private readonly target: McpTarget,
    private readonly deps: ConnectorFetchDeps,
    readonly protocolVersion: string,
    readonly sessionId: string | null,
  ) {}

  private headers(): Record<string, string> {
    return { "mcp-protocol-version": this.protocolVersion, ...(this.sessionId ? { [SESSION]: this.sessionId } : {}) };
  }

  /** One request and its response, or why not. */
  async request(method: string, params: Record<string, unknown>): Promise<{ ok: true; result: unknown } | Fail> {
    const id = this.nextId++;
    return send(this.target, this.deps, { jsonrpc: "2.0", id, method, params }, id, this.headers());
  }

  /** Every tool the server offers, by name (at most a few pages). */
  async listTools(): Promise<{ ok: true; tools: string[] } | Fail> {
    const tools: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
      const r = await this.request("tools/list", cursor ? { cursor } : {});
      if (!r.ok) return r;
      const body = r.result as { tools?: unknown; nextCursor?: unknown } | null;
      if (!body || !Array.isArray(body.tools)) return failed("bad_response");
      for (const t of body.tools) if (t && typeof (t as { name?: unknown }).name === "string") tools.push((t as { name: string }).name);
      if (typeof body.nextCursor !== "string" || !body.nextCursor) break;
      cursor = body.nextCursor;
    }
    return { ok: true, tools };
  }

  /**
   * Call one tool. A tool that says it failed (`isError`) is the provider refusing the question, or,
   * where the manifest says how its answer names the reason, its plan, key or rate (toolRefusal); its
   * words, which may echo what was asked, are never kept. The result's `_meta` is passed on, for a
   * manifest that reads something from it.
   */
  async callTool(name: string, args: Record<string, unknown>): Promise<{ ok: true; result: McpToolResult } | Fail> {
    const r = await this.request("tools/call", { name, arguments: args });
    if (!r.ok) return r;
    const body = r.result as { content?: unknown; structuredContent?: unknown; isError?: unknown; _meta?: unknown } | null;
    if (!body || typeof body !== "object") return failed("bad_response");
    const content = Array.isArray(body.content) ? body.content : [];
    // A refusal sent as an ordinary result, naming a reason the manifest lists, is one all the same.
    const code = body.isError === true ? toolRefusal(this.target.manifest, content, body._meta) : silentRefusal(this.target.manifest, content, body.structuredContent, body._meta);
    if (code) return failed(code, code === "rate_limited" ? TOOL_RATE_WAIT_SEC : null);
    return {
      ok: true,
      result: { content, ...(body.structuredContent !== undefined ? { structuredContent: body.structuredContent } : {}), ...(body._meta !== undefined ? { meta: body._meta } : {}), isError: false },
    };
  }

  /** End a session the server named (MCP: a client that no longer needs it should DELETE it). Never fails a read. */
  async close(): Promise<void> {
    if (!this.sessionId) return;
    await connectorFetch({ ...this.target, method: "DELETE", accept: ACCEPT, headers: this.headers(), text: {} }, this.deps).catch(() => null);
  }
}

/** POST one JSON-RPC message and read the response to `id` (none for a notification). */
async function send(
  target: McpTarget,
  deps: ConnectorFetchDeps,
  message: Record<string, unknown>,
  id: number | null,
  headers: Record<string, string>,
  wantHeaders: readonly string[] = [],
): Promise<{ ok: true; result: unknown; headers: Record<string, string> } | Fail> {
  const res = await connectorFetch(
    {
      manifest: target.manifest,
      connection: target.connection,
      token: target.token,
      url: target.url,
      method: "POST",
      json: message,
      accept: ACCEPT,
      headers,
      text: { headers: wantHeaders, ...(id !== null ? { untilEvent: answered(id) } : {}) },
    },
    deps,
  );
  if (!res.ok) return failed(mcpCode(res.code, res.status), res.retryAfterSec);
  const got = res.headers ?? {};
  // A notification is accepted with 202 and nothing more.
  if (id === null) return { ok: true, result: null, headers: got };
  const messages = answerMessages(got["content-type"] ?? "", typeof res.body === "string" ? res.body : "");
  if (!messages) return failed("bad_response");
  const answer = responseTo(messages, id);
  if (!answer) return failed("bad_response");
  // A JSON-RPC error: an unknown tool or method, arguments the server doesn't take, or a reason the manifest lists.
  if ("error" in answer) {
    const code = rpcRefusal(target.manifest, answer.error.data);
    return failed(code, code === "rate_limited" ? TOOL_RATE_WAIT_SEC : null);
  }
  return { ok: true, result: answer.result, headers: got };
}

/**
 * Open a session: initialize, check the protocol version the server chose is one this client
 * speaks, keep its session id, and send `notifications/initialized`.
 */
export async function openMcpSession(target: McpTarget, deps: ConnectorFetchDeps = {}): Promise<{ ok: true; session: McpSession } | Fail> {
  const init = await send(
    target,
    deps,
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: MCP_CLIENT } },
    1,
    {},
    [SESSION],
  );
  if (!init.ok) return init;
  const version = (init.result as { protocolVersion?: unknown } | null)?.protocolVersion;
  if (typeof version !== "string" || !(MCP_PROTOCOL_VERSIONS as readonly string[]).includes(version)) return failed("bad_response");
  const raw = init.headers[SESSION];
  // A session id is visible ASCII (MCP, Session Management); anything else is never sent back.
  const sessionId = raw && /^[\x21-\x7e]{1,256}$/.test(raw) ? raw : null;
  if (raw && !sessionId) return failed("bad_response");
  const session = new McpSession(target, deps, version, sessionId);
  const note = await send(target, deps, { jsonrpc: "2.0", method: "notifications/initialized" }, null, { "mcp-protocol-version": version, ...(sessionId ? { [SESSION]: sessionId } : {}) });
  if (!note.ok) return note;
  return { ok: true, session };
}

/**
 * Open one session, run every call of `work` in it, and close it, whatever `work` answered. The
 * close isn't waited for: it never changes the answer, so it goes after.
 */
export async function withMcpSession<T extends { ok: boolean }>(target: McpTarget, deps: ConnectorFetchDeps, work: (s: McpSession) => Promise<T | Fail>): Promise<T | Fail> {
  const opened = await openMcpSession(target, deps);
  if (!opened.ok) return opened;
  try {
    return await work(opened.session);
  } finally {
    void opened.session.close();
  }
}
