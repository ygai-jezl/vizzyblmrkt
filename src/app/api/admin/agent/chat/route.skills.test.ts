import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand skills (BRAND_SKILLS_ENABLED): the envelope carries which are on, and an answer that used one
// says so before it is done. With the switch off, both are as before.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/canvas/auth", () => ({ mintCanvasContextOrNull: () => null }));
vi.mock("@/lib/tenant/registry", () => ({ getTenantById: async () => null }));
const skills = vi.hoisted(() => ({ rev: undefined as string | undefined, keep: vi.fn() }));
vi.mock("@/lib/brandSkills/vizzy", () => ({ skillsRevFor: async () => skills.rev }));
vi.mock("@/lib/brandSkills/uses", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/brandSkills/uses")>()), keepSkillUses: skills.keep }));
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
  new Request("http://localhost/api/admin/agent/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Write the restock post" }) });
const LOADED = { content: { role: "user", parts: [{ function_response: { name: "load_brand_skill", response: { status: "success", skill: { id: "bs_1", version: 3 } } } }] } };
const reply = (...events: unknown[]) =>
  new Response([...events, { content: { role: "model", parts: [{ text: "Hi" }] } }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

let fetchMock: ReturnType<typeof vi.fn>;
const run = async () => {
  const out = await (await POST(req())).text();
  const input = (JSON.parse(String((fetchMock.mock.calls.at(-1)![1] as RequestInit).body)) as { input: { message: string } }).input;
  return { envelope: JSON.parse(/^\[ctx:(\{.*?\})\]/.exec(input.message)![1]!) as Record<string, unknown>, types: [...out.matchAll(/"type":"(\w+)"/g)].map((m) => m[1]), out };
};

beforeEach(() => {
  skills.rev = "0123456789ab";
  skills.keep.mockReset().mockResolvedValue([{ skillId: "bs_1", name: "Restock post", useId: "bsu_1" }]);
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

describe("a chat with brand skills", () => {
  it("sends which are on, and names the one an answer used before done", async () => {
    fetchMock.mockImplementation(async () => reply(LOADED));
    const r = await run();
    expect(r.envelope).toHaveProperty("skillsRev", "0123456789ab");
    expect(skills.keep).toHaveBeenCalledWith(admin, new Map([["bs_1", 3]]), { ms: expect.any(Number), tokens: expect.any(Number) });
    expect(r.types.slice(-2)).toEqual(["skills", "done"]);
    expect(r.out).toContain("Restock post");
  });

  it("says nothing when an answer used none, or none is known to us", async () => {
    expect((await run()).types).not.toContain("skills");
    expect(skills.keep).not.toHaveBeenCalled();
    fetchMock.mockImplementation(async () => reply(LOADED));
    skills.keep.mockResolvedValue([]);
    expect((await run()).types).not.toContain("skills");
  });

  it("is as before with the switch off", async () => {
    skills.rev = undefined;
    fetchMock.mockImplementation(async () => reply(LOADED));
    const r = await run();
    expect(r.envelope).not.toHaveProperty("skillsRev");
    expect(r.types).not.toContain("skills");
    expect(skills.keep).not.toHaveBeenCalled();
  });
});
