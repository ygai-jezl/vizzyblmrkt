import { afterEach, describe, expect, it, vi } from "vitest";
import { isLoopsOperator, isLoopsOperatorUser, isLoopsSourceRepo, loopsSourceRepo } from "./operators";

const signedIn = (email: string | undefined, emailVerified: boolean | undefined = true) => ({ email, emailVerified });

describe("loops operators (LOOPS_OPERATOR_EMAILS)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is no one while the setting is empty or unset", () => {
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "");
    expect(isLoopsOperator(signedIn("owner@example.com"))).toBe(false);
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", " , ");
    expect(isLoopsOperator(signedIn("owner@example.com"))).toBe(false);
  });

  it("names an address that equals one in the list, ignoring case and spaces", () => {
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "Owner@Example.com, ops@example.test");
    expect(isLoopsOperator(signedIn("owner@example.com"))).toBe(true);
    expect(isLoopsOperator(signedIn("OPS@EXAMPLE.TEST"))).toBe(true);
    expect(isLoopsOperator(signedIn("nina@example.com"))).toBe(false);
    expect(isLoopsOperator(signedIn("owner@example.com.evil.test"))).toBe(false);
    expect(isLoopsOperator(signedIn("wner@example.com"))).toBe(false);
  });

  it("never names an unverified address, or a context with none (an agent's)", () => {
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "owner@example.com");
    expect(isLoopsOperator(signedIn("owner@example.com", false))).toBe(false);
    expect(isLoopsOperator({ email: "owner@example.com" })).toBe(false);
    expect(isLoopsOperator(signedIn(undefined))).toBe(false);
    expect(isLoopsOperator({})).toBe(false);
  });
});

describe("a loops operator by user id (the weekly retro)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads the verified address Auth holds, ignoring case, and names no one Auth can't vouch for", async () => {
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "Owner@Example.com");
    const addresses: Record<string, string | null> = { uid_owner: "OWNER@example.com", uid_nina: "nina@example.com", uid_unverified: null };
    const lookup = vi.fn(async (uid: string) => addresses[uid] ?? null);
    expect(await isLoopsOperatorUser("uid_owner", lookup)).toBe(true);
    expect(await isLoopsOperatorUser("uid_nina", lookup)).toBe(false);
    expect(await isLoopsOperatorUser("uid_unverified", lookup)).toBe(false);
    expect(await isLoopsOperatorUser("uid_gone", lookup)).toBe(false);
  });

  it("is no one with the setting empty, without reading Auth, and throws when Auth can't be read", async () => {
    const lookup = vi.fn(async () => "owner@example.com");
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "");
    expect(await isLoopsOperatorUser("uid_owner", lookup)).toBe(false);
    expect(lookup).not.toHaveBeenCalled();
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "owner@example.com");
    await expect(
      isLoopsOperatorUser("uid_owner", async () => {
        throw new Error("unavailable");
      }),
    ).rejects.toThrow("unavailable");
  });
});

describe("this copy's own repo (LOOPS_SOURCE_REPO)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is none while unset, and matches a pull request's repo ignoring case", () => {
    vi.stubEnv("LOOPS_SOURCE_REPO", "");
    expect(loopsSourceRepo()).toBeNull();
    expect(isLoopsSourceRepo("acme/app")).toBe(false);
    vi.stubEnv("LOOPS_SOURCE_REPO", " Acme/App ");
    expect(loopsSourceRepo()).toBe("acme/app");
    expect(isLoopsSourceRepo("ACME/app")).toBe(true);
    expect(isLoopsSourceRepo("acme/app-fork")).toBe(false);
  });
});
