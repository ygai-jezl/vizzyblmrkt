import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { RateLimitConfig } from "@/lib/tenant";
import { KEY_WRITE_LIMIT } from "@/lib/work/keyTools";
import { LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { makeWorld, T0, type World } from "@/lib/work/testing/world";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { MCP_PROTOCOL_VERSIONS } from "@/lib/connectors/mcp/client";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { handleSitesMcp, type SitesMcpDeps } from "./server";
import { sitesDone, sitesRefuse, sitesTool, type SitesCall, type SitesTool } from "./tools";
import { SITES_INSTRUCTIONS, SITES_TOOL_NOTE } from "./words";

// YouGrow's Sites server (slice 4) on the made up Work world (src/lib/work/testing/world.ts), with
// two stand in tools so the gate and the dispatch are tested apart from the real tools.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let limited: Array<{ subject: string; prefix: string }>;
let over: Set<string>;
let lines: Array<Record<string, unknown>>;
let seen: SitesCall[];
let deps: SitesMcpDeps;

const HOST = "app.lumen.test";

const TOOLS: SitesTool[] = [
  sitesTool({
    name: "read_thing",
    title: "Read a thing",
    description: "Reads a thing for the key's brand.",
    kind: "read",
    input: z.object({ which: z.string().max(20).optional() }).strict(),
    run: async (call, args) => {
      seen.push(call);
      return args.which === "missing" ? sitesRefuse(404, "not_found", "There's no such thing.") : sitesDone({ brand: call.ctx.tenantId, origin: call.origin });
    },
  }),
  sitesTool({
    name: "write_thing",
    title: "Write a thing",
    description: "Writes a thing.",
    kind: "write",
    input: z.object({}).strict(),
    run: async () => sitesDone({ wrote: true }),
  }),
];

function mcp(header: string | null, message: unknown, headers: Record<string, string> = {}, method = "POST"): Request {
  return new Request(`https://${HOST}/api/mcp/sites`, {
    method,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, ...(header ? { authorization: header } : {}), ...headers },
    ...(method === "POST" ? { body: JSON.stringify(message) } : {}),
  });
}
const rpc = (method: string, params: Record<string, unknown> = {}, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const call = (name: string, args: Record<string, unknown> = {}) => rpc("tools/call", { name, arguments: args });
const json = async (r: Response) => (await r.json()) as Body;

beforeEach(() => {
  __resetWorkKeyCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  w = makeWorld(new Date().toISOString());
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  limited = [];
  over = new Set();
  lines = [];
  seen = [];
  deps = {
    ...w.deps,
    tools: TOOLS,
    account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })),
    limit: async (subject: string, c: RateLimitConfig) => {
      limited.push({ subject, prefix: c.prefix });
      return over.has(c.prefix);
    },
    log: (l) => lines.push(l),
  };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const sitesKey = (over: Parameters<typeof storedKey>[3] = {}) => storedKey(w.control, NINA, LUMEN_US, { app: "antigravity", permissions: ["work", "sites"], sessions: false, ...over });

describe("the switch and the transport", () => {
  it.each([
    ["SITES_MCP_ENABLED off", { SITES_MCP_ENABLED: "" }],
    ["WORK_KEYS_ENABLED off", { WORK_KEYS_ENABLED: "" }],
    ["WORK_ENABLED off", { WORK_ENABLED: "" }],
  ])("answers 404 before anything is read (%s)", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const { header } = await sitesKey();
    const calls = w.control.collectionCalls("work_keys");
    const r = await handleSitesMcp(mcp(header, rpc("ping")), deps);
    expect(r.status).toBe(404);
    expect(await json(r)).toEqual({ error: "sites_off", message: KEY_CALL_MESSAGES.sites_off });
    expect(w.control.collectionCalls("work_keys")).toBe(calls);
  });

  it("answers GET and DELETE with 405, with no key read", async () => {
    for (const method of ["GET", "DELETE"]) {
      const r = await handleSitesMcp(mcp(null, null, {}, method), deps);
      expect(r.status).toBe(405);
      expect(r.headers.get("allow")).toBe("POST");
    }
  });

  it("refuses a web page on another site", async () => {
    const { header } = await sitesKey();
    const r = await handleSitesMcp(mcp(header, rpc("ping"), { origin: "https://evil.example" }), deps);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ error: "bad_origin" });
  });
});

describe("the key", () => {
  it("needs one, and says so with 401", async () => {
    const r = await handleSitesMcp(mcp(null, rpc("ping")), deps);
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("answers a Work only key, made before slice 4 or after, quietly: no tools, and words naming Sites", async () => {
    for (const k of [await storedKey(w.control, NINA, LUMEN_US), await storedKey(w.control, NINA, LUMEN_US, { permissions: ["work"] })]) {
      const init = await handleSitesMcp(mcp(k.header, rpc("initialize", { protocolVersion: MCP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: "t", version: "1" } })), deps);
      expect(init.status).toBe(200);
      expect((await json(init)).result).toMatchObject({ serverInfo: { name: "YouGrow Sites" }, instructions: KEY_CALL_MESSAGES.no_sites });
      const listed = await handleSitesMcp(mcp(k.header, rpc("tools/list")), deps);
      expect((await json(listed)).result).toEqual({ tools: [] });
      const called = await json(await handleSitesMcp(mcp(k.header, call("get_brand")), deps));
      expect(called.result).toMatchObject({ isError: true, content: [{ type: "text", text: KEY_CALL_MESSAGES.no_sites }] });
    }
    expect(lines.at(-1)).toMatchObject({ event: "sites_key_call", status: 200, tool: "get_brand" });
  });

  it("answers a Base44 key quietly while YouGrow inside Base44's AI is off: no tools, and words saying so", async () => {
    const k = await storedKey(w.control, NINA, LUMEN_US, { app: "base44", permissions: ["sites", "products"], sessions: false });
    const init = await json(await handleSitesMcp(mcp(k.header, rpc("initialize", { protocolVersion: MCP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: "t", version: "1" } })), deps));
    expect(init.result).toMatchObject({ serverInfo: { name: "YouGrow Sites" }, instructions: KEY_CALL_MESSAGES.base44_off });
    expect((await json(await handleSitesMcp(mcp(k.header, rpc("tools/list")), deps))).result).toEqual({ tools: [] });
    const called = await json(await handleSitesMcp(mcp(k.header, call("read_thing")), deps));
    expect(called.result).toMatchObject({ isError: true, content: [{ type: "text", text: KEY_CALL_MESSAGES.base44_off }] });
    expect(seen).toHaveLength(0);
    expect(lines.at(-1)).toMatchObject({ event: "sites_key_call", status: 200, tool: "read_thing" });
    // On, the same key reaches the tools.
    for (const v of ["BASE44_MCP_ENABLED", "BASE44_CONNECT_ENABLED", "API_V2_ENABLED"]) vi.stubEnv(v, "true");
    expect((await json(await handleSitesMcp(mcp(k.header, call("read_thing")), deps))).result.isError).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it("counts against the same per key and per organisation limits as Work's server", async () => {
    const { header, key } = await sitesKey();
    expect((await handleSitesMcp(mcp(header, rpc("ping")), deps)).status).toBe(200);
    expect(limited).toEqual([
      { subject: `key:${key.id}`, prefix: "work_key_call" },
      { subject: "org:org_ten_lumen", prefix: "work_key_call_org" },
    ]);
    over.add("work_key_call");
    const r = await handleSitesMcp(mcp(header, rpc("ping")), deps);
    expect(r.status).toBe(429);
    expect(await json(r)).toMatchObject({ error: "rate_limited" });
  });

  it("stops a key whose person left the brand's team", async () => {
    const { header } = await storedKey(w.control, "uid_gone", LUMEN_US, { permissions: ["sites"] });
    const r = await handleSitesMcp(mcp(header, rpc("ping")), deps);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ error: "not_on_team" });
  });
});

describe("the server", () => {
  it("initializes as YouGrow Sites with its instructions", async () => {
    const { header } = await sitesKey();
    const r = await handleSitesMcp(mcp(header, rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "antigravity", version: "2" } })), deps);
    expect(r.status).toBe(200);
    const b = await json(r);
    expect(b.result.serverInfo).toMatchObject({ name: "YouGrow Sites" });
    expect(b.result.instructions).toBe(SITES_INSTRUCTIONS);
    expect(r.headers.get("mcp-session-id")).toBeTruthy();
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("lists reads and writes for a key that writes back, and only the reads for a Read only key or a Free brand", async () => {
    const names = async (header: string) => ((await json(await handleSitesMcp(mcp(header, rpc("tools/list")), deps))).result.tools as Body[]).map((t) => t.name);
    const both = await sitesKey();
    expect(await names(both.header)).toEqual(["read_thing", "write_thing"]);
    const read = await sitesKey({ access: "read" });
    expect(await names(read.header)).toEqual(["read_thing"]);
    const tools = (await json(await handleSitesMcp(mcp(both.header, rpc("tools/list")), deps))).result.tools as Body[];
    expect(tools[0]).toMatchObject({ title: "Read a thing", annotations: { readOnlyHint: true }, inputSchema: { type: "object", additionalProperties: false } });
    expect(tools[0]!.inputSchema.$schema).toBeUndefined();
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), orgPlan: "free" });
    vi.stubEnv("PLANS_ENABLED", "true");
    __resetWorkKeyCaches();
    expect(await names(both.header)).toEqual(["read_thing"]);
    const write = await json(await handleSitesMcp(mcp(both.header, call("write_thing")), deps));
    expect(write.result).toMatchObject({ isError: true, content: [{ type: "text", text: KEY_CALL_MESSAGES.plan_read_only }] });
  });

  it("runs a tool as the key's brand, with this copy's address, the note, and its use noted", async () => {
    const { header, key } = await sitesKey();
    const r = await json(await handleSitesMcp(mcp(header, call("read_thing")), deps));
    expect(r.result.isError).toBe(false);
    expect(r.result.structuredContent).toEqual({ brand: LUMEN_US, origin: `https://${HOST}`, note: SITES_TOOL_NOTE });
    expect(seen[0]!.ctx).toMatchObject({ tenantId: LUMEN_US, userId: NINA, source: "work_key" });
    expect(w.control.raw("work_keys", key.id)).toMatchObject({ lastTool: "read_thing" });
    expect(lines.at(-1)).toMatchObject({ event: "sites_key_call", keyId: key.id, organisationId: "org_ten_lumen", tool: "read_thing", status: 200 });
    expect(JSON.stringify(lines)).not.toContain(HOST);
  });

  it("reads a Base44 app id header as a hint only with BASE44_MCP_ENABLED on, and only when it is an app id", async () => {
    const { header } = await sitesKey();
    const APP = "64B0C0FFEE0000000000ABCD";
    await handleSitesMcp(mcp(header, call("read_thing"), { "x-base44-app-id": APP }), deps);
    expect(seen.at(-1)!.base44AppId).toBeUndefined();
    for (const [k, v] of Object.entries({ BASE44_MCP_ENABLED: "true", BASE44_CONNECT_ENABLED: "true", API_V2_ENABLED: "true" })) vi.stubEnv(k, v);
    await handleSitesMcp(mcp(header, call("read_thing"), { "x-base44-app-id": APP }), deps);
    expect(seen.at(-1)!.base44AppId).toBe(APP.toLowerCase());
    await handleSitesMcp(mcp(header, call("read_thing"), { "x-base44-app-id": "../ten_other" }), deps);
    expect(seen.at(-1)!.base44AppId).toBeNull();
    await handleSitesMcp(mcp(header, call("read_thing")), deps);
    expect(seen.at(-1)!.base44AppId).toBeNull();
    // Never the brand: that still comes from the key.
    expect(seen.every((c) => c.ctx.tenantId === LUMEN_US)).toBe(true);
  });

  it("refuses a write for a Read only key, as isError with the reason", async () => {
    const { header } = await sitesKey({ access: "read" });
    const r = await json(await handleSitesMcp(mcp(header, call("write_thing")), deps));
    expect(r.result).toMatchObject({ isError: true, content: [{ type: "text", text: KEY_CALL_MESSAGES.read_only }] });
  });

  it("holds writes to Work's write limit, under the same name so both servers count once, and leaves reads to the call limit", async () => {
    const { header, key } = await sitesKey();
    expect((await json(await handleSitesMcp(mcp(header, call("write_thing")), deps))).result.isError).toBe(false);
    expect(limited).toContainEqual({ subject: `key:${key.id}`, prefix: KEY_WRITE_LIMIT.prefix });
    limited = [];
    await handleSitesMcp(mcp(header, call("read_thing")), deps);
    expect(limited.map((l) => l.prefix)).not.toContain(KEY_WRITE_LIMIT.prefix);
    over.add(KEY_WRITE_LIMIT.prefix);
    const r = await json(await handleSitesMcp(mcp(header, call("write_thing")), deps));
    expect(r.result).toMatchObject({ isError: true, content: [{ type: "text", text: KEY_CALL_MESSAGES.writes_limited }] });
    expect((await json(await handleSitesMcp(mcp(header, call("read_thing")), deps))).result.isError).toBe(false);
  });

  it("answers bad arguments, a tool's refusal and an unknown tool plainly", async () => {
    const { header } = await sitesKey();
    const bad = await json(await handleSitesMcp(mcp(header, call("read_thing", { which: 7 })), deps));
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toContain("which:");
    const missing = await json(await handleSitesMcp(mcp(header, call("read_thing", { which: "missing" })), deps));
    expect(missing.result).toMatchObject({ isError: true, content: [{ text: "There's no such thing." }] });
    const brandArg = await json(await handleSitesMcp(mcp(header, call("read_thing", { brand: "ten_fernhill" })), deps));
    expect(brandArg.result.isError).toBe(true);
    const unknown = await json(await handleSitesMcp(mcp(header, call("list_tasks")), deps));
    expect(unknown.error.message).toContain("Unknown tool");
  });
});
