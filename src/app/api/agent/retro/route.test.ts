import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ isCanvasAuthConfigured: vi.fn(() => true), verifyCanvasContext: vi.fn(), tenantContextFromCanvasToken: vi.fn() }));
vi.mock("@/lib/canvas/auth", () => auth);
const tenant = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant")>()), ...tenant }));
const api = vi.hoisted(() => ({ agentGetRetro: vi.fn(async () => ({ status: 200, body: { note: "n", data: { entries: [] } } })) }));
vi.mock("@/lib/work/retroAgent", async (orig) => ({ ...(await orig<typeof import("@/lib/work/retroAgent")>()), ...api }));

const { GET } = await import("./route");
const ctx = { tenantId: "ten_acme", region: "us", source: "agent", userId: "uid_nina", role: "admin" };
const get = (query = "") => new Request(`http://localhost/api/agent/retro${query}`, { headers: { "x-canvas-context": "tok" } });

/**
 * /api/agent/retro, Vizzy's get_retro (LOOPS_RETRO_ENABLED with WORK_ENABLED, learning loops step
 * 6): the switches, the signed token, the rate limit and the week asked for. What it reads, and for
 * whom, is retroAgent.test.ts's.
 */

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
  vi.stubEnv("WORK_ENABLED", "true");
  auth.verifyCanvasContext.mockReturnValue({ ok: true, claims: {} });
  auth.tenantContextFromCanvasToken.mockReturnValue(ctx);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/agent/retro (get_retro)", () => {
  it("is unavailable with either switch off, and reads nothing", async () => {
    for (const off of ["LOOPS_RETRO_ENABLED", "WORK_ENABLED"]) {
      vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
      vi.stubEnv("WORK_ENABLED", "true");
      vi.stubEnv(off, "");
      const res = await GET(get());
      expect(res.status, off).toBe(503);
      expect(await res.json()).toEqual({ error: "unavailable" });
    }
    expect(auth.verifyCanvasContext).not.toHaveBeenCalled();
    expect(api.agentGetRetro).not.toHaveBeenCalled();
  });

  it("401s a bad token, 503s without canvas auth, and 429s past the limit, reading nothing", async () => {
    auth.verifyCanvasContext.mockReturnValueOnce({ ok: false, error: "expired" });
    expect((await GET(get())).status).toBe(401);
    auth.isCanvasAuthConfigured.mockReturnValueOnce(false);
    expect(await (await GET(get())).json()).toEqual({ error: "canvas_auth_unconfigured" });
    tenant.isRateLimited.mockResolvedValueOnce(true);
    expect((await GET(get())).status).toBe(429);
    expect(api.agentGetRetro).not.toHaveBeenCalled();
  });

  it("reads for the token's brand and person only, the newest or the week asked for; a brand in the query is ignored", async () => {
    const res = await GET(get("?tenantId=ten_other&userId=uid_other"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(api.agentGetRetro).toHaveBeenLastCalledWith(ctx, { week: null });
    await GET(get("?week=2027-W18"));
    expect(api.agentGetRetro).toHaveBeenLastCalledWith(ctx, { week: "2027-W18" });
    // A day names its ISO week.
    await GET(get("?week=2027-05-06"));
    expect(api.agentGetRetro).toHaveBeenLastCalledWith(ctx, { week: "2027-W18" });
  });

  it("400s a week it can't read", async () => {
    for (const week of ["May", "2027-W54", "2027-W53", "2027-02-30", "2027-W00"]) {
      const res = await GET(get(`?week=${week}`));
      expect(res.status, week).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_input" });
    }
    expect(api.agentGetRetro).not.toHaveBeenCalled();
  });

  it("passes the reader's refusals on as they are", async () => {
    api.agentGetRetro.mockResolvedValueOnce({ status: 403, body: { error: "needs_operator", message: "Only the people who run this copy of YouGrow can read the retro." } } as never);
    const res = await GET(get());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "needs_operator", message: "Only the people who run this copy of YouGrow can read the retro." });
  });
});
