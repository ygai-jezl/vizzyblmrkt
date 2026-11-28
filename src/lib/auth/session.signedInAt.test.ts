import { beforeEach, describe, expect, it, vi } from "vitest";

// sessionSignedInAt (K's Work slice, plan decision 6): when the session's sign in happened, from the
// verified session cookie's auth_time. Firebase Admin and the cookie jar are stubbed.
const verifySessionCookie = vi.fn();
const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifySessionCookie: (...a: unknown[]) => verifySessionCookie(...a) }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "__session" && jar.value ? { value: jar.value } : undefined) }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { sessionSignedInAt } = await import("./session");

beforeEach(() => {
  verifySessionCookie.mockReset();
  jar.value = "cookie";
});

describe("sessionSignedInAt", () => {
  it("answers the sign in's time and whose session it is, checking the cookie for revocation", async () => {
    verifySessionCookie.mockResolvedValue({ uid: "uid_nina", auth_time: 1_795_000_000 });
    expect(await sessionSignedInAt()).toEqual({ userId: "uid_nina", at: new Date(1_795_000_000_000) });
    expect(verifySessionCookie).toHaveBeenCalledWith("cookie", true);
  });

  it("answers null with no session, a cookie that doesn't verify, or no auth_time", async () => {
    jar.value = undefined;
    expect(await sessionSignedInAt()).toBeNull();
    expect(verifySessionCookie).not.toHaveBeenCalled();
    jar.value = "cookie";
    verifySessionCookie.mockRejectedValue(Object.assign(new Error("revoked"), { code: "auth/session-cookie-revoked" }));
    expect(await sessionSignedInAt()).toBeNull();
    verifySessionCookie.mockResolvedValue({ uid: "uid_nina" });
    expect(await sessionSignedInAt()).toBeNull();
  });
});
