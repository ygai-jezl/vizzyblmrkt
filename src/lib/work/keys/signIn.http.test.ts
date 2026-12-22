import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { RateLimitConfig } from "@/lib/tenant";
import { ACCESS_TOKEN_PREFIX, newSecret } from "@/lib/oauth/types";
import { handleSitesMcp, type SitesMcpDeps } from "@/lib/sites/mcp/server";
import { sitesDone, sitesTool, type SitesTool } from "@/lib/sites/mcp/tools";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "../testing/fixtures";
import { storedConnection, storedKey, storedToken } from "../testing/keys";
import { LEO, makeWorld, T0, type World } from "../testing/world";
import { __resetWorkKeyCaches } from "./auth";
import { handleWorkMcp, handleWorkRead, handleWorkSessionEvent } from "./http";
import { KEY_CALL_MESSAGES, SIGNED_IN_LINE } from "./words";

// Both MCP doors with a token an app got by signing in (website builder 9, MCP_SIGN_IN_ENABLED), on
// the made up Work world. Connections and tokens are made by the code, never written out.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let lines: Array<Record<string, unknown>>;
let deps: SitesMcpDeps;

const HOST = "app.lumen.test";
const DOC = (server: string) => `resource_metadata="https://${HOST}/.well-known/oauth-protected-resource/api/mcp/${server}"`;

const TOOLS: SitesTool[] = [
  sitesTool({
    name: "read_thing",
    title: "Read a thing",
    description: "Reads a thing for the brand.",
    kind: "read",
    input: z.object({}).strict(),
    run: async (call) => sitesDone({ brand: call.ctx.tenantId, user: call.ctx.userId }),
  }),
];

function door(server: "work" | "sites", header: string | null, message: unknown = null, method = "POST"): Request {
  return new Request(`https://${HOST}/api/mcp/${server}`, {
    method,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, "x-forwarded-proto": "https", ...(header ? { authorization: header } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(message ?? rpc("tools/list")) } : {}),
  });
}
const rpc = (method: string, params: Record<string, unknown> = {}, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const call = (name: string, args: Record<string, unknown> = {}) => rpc("tools/call", { name, arguments: args });
const json = async (r: Response) => (await r.json()) as Body;
const work = (r: Request) => handleWorkMcp(r, deps);
const sites = (r: Request) => handleSitesMcp(r, deps);
/** A tool call's structured answer. */
const answer = async (r: Response) => (await json(r)).result?.structuredContent as Body;

beforeEach(() => {
  __resetWorkKeyCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  w = makeWorld();
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  lines = [];
  deps = {
    ...w.deps,
    account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })),
    limit: async (_s: string, _c: RateLimitConfig) => false,
    log: (l) => lines.push(l),
    tools: TOOLS,
  };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("with the switch off", () => {
  beforeEach(() => vi.stubEnv("MCP_SIGN_IN_ENABLED", "false"));

  it("answers both doors exactly as before: 405 to a GET, today's realm, and a token is no key", async () => {
    for (const [server, handle] of [["work", work], ["sites", sites]] as const) {
      expect((await handle(door(server, null, null, "GET"))).status).toBe(405);
      const none = await handle(door(server, null));
      expect(none.status).toBe(401);
      expect(none.headers.get("www-authenticate")).toBe('Bearer realm="YouGrow Work"');
      const { header } = await storedConnection(w.control, NINA, LUMEN_US, server);
      const token = await handle(door(server, header));
      expect(token.status).toBe(401);
      expect(token.headers.get("www-authenticate")).toBe('Bearer realm="YouGrow Work"');
      expect(await json(token)).toMatchObject({ error: "key_invalid" });
    }
  });
});

describe("the 401 that says where to sign in", () => {
  it("answers a GET with no Authorization header with the server's own document and scope", async () => {
    for (const [server, handle] of [["work", work], ["sites", sites]] as const) {
      const r = await handle(door(server, null, null, "GET"));
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toBe(`Bearer realm="YouGrow Work", ${DOC(server)}, scope="${server}"`);
      expect(await json(r)).toEqual({ error: "signed_out", message: KEY_CALL_MESSAGES.signed_out });
      // With a header, a GET is still the transport's 405.
      expect((await handle(door(server, "Bearer anything", null, "GET"))).status).toBe(405);
    }
  });

  it("on a copy with its own address, offers sign in there only, and asks for a key elsewhere", async () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://somewhere-else.example.test");
    const elsewhere = await work(door("work", null));
    expect(elsewhere.status).toBe(401);
    expect(elsewhere.headers.get("www-authenticate")).toBe('Bearer realm="YouGrow Work"');
    expect((await work(door("work", null, null, "GET"))).status).toBe(405);
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", `https://${HOST}`);
    expect((await work(door("work", null))).headers.get("www-authenticate")).toBe(`Bearer realm="YouGrow Work", ${DOC("work")}, scope="work"`);
    expect((await work(door("work", null, null, "GET"))).status).toBe(401);
  });

  it("says a token sent was refused, and names nothing when none was", async () => {
    const none = await work(door("work", null));
    expect(none.headers.get("www-authenticate")).toBe(`Bearer realm="YouGrow Work", ${DOC("work")}, scope="work"`);
    const ended = await work(door("work", `Bearer ${newSecret(ACCESS_TOKEN_PREFIX)}`));
    expect(ended.status).toBe(401);
    expect(ended.headers.get("www-authenticate")).toBe(`Bearer realm="YouGrow Work", error="invalid_token", ${DOC("work")}, scope="work"`);
    expect(await json(ended)).toMatchObject({ error: "sign_in_ended" });
    // A made up token with a wrong checksum is refused as a key Work didn't make, with no read.
    const madeUp = await work(door("work", `Bearer yga_${"0".repeat(49)}`));
    expect(madeUp.status).toBe(401);
    expect(madeUp.headers.get("www-authenticate")).toBe(`Bearer realm="YouGrow Work", error="invalid_token", ${DOC("work")}, scope="work"`);
    expect(await json(madeUp)).not.toMatchObject({ error: "sign_in_ended" });
  });

  it("names Work's document on Work and Sites' on Sites, and Work's still while Sites is off", async () => {
    expect((await sites(door("sites", null))).headers.get("www-authenticate")).toContain(DOC("sites"));
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect((await work(door("work", null))).headers.get("www-authenticate")).toContain(DOC("work"));
  });
});

describe("a token on its own server", () => {
  it("opens Work's tools as its person, says whoami came by sign in, and logs how it came", async () => {
    const { header, key } = await storedConnection(w.control, NINA, LUMEN_US, "work");
    const r = await work(door("work", header, call("whoami")));
    expect(r.status).toBe(200);
    const who = await answer(r);
    expect(who.key).toMatchObject({ name: "Example Editor", signedIn: SIGNED_IN_LINE });
    expect(who.key).not.toHaveProperty("endsWith");
    expect(lines.at(-1)).toMatchObject({ event: "work_key_call", keyId: key.id, via: "sign_in", status: 200 });
  });

  it("opens Sites' tools in the brand allowed, and logs how it came", async () => {
    const { header, key } = await storedConnection(w.control, LEO, LUMEN_EU, "sites");
    const r = await sites(door("sites", header, call("read_thing")));
    expect(await answer(r)).toMatchObject({ brand: LUMEN_EU, user: LEO });
    expect(lines.at(-1)).toMatchObject({ event: "sites_key_call", keyId: key.id, via: "sign_in" });
  });

  it("logs a key's call as a key's", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US, { permissions: ["work", "sites"] });
    await work(door("work", header, call("whoami")));
    expect(lines.at(-1)).toMatchObject({ event: "work_key_call", via: "key" });
  });

  it("refuses a Sites token on Work and a Work token on Sites", async () => {
    const s = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    expect((await work(door("work", s.header))).status).toBe(401);
    const wk = await storedConnection(w.control, NINA, LUMEN_US, "work");
    expect((await sites(door("sites", wk.header))).status).toBe(401);
  });

  it("reads only, when its person allowed Read only", async () => {
    const { header } = await storedConnection(w.control, NINA, LUMEN_US, "work", { key: { access: "read" } });
    const r = await work(door("work", header, call("add_log_entry", { text: "Started the export." })));
    const body = await json(r);
    expect(body.result?.isError).toBe(true);
    expect(JSON.stringify(body)).toContain(KEY_CALL_MESSAGES.read_only);
  });

  it("is never taken by the REST reads or the hook, which take keys only", async () => {
    const { key } = await storedConnection(w.control, NINA, LUMEN_US, "work");
    const header = `Bearer ${await storedToken(w.control, key.id, "work")}`;
    const read = await handleWorkRead(new Request(`https://${HOST}/api/v2/work/tasks`, { headers: { host: HOST, authorization: header } }), "list_tasks", {}, deps);
    expect(read.status).toBe(401);
    expect(read.headers.get("www-authenticate")).toBe('Bearer realm="YouGrow Work"');
    expect(await json(read)).toMatchObject({ error: "key_invalid" });
    const hook = await handleWorkSessionEvent(new Request(`https://${HOST}/api/v2/work/sessions/events`, { method: "POST", headers: { host: HOST, authorization: header, "content-type": "application/json" }, body: "{}" }), deps);
    expect(hook.status).toBe(401);
    expect(await json(hook)).toMatchObject({ error: "key_invalid" });
  });
});
