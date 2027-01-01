import { afterEach, describe, expect, it, vi } from "vitest";

// What Google is asked for when somebody signs in. Only the asking: no window opens here.
vi.mock("firebase/app", () => ({ getApps: () => [], initializeApp: () => ({}) }));
const { googleProvider } = await import("./firebaseClient");

const asked = (anyone: boolean) => googleProvider({ anyone }).getCustomParameters();
afterEach(() => vi.unstubAllEnvs());

describe("googleProvider", () => {
  it("lets them pick an account, any account, where the copy names no Workspace domain", () => {
    vi.stubEnv("NEXT_PUBLIC_ADMIN_HD", "");
    for (const anyone of [true, false]) expect(asked(anyone)).toEqual({ prompt: "select_account" });
  });

  it("keeps the chooser to the copy's Workspace domain, but never where a founder may be signing in", () => {
    vi.stubEnv("NEXT_PUBLIC_ADMIN_HD", "yougrow.example");
    expect(asked(false)).toEqual({ prompt: "select_account", hd: "yougrow.example" });
    expect(asked(true)).toEqual({ prompt: "select_account" });
  });
});
