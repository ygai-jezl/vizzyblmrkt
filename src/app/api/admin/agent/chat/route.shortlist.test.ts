import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Investors that fit in Vizzy (RAISE_SHORTLIST_ENABLED): the envelope says "1" only while the switch is
// on and the brand has the Raise kit, and "" otherwise, so a chat that had it loses it on its next turn.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/canvas/auth", () => ({ mintCanvasContextOrNull: () => null }));
vi.mock("@/lib/tenant/registry", () => ({ getTenantById: async () => null }));
const grant = vi.hoisted(() => ({ raiseKit: true, calls: 0 }));
vi.mock("@/lib/plans/brandAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/plans/brandAccess")>()),
  brandCanUse: async (_ctx: unknown, feature: string) => {
    grant.calls += 1;
    return feature === "raise_kit" ? grant.raiseKit : false;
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
  new Request("http://localhost/api/admin/agent/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Which investors on my board fit us?" }) });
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
  grant.raiseKit = true;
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

const SWITCHES = [
  "AUDIENCE_PERSON_LINKS_ENABLED",
  "AUDIENCE_ONE_VIEW_ENABLED",
  "ONTOLOGY_PERSON_IDS_ENABLED",
  "AUDIENCE_FIELDS_ENABLED",
  "AUDIENCE_VIZZY_FIELDS_ENABLED",
  "VIZZY_COMPANY_FIELDS_ENABLED",
  "RAISE_PIPELINE_ENABLED",
  "RAISE_KIT_ENABLED",
  "VIZZY_RAISE_ENABLED",
  "LISTS_ENABLED",
  "LISTS_VIZZY_ENABLED",
  "RAISE_SHORTLIST_ENABLED",
];
const on = (except: string[] = []) => {
  for (const k of SWITCHES) vi.stubEnv(k, except.includes(k) ? "false" : "true");
};

describe("raiseShortlist in Vizzy's envelope", () => {
  it("is 1 with the switch on and the Raise kit granted", async () => {
    on();
    expect(await envelope()).toHaveProperty("raiseShortlist", "1");
  });

  it("is empty for a brand without the Raise kit, or with the switch off, so an earlier 1 is cleared", async () => {
    on();
    grant.raiseKit = false;
    expect(await envelope()).toHaveProperty("raiseShortlist", "");
    on(["RAISE_SHORTLIST_ENABLED"]);
    grant.raiseKit = true;
    grant.calls = 0;
    expect(await envelope()).toHaveProperty("raiseShortlist", "");
    // Off, no grant read.
    expect(grant.calls).toBe(0);
  });

  it("is left out while Vizzy can't work on decks, as before", async () => {
    on(["VIZZY_RAISE_ENABLED"]);
    expect(await envelope()).not.toHaveProperty("raiseShortlist");
  });
});
