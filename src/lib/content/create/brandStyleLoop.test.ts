import { describe, it, expect, afterEach } from "vitest";
import { isBestOfNEnabled, bestOfNCount } from "./brandStyleLoop";

const KEYS = ["BRAND_BEST_OF_N", "BRAND_BEST_OF_N_COUNT"] as const;

afterEach(() => {
  for (const k of KEYS) delete process.env[k];
});

describe("brand-style loop flags", () => {
  it("best-of-N is off when unset, and on only for the exact string \"true\"", () => {
    expect(isBestOfNEnabled()).toBe(false);
    process.env.BRAND_BEST_OF_N = "1";
    expect(isBestOfNEnabled()).toBe(false);
    process.env.BRAND_BEST_OF_N = "true";
    expect(isBestOfNEnabled()).toBe(true);
  });

  it("bestOfNCount defaults to 2 and clamps to 2–4", () => {
    expect(bestOfNCount()).toBe(2); // unset
    process.env.BRAND_BEST_OF_N_COUNT = "1";
    expect(bestOfNCount()).toBe(2); // floor
    process.env.BRAND_BEST_OF_N_COUNT = "9";
    expect(bestOfNCount()).toBe(4); // ceil
    process.env.BRAND_BEST_OF_N_COUNT = "3";
    expect(bestOfNCount()).toBe(3);
    process.env.BRAND_BEST_OF_N_COUNT = "abc";
    expect(bestOfNCount()).toBe(2); // non-numeric
  });
});
