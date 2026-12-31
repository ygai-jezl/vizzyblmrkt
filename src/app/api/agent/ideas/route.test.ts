import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ isCanvasAuthConfigured: vi.fn(() => true), verifyCanvasContext: vi.fn(), tenantContextFromCanvasToken: vi.fn() }));
vi.mock("@/lib/canvas/auth", () => auth);
const tenant = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant")>()), ...tenant }));
const api = vi.hoisted(() => ({ agentIdeas: vi.fn(async () => ({ status: 200, body: { ideas: [], note: "none" } })) }));
vi.mock("@/lib/ideas/agentView", async (orig) => ({ ...(await orig<typeof import("@/lib/ideas/agentView")>()), agentIdeas: api.agentIdeas }));

const { GET } = await import("./route");
const ctx = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1" };
const get = (q = "?tenantId=ten_B") => new Request(`http://localhost/api/agent/ideas${q}`, { headers: { "x-canvas-context": "tok" } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "true");
  auth.verifyCanvasContext.mockReturnValue({ ok: true, claims: {} });
  auth.tenantContextFromCanvasToken.mockReturnValue(ctx);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/agent/ideas", () => {
  it("is unavailable with the switch off, 401s a bad token, 429s past the limit", async () => {
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    expect(await (await GET(get())).json()).toEqual({ error: "unavailable" });
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    auth.verifyCanvasContext.mockReturnValueOnce({ ok: false, error: "expired" });
    expect((await GET(get())).status).toBe(401);
    tenant.isRateLimited.mockResolvedValueOnce(true);
    expect((await GET(get())).status).toBe(429);
    expect(api.agentIdeas).not.toHaveBeenCalled();
  });

  it("reads the token's brand only: a brand in the query is ignored", async () => {
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(api.agentIdeas).toHaveBeenCalledWith(ctx, { idea: undefined });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("passes one idea's id on, and refuses what could be no id", async () => {
    await GET(get("?idea=biscuits"));
    expect(api.agentIdeas).toHaveBeenCalledWith(ctx, { idea: "biscuits" });
    for (const q of ["?idea=a%2Fb", "?idea=..", "?idea=__x__", "?idea="]) expect((await GET(get(q))).status, q).toBe(400);
    expect(api.agentIdeas).toHaveBeenCalledTimes(1);
  });
});
