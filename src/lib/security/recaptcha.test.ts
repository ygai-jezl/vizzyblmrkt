import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// verifyRecaptcha's hostname check (SITES_PAGE_KEYS_ENABLED): a token must come from one of the
// hosts the caller allows, when it names any. Without the option, any host passes, as before.
const request = vi.fn();
vi.mock("google-auth-library", () => ({
  GoogleAuth: vi.fn().mockImplementation(() => ({ getClient: async () => ({ request }) })),
}));

import { verifyRecaptcha } from "./recaptcha";

const assessment = (hostname: string) => ({ data: { tokenProperties: { valid: true, action: "signup", hostname }, riskAnalysis: { score: 0.9 } } });

beforeEach(() => {
  request.mockReset();
  vi.stubEnv("RECAPTCHA_ENABLED", "true");
  vi.stubEnv("RECAPTCHA_PROJECT_ID", "proj");
  vi.stubEnv("NEXT_PUBLIC_RECAPTCHA_SITE_KEY", "6Lkey");
});
afterEach(() => vi.unstubAllEnvs());

describe("verifyRecaptcha with allowed hosts", () => {
  it("passes a token made on an allowed host", async () => {
    request.mockResolvedValue(assessment("shop.fernhill.test"));
    expect(await verifyRecaptcha("t", "signup", { allowedHosts: ["shop.fernhill.test"] })).toMatchObject({ ok: true, skipped: false });
  });

  it("refuses a token made on another brand's site", async () => {
    request.mockResolvedValue(assessment("other-brand.test"));
    expect(await verifyRecaptcha("t", "signup", { allowedHosts: ["shop.fernhill.test"] })).toEqual({ ok: false, skipped: false, reason: "hostname-mismatch" });
  });

  it("checks no host without the option, as before", async () => {
    request.mockResolvedValue(assessment("anything.test"));
    expect(await verifyRecaptcha("t", "signup")).toMatchObject({ ok: true });
  });

  it("is skipped while reCAPTCHA is off, whatever the hosts", async () => {
    vi.stubEnv("RECAPTCHA_ENABLED", "false");
    expect(await verifyRecaptcha(undefined, "signup", { allowedHosts: [] })).toEqual({ ok: true, skipped: true });
    expect(request).not.toHaveBeenCalled();
  });
});
