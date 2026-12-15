import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// The confirm link for a sign-up from a part on a brand's own page (SITES_PAGE_KEYS_ENABLED) lands
// back on that page while it is still verified; a test's link confirms only the test.

const { db, verifySignupByToken, afterVerify, tenant } = vi.hoisted(() => ({
  db: { current: null as unknown },
  verifySignupByToken: vi.fn(async () => ({ status: "verified", referralToken: "REF", referredBySignupToken: null })),
  afterVerify: vi.fn(async () => undefined),
  tenant: { current: { allowedOrigins: ["https://shop.fernhill.test"] } as { allowedOrigins: string[] } | null },
}));
vi.mock("@/lib/tenant", async (orig) => {
  const actual = await orig<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    resolveTenantForRequest: async () => ({ tenantId: "ten_A", region: "us", source: "tenant_param" }),
    forTenant: (ctx: Parameters<typeof actual.forTenant>[0]) => actual.forTenant(ctx, db.current as never),
    verifySignupByToken,
    creditReferral: vi.fn(),
    getTenantById: async () => tenant.current,
  };
});
vi.mock("@/lib/waitlist/afterVerify", () => ({ afterVerify }));

import { GET } from "./route";

function seed(pageUrl: string | null) {
  const fake = new FakeFirestore();
  fake.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring list", createdAt: "2026-10-01T00:00:00Z" });
  fake.seed("signups", "su1", {
    tenantId: "ten_A",
    campaignId: "spring",
    email: "sam@example.com",
    status: "unverified",
    verificationToken: "tok123",
    referralToken: "REF",
    ...(pageUrl ? { pageUrl } : {}),
    createdAt: "2026-12-12T09:00:00Z",
  });
  db.current = fake;
  return fake;
}

const get = (token = "tok123") =>
  GET(new Request(`https://yougrow.test/api/waitlist/spring/verify?token=${encodeURIComponent(token)}&t=ten_A`), { params: Promise.resolve({ campaignId: "spring" }) });

beforeEach(() => {
  vi.clearAllMocks();
  tenant.current = { allowedOrigins: ["https://shop.fernhill.test"] };
});
afterEach(() => vi.unstubAllEnvs());

describe("a page's confirm link", () => {
  it("lands back on the page the person signed up on, with You're in", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    seed("https://shop.fernhill.test/launch");
    const res = await get();
    expect(verifySignupByToken).toHaveBeenCalledTimes(1);
    expect(afterVerify).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://shop.fernhill.test/launch?yg_verified=1&yg_rt=REF");
  });

  it("lands on the hosted page once the page's domain is no longer verified", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    seed("https://shop.fernhill.test/launch");
    tenant.current = { allowedOrigins: [] };
    expect((await get()).headers.get("location")).toBe("/waitlist/spring?verified=1&rt=REF&t=ten_A");
  });

  it("lands on the hosted page with the switch off, as before", async () => {
    seed("https://shop.fernhill.test/launch");
    expect((await get()).headers.get("location")).toBe("/waitlist/spring?verified=1&rt=REF&t=ten_A");
  });

  it("lands on the page for a link opened again", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    seed("https://shop.fernhill.test/launch");
    verifySignupByToken.mockResolvedValueOnce({ status: "already_verified", referralToken: "REF", referredBySignupToken: null });
    expect((await get()).headers.get("location")).toBe("https://shop.fernhill.test/launch?yg_verified=1&yg_rt=REF");
    expect(afterVerify).not.toHaveBeenCalled();
  });
});

describe("a test's confirm link", () => {
  function seedTest(pageUrl: string) {
    const fake = seed(null);
    fake.seed("test_signups", "sig_test", {
      tenantId: "ten_A",
      campaignId: "spring",
      email: "owner@example.com",
      status: "unverified",
      verificationToken: "test.abc",
      referralToken: "TREF",
      pageUrl,
      confirmEmailed: true,
      createdAt: new Date().toISOString(),
    });
    return fake;
  }

  it("confirms only the test, and for a page on a person's own computer opens a page with a link back, never a redirect", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "true");
    const fake = seedTest("http://localhost:5500/launch");
    const res = await get("test.abc");
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'");
    const html = await res.text();
    expect(html).toContain("Test confirmed");
    expect(html).toContain('href="http://localhost:5500/launch?yg_verified=1&amp;yg_rt=TREF&amp;yg_test=1"');
    expect(verifySignupByToken).not.toHaveBeenCalled();
    expect(afterVerify).not.toHaveBeenCalled();
    expect((fake.raw("test_signups", "sig_test") as { status: string }).status).toBe("verified_active");
  });

  it("lands a test from a page on a verified domain back on it", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "true");
    seedTest("https://shop.fernhill.test/launch");
    const res = await get("test.abc");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://shop.fernhill.test/launch?yg_verified=1&yg_rt=TREF&yg_test=1");
  });

  it("is invalid with test sign-ups off, and never lands on a page that isn't local or verified", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    seedTest("http://localhost:5500/launch");
    verifySignupByToken.mockResolvedValueOnce({ status: "invalid" } as never);
    expect((await get("test.abc")).headers.get("location")).toBe("/waitlist/spring?verify=invalid&t=ten_A");
    vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "true");
    seedTest("https://elsewhere.test/launch");
    expect((await get("test.abc")).headers.get("location")).toBe("/waitlist/spring?verify=invalid&t=ten_A");
  });

  it("lands a test from an idea page's preview back on the preview, with the publish switch on", async () => {
    for (const n of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"]) vi.stubEnv(n, "true");
    const fake = seedTest("https://yougrow.test/waitlist/spring/preview?t=ten_A");
    const res = await GET(
      new Request("https://yougrow.test/api/waitlist/spring/verify?token=test.abc&t=ten_A", { headers: { host: "yougrow.test" } }),
      { params: Promise.resolve({ campaignId: "spring" }) },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/waitlist/spring/preview?verified=1&t=ten_A");
    expect(verifySignupByToken).not.toHaveBeenCalled();
    expect((fake.raw("test_signups", "sig_test") as { status: string }).status).toBe("verified_active");
  });
});
