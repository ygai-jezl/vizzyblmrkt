import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/admin/agent/session with VIZZY_CHAT_EXPIRY_ENABLED (ADR-0035): a chat that can't get
// its expiry is never handed to the browser, and the log carries a code only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const runtime = vi.hoisted(() => ({ createAgentSession: vi.fn() }));
vi.mock("@/lib/agents/agentRuntime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/agentRuntime")>()),
  isAgentRuntimeConfigured: () => true,
  createAgentSession: runtime.createAgentSession,
}));

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const req = () => new Request("http://localhost/api/admin/agent/session", { method: "POST" });

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  session.getAdminContext.mockResolvedValue(admin);
  runtime.createAgentSession.mockReset();
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/admin/agent/session", () => {
  it("answers the chat it made", async () => {
    vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true");
    runtime.createAgentSession.mockResolvedValue("7001");
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessionId: "7001" });
    expect(runtime.createAgentSession).toHaveBeenCalledWith("ten_A_usr_admin");
  });

  it("answers 502 when the chat couldn't get its expiry, and logs the code only", async () => {
    vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true");
    runtime.createAgentSession.mockRejectedValue(new Error("agent_runtime_async_create_session_400: user ten_A_usr_admin"));
    const res = await POST(req());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "session_create_failed" });
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain("agent_runtime_async_create_session_400");
    expect(logged).not.toContain("ten_A_usr_admin");
  });

  it("needs a signed-in person", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await POST(req())).status).toBe(401);
    expect(runtime.createAgentSession).not.toHaveBeenCalled();
  });
});
