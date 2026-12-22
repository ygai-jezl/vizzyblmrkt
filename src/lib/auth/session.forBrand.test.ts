import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";

// adminContextForBrand (website builder 9): Sign in with YouGrow's page and Allow read the session
// once, for the home brand, the sign in's time and the brand picked. Firebase Admin, the cookie jar
// and the brand switch check are stubbed. Made up people and brands.
const verifySessionCookie = vi.fn();
const resolveActiveTenant = vi.hoisted(() => vi.fn());
const jar = vi.hoisted(() => ({ value: undefined as string | undefined, active: undefined as string | undefined }));
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifySessionCookie: (...a: unknown[]) => verifySessionCookie(...a) }) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "__session" && jar.value ? { value: jar.value } : name === "active_tenant" && jar.active ? { value: jar.active } : undefined),
  }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), resolveActiveTenant }));

const { adminContextForBrand } = await import("./session");

const CLAIMS = { uid: "uid_nina", tenant_id: "ten_lumen", region: "us", role: "admin", email: "nina@lumen.example", email_verified: true, auth_time: 1_795_000_000 };
const other: TenantContext = { tenantId: "ten_lumen-eu", region: "eu", userId: "uid_nina", role: "member", source: "idtoken" };

beforeEach(() => {
  verifySessionCookie.mockReset();
  resolveActiveTenant.mockReset();
  jar.value = "cookie";
  jar.active = "ten_somewhere_else";
  verifySessionCookie.mockResolvedValue(CLAIMS);
  resolveActiveTenant.mockImplementation(async (home: TenantContext, id: string) => (id === home.tenantId ? home : id === other.tenantId ? other : home));
});

describe("adminContextForBrand", () => {
  it("answers the home context and the sign in's time from one check of the cookie", async () => {
    const r = await adminContextForBrand(null);
    expect(r).toMatchObject({ home: { tenantId: "ten_lumen", userId: "uid_nina", role: "admin", email: "nina@lumen.example" }, ctx: null, signedInAt: new Date(1_795_000_000_000) });
    expect(verifySessionCookie).toHaveBeenCalledTimes(1);
    expect(verifySessionCookie).toHaveBeenCalledWith("cookie", true);
    expect(resolveActiveTenant).not.toHaveBeenCalled();
  });

  it("answers the picked brand's context when the person may open it, never the active brand cookie's", async () => {
    expect((await adminContextForBrand("ten_lumen-eu"))?.ctx).toEqual(other);
    expect(resolveActiveTenant).toHaveBeenLastCalledWith(expect.objectContaining({ tenantId: "ten_lumen" }), "ten_lumen-eu");
    expect((await adminContextForBrand("ten_lumen"))?.ctx).toMatchObject({ tenantId: "ten_lumen" });
  });

  it("answers no brand, never the home one, for a brand they can't open or a registry error", async () => {
    expect((await adminContextForBrand("ten_fernhill"))?.ctx).toBeNull();
    resolveActiveTenant.mockRejectedValue(new Error("registry down"));
    const r = await adminContextForBrand("ten_lumen-eu");
    expect(r?.ctx).toBeNull();
    expect(r?.home.tenantId).toBe("ten_lumen");
  });

  it("answers null with no session, a cookie that doesn't verify, or no auth_time", async () => {
    jar.value = undefined;
    expect(await adminContextForBrand(null)).toBeNull();
    jar.value = "cookie";
    verifySessionCookie.mockRejectedValue(new Error("revoked"));
    expect(await adminContextForBrand("ten_lumen")).toBeNull();
    verifySessionCookie.mockResolvedValue({ ...CLAIMS, auth_time: undefined });
    expect(await adminContextForBrand(null)).toBeNull();
    verifySessionCookie.mockResolvedValue({ ...CLAIMS, tenant_id: undefined });
    expect(await adminContextForBrand(null)).toBeNull();
  });
});
