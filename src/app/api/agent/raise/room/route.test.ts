import { beforeEach, describe, expect, it, vi } from "vitest";

// Vizzy's get_raise_room and room_propose (RAISE_ROOM_VIZZY_ENABLED): the canvas token's brand only,
// never one the request names.
const api = vi.hoisted(() => ({
  roomAgentGate: vi.fn(),
  roomAgentRead: vi.fn(async () => ({ status: 200, body: { items: [] } })),
  roomAgentSuggest: vi.fn(async () => ({ status: 200, body: { ok: true } })),
}));
vi.mock("@/lib/raise/room/vizzy", () => api);

const { GET, POST } = await import("./route");
const ctx = { tenantId: "ten_a", region: "us", source: "agent", userId: "u_admin", role: "admin" };

beforeEach(() => {
  vi.clearAllMocks();
  api.roomAgentGate.mockResolvedValue({ ok: true, ctx });
});

describe("/api/agent/raise/room", () => {
  it("answers the gate's refusal and reads or suggests nothing", async () => {
    api.roomAgentGate.mockResolvedValueOnce({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    expect((await GET(new Request("http://localhost/api/agent/raise/room"))).status).toBe(503);
    api.roomAgentGate.mockResolvedValueOnce({ ok: false, result: { status: 401, body: { error: "unauthorized" } } });
    expect((await POST(new Request("http://localhost/api/agent/raise/room", { method: "POST", body: "{}" }))).status).toBe(401);
    expect(api.roomAgentRead).not.toHaveBeenCalled();
    expect(api.roomAgentSuggest).not.toHaveBeenCalled();
  });

  it("reads for the token's brand, never one the request names, and passes a suggestion through", async () => {
    const res = await GET(new Request("http://localhost/api/agent/raise/room?tenantId=ten_b", { headers: { "x-tenant-id": "ten_b" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(api.roomAgentRead).toHaveBeenLastCalledWith(ctx);
    const body = { itemId: "s_ip_assignments", status: "missing", note: "Contractor hasn't signed yet" };
    await POST(new Request("http://localhost/api/agent/raise/room", { method: "POST", body: JSON.stringify(body) }));
    expect(api.roomAgentSuggest).toHaveBeenLastCalledWith(ctx, body);
    await POST(new Request("http://localhost/api/agent/raise/room", { method: "POST", body: "not json" }));
    expect(api.roomAgentSuggest).toHaveBeenLastCalledWith(ctx, null);
  });
});
