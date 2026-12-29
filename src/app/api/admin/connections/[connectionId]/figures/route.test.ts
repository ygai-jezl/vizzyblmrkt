import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const api = vi.hoisted(() => ({ getFigures: vi.fn(), postFigure: vi.fn(), deleteFigure: vi.fn() }));
vi.mock("@/lib/brandFigures/adminApi", () => api);

const { GET, POST, DELETE } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const params = { params: Promise.resolve({ connectionId: "pcn_1" }) };
const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/connections/pcn_1/figures", { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  for (const fn of Object.values(api)) fn.mockResolvedValue({ status: 200, body: { ok: true } });
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/connections/[connectionId]/figures", () => {
  it("answers 503 to all three with the switch off, reading nothing", async () => {
    vi.stubEnv("BRAND_FIGURES_ENABLED", "false");
    for (const res of [await GET(req("GET"), params), await POST(req("POST", {}), params), await DELETE(req("DELETE", {}), params)]) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "brand_figures_disabled" });
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it("refuses another site, then signed out, then a member who would change something", async () => {
    const elsewhere = { origin: "https://evil.example", "sec-fetch-site": "cross-site" };
    expect((await POST(req("POST", {}, elsewhere), params)).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await GET(req("GET"), params)).status).toBe(401);
    expect((await POST(req("POST", {}), params)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await POST(req("POST", {}), params)).status).toBe(403);
    expect((await DELETE(req("DELETE", {}), params)).status).toBe(403);
    expect(api.postFigure).not.toHaveBeenCalled();
    expect(api.deleteFigure).not.toHaveBeenCalled();
  });

  it("lets a member read, and gives the brand from the session only", async () => {
    session.getAdminContext.mockResolvedValue(member);
    expect((await GET(req("GET"), params)).status).toBe(200);
    expect(api.getFigures).toHaveBeenCalledWith(member, "pcn_1");
    session.getAdminContext.mockResolvedValue(admin);
    await POST(req("POST", { tenantId: "ten_B" }), params);
    expect(api.postFigure).toHaveBeenCalledWith(admin, "pcn_1", { tenantId: "ten_B" });
    await DELETE(req("DELETE", { id: "x" }), params);
    expect(api.deleteFigure).toHaveBeenCalledWith(admin, "pcn_1", { id: "x" });
  });
});
