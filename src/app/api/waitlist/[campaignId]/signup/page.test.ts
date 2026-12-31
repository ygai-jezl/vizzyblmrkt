import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Sign-ups from a part on a brand's own page (SITES_PAGE_KEYS_ENABLED): the page key's brand and
 * launch, the page's CORS headers, links back to the page, and test sign-ups that touch nothing.
 * The origin check itself is tested in src/lib/sites/cors.test.ts; here it is stubbed.
 */

const CAMPAIGN = {
  id: "spring",
  tenantId: "ten_A",
  waitlistName: "Spring list",
  requiredContactDetail: "EMAIL",
  usesFirstnameLastname: false,
  usesSignupVerification: true,
  questions: [],
  archivedAt: null,
  configurationStyleJson: {},
  hideCounts: false,
};
const TENANT = { id: "ten_A", tenantName: "Fernhill Plants", region: "us", allowedOrigins: ["https://shop.fernhill.test"] };
const PAGE_CTX = { tenantId: "ten_A", region: "us", source: "api_key" };

const m = vi.hoisted(() => ({
  check: null as unknown,
  limited: false,
  campaign: null as Record<string, unknown> | null,
  sendEmail: vi.fn(),
  createSignup: vi.fn(),
  createTestSignup: vi.fn(),
  markTestEmailed: vi.fn(async () => undefined),
  dropTestSignup: vi.fn(async () => undefined),
  verifyRecaptcha: vi.fn(async () => ({ ok: true, skipped: true })),
  resolveTenantForRequest: vi.fn(),
  creditReferral: vi.fn(),
  syncSignupToAudience: vi.fn(),
  enrol: vi.fn(),
  recordSignupContact: vi.fn(),
  consentOnSignup: vi.fn(async () => undefined),
  isTeamAddress: vi.fn(async () => true),
  isTakenDown: vi.fn(async () => false),
}));
vi.mock("@/lib/sites/reporting/takedowns", () => ({ isTakenDown: m.isTakenDown }));
vi.mock("@/lib/sites/cors", async (orig) => {
  const actual = await orig<typeof import("@/lib/sites/cors")>();
  return { ...actual, checkPageRequest: vi.fn(async () => m.check) };
});
vi.mock("@/lib/sites/limits", () => ({ isPageLimited: vi.fn(async () => m.limited) }));
vi.mock("@/lib/sites/testSignups", async (orig) => {
  const actual = await orig<typeof import("@/lib/sites/testSignups")>();
  return { ...actual, createTestSignup: m.createTestSignup, markTestEmailed: m.markTestEmailed, dropTestSignup: m.dropTestSignup };
});
vi.mock("@/lib/team/address", () => ({ isTeamAddress: m.isTeamAddress }));
vi.mock("@/lib/tenant", async (orig) => {
  const actual = await orig<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    resolveTenantForRequest: m.resolveTenantForRequest,
    forTenant: () => ({
      campaigns: { getById: async () => m.campaign ?? CAMPAIGN },
      signups: { delete: vi.fn(), update: vi.fn(), count: async () => 41 },
    }),
    creditReferral: m.creditReferral,
    getTenantById: vi.fn(async () => TENANT),
    readSetting: vi.fn(async () => null),
  };
});
vi.mock("@/lib/email", () => ({ sendEmail: m.sendEmail }));
vi.mock("@/lib/waitlist/signupService", () => ({ createSignup: m.createSignup }));
vi.mock("@/lib/waitlist/postSignup", () => ({ buildSharePayload: vi.fn(async () => ({ rank: 4 })) }));
vi.mock("@/lib/security/recaptcha", () => ({ verifyRecaptcha: m.verifyRecaptcha }));
vi.mock("@/lib/mailchimp", () => ({ syncSignupToAudience: m.syncSignupToAudience }));
vi.mock("@/lib/journey/router", () => ({ enrolSignupInWaitlistJourney: m.enrol }));
vi.mock("@/lib/crm/contactService", () => ({ recordSignupContact: m.recordSignupContact }));
vi.mock("@/lib/consent/record", () => ({ consentOnSignup: m.consentOnSignup, consentOnOffersTick: vi.fn() }));
vi.mock("@/lib/email/consentCheck", async (orig) => {
  const actual = await orig<typeof import("@/lib/email/consentCheck")>();
  return { ...actual, personStopped: async () => false };
});

const { OPTIONS, POST } = await import("./route");

const KEY = "ygp_AAAAAAAAAAAAAAAAAAAAAAAA";
const ORIGIN = "https://shop.fernhill.test";
const params = { params: Promise.resolve({ campaignId: "spring" }) };

const pageRequest = (method: string, body?: Record<string, unknown>, origin = ORIGIN) =>
  new Request(`https://app.yougrow.test/api/waitlist/spring/signup?key=${KEY}`, {
    method,
    headers: { "content-type": "application/json", origin, "x-forwarded-host": "app.yougrow.test", "x-forwarded-proto": "https" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const okCheck = (over: Record<string, unknown> = {}) => ({
  ok: true,
  ctx: PAGE_CTX,
  key: { keyId: KEY, campaignId: "spring" },
  origin: ORIGIN,
  test: false,
  allowedOrigins: [ORIGIN, "https://fernhill.test"],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
  vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
  m.check = okCheck();
  m.limited = false;
  m.campaign = null;
  m.createSignup.mockResolvedValue({
    alreadyJoined: false,
    signup: { id: "sig_1", email: "maya@example.com", firstName: null, status: "unverified", verificationToken: "tok123", referralToken: "REF" },
    totalSignups: 42,
  });
  m.sendEmail.mockResolvedValue({ sent: true });
  m.isTeamAddress.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe("the preflight", () => {
  it("echoes the page's origin for a request with a page key", async () => {
    const res = await OPTIONS(pageRequest("OPTIONS"));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
  });

  it("answers as before without a page key, or with the switch off", async () => {
    const plain = await OPTIONS(new Request("https://app.yougrow.test/api/waitlist/spring/signup", { method: "OPTIONS", headers: { origin: ORIGIN } }));
    expect(plain.headers.get("access-control-allow-origin")).toBeNull();
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "");
    expect((await OPTIONS(pageRequest("OPTIONS"))).headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("a real sign-up from a page", () => {
  it("takes the brand from the page key, keeps the page, and links back to it", async () => {
    const res = await POST(pageRequest("POST", { email: "maya@example.com", pageUrl: `${ORIGIN}/launch?utm_source=x` }), params);
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(m.resolveTenantForRequest).not.toHaveBeenCalled();
    const [ctx, , input, opts] = m.createSignup.mock.calls[0]!;
    expect(ctx).toEqual(PAGE_CTX);
    expect(input).toEqual({ email: "maya@example.com" });
    expect(opts).toMatchObject({
      hostedPageBaseUrl: "https://app.yougrow.test",
      tenantId: "ten_A",
      referralPageUrl: `${ORIGIN}/launch`,
      extra: { pageUrl: `${ORIGIN}/launch` },
    });
    // reCAPTCHA must come from one of the brand's own domains.
    expect(m.verifyRecaptcha).toHaveBeenCalledWith(undefined, "signup", { allowedHosts: ["shop.fernhill.test", "fernhill.test"] });
    // The confirm link is on YouGrow, naming the brand.
    const email = m.sendEmail.mock.calls[0]![0] as { text: string };
    expect(email.text).toContain("https://app.yougrow.test/api/waitlist/spring/verify?token=tok123&t=ten_A");
  });

  it("keeps the site they came to the page from, never the page before it", async () => {
    await POST(pageRequest("POST", { email: "maya@example.com", pageUrl: `${ORIGIN}/launch`, referrerUrl: `${ORIGIN}/account/maya@example.com?token=1` }), params);
    expect(m.createSignup.mock.calls[0]![2]).toEqual({ email: "maya@example.com", referrerUrl: `${ORIGIN}/` });
  });

  it("keeps no page address that isn't on the page's own origin", async () => {
    await POST(pageRequest("POST", { email: "maya@example.com", pageUrl: "https://elsewhere.test/launch" }), params);
    const opts = m.createSignup.mock.calls[0]![3] as Record<string, unknown>;
    expect(opts.referralPageUrl).toBeUndefined();
    expect(opts.extra).toBeUndefined();
  });

  it("passes on the origin check's refusal, with a message the page can read, and writes nothing", async () => {
    m.check = { ok: false, error: "origin_not_verified" };
    const res = await POST(pageRequest("POST", { email: "maya@example.com" }, "https://evil.test"), params);
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://evil.test");
    expect(await res.json()).toMatchObject({ error: "origin_not_verified" });
    expect(m.createSignup).not.toHaveBeenCalled();
  });

  it("refuses past its limits", async () => {
    m.limited = true;
    const res = await POST(pageRequest("POST", { email: "maya@example.com" }), params);
    expect(res.status).toBe(429);
    expect(m.createSignup).not.toHaveBeenCalled();
  });

  it("never signs up to a link only list", async () => {
    m.campaign = { ...CAMPAIGN, linkOnly: true };
    const res = await POST(pageRequest("POST", { email: "maya@example.com" }), params);
    expect(res.status).toBe(404);
    expect(m.createSignup).not.toHaveBeenCalled();
  });

  it("takes today's path, page fields refused, with the switch off", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "");
    m.resolveTenantForRequest.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "host" });
    const res = await POST(pageRequest("POST", { email: "maya@example.com", pageUrl: `${ORIGIN}/launch` }), params);
    expect(m.resolveTenantForRequest).toHaveBeenCalled();
    expect(res.status).toBe(400);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("a test sign-up from a page", () => {
  const test = (over: Record<string, unknown> = {}) => ({
    alreadyJoined: false,
    sendConfirm: false,
    test: { id: "sig_t", email: "visitor@example.com", firstName: null, status: "verified_active", verificationToken: null, referralToken: "TREF", referralLink: "http://localhost:5500/?ref=TREF", ...over },
  });

  it("goes to its own store and nothing else happens", async () => {
    m.check = okCheck({ origin: "http://localhost:5500", test: true });
    m.createTestSignup.mockResolvedValue(test());
    const res = await POST(pageRequest("POST", { email: "visitor@example.com", pageUrl: "http://localhost:5500/" }, "http://localhost:5500"), params);
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5500");
    expect(await res.json()).toMatchObject({ test: true, status: "verified_active", needsVerification: false, rank: null, referralToken: "TREF", totalSignups: null });
    expect(m.createTestSignup.mock.calls[0]![3]).toMatchObject({ pageUrl: "http://localhost:5500/" });
    for (const fn of [m.createSignup, m.creditReferral, m.syncSignupToAudience, m.enrol, m.recordSignupContact, m.consentOnSignup, m.sendEmail, m.verifyRecaptcha]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("emails a team member's own address with a test token and no name, answering as for anyone", async () => {
    m.check = okCheck({ origin: "http://localhost:5500", test: true });
    m.createTestSignup.mockResolvedValueOnce({ ...test({ verificationToken: "test.xyz", email: "owner@example.com", firstName: "Mallory" }), sendConfirm: true });
    const res = await POST(pageRequest("POST", { email: "owner@example.com", firstName: "Mallory" }, "http://localhost:5500"), params);
    expect(res.status).toBe(201);
    const email = m.sendEmail.mock.calls[0]![0] as { to: string; text: string; html: string };
    expect(email.to).toBe("owner@example.com");
    expect(email.text).toContain("/api/waitlist/spring/verify?token=test.xyz&t=ten_A");
    expect(email.text).not.toContain("Mallory");
    expect(email.html).not.toContain("Mallory");
    expect(m.markTestEmailed).toHaveBeenCalledWith(PAGE_CTX, "sig_t");
    // The same answer a stranger's test gets: it never says who is on the team.
    expect(await res.json()).toMatchObject({ test: true, status: "verified_active", needsVerification: false, totalSignups: null });
  });

  it("refuses answers longer than any form needs", async () => {
    m.check = okCheck({ origin: "http://localhost:5500", test: true });
    const res = await POST(pageRequest("POST", { email: "visitor@example.com", answers: [{ question_value: "Why?", answer_value: "a".repeat(2001) }] }, "http://localhost:5500"), params);
    expect(res.status).toBe(400);
    expect(m.createTestSignup).not.toHaveBeenCalled();
  });

  it("checks reCAPTCHA for a test on a real domain", async () => {
    m.check = okCheck({ test: true });
    m.createTestSignup.mockResolvedValue(test());
    await POST(pageRequest("POST", { email: "visitor@example.com", test: true }), params);
    expect(m.verifyRecaptcha).toHaveBeenCalledWith(undefined, "signup", { allowedHosts: ["shop.fernhill.test", "fernhill.test"] });
    expect(m.createSignup).not.toHaveBeenCalled();
  });
});

describe("a page taken down after a report", () => {
  it("never stops a part on the brand's own page, which has a page key", async () => {
    for (const n of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"]) vi.stubEnv(n, "true");
    m.isTakenDown.mockResolvedValue(true);
    const res = await POST(pageRequest("POST", { email: "maya@example.com", pageUrl: `${ORIGIN}/launch` }), params);
    expect(res.status).toBe(201);
    expect(m.createSignup).toHaveBeenCalled();
    expect(m.isTakenDown).not.toHaveBeenCalled();
  });

  it("stops one we host at the brand's own address, which someone may still have open", async () => {
    vi.stubEnv("SITES_PAGES_HOST", new URL(ORIGIN).hostname.split(".").slice(1).join("."));
    m.isTakenDown.mockResolvedValue(true);
    const res = await POST(pageRequest("POST", { email: "maya@example.com", pageUrl: `${ORIGIN}/launch` }), params);
    expect([res.status, (await res.json()).error]).toEqual([410, "page_taken_down"]);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(m.createSignup).not.toHaveBeenCalled();
  });
});

