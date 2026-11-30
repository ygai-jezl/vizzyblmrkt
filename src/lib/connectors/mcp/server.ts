import { randomBytes } from "node:crypto";
import { MCP_PROTOCOL_VERSIONS } from "./client";

/**
 * A small MCP server over Streamable HTTP (ADR-0019's engine, its server side), written here so
 * no dependency is added: JSON-RPC 2.0 over POST, as the MCP specification describes it
 * (modelcontextprotocol.io/specification, Transports, Lifecycle and Tools). It sits beside the
 * client (client.ts) and speaks the same protocol versions, and the two are tested against each
 * other. Pure: it reads a request as plain data and answers one, so any route can serve it and
 * any later server (wave 4's brand server) can share it.
 *
 * - Stateless, JSON answers only: no event stream, no server to client requests, no resumption.
 *   `initialize` names a session in `Mcp-Session-Id` (`ms_` and 24 hex). Nothing stores it; the
 *   caller may use what later requests send back to group what they did.
 * - POST only: GET (a stream this server never opens) and DELETE answer 405.
 * - One message a request: a batch is refused, as the 2025-06-18 version dropped batching. So it
 *   never agrees to 2025-03-26, whose clients may send batches: `initialize` asking for it is
 *   answered with 2025-06-18, as version negotiation allows (MCP_SERVER_VERSIONS).
 * - An `MCP-Protocol-Version` header naming a version not in that list answers 400.
 * - Notifications and responses from the client are accepted with 202 and nothing more.
 * - `initialize` answers the client's version when this server speaks it, else the first.
 * - `tools/call`: a tool that refuses answers a result with `isError: true` and a plain message,
 *   so the model reads why. Protocol errors are JSON-RPC errors: -32700 (not JSON), -32600 (not a
 *   request), -32601 (no such method) and -32602 (bad params, or no such tool).
 * - The setup's own failure (listing the tools or running one throws) answers -32603 with a plain
 *   message, never a thrown error, so the caller still writes its log line.
 */

export const JSONRPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

/** A tool as `tools/list` describes it. */
export interface McpServerTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

/** What running a tool came to: its data, a refusal the model reads, or no such tool. */
export type McpToolOutcome = { ok: true; value: unknown } | { ok: false; message: string } | { unknown: true };

/** What the server serves: its name, its instructions, the tools this caller sees and how to run one. */
export interface McpServerSetup {
  serverInfo: { name: string; version: string; title?: string };
  /** Shown to the model on initialize: how to use the tools. */
  instructions: string;
  /** The tools this caller sees. */
  tools(): Promise<readonly McpServerTool[]> | readonly McpServerTool[];
  /** Run a tool by name with its arguments, as this caller. `session` is the Mcp-Session-Id the call carried, when it is one this server makes. */
  call(name: string, args: Record<string, unknown>, meta: { session: string | null }): Promise<McpToolOutcome>;
  /** A new session id (tests pass their own). */
  newSessionId?: () => string;
}

/** A request as the server reads it. */
export interface McpHttpRequest {
  method: string;
  header(name: string): string | null;
  body: string;
}

/** The answer to send: a status, headers, and a JSON body or none. */
export interface McpHttpAnswer {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  /** The JSON-RPC method the request named, for the caller's log line. */
  rpcMethod: string | null;
  /** The tool a tools/call named. */
  tool: string | null;
}

/**
 * The protocol versions this server speaks: the engine's client's, without 2025-03-26. That version
 * says implementations must take JSON-RPC batches, which this server refuses, so agreeing to it
 * would refuse a conforming client later; 2025-06-18 dropped batching.
 */
export const MCP_SERVER_VERSIONS: readonly string[] = MCP_PROTOCOL_VERSIONS.filter((v) => v !== "2025-03-26");

const SESSION_HEADER = "mcp-session-id";
const VERSION_HEADER = "mcp-protocol-version";
/** The session ids this server makes. */
export const MCP_SESSION_ID = /^ms_[0-9a-f]{24}$/;

export function newMcpSessionId(): string {
  return `ms_${randomBytes(12).toString("hex")}`;
}

type RpcId = string | number;

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

function answer(status: number, body: unknown, more: Partial<Pick<McpHttpAnswer, "headers" | "rpcMethod" | "tool">> = {}): McpHttpAnswer {
  return { status, headers: { ...(body === null ? { "cache-control": "no-store" } : JSON_HEADERS), ...(more.headers ?? {}) }, body, rpcMethod: more.rpcMethod ?? null, tool: more.tool ?? null };
}

function rpcError(id: RpcId | null, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function rpcResult(id: RpcId, result: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result };
}

const isId = (v: unknown): v is RpcId => (typeof v === "string" && v.length <= 200) || (typeof v === "number" && Number.isFinite(v));
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A tool's data as MCP returns it: the JSON as text, for clients that read only text, and as structured content. */
export function toolResult(outcome: Extract<McpToolOutcome, { ok: boolean }>): Record<string, unknown> {
  if (!outcome.ok) return { content: [{ type: "text", text: outcome.message }], isError: true };
  const value = outcome.value;
  return { content: [{ type: "text", text: JSON.stringify(value) }], ...(isObject(value) ? { structuredContent: value } : {}), isError: false };
}

/** Serve one HTTP request to the MCP endpoint. Never throws for anything the client sent. */
export async function serveMcp(req: McpHttpRequest, setup: McpServerSetup): Promise<McpHttpAnswer> {
  if (req.method !== "POST") return answer(405, { error: "method_not_allowed", message: "This MCP server takes POST only: it opens no event stream and keeps no session to end." }, { headers: { allow: "POST" } });
  const version = req.header(VERSION_HEADER);
  if (version !== null && !MCP_SERVER_VERSIONS.includes(version)) {
    return answer(400, rpcError(null, JSONRPC_ERRORS.invalidRequest, `Unsupported protocol version. This server speaks ${MCP_SERVER_VERSIONS.join(", ")}.`));
  }
  let message: unknown;
  try {
    message = JSON.parse(req.body);
  } catch {
    return answer(400, rpcError(null, JSONRPC_ERRORS.parse, "Parse error: the body isn't JSON."));
  }
  if (Array.isArray(message)) return answer(400, rpcError(null, JSONRPC_ERRORS.invalidRequest, "Send one message a request: batches aren't supported."));
  if (!isObject(message) || message.jsonrpc !== "2.0") return answer(400, rpcError(null, JSONRPC_ERRORS.invalidRequest, "Invalid request: a JSON-RPC 2.0 message is expected."));

  const method = typeof message.method === "string" ? message.method : null;
  const hasId = "id" in message && message.id !== null && message.id !== undefined;
  // A response to the server, or a notification: accepted, nothing to answer.
  if (method === null && ("result" in message || "error" in message)) return answer(202, null);
  if (method === null) return answer(400, rpcError(hasId && isId(message.id) ? message.id : null, JSONRPC_ERRORS.invalidRequest, "Invalid request: no method."));
  if (!hasId) return answer(202, null, { rpcMethod: method });
  if (!isId(message.id)) return answer(400, rpcError(null, JSONRPC_ERRORS.invalidRequest, "Invalid request: an id is a string or a number."));
  const id = message.id;
  if (message.params !== undefined && !isObject(message.params)) return answer(200, rpcError(id, JSONRPC_ERRORS.invalidParams, "Invalid params: params is an object."), { rpcMethod: method });
  const params = (message.params ?? {}) as Record<string, unknown>;
  const ok = (result: unknown, headers: Record<string, string> = {}, tool: string | null = null) => answer(200, rpcResult(id, result), { headers, rpcMethod: method, tool });
  const fail = (code: number, text: string, tool: string | null = null) => answer(200, rpcError(id, code, text), { rpcMethod: method, tool });

  switch (method) {
    case "initialize": {
      const asked = params.protocolVersion;
      if (typeof asked !== "string") return fail(JSONRPC_ERRORS.invalidParams, "Invalid params: initialize names the client's protocolVersion.");
      const agreed = MCP_SERVER_VERSIONS.includes(asked) ? asked : MCP_SERVER_VERSIONS[0]!;
      const session = (setup.newSessionId ?? newMcpSessionId)();
      return ok(
        { protocolVersion: agreed, capabilities: { tools: { listChanged: false } }, serverInfo: setup.serverInfo, instructions: setup.instructions },
        { "mcp-session-id": session },
      );
    }
    case "ping":
      return ok({});
    case "tools/list": {
      let tools: readonly McpServerTool[];
      try {
        tools = await setup.tools();
      } catch {
        return fail(JSONRPC_ERRORS.internal, "The server couldn't list its tools just now. Try again in a minute.");
      }
      return ok({ tools: [...tools] });
    }
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string" || !name) return fail(JSONRPC_ERRORS.invalidParams, "Invalid params: tools/call names a tool.");
      if (params.arguments !== undefined && !isObject(params.arguments)) return fail(JSONRPC_ERRORS.invalidParams, "Invalid params: arguments is an object.", name);
      const sent = req.header(SESSION_HEADER);
      let outcome: McpToolOutcome;
      try {
        outcome = await setup.call(name, (params.arguments ?? {}) as Record<string, unknown>, { session: sent && MCP_SESSION_ID.test(sent) ? sent : null });
      } catch {
        return fail(JSONRPC_ERRORS.internal, "The server couldn't run that tool just now. Try again in a minute.", name);
      }
      if ("unknown" in outcome) return fail(JSONRPC_ERRORS.invalidParams, `Unknown tool: ${name.slice(0, 60)}`, name);
      return ok(toolResult(outcome), {}, name);
    }
    default:
      return fail(JSONRPC_ERRORS.methodNotFound, `Method not found: ${method.slice(0, 60)}`);
  }
}
