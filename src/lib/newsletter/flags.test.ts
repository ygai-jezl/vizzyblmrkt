import { afterEach, describe, expect, it, vi } from "vitest";
import { isOneNewsletterEnabled } from "./flags";

// NEWSLETTER_ONE_PER_BRAND_ENABLED: on only at exactly "true".

afterEach(() => vi.unstubAllEnvs());

describe("the one newsletter switch", () => {
  it("is off when unset", () => {
    expect(isOneNewsletterEnabled()).toBe(false);
  });

  it("is on only at exactly \"true\"", () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    expect(isOneNewsletterEnabled()).toBe(true);
    for (const v of ["", "TRUE", "1", "yes", "true "]) {
      vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", v);
      expect(isOneNewsletterEnabled(), v).toBe(false);
    }
  });
});
