import { afterEach, describe, expect, it, vi } from "vitest";
import { isBrandFiguresEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

describe("BRAND_FIGURES_ENABLED", () => {
  it("is on only for exactly true", () => {
    for (const v of ["", "false", "TRUE", "1", " true"]) {
      vi.stubEnv("BRAND_FIGURES_ENABLED", v);
      expect(isBrandFiguresEnabled(), v).toBe(false);
    }
    vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
    expect(isBrandFiguresEnabled()).toBe(true);
  });
});
