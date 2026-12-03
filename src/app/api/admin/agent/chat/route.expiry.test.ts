import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// VIZZY_CHAT_EXPIRY_ENABLED (ADR-0035): with the switch on, a turn never runs without a chat of our
// own, since a chat the engine made by itself would keep Google's 365 day default. Off, the route
// falls back to the engine's own chat as before.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/canvas/auth", () => ({ mintCanvasContextOrNull: () => null }));
vi.mock("@/lib/tenant/registry", () => ({ getTenantById: async () => null }));
const runtime = vi.hoisted(() => ({ createAgentSession: vi.fn(), agentSessionOpen: vi.fn() }));
vi.mock("@/lib/agents/agentRuntime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/agentRuntime")>()),
  isAgentRuntimeConfigured: () => true,
  getAccessToken: async () => "token",
  reasoningEngineUrl: () => "https://agent.example.test/streamQuery",
  createAgentSession: runtime.createAgentSession,
  agentSessionOpen: runtime.agentSessionOpen,
}));
const meter = vi.hoisted(() => ({ writes: 0 }));
vi.mock("@/lib/plans/meter", () => ({
  countActions: async () => {
    meter.writes += 1;
  },
  aiUsage: () => ({
    check: async () => null,
    recordModel: async () => {
      meter.writes += 1;
    },
    recordSearches: async () => undefined,
    recordImages: async () => undefined,
  }),
}));

// VIZZY_TRACE_ENABLED: the turn's count by Vizzy's version, with how it ended.
const traced = vi.hoisted(() => ({ countVizzyTurn: vi.fn(async (..._args: unknown[]) => undefined) }));
vi.mock("@/lib/agents/vizzyTrace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/vizzyTrace")>()),
  countVizzyTurn: traced.countVizzyTurn,
}));

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const req = (sessionId?: string) =>
  new Request("http://localhost/api/admin/agent/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "hello", ...(sessionId ? { sessionId } : {}) }),
  });
const reply = () =>
  new Response(`data: ${JSON.stringify({ content: { role: "model", parts: [{ text: "Hi" }] } })}\n\n`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });

/** The events the browser gets. */
async function events(res: Response): Promise<Array<Record<string, unknown>>> {
  return (await res.text())
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)) as Record<string, unknown>);
}

let fetchMock: ReturnType<typeof vi.fn>;
let warn: ReturnType<typeof vi.spyOn>;
const streamInputs = () => fetchMock.mock.calls.map((c) => (JSON.parse(String((c[1] as RequestInit).body)) as { input: Record<string, unknown> }).input);

beforeEach(() => {
  meter.writes = 0;
  traced.countVizzyTurn.mockClear();
  session.getAdminContext.mockResolvedValue(admin);
  runtime.createAgentSession.mockReset();
  runtime.agentSessionOpen.mockReset();
  runtime.agentSessionOpen.mockResolvedValue(true);
  fetchMock = vi.fn(async () => reply());
  vi.stubGlobal("fetch", fetchMock);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("with the switch on", () => {
  beforeEach(() => vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true"));

  it("never streams without a chat of its own when the create fails: the browser shows its retry message", async () => {
    runtime.createAgentSession.mockRejectedValue(new Error("agent_session_expiry_unset"));
    const got = await events(await POST(req()));
    expect(got).toEqual([{ type: "error" }, { type: "done" }]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(meter.writes).toBe(0);
  });

  it("never streams when the engine names no chat either", async () => {
    runtime.createAgentSession.mockResolvedValue(null);
    expect(await events(await POST(req()))).toEqual([{ type: "error" }, { type: "done" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("logs the failure's code only, never the engine's words", async () => {
    runtime.createAgentSession.mockRejectedValue(new Error("agent_runtime_async_create_session_400: user ten_A_usr_admin"));
    await events(await POST(req()));
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("agent_runtime_async_create_session_400");
    expect(logged).not.toContain("ten_A_usr_admin");
  });

  it("streams the turn in the chat it made", async () => {
    runtime.createAgentSession.mockResolvedValue("7001");
    const got = await events(await POST(req()));
    expect(streamInputs()).toEqual([expect.objectContaining({ session_id: "7001" })]);
    expect(got.at(-1)).toEqual({ type: "done", sessionId: "7001" });
  });

  it("goes on in the chat the browser already has, without making another", async () => {
    await events(await POST(req("6000")));
    expect(runtime.agentSessionOpen).toHaveBeenCalledWith("ten_A_usr_admin", "6000");
    expect(runtime.createAgentSession).not.toHaveBeenCalled();
    expect(streamInputs()).toEqual([expect.objectContaining({ session_id: "6000" })]);
  });

  it("says the chat has ended when the browser's chat is gone, and runs nothing, never another chat", async () => {
    const { CHAT_ENDED_MESSAGE } = await import("@/lib/agents/chatExpiry");
    runtime.agentSessionOpen.mockResolvedValue(false);
    const got = await events(await POST(req("6000")));
    expect(got).toEqual([{ type: "error", message: CHAT_ENDED_MESSAGE }, { type: "done" }]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(runtime.createAgentSession).not.toHaveBeenCalled();
    expect(meter.writes).toBe(0);
  });

  it("goes on as before when the check can't tell, and logs its code only", async () => {
    runtime.agentSessionOpen.mockRejectedValue(new Error("chat_session_get_403"));
    await events(await POST(req("6000")));
    expect(streamInputs()).toEqual([expect.objectContaining({ session_id: "6000" })]);
    expect(JSON.stringify(warn.mock.calls)).toContain("chat_session_get_403");
  });

  it("checks nothing for a chat it has just made", async () => {
    runtime.createAgentSession.mockResolvedValue("7001");
    await events(await POST(req()));
    expect(runtime.agentSessionOpen).not.toHaveBeenCalled();
  });
});

describe("with the switch off", () => {
  it("never checks the browser's chat, as before", async () => {
    await events(await POST(req("6000")));
    expect(runtime.agentSessionOpen).not.toHaveBeenCalled();
    expect(streamInputs()).toEqual([expect.objectContaining({ session_id: "6000" })]);
  });

  it("falls back to the engine's own chat when the create fails, as before", async () => {
    runtime.createAgentSession.mockRejectedValue(new Error("agent_runtime_async_create_session_503"));
    const got = await events(await POST(req()));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(streamInputs()[0]).not.toHaveProperty("session_id");
    expect(got.at(-1)).toEqual({ type: "done" });
  });
});

describe("the turn's count by Vizzy's version, with the switch on", () => {
  beforeEach(() => {
    vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true");
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
  });
  const outcomes = () => traced.countVizzyTurn.mock.calls.map((c) => c[2]);

  it("counts a turn in a chat that has ended as ended", async () => {
    runtime.agentSessionOpen.mockResolvedValue(false);
    await events(await POST(req("6000")));
    expect(traced.countVizzyTurn).toHaveBeenCalledTimes(1);
    expect(outcomes()).toEqual(["ended"]);
    expect(traced.countVizzyTurn.mock.calls[0]![0]).toBe(admin);
  });

  it("counts a turn with no chat of our own as no_session", async () => {
    runtime.createAgentSession.mockRejectedValue(new Error("agent_session_expiry_unset"));
    await events(await POST(req()));
    expect(traced.countVizzyTurn).toHaveBeenCalledTimes(1);
    expect(outcomes()).toEqual(["no_session"]);
  });

  it("counts a turn in a chat it made as done", async () => {
    runtime.createAgentSession.mockResolvedValue("7001");
    await events(await POST(req()));
    expect(outcomes()).toEqual(["done"]);
  });
});
