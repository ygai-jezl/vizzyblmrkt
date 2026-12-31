import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkKey, revokeWorkKey, type RateLimitConfig } from "@/lib/tenant";
import { MCP_PROTOCOL_VERSIONS } from "@/lib/connectors/mcp/client";
import { agentGuideText } from "../agentGuide";
import { addTask } from "../service";
import type { WorkResult } from "../result";
import { LUMEN_US, NINA, SAM } from "../testing/fixtures";
import { storedConnection, storedKey } from "../testing/keys";
import { makeWorld, PEOPLE, T0, type World } from "../testing/world";
import type { WorkTask } from "../types";
import { __resetWorkKeyCaches } from "./auth";
import { handleWorkMcp, handleWorkRead, handleWorkSessionEvent, openKeyCall, queryArgs, WORK_KEY_BODY_MAX, type WorkKeyHttpDeps } from "./http";
import { KEY_CALL_MESSAGES, KEY_NOTE } from "./words";

// The one gate a Work key opens (K's Work slice, plan section 5), for the MCP server and the REST
// reads, on a made up world (src/lib/work/testing/world.ts). Keys are made by the code, never
// written out whole in a file.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let t: WorkTask;
let limited: Array<{ subject: string; prefix: string }>;
let over: Set<string>;
let lines: Array<Record<string, unknown>>;
let deps: WorkKeyHttpDeps;

const HOST = "app.lumen.test";
const URL_ = `https://${HOST}/api/mcp/work`;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}

function mcp(header: string | null, message: unknown, headers: Record<string, string> = {}, method = "POST"): Request {
  return new Request(URL_, {
    method,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, ...(header ? { authorization: header } : {}), ...headers },
    ...(method === "POST" ? { body: typeof message === "string" ? message : JSON.stringify(message) } : {}),
  });
}
const rpc = (method: string, params: Record<string, unknown> = {}, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const call = (name: string, args: Record<string, unknown> = {}) => rpc("tools/call", { name, arguments: args });
const json = async (r: Response) => (await r.json()) as Body;
const rest = (header: string | null, path: string, headers: Record<string, string> = {}) =>
  new Request(`https://${HOST}/api/v2/work${path}`, { headers: { host: HOST, ...(header ? { authorization: header } : {}), ...headers } });

beforeEach(async () => {
  __resetWorkKeyCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld(new Date().toISOString());
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps)).task.task;
  limited = [];
  over = new Set();
  lines = [];
  deps = {
    ...w.deps,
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

describe("the switch and the transport", () => {
  it.each([
    ["WORK_KEYS_ENABLED off", { WORK_KEYS_ENABLED: "" }],
    ["WORK_ENABLED off", { WORK_ENABLED: "" }],
  ])("answers 404 on both doors before anything is read (%s)", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const calls = w.control.collectionCalls("work_keys");
    for (const r of [await handleWorkMcp(mcp(header, rpc("ping")), deps), await handleWorkRead(rest(header, "/me"), "whoami", {}, deps)]) {
      expect(r.status).toBe(404);
      expect(await json(r)).toEqual({ error: "work_off", message: KEY_CALL_MESSAGES.work_off });
    }
    expect(w.control.collectionCalls("work_keys")).toBe(calls);
  });

  it("answers GET and DELETE with 405, with no key read", async () => {
    for (const method of ["GET", "DELETE"]) {
      const r = await handleWorkMcp(mcp(null, null, {}, method), deps);
      expect(r.status).toBe(405);
      expect(r.headers.get("allow")).toBe("POST");
    }
  });

  it("refuses a foreign Origin with 403, and takes the app's own and none", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const foreign = await handleWorkMcp(mcp(header, rpc("ping"), { origin: "https://evil.example" }), deps);
    expect(foreign.status).toBe(403);
    expect(await json(foreign)).toMatchObject({ error: "bad_origin" });
    expect((await handleWorkMcp(mcp(header, rpc("ping"), { origin: `https://${HOST}` }), deps)).status).toBe(200);
    expect((await handleWorkMcp(mcp(header, rpc("ping")), deps)).status).toBe(200);
  });

  it("refuses a body over 256 KB with 413", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const r = await handleWorkMcp(mcp(header, JSON.stringify({ ...call("add_log_entry"), pad: "a".repeat(WORK_KEY_BODY_MAX) })), deps);
    expect(r.status).toBe(413);
    expect(await json(r)).toMatchObject({ error: "too_big" });
  });

  it("answers an unsupported protocol header with 400", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    expect((await handleWorkMcp(mcp(header, rpc("ping"), { "mcp-protocol-version": "2023-01-01" }), deps)).status).toBe(400);
  });
});

describe("the key", () => {
  it("refuses a bad, unknown or revoked key with 401 and the same words for the first two, before any limit", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    const bad = await handleWorkMcp(mcp("Bearer not-a-key", rpc("ping")), deps);
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toBe('Bearer realm="YouGrow Work"');
    expect(await json(bad)).toMatchObject({ error: "key_invalid" });
    expect((await handleWorkMcp(mcp(null, rpc("ping")), deps)).status).toBe(401);
    expect(limited).toEqual([]);
    await revokeWorkKey(key.id, { by: NINA, why: "lost", at: T0 }, w.control);
    __resetWorkKeyCaches();
    const r = await handleWorkMcp(mcp(header, rpc("ping")), deps);
    expect(r.status).toBe(401);
    expect(await json(r)).toMatchObject({ error: "key_revoked" });
    expect(limited).toEqual([]);
  });

  it("limits by key, then by organisation, only after the key checked out", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    expect((await handleWorkMcp(mcp(header, rpc("ping")), deps)).status).toBe(200);
    expect(limited).toEqual([
      { subject: `key:${key.id}`, prefix: "work_key_call" },
      { subject: "org:org_ten_lumen", prefix: "work_key_call_org" },
    ]);
    over.add("work_key_call");
    const r = await handleWorkMcp(mcp(header, rpc("ping")), deps);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(await json(r)).toEqual({ error: "rate_limited", message: KEY_CALL_MESSAGES.rate_limited });
    over.clear();
    over.add("work_key_call_org");
    expect(await json(await handleWorkMcp(mcp(header, rpc("ping")), deps))).toMatchObject({ error: "organisation_limited" });
  });

  it("stops a key whose person left the brand's team", async () => {
    // No team row, and Auth doesn't know them: someone who left.
    const { header } = await storedKey(w.control, "uid_gone", LUMEN_US);
    const r = await handleWorkMcp(mcp(header, rpc("ping")), deps);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ error: "not_on_team" });
  });
});

describe("what the key opens (slice 4)", () => {
  it("answers a Sites only key on Work's MCP server quietly: no tools, and the refusal as its words", async () => {
    // One plugin connects both servers with one key, so a key without Work isn't an error there.
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US, { app: "antigravity", permissions: ["sites"] });
    const init = await handleWorkMcp(mcp(header, rpc("initialize", { protocolVersion: MCP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: "t", version: "1" } })), deps);
    expect(init.status).toBe(200);
    expect((await json(init)).result).toMatchObject({ serverInfo: { name: "YouGrow Work" }, instructions: KEY_CALL_MESSAGES.no_work });
    const listed = await handleWorkMcp(mcp(header, rpc("tools/list")), deps);
    expect((await json(listed)).result).toEqual({ tools: [] });
    const called = await json(await handleWorkMcp(mcp(header, call("get_task", { ref: t.ref })), deps));
    expect(called.result).toMatchObject({ isError: true, content: [{ type: "text", text: KEY_CALL_MESSAGES.no_work }] });
    expect(JSON.stringify(called)).not.toContain(t.title);
    expect(lines.at(-1)).toMatchObject({ event: "work_key_call", keyId: key.id, tool: "get_task", status: 200 });
    // It still counted against the key's limits, and noted no use.
    expect(limited.filter((l) => l.subject === `key:${key.id}`)).toHaveLength(3);
    expect((await getWorkKey(key.id, w.control))?.lastTool ?? null).toBeNull();
  });

  it("still refuses a Sites only key on Work's REST reads and session hook with 403 no_work", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US, { permissions: ["sites"] });
    const hook = new Request(`https://${HOST}/api/v2/work/sessions/events`, { method: "POST", headers: { host: HOST, authorization: header, "content-type": "application/json" }, body: "{}" });
    for (const r of [await handleWorkRead(rest(header, "/me"), "whoami", {}, deps), await handleWorkSessionEvent(hook, deps)]) {
      expect(r.status).toBe(403);
      expect(await json(r)).toMatchObject({ error: "no_work", message: KEY_CALL_MESSAGES.no_work });
    }
  });

  it("gives a closed door no quiet answer for a bad key: that stays 401", async () => {
    const r = await handleWorkMcp(mcp("Bearer ygw_not_a_key", rpc("tools/list")), deps);
    expect(r.status).toBe(401);
  });

  it("lets a key made before slice 4 (nothing stored) and a Work and Sites key into Work", async () => {
    const old = await storedKey(w.control, NINA, LUMEN_US);
    expect(old.key.permissions).toBeUndefined();
    expect((await handleWorkMcp(mcp(old.header, rpc("ping")), deps)).status).toBe(200);
    const both = await storedKey(w.control, NINA, LUMEN_US, { app: "antigravity", permissions: ["work", "sites"] });
    expect((await handleWorkMcp(mcp(both.header, rpc("ping")), deps)).status).toBe(200);
  });

  it("opens Sites only for a key with Sites ticked, sharing the key's limits with Work's server", async () => {
    const old = await storedKey(w.control, NINA, LUMEN_US);
    const refused = await openKeyCall(mcp(old.header, rpc("ping")), deps, { readBody: true, need: "sites" });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.response.status).toBe(403);
      expect(await json(refused.response)).toEqual({ error: "no_sites", message: KEY_CALL_MESSAGES.no_sites });
      expect(refused.closed?.why).toBe("no_sites");
      expect(JSON.parse(refused.closed!.body)).toMatchObject({ method: "ping" });
    }
    const sites = await storedKey(w.control, NINA, LUMEN_US, { permissions: ["sites"] });
    const opened = await openKeyCall(mcp(sites.header, rpc("ping")), deps, { readBody: true, need: "sites" });
    expect(opened).toMatchObject({ ok: true, organisationId: "org_ten_lumen", ctx: { tenantId: LUMEN_US, userId: NINA, source: "work_key" } });
    if (opened.ok) expect(JSON.parse(opened.body)).toMatchObject({ method: "ping" });
    expect(limited.filter((l) => l.subject === `key:${sites.key.id}`)).toEqual([{ subject: `key:${sites.key.id}`, prefix: "work_key_call" }]);
  });

  it("has whoami say what the key opens only while the Sites tools are on", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US, { permissions: ["work", "sites"] });
    const said = async () => (await json(await handleWorkRead(rest(header, "/me"), "whoami", {}, deps))) as Body;
    expect(await said()).not.toHaveProperty("opens");
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    expect((await said()).opens).toBe("This key opens Work and Sites: Work's tools here, and the Sites tools on YouGrow's Sites server.");
  });

  it("has whoami name Products to Lovable's AI only while its tools are there (Work task 85)", async () => {
    for (const s of ["SITES_MCP_ENABLED", "MCP_SIGN_IN_ENABLED", "API_V2_ENABLED", "LIFECYCLE_ENABLED", "LOVABLE_CONNECT_ENABLED", "LOVABLE_MCP_ENABLED"]) vi.stubEnv(s, "true");
    const client = "https://api.lovable.dev/.well-known/oauth-client";
    const { header } = await storedConnection(w.control, NINA, LUMEN_US, "work", {
      key: { permissions: ["work", "sites", "products"], signIn: { client, host: "api.lovable.dev", back: "api.lovable.dev", builder: "lovable" } },
      token: { clientId: client, expiresAt: "2099-12-31T09:00:00.000Z" },
    });
    const opens = async () => (await json(await handleWorkMcp(mcp(header, call("whoami")), deps))).result.structuredContent.opens as string;
    expect(await opens()).toMatch(/^This key opens Work, Sites and Products: /);
    // The connection keeps its tick for when they're back. Until then there is nothing behind it to call.
    for (const off of ["LOVABLE_MCP_ENABLED", "LOVABLE_CONNECT_ENABLED", "LIFECYCLE_ENABLED"]) {
      vi.stubEnv(off, "");
      expect(await opens(), off).toMatch(/^This key opens Work and Sites: /);
      vi.stubEnv(off, "true");
    }
  });
});

describe("the MCP server", () => {
  it("initializes with its name, the generic steps and a session id", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    const r = await handleWorkMcp(mcp(header, rpc("initialize", { protocolVersion: MCP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: "made-up", version: "1" } })), deps);
    expect(r.status).toBe(200);
    expect(r.headers.get("mcp-session-id")).toMatch(/^ms_[0-9a-f]{24}$/);
    expect(await json(r)).toMatchObject({ result: { protocolVersion: MCP_PROTOCOL_VERSIONS[0], serverInfo: { name: "YouGrow Work" }, instructions: agentGuideText(), capabilities: { tools: { listChanged: false } } } });
    expect((await handleWorkMcp(mcp(header, { jsonrpc: "2.0", method: "notifications/initialized" }), deps)).status).toBe(202);
    expect(lines.at(-1)).toMatchObject({ event: "work_key_call", keyId: key.id, organisationId: "org_ten_lumen", status: 202 });
  });

  it("lists 16 tools for a key that writes back, and the 8 reads for a Read only key, a script or a Free brand", async () => {
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "true");
    const names = async (header: string) => ((await json(await handleWorkMcp(mcp(header, rpc("tools/list")), deps))).result.tools as Body[]).map((x) => x.name);
    expect(await names((await storedKey(w.control, NINA, LUMEN_US)).header)).toHaveLength(16);
    expect(await names((await storedKey(w.control, NINA, LUMEN_US, { access: "read" })).header)).toHaveLength(8);
    expect(await names((await storedKey(w.control, NINA, LUMEN_US, { app: "script", access: "read_write" })).header)).toHaveLength(8);
    const free = await storedKey(w.control, NINA, LUMEN_US);
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), orgPlan: "free" });
    vi.stubEnv("PLANS_ENABLED", "true");
    expect(await names(free.header)).toEqual(["whoami", "list_tasks", "get_task", "get_plan", "get_log", "list_decisions", "get_session", "read_transcript"]);
    const write = await json(await handleWorkMcp(mcp(free.header, call("add_log_entry", { workstream: "Export" })), deps));
    expect(write.result).toMatchObject({ isError: true, content: [{ type: "text", text: KEY_CALL_MESSAGES.plan_read_only }] });
  });

  it("describes each tool with its input schema and hints", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const tools = (await json(await handleWorkMcp(mcp(header, rpc("tools/list")), deps))).result.tools as Body[];
    const get = tools.find((x) => x.name === "get_task")!;
    expect(get).toMatchObject({ title: "Read a task", annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }, inputSchema: { type: "object", required: ["ref"], additionalProperties: false } });
    expect(get.inputSchema.$schema).toBeUndefined();
    expect(tools.find((x) => x.name === "save_plan")!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  it("runs a tool as the key, notes its use, and answers a refusal as isError", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    const r = await json(await handleWorkMcp(mcp(header, call("get_task", { ref: t.ref }), { "mcp-session-id": "ms_0123456789abcdef01234567" }), deps));
    expect(r.result.isError).toBe(false);
    expect(r.result.structuredContent).toMatchObject({ task: { ref: `#${t.ref}`, words: { title: "Export notes as Markdown" } }, note: KEY_NOTE });
    expect(JSON.parse(r.result.content[0].text)).toEqual(r.result.structuredContent);
    expect((await getWorkKey(key.id, w.control))!).toMatchObject({ lastTool: "get_task" });
    expect(lines.at(-1)).toMatchObject({ event: "work_key_call", tool: "get_task", status: 200 });
    const refused = await json(await handleWorkMcp(mcp(header, call("get_task", { ref: 999 })), deps));
    expect(refused.result).toMatchObject({ isError: true, content: [{ type: "text", text: "There's no task with that number that you can see." }] });
    const unknown = await json(await handleWorkMcp(mcp(header, call("set_must_have", { ref: t.ref })), deps));
    expect(unknown.error).toMatchObject({ code: -32602 });
  });

  it("names the MCP session on the rows the key writes", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    const r = await json(await handleWorkMcp(mcp(header, call("add_log_entry", { workstream: "Export", ref: t.ref }), { "mcp-session-id": "ms_0123456789abcdef01234567" }), deps));
    expect(r.result.isError).toBe(false);
    const row = w.us.raw("work_log", r.result.structuredContent.logged.id) as Body;
    expect(row.source).toEqual({ who: { kind: "coding_agent", id: key.id }, tool: "add_log_entry", session: "ms_0123456789abcdef01234567" });
  });
});

describe("the REST reads", () => {
  it("answer a read tool's data as JSON, and a refusal as {error, message}", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const me = await handleWorkRead(rest(header, "/me"), "whoami", {}, deps);
    expect(me.status).toBe(200);
    expect(me.headers.get("cache-control")).toBe("no-store");
    expect(me.headers.get("access-control-allow-origin")).toBeNull();
    expect(await json(me)).toMatchObject({ key: { name: "Laptop" }, organisation: "Lumen", note: KEY_NOTE });
    const missing = await handleWorkRead(rest(header, "/tasks/999"), "get_task", { ref: "999" }, deps);
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ error: "not_found", message: "There's no task with that number that you can see." });
    const unknown = await handleWorkRead(rest(header, "/tasks"), "list_tasks", { status: "finished" }, deps);
    expect(unknown.status).toBe(400);
    expect(await json(unknown)).toMatchObject({ error: "filter_unknown", allowed: { status: expect.any(Array) } });
  });

  it("read with a script's Read only key, and take a session from X-Work-Session", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US, { app: "script", access: "read" });
    expect((await handleWorkRead(rest(header, "/tasks"), "list_tasks", {}, deps)).status).toBe(200);
    expect((await handleWorkRead(rest(header, `/tasks/${t.ref}`, { "x-work-session": "nightly-report" }), "get_task", { ref: String(t.ref) }, deps)).status).toBe(200);
  });

  it("take their arguments from the query: text, yes or no, and numbers", () => {
    expect(queryArgs("https://x.test/a?status=open&must_have=1&ready=true&agent_can_build=0&part=2&version=x&brand=", { text: ["status", "brand"], flags: ["must_have", "ready", "agent_can_build"], numbers: ["part", "version"] })).toEqual({
      status: "open",
      must_have: true,
      ready: true,
      part: 2,
      version: "x",
    });
  });
});
