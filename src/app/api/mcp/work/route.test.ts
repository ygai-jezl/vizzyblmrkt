import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { addTask } from "@/lib/work/service";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";

// The Work MCP route (WORK_KEYS_ENABLED, K's Work slice), end to end over a made up world: the key
// as a Bearer token, JSON-RPC over POST, the rate limits in the control plane's rate_limits. No
// session is read: the key is the only way in. Made up people and brands only.
vi.mock("@/lib/auth/session", () => ({ getAdminContext: vi.fn(async () => null), sessionSignedInAt: vi.fn(async () => null) }));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async () => ({ users: [] }), getUser: async (uid: string) => ({ uid, disabled: false, customClaims: {} }) }) }));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const route = await import("./route");

const HOST = "app.lumen.test";
let w: World;
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const post = (header: string, message: unknown) =>
  new Request(`https://${HOST}/api/mcp/work`, { method: "POST", headers: { host: HOST, "content-type": "application/json", accept: "application/json, text/event-stream", authorization: header }, body: JSON.stringify(message) });

beforeEach(() => {
  __resetWorkKeyCaches();
  __resetRateLimitState();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => {});
  w = makeWorld(new Date().toISOString());
  w.deps.regionDb = (r) => (r === "us" ? w.control : w.dbOf(r));
  // The United States' regional database is the control plane's own (default) one, as deployed.
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("/api/mcp/work", { timeout: 30_000 }, () => {
  it("answers 404 while the switch is off, and 405 to GET and DELETE", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    expect((await route.POST(post("Bearer x", { jsonrpc: "2.0", id: 1, method: "ping" }))).status).toBe(404);
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    for (const handler of [route.GET, route.DELETE]) expect((await handler(new Request(`https://${HOST}/api/mcp/work`, { headers: { host: HOST } }))).status).toBe(405);
  });

  it("initializes, lists the tools and calls one with a key made by the code", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const init = await route.POST(post(header, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "curl", version: "1" } } }));
    expect(init.status).toBe(200);
    expect((await json(init)).result.serverInfo.name).toBe("YouGrow Work");
    // read_transcript is listed only where this copy keeps transcripts.
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "true");
    const list = await json(await route.POST(post(header, { jsonrpc: "2.0", id: 2, method: "tools/list" })));
    expect(list.result.tools).toHaveLength(16);
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "false");
    expect((await json(await route.POST(post(header, { jsonrpc: "2.0", id: 4, method: "tools/list" })))).result.tools).toHaveLength(15);
    const who = await json(await route.POST(post(header, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "whoami", arguments: {} } })));
    expect(who.result.structuredContent).toMatchObject({ organisation: "Lumen", brand: "Lumen Notes" });
    // The shared limiter counted the calls in the control plane.
    expect(w.control.collectionCalls("rate_limits")).toBeGreaterThan(0);
  });

  it("reads and writes Work as the key's coding agent", async () => {
    const t = await addTask(await (await import("@/lib/work/scope")).workScopeFor(PEOPLE.nina, w.deps).then((r) => (r.ok ? r.scope : Promise.reject(new Error(r.why)))), { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps);
    if (!t.ok) throw new Error(t.error);
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const ref = t.value.task.task.ref;
    const got = await json(await route.POST(post(header, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_task", arguments: { ref } } })));
    expect(got.result.structuredContent.next).toBe("Write a plan, save it with save_plan (step plan), then ask_plan_approval.");
    const saved = await json(await route.POST(post(header, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "save_plan", arguments: { ref, step: "plan", title: "Export plan", text: "# Export\n\n- One file a note.\n" } } })));
    expect(saved.result).toMatchObject({ isError: false, structuredContent: { version: "v1" } });
  });
});
