import { beforeEach, describe, expect, it, vi } from "vitest";

const isRateLimited = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/tenant/rateLimit", () => ({ isRateLimited }));

import { isPageLimited, PAGE_READ_LIMIT, PAGE_SIGNUP_LIMIT, PAGE_TEST_KEY_LIMIT, PAGE_TEST_LIMIT } from "./limits";

const req = new Request("https://app.yougrow.test/api/sites/form?key=ygp_x", { headers: { "x-forwarded-for": "203.0.113.9" } });

beforeEach(() => isRateLimited.mockClear());

describe("isPageLimited", () => {
  it("limits real sign-ups and reads per visitor on each key, with no key-wide cap anyone could use up", async () => {
    await isPageLimited(req, "ygp_x", "signup");
    await isPageLimited(req, "ygp_x", "read");
    expect(isRateLimited.mock.calls).toEqual([
      ["ygp_x:203.0.113.9", PAGE_SIGNUP_LIMIT],
      ["ygp_x:203.0.113.9", PAGE_READ_LIMIT],
    ]);
  });

  it("caps test sign-ups on the whole key too, so a flood of forged tests fills only that", async () => {
    await isPageLimited(req, "ygp_x", "test");
    expect(isRateLimited.mock.calls).toEqual([
      ["ygp_x:203.0.113.9", PAGE_TEST_LIMIT],
      ["ygp_x", PAGE_TEST_KEY_LIMIT],
    ]);
  });

  it("is limited when the visitor is", async () => {
    isRateLimited.mockResolvedValueOnce(true);
    expect(await isPageLimited(req, "ygp_x", "test")).toBe(true);
    expect(isRateLimited).toHaveBeenCalledTimes(1);
  });
});
