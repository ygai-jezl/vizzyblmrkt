import { beforeEach, describe, expect, it, vi } from "vitest";

// Vizzy's get_room_questions and a room question's draft (ROOM_QUESTIONS_ENABLED): the canvas token's
// brand only, never one the request names.
const api = vi.hoisted(() => ({
  roomQuestionsAgentGate: vi.fn(),
  roomQuestionsAgentRead: vi.fn(async () => ({ status: 200, body: { questions: [] } })),
  roomQuestionsAgentChange: vi.fn(async () => ({ status: 200, body: { faq: null } })),
}));
vi.mock("@/lib/raise/room/chat/questionsApi", () => api);
vi.mock("@/lib/loops/read", () => ({ learnedFor: async () => ({ stamp: { unstamped: "off" } }) }));

const { GET, POST } = await import("./route");
const ctx = { tenantId: "ten_a", region: "us", source: "agent", userId: "u_admin", role: "admin" };
const PERSON = `ct_${"a".repeat(40)}`;

beforeEach(() => {
  vi.clearAllMocks();
  api.roomQuestionsAgentGate.mockResolvedValue({ ok: true, ctx });
});

describe("/api/agent/raise/room-questions", () => {
  it("answers the gate's refusal and reads or drafts nothing", async () => {
    api.roomQuestionsAgentGate.mockResolvedValueOnce({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    const off = await GET(new Request("http://localhost/api/agent/raise/room-questions"));
    expect(off.status).toBe(503);
    api.roomQuestionsAgentGate.mockResolvedValueOnce({ ok: false, result: { status: 401, body: { error: "unauthorized" } } });
    expect((await POST(new Request("http://localhost/api/agent/raise/room-questions", { method: "POST", body: "{}" }))).status).toBe(401);
    expect(api.roomQuestionsAgentRead).not.toHaveBeenCalled();
    expect(api.roomQuestionsAgentChange).not.toHaveBeenCalled();
  });

  it("reads one question, one person's or the brand's newest for the token's brand, and passes a draft through", async () => {
    const res = await GET(new Request(`http://localhost/api/agent/raise/room-questions?personId=${PERSON}&tenantId=ten_b`, { headers: { "x-tenant-id": "ten_b" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(api.roomQuestionsAgentRead).toHaveBeenLastCalledWith(ctx, { personId: PERSON, questionId: null });
    await GET(new Request("http://localhost/api/agent/raise/room-questions?questionId=rqn_abcdefgh12345678"));
    expect(api.roomQuestionsAgentRead).toHaveBeenLastCalledWith(ctx, { personId: null, questionId: "rqn_abcdefgh12345678" });
    const body = { op: "draft", id: "rqn_abcdefgh12345678", answer: "Yes." };
    await POST(new Request("http://localhost/api/agent/raise/room-questions", { method: "POST", body: JSON.stringify(body) }));
    expect(api.roomQuestionsAgentChange).toHaveBeenLastCalledWith(ctx, body, { made: null });
  });
});
