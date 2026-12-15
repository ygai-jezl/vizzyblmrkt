import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Sign-ups from the team only preview of an idea's page (SITES_PUBLISH_ENABLED): signed in, from
 * this same address, for the person's own brand. A test sign-up, never counted, and the confirm
 * email goes only to the person's own address.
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
const TENANT = { id: "ten_A", tenantName: "Fernhill Plants", region: "us" };
const ADMIN = { tenantId: "ten_A", region: "us", source: "session", role: "admin", uid: "u1", email: "owner@example.com" };

const m = vi.hoisted(() => ({
  admin: null as unknown,
  campaign: null as Record<string, unknown> | null | undefined,
  sendEmail: vi.fn(),
  createSignup: vi.fn(),
  createTestSignup: vi.fn(),
  markTestEmailed: vi.fn(async () => undefined),
  dropTestSignup: vi.fn(async () => undefined),
  verifyRecaptcha: vi.fn(async () => ({ ok: true, skipped: true })),
  resolveTenantForRequest: vi.fn(),
  isTeamAddress: vi.fn(async () => true),
  forTenantCtx: [] as unknown[],
  takenDown: false,
}));
vi.mock("@/lib/sites/reporting/takedowns", () => ({ isTakenDown: vi.fn(async () => m.takenDown) }));
vi.mock("@/lib/auth/session", () => ({ getAdminContext: vi.fn(async () => m.admin) }));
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
    forTenant: (ctx: unknown) => {
      m.forTenantCtx.push(ctx);
      return {
        campaigns: { getById: async () => (m.campaign === undefined ? CAMPAIGN : m.campaign) },
        signups: { delete: vi.fn(), update: vi.fn(), count: async () => 41 },
      };
    },
    creditReferral: vi.fn(),
    getTenantById: vi.fn(async () => TENANT),
    readSetting: vi.fn(async () => null),
  };
});
vi.mock("@/lib/email", () => ({ sendEmail: m.sendEmail }));
vi.mock("@/lib/waitlist/signupService", () => ({ createSignup: m.createSignup }));
vi.mock("@/lib/waitlist/postSignup", () => ({ buildSharePayload: vi.fn(async () => ({ rank: 4 })) }));
vi.mock("@/lib/security/recaptcha", () => ({ verifyRecaptcha: m.verifyRecaptcha }));
vi.mock("@/lib/mailchimp", () => ({ syncSignupToAudience: vi.fn() }));
vi.mock("@/lib/journey/router", () => ({ enrolSignupInWaitlistJourney: vi.fn() }));
vi.mock("@/lib/crm/contactService", () => ({ recordSignupContact: vi.fn() }));
vi.mock("@/lib/consent/record", () => ({ consentOnSignup: vi.fn(), consentOnOffersTick: vi.fn() }));
vi.mock("@/lib/email/consentCheck", async (orig) => {
  const actual = await orig<typeof import("@/lib/email/consentCheck")>();
  return { ...actual, personStopped: async () => false };
});

const { POST } = await import("./route");

const APP = "https://app.yougrow.test";
const params = { params: Promise.resolve({ campaignId: "spring" }) };
const previewRequest = (body: Record<string, unknown>, origin = APP, query = "?preview=1&t=ten_B") =>
  new Request(`${APP}/api/waitlist/spring/signup${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, host: "app.yougrow.test", "x-forwarded-host": "app.yougrow.test", "x-forwarded-proto": "https" },
    body: JSON.stringify(body),
  });
const test = (over: Record<string, unknown> = {}) => ({
  alreadyJoined: false,
  sendConfirm: false,
  test: { id: "sig_t", email: "someone@example.com", firstName: null, status: "verified_active", verificationToken: null, referralToken: "TREF", ...over },
});

const ON = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"];

beforeEach(() => {
  vi.clearAllMocks();
  for (const n of ON) vi.stubEnv(n, "true");
  vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
  m.admin = ADMIN;
  m.campaign = undefined;
  m.forTenantCtx = [];
  m.takenDown = false;
  m.createTestSignup.mockResolvedValue(test());
  m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: { id: "sig_1", email: "x@example.com", status: "unverified", verificationToken: "tok", referralToken: "R" }, totalSignups: 1 });
  m.sendEmail.mockResolvedValue({ sent: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("a sign-up from the preview", () => {
  it("is a test sign-up in the signed in person's brand, never counted, and comes back to the preview", async () => {
    const res = await POST(previewRequest({ email: "someone@example.com" }), params);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ test: true, totalSignups: null });
    expect(m.createSignup).not.toHaveBeenCalled();
    // The brand is the session's, never the ?t= in the address.
    expect(m.resolveTenantForRequest).not.toHaveBeenCalled();
    expect(m.forTenantCtx[0]).toBe(ADMIN);
    expect(m.createTestSignup.mock.calls[0]![3]).toMatchObject({ pageUrl: `${APP}/waitlist/spring/preview?t=ten_A` });
  });

  it("mails the confirm only to the person's own address, never another team address", async () => {
    await POST(previewRequest({ email: "someone@example.com" }), params);
    const isTeam = (m.createTestSignup.mock.calls[0]![3] as { isTeam: (e: string) => Promise<boolean> }).isTeam;
    expect(await isTeam("Owner@Example.com")).toBe(true);
    expect(await isTeam("teammate@example.com")).toBe(false);
    expect(m.isTeamAddress).not.toHaveBeenCalled();

    m.createTestSignup.mockResolvedValueOnce({ ...test({ email: "owner@example.com", verificationToken: "test.xyz" }), sendConfirm: true });
    await POST(previewRequest({ email: "owner@example.com" }), params);
    const email = m.sendEmail.mock.calls[0]![0] as { to: string; text: string };
    expect(email.to).toBe("owner@example.com");
    expect(email.text).toContain("/api/waitlist/spring/verify?token=test.xyz&t=ten_A");
  });

  it("is refused signed out, and from another address", async () => {
    m.admin = null;
    expect((await POST(previewRequest({ email: "someone@example.com" }), params)).status).toBe(401);
    m.admin = ADMIN;
    expect((await POST(previewRequest({ email: "someone@example.com" }, "https://evil.test"), params)).status).toBe(403);
    expect(m.createTestSignup).not.toHaveBeenCalled();
  });

  it("is not found for another brand's idea, and refused for a link only list", async () => {
    m.campaign = null;
    expect((await POST(previewRequest({ email: "someone@example.com" }), params)).status).toBe(404);
    m.campaign = { ...CAMPAIGN, linkOnly: true };
    expect((await POST(previewRequest({ email: "someone@example.com" }), params)).status).toBe(404);
    expect(m.createTestSignup).not.toHaveBeenCalled();
  });

  it("is not found with the switch off, so a preview left open never makes a real sign-up", async () => {
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    m.resolveTenantForRequest.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "tenant_param" });
    const res = await POST(previewRequest({ email: "someone@example.com" }), params);
    expect(res.status).toBe(404);
    expect(m.createTestSignup).not.toHaveBeenCalled();
    expect(m.createSignup).not.toHaveBeenCalled();
    expect(m.sendEmail).not.toHaveBeenCalled();
  });
});

describe("a page taken down after a report", () => {
  it("answers 410 to a sign-up from its address, the preview's included, and keeps nothing", async () => {
    m.takenDown = true;
    m.resolveTenantForRequest.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "tenant_param" });
    const plain = await POST(previewRequest({ email: "someone@example.com" }, APP, "?t=ten_A"), params);
    expect(plain.status).toBe(410);
    expect(await plain.json()).toEqual({ error: "page_taken_down" });
    expect((await POST(previewRequest({ email: "someone@example.com" }), params)).status).toBe(410);
    expect(m.createSignup).not.toHaveBeenCalled();
    expect(m.createTestSignup).not.toHaveBeenCalled();
  });
});

