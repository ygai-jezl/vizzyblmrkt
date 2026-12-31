import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const [HomeV2, DashboardCards, DashboardChat] = [() => null, () => null, () => null];
vi.mock("@/components/admin/home/HomeV2", () => ({ HomeV2 }));
vi.mock("@/components/admin/DashboardCards", () => ({ DashboardCards }));
vi.mock("@/components/admin/chat/DashboardChat", () => ({ DashboardChat }));

const { default: AdminHome } = await import("./page");

beforeEach(() => {
  vi.clearAllMocks();
  session.requireAdminContext.mockResolvedValue({ tenantId: "ten_tidewell" });
});
afterEach(() => vi.unstubAllEnvs());

describe("Home without the new menu", () => {
  it("is for somebody signed in, though nothing on it reads their brand: a stopped one's page left open is told so", async () => {
    expect((await AdminHome()).type).toBe("div");
    session.requireAdminContext.mockRejectedValue(new Error("to /login"));
    await expect(AdminHome()).rejects.toThrow("to /login");
  });

  it("leaves the asking to the new Home, which reads the brand itself", async () => {
    for (const name of ["NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED"]) vi.stubEnv(name, "true");
    expect((await AdminHome()).type).toBe(HomeV2);
    expect(session.requireAdminContext).not.toHaveBeenCalled();
  });
});
