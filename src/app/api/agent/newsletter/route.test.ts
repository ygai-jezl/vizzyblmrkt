import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ isCanvasAuthConfigured: vi.fn(() => true), verifyCanvasContext: vi.fn(), tenantContextFromCanvasToken: vi.fn() }));
vi.mock("@/lib/canvas/auth", () => auth);
const tenant = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant")>()), ...tenant }));
const api = vi.hoisted(() => ({ agentNewsletter: vi.fn(async () => ({ status: 200, body: { newsletter: null, note: "none" } })) }));
vi.mock("@/lib/newsletter/agentApi", async (orig) => ({ ...(await orig<typeof import("@/lib/newsletter/agentApi")>()), agentNewsletter: api.agentNewsletter }));

const { GET } = await import("./route");
const ctx = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1" };
const get = () => new Request("http://localhost/api/agent/newsletter?tenantId=ten_B", { headers: { "x-canvas-context": "tok" } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
  auth.verifyCanvasContext.mockReturnValue({ ok: true, claims: {} });
  auth.tenantContextFromCanvasToken.mockReturnValue(ctx);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/agent/newsletter", () => {
  it("is unavailable with the switch off, 401s a bad token, 429s past the limit", async () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "");
    expect(await (await GET(get())).json()).toEqual({ error: "unavailable" });
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    auth.verifyCanvasContext.mockReturnValueOnce({ ok: false, error: "expired" });
    expect((await GET(get())).status).toBe(401);
    tenant.isRateLimited.mockResolvedValueOnce(true);
    expect((await GET(get())).status).toBe(429);
    expect(api.agentNewsletter).not.toHaveBeenCalled();
  });

  it("reads the token's brand only: a brand in the query is ignored", async () => {
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(api.agentNewsletter).toHaveBeenCalledWith(ctx);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
