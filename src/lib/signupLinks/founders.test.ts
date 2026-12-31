import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Whether the sign-in pages are for founders too, once the links are out as well (Work task 81).
const made = vi.hoisted(() => ({ anySignupBrand: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", () => made);
/** The function as a server that has just started has it. */
const fresh = async () => (vi.resetModules(), (await import("./founders")).foundersHere);

beforeEach(() => vi.stubEnv("SIGNUP_LINKS_ENABLED", ""));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  made.anySignupBrand.mockReset().mockResolvedValue(false);
});

describe("foundersHere", () => {
  it("says links are on without reading anything", async () => {
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    expect(await (await fresh())()).toBe("links");
    expect(made.anySignupBrand).not.toHaveBeenCalled();
  });

  it("goes by the brands made with a link once they are off, and reads that once", async () => {
    for (const [any, says] of [[true, "some"], [false, "none"]] as const) {
      made.anySignupBrand.mockClear().mockResolvedValue(any);
      const foundersHere = await fresh();
      expect(await foundersHere()).toBe(says);
      expect(await foundersHere()).toBe(says);
      expect(made.anySignupBrand).toHaveBeenCalledTimes(1);
    }
  });

  it("is open to them when it can't be read, and asks again next time", async () => {
    made.anySignupBrand.mockRejectedValueOnce(new Error("offline"));
    const foundersHere = await fresh();
    expect(await foundersHere()).toBe("some");
    expect(await foundersHere()).toBe("none");
  });

  it("never holds the sign-in page up for it", async () => {
    vi.useFakeTimers();
    made.anySignupBrand.mockReturnValueOnce(new Promise(() => {}));
    const asked = (await fresh())();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await asked).toBe("some");
  });
});
