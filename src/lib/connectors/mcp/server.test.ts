import { describe, expect, it } from "vitest";
import { parseManifest } from "../manifest";
import type { Transport } from "../safeFetch";
import { MCP_TEST_URL, testMcpManifest } from "../testing/mcpServer";
import { MCP_PROTOCOL_VERSIONS, openMcpSession, withMcpSession } from "./client";
import { JSONRPC_ERRORS, MCP_SERVER_VERSIONS, MCP_SESSION_ID, serveMcp, type McpServerSetup } from "./server";

/**
 * The MCP engine's server side (ADR-0019), against made up tools: the protocol, and the engine's
 * own client talking to it through a transport stub, so nothing reaches the network.
 */

const TOOLS = [
  { name: "echo", title: "Echo", description: "Says back what it was sent.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "refuse", title: "Refuse", description: "Always refuses.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
];

function setup(over: Partial<McpServerSetup> = {}): McpServerSetup & { calls: Array<{ name: string; args: Record<string, unknown>; session: string | null }> } {
  const calls: Array<{ name: string; args: Record<string, unknown>; session: string | null }> = [];
  return {
    serverInfo: { name: "Made up", version: "0.0.1" },
    instructions: "Call echo.",
    tools: () => TOOLS,
    call: async (name, args, meta) => {
      calls.push({ name, args, session: meta.session });
      if (name === "echo") return { ok: true, value: { said: args.text ?? null } };
      if (name === "refuse") return { ok: false, message: "No: a made up refusal." };
      return { unknown: true };
    },
    newSessionId: () => "ms_0123456789abcdef01234567",
    calls,
    ...over,
  };
}

const post = (body: unknown, headers: Record<string, string> = {}) => ({ method: "POST", header: (n: string) => headers[n.toLowerCase()] ?? null, body: typeof body === "string" ? body : JSON.stringify(body) });
const rpc = (method: string, params?: unknown, id: unknown = 1) => ({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) });

describe("the MCP server", () => {
  it("answers initialize with the client's version when it speaks it, else the first, with its name, instructions and a session id", async () => {
    const s = setup();
    for (const v of MCP_SERVER_VERSIONS) {
      const a = await serveMcp(post(rpc("initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "c", version: "1" } })), s);
      expect(a.status).toBe(200);
      expect(a.body).toMatchObject({ jsonrpc: "2.0", id: 1, result: { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "Made up" }, instructions: "Call echo." } });
      expect(a.headers["mcp-session-id"]).toMatch(MCP_SESSION_ID);
    }
    const old = await serveMcp(post(rpc("initialize", { protocolVersion: "2024-11-05" })), s);
    expect((old.body as { result: { protocolVersion: string } }).result.protocolVersion).toBe(MCP_PROTOCOL_VERSIONS[0]);
    expect(await serveMcp(post(rpc("initialize", {})), s)).toMatchObject({ status: 200, body: { error: { code: JSONRPC_ERRORS.invalidParams } } });
  });

  it("accepts notifications and a client's responses with 202 and no body, and answers ping", async () => {
    const s = setup();
    expect(await serveMcp(post({ jsonrpc: "2.0", method: "notifications/initialized" }), s)).toMatchObject({ status: 202, body: null });
    expect(await serveMcp(post({ jsonrpc: "2.0", id: 9, result: {} }), s)).toMatchObject({ status: 202, body: null });
    expect(await serveMcp(post(rpc("ping", undefined, "p1")), s)).toMatchObject({ status: 200, body: { jsonrpc: "2.0", id: "p1", result: {} } });
  });

  it("lists the tools and runs one, its data as JSON text and as structured content", async () => {
    const s = setup();
    expect(await serveMcp(post(rpc("tools/list")), s)).toMatchObject({ body: { result: { tools: TOOLS } } });
    const a = await serveMcp(post(rpc("tools/call", { name: "echo", arguments: { text: "hi" } }), { "mcp-session-id": "ms_0123456789abcdef01234567" }), s);
    expect(a).toMatchObject({ status: 200, tool: "echo", body: { result: { content: [{ type: "text", text: '{"said":"hi"}' }], structuredContent: { said: "hi" }, isError: false } } });
    expect(s.calls).toEqual([{ name: "echo", args: { text: "hi" }, session: "ms_0123456789abcdef01234567" }]);
    // A session id it didn't make is never passed on.
    await serveMcp(post(rpc("tools/call", { name: "echo" }), { "mcp-session-id": "made-up-other" }), s);
    expect(s.calls[1]).toEqual({ name: "echo", args: {}, session: null });
  });

  it("answers a refusal as a result the model reads, with isError", async () => {
    const a = await serveMcp(post(rpc("tools/call", { name: "refuse", arguments: {} })), setup());
    expect(a).toMatchObject({ status: 200, body: { result: { content: [{ type: "text", text: "No: a made up refusal." }], isError: true } } });
    expect((a.body as { result: Record<string, unknown> }).result.structuredContent).toBeUndefined();
  });

  it("answers the JSON-RPC errors: not JSON, not a request, no such method, bad params and no such tool", async () => {
    const s = setup();
    expect(await serveMcp(post("{not json"), s)).toMatchObject({ status: 400, body: { id: null, error: { code: JSONRPC_ERRORS.parse } } });
    expect(await serveMcp(post({ id: 1, method: "ping" }), s)).toMatchObject({ status: 400, body: { error: { code: JSONRPC_ERRORS.invalidRequest } } });
    expect(await serveMcp(post({ jsonrpc: "2.0", id: 1 }), s)).toMatchObject({ status: 400, body: { error: { code: JSONRPC_ERRORS.invalidRequest } } });
    expect(await serveMcp(post({ jsonrpc: "2.0", id: { a: 1 }, method: "ping" }), s)).toMatchObject({ status: 400, body: { error: { code: JSONRPC_ERRORS.invalidRequest } } });
    expect(await serveMcp(post(rpc("resources/list")), s)).toMatchObject({ status: 200, body: { id: 1, error: { code: JSONRPC_ERRORS.methodNotFound } } });
    expect(await serveMcp(post(rpc("tools/call", { arguments: {} })), s)).toMatchObject({ body: { error: { code: JSONRPC_ERRORS.invalidParams } } });
    expect(await serveMcp(post(rpc("tools/call", { name: "echo", arguments: [1] })), s)).toMatchObject({ body: { error: { code: JSONRPC_ERRORS.invalidParams } } });
    expect(await serveMcp(post(rpc("tools/list", [1])), s)).toMatchObject({ body: { error: { code: JSONRPC_ERRORS.invalidParams } } });
    expect(await serveMcp(post(rpc("tools/call", { name: "delete_task" })), s)).toMatchObject({ status: 200, body: { error: { code: JSONRPC_ERRORS.invalidParams, message: "Unknown tool: delete_task" } } });
  });

  it("refuses a batch, as the 2025-06-18 version dropped batching, so it never agrees to 2025-03-26, whose clients may batch", async () => {
    const s = setup();
    expect(await serveMcp(post([rpc("ping"), rpc("ping", undefined, 2)]), s)).toMatchObject({ status: 400, body: { error: { code: JSONRPC_ERRORS.invalidRequest } } });
    expect(s.calls).toEqual([]);
    expect(MCP_SERVER_VERSIONS).not.toContain("2025-03-26");
    const a = await serveMcp(post(rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "c", version: "1" } })), s);
    expect((a.body as { result: { protocolVersion: string } }).result.protocolVersion).toBe("2025-06-18");
    expect(await serveMcp(post(rpc("ping"), { "mcp-protocol-version": "2025-03-26" }), s)).toMatchObject({ status: 400 });
  });

  it("answers its setup's own failure as a JSON-RPC error, never a thrown one", async () => {
    const s = setup({
      tools: () => {
        throw new Error("UNAVAILABLE");
      },
      call: async () => {
        throw new Error("UNAVAILABLE");
      },
    });
    expect(await serveMcp(post(rpc("tools/list")), s)).toMatchObject({ status: 200, body: { id: 1, error: { code: JSONRPC_ERRORS.internal } } });
    expect(await serveMcp(post(rpc("tools/call", { name: "echo" })), s)).toMatchObject({ status: 200, tool: "echo", body: { id: 1, error: { code: JSONRPC_ERRORS.internal } } });
  });

  it("answers GET and DELETE with 405, and a protocol version it doesn't speak with 400", async () => {
    const s = setup();
    for (const method of ["GET", "DELETE"]) expect(await serveMcp({ method, header: () => null, body: "" }, s)).toMatchObject({ status: 405, headers: { allow: "POST" } });
    expect(await serveMcp(post(rpc("ping"), { "mcp-protocol-version": "2024-01-01" }), s)).toMatchObject({ status: 400 });
    expect(await serveMcp(post(rpc("ping"), { "mcp-protocol-version": MCP_PROTOCOL_VERSIONS[0] }), s)).toMatchObject({ status: 200 });
  });
});

describe("the engine's client and server, talking to each other", () => {
  const manifest = parseManifest(testMcpManifest);
  const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
  const connection = { id: "dcn_aaaaaaaaaaaaaaaaaaaa", tenantId: "ten_a", pausedAt: null, health };
  const target = { manifest, connection, token: "made_up_key_0000000000", url: MCP_TEST_URL };

  /** The server behind the connectors' transport stub: each request becomes the server's answer. */
  function through(s: McpServerSetup): { transport: Transport; seen: Array<{ method: string; session: string | null; version: string | null }> } {
    const seen: Array<{ method: string; session: string | null; version: string | null }> = [];
    const transport: Transport = async (_url, init) => {
      const headers = new Headers(init.headers as Record<string, string>);
      const body = typeof init.body === "string" ? init.body : "";
      seen.push({ method: String(init.method), session: headers.get("mcp-session-id"), version: headers.get("mcp-protocol-version") });
      const a = await serveMcp({ method: String(init.method ?? "GET"), header: (n) => headers.get(n), body }, s);
      return new Response(a.body === null ? null : JSON.stringify(a.body), { status: a.status, headers: a.headers });
    };
    return { transport, seen };
  }
  const depsOf = (transport: Transport) => ({ transport, limit: async () => false, log: () => {}, now: new Date("2026-11-28T10:00:00.000Z") });

  it("opens a session, lists the tools and calls one, with the session id and version on every later request", async () => {
    const s = setup();
    const { transport, seen } = through(s);
    const r = await withMcpSession(target, depsOf(transport), async (session) => {
      const tools = await session.listTools();
      const called = await session.callTool("echo", { text: "made up" });
      return { ok: true as const, tools, called };
    });
    expect(r).toMatchObject({ ok: true, tools: { ok: true, tools: ["echo", "refuse"] }, called: { ok: true, result: { structuredContent: { said: "made up" }, isError: false } } });
    expect(seen.slice(0, 4).map((x) => x.method)).toEqual(["POST", "POST", "POST", "POST"]);
    for (const x of seen.slice(1, 4)) expect(x).toMatchObject({ session: "ms_0123456789abcdef01234567", version: MCP_PROTOCOL_VERSIONS[0] });
    expect(s.calls[0]!.session).toBe("ms_0123456789abcdef01234567");
  });

  it("reads a tool's refusal and an unknown tool as refused, and a session end as nothing to wait for", async () => {
    const { transport, seen } = through(setup());
    const opened = await openMcpSession(target, depsOf(transport));
    if (!opened.ok) throw new Error("not opened");
    expect(await opened.session.callTool("refuse", {})).toMatchObject({ ok: false, code: "query_refused" });
    expect(await opened.session.callTool("set_must_have", {})).toMatchObject({ ok: false, code: "query_refused" });
    await opened.session.close();
    expect(seen.at(-1)!.method).toBe("DELETE");
  });
});
