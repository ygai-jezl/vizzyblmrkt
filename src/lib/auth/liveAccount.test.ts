import { beforeEach, describe, expect, it, vi } from "vitest";

// liveAccountOf (K's Work slice, plan decision 5): an account as Firebase Auth holds it now. The Admin
// SDK is stubbed; made up user ids only.
const getUser = vi.fn();
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ getUser: (...a: unknown[]) => getUser(...a) }) }));

const { liveAccountOf, liveAddressOf } = await import("./liveAccount");

beforeEach(() => {
  getUser.mockReset();
});

describe("liveAccountOf", () => {
  it("reads whether the account is turned off, and the brand and role its claims give it", async () => {
    getUser.mockResolvedValue({ uid: "uid_nina", disabled: false, customClaims: { tenant_id: "ten_lumen", region: "us", role: "admin" } });
    expect(await liveAccountOf("uid_nina")).toEqual({ disabled: false, tenantId: "ten_lumen", role: "admin" });
    getUser.mockResolvedValue({ uid: "uid_nina", disabled: true, customClaims: { tenant_id: "ten_lumen", role: "owner" } });
    expect(await liveAccountOf("uid_nina")).toEqual({ disabled: true, tenantId: "ten_lumen", role: null });
    getUser.mockResolvedValue({ uid: "uid_new" });
    expect(await liveAccountOf("uid_new")).toEqual({ disabled: false, tenantId: null, role: null });
  });

  it("answers null for an account Auth doesn't have, and throws when Auth can't be read", async () => {
    getUser.mockRejectedValue(Object.assign(new Error("no user"), { code: "auth/user-not-found" }));
    expect(await liveAccountOf("uid_gone")).toBeNull();
    getUser.mockRejectedValue(Object.assign(new Error("unavailable"), { code: "app/network-error" }));
    await expect(liveAccountOf("uid_nina")).rejects.toThrow("unavailable");
  });
});

describe("liveAddressOf", () => {
  it("answers the address only when Auth says it was verified and the account is on", async () => {
    getUser.mockResolvedValue({ uid: "uid_nina", disabled: false, email: "nina@example.com", emailVerified: true });
    expect(await liveAddressOf("uid_nina")).toBe("nina@example.com");
    getUser.mockResolvedValue({ uid: "uid_nina", disabled: false, email: "nina@example.com", emailVerified: false });
    expect(await liveAddressOf("uid_nina")).toBeNull();
    getUser.mockResolvedValue({ uid: "uid_nina", disabled: true, email: "nina@example.com", emailVerified: true });
    expect(await liveAddressOf("uid_nina")).toBeNull();
    getUser.mockResolvedValue({ uid: "uid_phone", disabled: false, emailVerified: false });
    expect(await liveAddressOf("uid_phone")).toBeNull();
  });

  it("answers null for no account, throws when Auth can't be read, and leaves liveAccountOf with no address", async () => {
    getUser.mockRejectedValue(Object.assign(new Error("no user"), { code: "auth/user-not-found" }));
    expect(await liveAddressOf("uid_gone")).toBeNull();
    getUser.mockRejectedValue(Object.assign(new Error("unavailable"), { code: "app/network-error" }));
    await expect(liveAddressOf("uid_nina")).rejects.toThrow("unavailable");
    getUser.mockResolvedValue({ uid: "uid_nina", disabled: false, email: "nina@example.com", emailVerified: true, customClaims: { tenant_id: "ten_lumen", role: "admin" } });
    expect(Object.keys((await liveAccountOf("uid_nina"))!)).toEqual(["disabled", "tenantId", "role"]);
  });
});
