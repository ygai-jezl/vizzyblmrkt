import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Vizzy's investor_fit_read (RAISE_SHORTLIST_ENABLED): the canvas token's brand only, firms only.
const gate = vi.hoisted(() => ({ fitAgentGate: vi.fn(), fitAgentRead: vi.fn(async () => ({ status: 200, body: { setUp: false } })) }));
vi.mock("@/lib/raise/shortlist/agentApi", () => gate);

const { GET, POST } = await import("./route");
const ctx = { tenantId: "ten_a", region: "us", source: "agent", userId: "u_member", role: "member" };
const url = "http://localhost/api/agent/raise/shortlist?tenantId=ten_b";

beforeEach(() => {
  vi.clearAllMocks();
  gate.fitAgentGate.mockResolvedValue({ ok: true, ctx });
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/agent/raise/shortlist", () => {
  it("answers the gate's refusal and reads nothing", async () => {
    gate.fitAgentGate.mockResolvedValueOnce({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    const off = await GET(new Request(url, { headers: { "x-canvas-context": "tok" } }));
    expect(off.status).toBe(503);
    expect(await off.json()).toEqual({ error: "unavailable" });
    gate.fitAgentGate.mockResolvedValueOnce({ ok: false, result: { status: 401, body: { error: "unauthorized" } } });
    expect((await POST(new Request(url, { method: "POST", body: "{}" }))).status).toBe(401);
    expect(gate.fitAgentRead).not.toHaveBeenCalled();
  });

  it("reads the token's brand only, all firms on GET and the conditions sent on POST", async () => {
    const res = await GET(new Request(url, { headers: { "x-canvas-context": "tok", "x-tenant-id": "ten_b" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(gate.fitAgentRead).toHaveBeenLastCalledWith(ctx, null);
    const where = [{ field: "fld_ssssssssss01", any: ["Seed"] }];
    await POST(new Request(url, { method: "POST", body: JSON.stringify({ where }) }));
    expect(gate.fitAgentRead).toHaveBeenLastCalledWith(ctx, { where });
    await POST(new Request(url, { method: "POST", body: "not json" }));
    expect(gate.fitAgentRead).toHaveBeenLastCalledWith(ctx, { bad: true });
  });
});
