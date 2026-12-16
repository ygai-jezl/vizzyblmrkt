import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Idea pages (VIZZY_SITES_ENABLED): the envelope says "1" only while the switch is on and the brand has
// site_build, "" without the grant, so a chat that had it loses it, and nothing with the switch off.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/canvas/auth", () => ({ mintCanvasContextOrNull: () => null }));
vi.mock("@/lib/tenant/registry", () => ({ getTenantById: async () => null }));
const grant = vi.hoisted(() => ({ siteBuild: true, calls: 0 }));
vi.mock("@/lib/plans/brandAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/plans/brandAccess")>()),
  brandCanUse: async (_ctx: unknown, feature: string) => {
    grant.calls += 1;
    return feature === "site_build" ? grant.siteBuild : false;
  },
}));
vi.mock("@/lib/agents/agentRuntime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/agentRuntime")>()),
  isAgentRuntimeConfigured: () => true,
  getAccessToken: async () => "token",
  reasoningEngineUrl: () => "https://agent.example.test/streamQuery",
  createAgentSession: async () => "sess_1",
  agentSessionOpen: async () => true,
}));
vi.mock("@/lib/plans/meter", () => ({
  countActions: async () => undefined,
  aiUsage: () => ({ check: async () => null, recordModel: async () => undefined, recordSearches: async () => undefined, recordImages: async () => undefined }),
}));
vi.mock("@/lib/agents/vizzyTrace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/vizzyTrace")>()),
  countVizzyTurn: async () => undefined,
}));

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const req = () =>
  new Request("http://localhost/api/admin/agent/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Write a page for Rare plant box" }) });
const reply = () => new Response(`data: ${JSON.stringify({ content: { role: "model", parts: [{ text: "Hi" }] } })}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });

let fetchMock: ReturnType<typeof vi.fn>;
/** The envelope the agent got on this turn. */
async function envelope(): Promise<Record<string, unknown>> {
  fetchMock.mockClear();
  await (await POST(req())).text();
  const input = (JSON.parse(String((fetchMock.mock.calls.at(-1)![1] as RequestInit).body)) as { input: { message: string } }).input;
  return JSON.parse(/^\[ctx:(\{.*?\})\]/.exec(input.message)![1]!) as Record<string, unknown>;
}

beforeEach(() => {
  grant.siteBuild = true;
  grant.calls = 0;
  session.getAdminContext.mockResolvedValue(admin);
  fetchMock = vi.fn(async () => reply());
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SWITCHES = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "VIZZY_SITES_ENABLED"];
const on = (except: string[] = []) => {
  for (const k of SWITCHES) vi.stubEnv(k, except.includes(k) ? "false" : "true");
};

describe("sitePages in Vizzy's envelope", () => {
  it("is 1 with the switch on and site_build granted", async () => {
    on();
    expect(await envelope()).toHaveProperty("sitePages", "1");
  });

  it("is empty for a brand without site_build, so an earlier 1 is cleared", async () => {
    on();
    grant.siteBuild = false;
    expect(await envelope()).toHaveProperty("sitePages", "");
  });

  it("is left out with the switch or the editor off, as before, with no grant read", async () => {
    for (const off of ["VIZZY_SITES_ENABLED", "SITES_EDITOR_ENABLED"]) {
      on([off]);
      grant.calls = 0;
      const env = await envelope();
      expect(env).not.toHaveProperty("sitePages");
      expect(grant.calls).toBe(0);
    }
  });
});
