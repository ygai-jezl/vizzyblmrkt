import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveEmailStyle } from "@/lib/email/resolveEmailStyle";

/**
 * The double opt-in confirmation email as the signup route sends it for a tenant with no Email
 * style saved, pinned whole: the plain email. With an Email style saved, it wears the style's
 * colour header, button colour and card, with the same subject, text and sender. Everything but
 * the route's own logic, the sender and the template is stubbed.
 */

const CAMPAIGN = {
  id: "camp_1",
  tenantId: "ten_A",
  waitlistName: "Join the Example Beta",
  productName: "Example Beta",
  requiredContactDetail: "EMAIL",
  usesFirstnameLastname: false,
  questions: [],
  archivedAt: null,
  strategy: { supportedLocales: ["en", "ar"] },
};
const TENANT = {
  id: "ten_A",
  tenantName: "Example Co",
  region: "us",
  emailSenderConfig: {
    senderName: "Ada at Example",
    fromLocalPart: "ada",
    fromDomain: "example.com",
    replyTo: "ada@example.com",
    domains: [{ domain: "example.com", status: "verified" }],
  },
  emailStyle: {
    logo: null,
    companyName: "Example Co",
    headerColor: "#0b1f3a",
    accentColor: "#ff6b35",
  },
};
// The same tenant with no Email style saved: the plain email.
const PLAIN_TENANT = { ...TENANT, emailStyle: undefined };

const m = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  createSignup: vi.fn(),
  deleteSignup: vi.fn(async () => undefined),
  resolveTenantForRequest: vi.fn(),
  tenant: null as unknown,
  styledThrows: false,
  campaign: null as Record<string, unknown> | null,
  consentOnSignup: vi.fn(async () => undefined),
  consentOnOffersTick: vi.fn(async () => undefined),
  updateSignup: vi.fn(async () => undefined),
  /** The address's own block, as the consent check reads it (F2). */
  block: null as "spam" | "hard_bounce" | null,
  /** Their own unsubscribe from everything stands (F2). */
  stopped: false,
  readConsentInputs: vi.fn(),
  creditReferral: vi.fn(),
  /** What people agree to, as the settings log holds it (F3). */
  wording: null as unknown,
}));
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    resolveTenantForRequest: m.resolveTenantForRequest,
    forTenant: () => ({ campaigns: { getById: async () => m.campaign ?? CAMPAIGN }, signups: { delete: m.deleteSignup, update: m.updateSignup } }),
    creditReferral: m.creditReferral,
    getTenantById: vi.fn(async () => m.tenant),
    readSetting: vi.fn(async () => m.wording),
  };
});
vi.mock("@/lib/email", () => ({ sendEmail: m.sendEmail }));
// Lets a test make the styled render throw; everything else is the real template.
vi.mock("@/lib/email/templates", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/templates")>();
  return {
    ...actual,
    verificationEmail: (opts: Parameters<typeof actual.verificationEmail>[0]) => {
      if (opts.style && m.styledThrows) throw new Error("styled render failed");
      return actual.verificationEmail(opts);
    },
  };
});
vi.mock("@/lib/waitlist/signupService", () => ({ createSignup: m.createSignup }));
vi.mock("@/lib/waitlist/postSignup", () => ({ buildSharePayload: vi.fn(async () => ({})) }));
vi.mock("@/lib/security/recaptcha", () => ({ verifyRecaptcha: vi.fn(async () => ({ ok: true, skipped: true })) }));
vi.mock("@/lib/mailchimp", () => ({ syncSignupToAudience: vi.fn() }));
vi.mock("@/lib/journey/router", () => ({ enrolSignupInWaitlistJourney: vi.fn() }));
vi.mock("@/lib/crm/contactService", () => ({ recordSignupContact: vi.fn() }));
vi.mock("@/lib/consent/record", () => ({ consentOnSignup: m.consentOnSignup, consentOnOffersTick: m.consentOnOffersTick }));
// The consent check's read (F2): the record says nothing, and the address's block is the test's.
vi.mock("@/lib/email/consentCheck", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/consentCheck")>();
  return { ...actual, readConsentInputs: m.readConsentInputs, personStopped: async () => m.stopped || m.block !== null };
});

const { POST } = await import("./route");

const signup = (over: Record<string, unknown> = {}) => ({
  id: "sig_1",
  email: "maya@example.com",
  firstName: "Maya",
  status: "unverified",
  verificationToken: "tok abc/123",
  referralToken: "ref_1",
  ...over,
});

const post = (body: Record<string, unknown>) =>
  POST(
    new Request("https://waitlist.example.com/api/waitlist/camp_1/signup?t=ten_A", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-host": "waitlist.example.com",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ campaignId: "camp_1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.tenant = TENANT;
  m.styledThrows = false;
  m.campaign = null;
  vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
  m.resolveTenantForRequest.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "tenant_param" });
  m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: signup(), totalSignups: 12 });
  m.sendEmail.mockResolvedValue({ sent: true, provider: "mandrill", id: "m_1" });
  m.block = null;
  m.stopped = false;
  m.wording = null;
  m.readConsentInputs.mockImplementation(async (_ctx: unknown, people: unknown[]) =>
    people.map(() => ({ entries: [], stops: [], addressBlock: m.block, awaitingIdeas: new Set<string>() })),
  );
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/waitlist/[campaignId]/signup: the confirmation email, with no Email style saved", () => {
  beforeEach(() => {
    m.tenant = PLAIN_TENANT;
  });

  it("sends exactly this, from the tenant's verified sender, and answers 201", async () => {
    const res = await post({ email: "maya@example.com", firstName: "Maya" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      alreadyJoined: false,
      status: "unverified",
      needsVerification: true,
      referralToken: "ref_1",
      totalSignups: 12,
    });
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.sendEmail.mock.calls[0]![0]).toMatchInlineSnapshot(`
      {
        "fromEmail": "ada@example.com",
        "fromName": "Ada at Example",
        "html": "<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111">
        <p>Hi Maya,</p>
        <p>Confirm your email to lock in your place on the <strong>Example Beta</strong> waitlist.</p>
        <p style="margin:28px 0">
          <a href="https://waitlist.example.com/api/waitlist/camp_1/verify?token=tok%20abc%2F123&t=ten_A" style="background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">Confirm my spot</a>
        </p>
        <p style="color:#666;font-size:13px">Or paste this link into your browser:<br>https://waitlist.example.com/api/waitlist/camp_1/verify?token=tok%20abc%2F123&t=ten_A</p>
        <p style="color:#999;font-size:12px;margin-top:28px">If you didn't sign up, you can ignore this email.</p>
      </body></html>",
        "replyTo": "ada@example.com",
        "subject": "Confirm your spot on the Example Beta waitlist",
        "text": "Hi Maya,

      Confirm your email to lock in your place on the Example Beta waitlist:
      https://waitlist.example.com/api/waitlist/camp_1/verify?token=tok%20abc%2F123&t=ten_A

      If you didn't sign up, you can ignore this email.",
        "to": "maya@example.com",
      }
    `);
    expect(m.deleteSignup).not.toHaveBeenCalled();
  });

  it("says it came through this copy for a brand made with a sign-up link, until its domain is verified", async () => {
    vi.stubEnv("EMAIL_FROM", "YouGrow <hello@copy.example>");
    const made = { ...PLAIN_TENANT, signupLink: { id: `sul_${"a".repeat(20)}` } };
    m.tenant = { ...made, emailSenderConfig: { ...TENANT.emailSenderConfig, domains: [{ domain: "example.com", status: "pending" }] } };
    await post({ email: "maya@example.com", firstName: "Maya" });
    expect(m.sendEmail.mock.calls[0]![0]).toMatchObject({ fromEmail: undefined, fromName: "Ada at Example via YouGrow" });
    m.tenant = made;
    await post({ email: "maya@example.com", firstName: "Maya" });
    expect(m.sendEmail.mock.calls[1]![0]).toMatchObject({ fromEmail: "ada@example.com", fromName: "Ada at Example" });
  });

  it("in the visitor's language, with no name", async () => {
    m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: signup({ firstName: null }), totalSignups: 12 });
    await post({ email: "maya@example.com", locale: "ar" });
    expect(m.sendEmail.mock.calls[0]![0]).toMatchInlineSnapshot(`
      {
        "fromEmail": "ada@example.com",
        "fromName": "Ada at Example",
        "html": "<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111">
        <p>مرحباً،</p>
        <p>أكّد بريدك الإلكتروني لضمان مكانك في قائمة انتظار <strong>Example Beta</strong>.</p>
        <p style="margin:28px 0">
          <a href="https://waitlist.example.com/api/waitlist/camp_1/verify?token=tok%20abc%2F123&t=ten_A" style="background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">تأكيد مكاني</a>
        </p>
        <p style="color:#666;font-size:13px">أو الصق هذا الرابط في متصفحك:<br>https://waitlist.example.com/api/waitlist/camp_1/verify?token=tok%20abc%2F123&t=ten_A</p>
        <p style="color:#999;font-size:12px;margin-top:28px">إذا لم تقم بالتسجيل، يمكنك تجاهل هذا البريد الإلكتروني.</p>
      </body></html>",
        "replyTo": "ada@example.com",
        "subject": "أكّد مكانك في قائمة انتظار Example Beta",
        "text": "مرحباً،

      أكّد بريدك الإلكتروني لضمان مكانك في قائمة انتظار Example Beta:
      https://waitlist.example.com/api/waitlist/camp_1/verify?token=tok%20abc%2F123&t=ten_A

      إذا لم تقم بالتسجيل، يمكنك تجاهل هذا البريد الإلكتروني.",
        "to": "maya@example.com",
      }
    `);
  });

  it("a send that fails deletes the new signup and answers 503", async () => {
    m.sendEmail.mockResolvedValue({ sent: false, provider: "mandrill", reason: "http_400" });
    const res = await post({ email: "maya@example.com", firstName: "Maya" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "verification_unavailable" });
    expect(m.deleteSignup).toHaveBeenCalledWith("sig_1");
  });

  it("a send that throws does the same", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.sendEmail.mockRejectedValue(new Error("boom"));
    const res = await post({ email: "maya@example.com", firstName: "Maya" });
    expect(res.status).toBe(503);
    expect(m.deleteSignup).toHaveBeenCalledWith("sig_1");
    warn.mockRestore();
  });

  it("sends nothing to someone already on the list, or already verified", async () => {
    m.createSignup.mockResolvedValue({ alreadyJoined: true, signup: signup(), totalSignups: 12 });
    expect((await post({ email: "maya@example.com" })).status).toBe(200);
    m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: signup({ status: "verified_active", verificationToken: null }), totalSignups: 12 });
    expect((await post({ email: "maya@example.com" })).status).toBe(201);
    expect(m.sendEmail).not.toHaveBeenCalled();
  });
});

describe("POST /api/waitlist/[campaignId]/signup: where somebody came from", () => {
  const keptOf = async (referrerUrl: string) => {
    m.createSignup.mockClear();
    expect((await post({ email: "maya@example.com", referrerUrl })).status).toBe(201);
    return (m.createSignup.mock.calls[0]![2] as { referrerUrl?: string }).referrerUrl;
  };

  it("keeps a page's path only on one of the brand's verified domains, and never its query", async () => {
    m.tenant = { ...TENANT, allowedOrigins: ["https://fernlane.example", "https://waitlist.example.com"] };
    expect(await keptOf("https://fernlane.example/suppers/may?email=sam@example.com#top")).toBe("https://fernlane.example/suppers/may");
    // Somebody's details in the path of a site nobody verified, and of another address of the same site.
    expect(await keptOf("https://elsewhere.example/members/sam@example.com/invite?token=1")).toBe("https://elsewhere.example/");
    expect(await keptOf("https://www.fernlane.example/members/sam")).toBe("https://www.fernlane.example/");
    // YouGrow's own page is no page of the brand's.
    expect(await keptOf("https://waitlist.example.com/waitlist/camp_1/fr?ref=K7M2P9QXA")).toBe("https://waitlist.example.com/");
    expect(await keptOf("https://www.google.com/")).toBe("https://www.google.com/");
    expect(await keptOf("android-app://com.google.android.gm/")).toBe("android-app://com.google.android.gm/");
    expect(await keptOf("somewhere")).toBeUndefined();
  });

  it("keeps the site alone when the brand can't be read", async () => {
    m.tenant = null;
    expect(await keptOf("https://fernlane.example/suppers/may")).toBe("https://fernlane.example/");
  });
});

describe("POST /api/waitlist/[campaignId]/signup: the friend somebody came by", () => {
  it("credits the friend the sign-up kept, and nobody for a code it didn't", async () => {
    const joined = (over: Record<string, unknown>) => m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: signup({ status: "verified_active", verificationToken: null, ...over }), totalSignups: 12 });
    joined({ referredBySignupToken: "K7M2P9QXA" });
    await post({ email: "maya@example.com", referredBySignupToken: "K7M2P9QXA" });
    expect(m.creditReferral).toHaveBeenCalledTimes(1);
    expect(m.creditReferral.mock.calls[0]!.slice(1, 4)).toEqual(["camp_1", "K7M2P9QXA", "ref_1"]);
    m.creditReferral.mockClear();
    joined({ referredBySignupToken: null });
    await post({ email: "maya@example.com", referredBySignupToken: "producthunt" });
    expect(m.creditReferral).not.toHaveBeenCalled();
  });
});

describe("POST /api/waitlist/[campaignId]/signup: the consent record", () => {
  it("records a grant for a new sign-up on an idea that needs no confirming, and none for one that confirms later or is back", async () => {
    m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: signup({ status: "verified_active", verificationToken: null }), totalSignups: 12 });
    await post({ email: "maya@example.com" });
    expect(m.consentOnSignup).toHaveBeenCalledTimes(1);
    expect(m.consentOnSignup).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_A" }), expect.objectContaining({ id: "sig_1" }), "sign_up_form");
    m.consentOnSignup.mockClear();
    m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: signup(), totalSignups: 12 });
    await post({ email: "maya@example.com" });
    m.createSignup.mockResolvedValue({ alreadyJoined: true, signup: signup({ status: "verified_active" }), totalSignups: 12 });
    await post({ email: "maya@example.com" });
    expect(m.consentOnSignup).not.toHaveBeenCalled();
  });
});

describe("POST /api/waitlist/[campaignId]/signup: what people agree to (CONSENT_WORDING_ENABLED, F3)", () => {
  const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
  const on = () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_WORDING_ENABLED", "true");
  };
  const extraOf = () => (m.createSignup.mock.calls[0] as unknown[])[3] as { extra?: Record<string, unknown> };

  it("off: a page rendered while it was on still signs up, and nothing new is kept", async () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    const res = await post({ email: "maya@example.com", consentVersion: "d1.signup", offersVersion: "d1.offers" });
    expect(res.status).toBe(201);
    expect(extraOf().extra).toBeUndefined();
    expect(m.consentOnOffersTick).not.toHaveBeenCalled();
    // Other unknown fields are still refused.
    expect((await post({ email: "maya@example.com", score: 99 })).status).toBe(400);
  });

  it("on: keeps the version of the words the form showed on the sign-up, and the box's only when ticked", async () => {
    on();
    m.wording = { value: { items: [{ key: "offers", label: "Offers tick box", text: null, version: null, on: true }] }, rev: 1, updatedAt: null };
    expect((await post({ email: "maya@example.com", consentVersion: "d1.signup", offersVersion: "d1.offers" })).status).toBe(201);
    expect(extraOf().extra).toEqual({ consentTextVersion: "d1.signup", consentOffersVersion: "d1.offers" });
    m.createSignup.mockClear();
    await post({ email: "maya@example.com", consentVersion: "d1.signup" });
    expect(extraOf().extra).toEqual({ consentTextVersion: "d1.signup", consentOffersVersion: null });
  });

  it("on: ignores a sent tick while the brand has the box off, so a made-up post agrees to nothing", async () => {
    on();
    for (const forged of ["d1.offers", "1"]) {
      m.createSignup.mockClear();
      await post({ email: "maya@example.com", consentVersion: "d1.signup", offersVersion: forged });
      expect(extraOf().extra).toEqual({ consentTextVersion: "d1.signup", consentOffersVersion: null });
    }
  });

  it("on: never refuses a sign-up for its version; keeps one as sent, and none when none or no version id was sent", async () => {
    on();
    for (const [sent, kept] of [["d1.offers", "d1.offers"], ["99", "99"], ["<b>bad</b>", null], ["x".repeat(80), null], [42, null], ["07700900123", null], [undefined, null]] as Array<[unknown, string | null]>) {
      m.createSignup.mockClear();
      expect((await post({ email: "maya@example.com", ...(sent === undefined ? {} : { consentVersion: sent }) })).status, String(sent)).toBe(201);
      expect(extraOf().extra, String(sent)).toEqual({ consentTextVersion: kept, consentOffersVersion: null });
    }
  });

  it("on: someone already on the list who ticks the box: recorded now when confirmed, kept for the confirm when not", async () => {
    on();
    m.wording = { value: { items: [{ key: "offers", label: "Offers tick box", text: null, version: null, on: true }] }, rev: 1, updatedAt: null };
    m.createSignup.mockResolvedValue({ alreadyJoined: true, signup: signup({ status: "verified_active" }), totalSignups: 12 });
    await post({ email: "maya@example.com", consentVersion: "d1.signup", offersVersion: "d1.offers" });
    expect(m.consentOnOffersTick).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_A" }), expect.objectContaining({ id: "sig_1" }), "d1.offers");
    expect(m.updateSignup).not.toHaveBeenCalled();
    m.consentOnOffersTick.mockClear();
    m.createSignup.mockResolvedValue({ alreadyJoined: true, signup: signup({ status: "unverified" }), totalSignups: 12 });
    await post({ email: "maya@example.com", consentVersion: "d1.signup", offersVersion: "d1.offers" });
    expect(m.consentOnOffersTick).not.toHaveBeenCalled();
    expect(m.updateSignup).toHaveBeenCalledWith("sig_1", { consentOffersVersion: "d1.offers" });
    // No tick: nothing.
    m.updateSignup.mockClear();
    await post({ email: "maya@example.com", consentVersion: "d1.signup" });
    expect(m.updateSignup).not.toHaveBeenCalled();
    expect(m.consentOnOffersTick).not.toHaveBeenCalled();
  });

  it("on: a link only list keeps its own line, and its form sends no version", async () => {
    on();
    m.campaign = { ...CAMPAIGN, linkOnly: true, usesSignupVerification: true };
    await post({ email: "maya@example.com" });
    expect(extraOf().extra).toBeUndefined();
  });
});

describe("POST /api/waitlist/[campaignId]/signup: the confirmation email, with an Email style saved", () => {
  const HEADER_IMAGE = { id: "hdr_1", filename: "3f2504e0-4f89-41d3-9a0c-0305e82c3301.jpg", width: 1200, height: 300 };
  const URL_HTML = "https://waitlist.example.com/api/waitlist/camp_1/verify?token=tok%20abc%2F123&amp;t=ten_A";
  let plain: Record<string, unknown>;

  beforeEach(async () => {
    vi.stubEnv("EMAIL_LINK_ORIGIN", "https://app.example.com");
    // The plain payload, from the pins above, to compare against.
    m.tenant = PLAIN_TENANT;
    await post({ email: "maya@example.com", firstName: "Maya" });
    plain = m.sendEmail.mock.calls[0]![0];
    m.sendEmail.mockClear();
    m.tenant = TENANT;
  });

  it("wears the colour header, never the saved banner, with the link escaped; subject, text and sender unchanged", async () => {
    m.tenant = { ...TENANT, emailStyle: { ...TENANT.emailStyle, headerImage: HEADER_IMAGE } };
    expect(resolveEmailStyle(m.tenant as never)).toHaveProperty("headerImage"); // the brand's other emails show it
    const res = await post({ email: "maya@example.com", firstName: "Maya" });
    expect(res.status).toBe(201);
    const { html, ...rest } = m.sendEmail.mock.calls[0]![0];
    const { html: plainHtml, ...plainRest } = plain;
    expect(rest).toEqual(plainRest);
    expect(html).not.toBe(plainHtml);
    expect(html).toContain('<td bgcolor="#0b1f3a" align="left" style="padding:16px 24px;background-color:#0b1f3a"><span');
    expect(html).toContain(">Example Co</span>");
    expect(html).not.toContain("/api/brand-asset/header/");
    expect(html).toContain(`<td bgcolor="#ff6b35" style="background:#ff6b35;border-radius:8px"><a href="${URL_HTML}"`);
    expect(html).toContain(`<br>${URL_HTML}</p>`);
    expect(html).not.toContain("&t=ten_A");
    expect(html).not.toContain("data-vzb-footer");
    expect(m.deleteSignup).not.toHaveBeenCalled();
  });

  it("with a damaged Email style saved: the plain email, exactly", async () => {
    m.tenant = { ...TENANT, emailStyle: { ...TENANT.emailStyle, headerColor: "red" } };
    await post({ email: "maya@example.com", firstName: "Maya" });
    expect(m.sendEmail.mock.calls[0]![0]).toEqual(plain);
  });

  it("a styled render that throws sends the plain email instead, and the signup stands", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.styledThrows = true;
    const res = await post({ email: "maya@example.com", firstName: "Maya" });
    expect(res.status).toBe(201);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.sendEmail.mock.calls[0]![0]).toEqual(plain);
    expect(m.deleteSignup).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("styled verification email failed"), expect.any(Error));
    warn.mockRestore();
  });
});

describe("POST /api/waitlist/[campaignId]/signup: a link only list (investor updates)", () => {
  it("confirms a subscription, never a waitlist place, and answers with no count, position or referral link", async () => {
    m.campaign = { ...CAMPAIGN, waitlistName: "Get Example Co's monthly update", productName: "Example Co updates", linkOnly: true, raiseUpdates: true };
    const res = await post({ email: "maya@example.com" });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    const sent = m.sendEmail.mock.calls[0]![0] as { subject: string; text: string };
    expect(sent.subject).not.toMatch(/waitlist|spot/i);
    expect(sent.text).toContain("Please confirm you want to get Example Co updates");
    expect(sent.text.replace(/https?:\S+/g, "")).not.toMatch(/waitlist|spot/i);
  });

  it("always asks people to confirm, whatever the list's settings say", async () => {
    m.campaign = { ...CAMPAIGN, usesSignupVerification: false, linkOnly: true, raiseUpdates: true };
    await post({ email: "maya@example.com" });
    expect(m.createSignup.mock.calls[0]![3]).toMatchObject({ requireVerification: true });
    m.createSignup.mockClear();
    m.campaign = null;
    await post({ email: "maya@example.com" });
    expect(m.createSignup.mock.calls[0]![3]).not.toHaveProperty("requireVerification");
  });

  it.each(["true", "false"])("always links to the Confirm subscription page, with site sign-ups %s", async (site) => {
    m.campaign = { ...CAMPAIGN, linkOnly: true, raiseUpdates: true };
    vi.stubEnv("LAUNCH_SITE_SIGNUPS_ENABLED", site);
    await post({ email: "maya@example.com" });
    const sent = m.sendEmail.mock.calls[0]![0] as { text: string };
    expect(sent.text).toContain("https://waitlist.example.com/waitlist/camp_1/confirm?token=tok+abc%2F123&t=ten_A");
    expect(sent.text).not.toContain("/verify?");
  });

  it("answers a new address and one already on the list exactly alike", async () => {
    m.campaign = { ...CAMPAIGN, linkOnly: true, raiseUpdates: true };
    const fresh = await post({ email: "maya@example.com" });
    m.createSignup.mockResolvedValue({ alreadyJoined: true, signup: signup({ status: "verified_active", verificationToken: null }), totalSignups: 12 });
    const again = await post({ email: "maya@example.com" });
    expect(again.status).toBe(fresh.status);
    expect(await again.json()).toEqual(await fresh.json());
    expect(fresh.status).toBe(202);
  });
});

describe("POST /api/waitlist/[campaignId]/signup: the confirmation and the consent check (F2)", () => {
  const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
  const on = (s: string) => {
    for (const x of RECORD) vi.stubEnv(x, "true");
    vi.stubEnv(s, "true");
  };

  it("off: sent whatever the address's state, and nothing is read", async () => {
    m.block = "hard_bounce";
    expect((await post({ email: "maya@example.com" })).status).toBe(201);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.readConsentInputs).not.toHaveBeenCalled();
  });

  it("shadow: still sent to a bounced address, and the disagreement counted without the address", async () => {
    on("CONSENT_CHECK_SHADOW_ENABLED");
    m.block = "hard_bounce";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect((await post({ email: "maya@example.com" })).status).toBe(201);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(info.mock.calls.map((c) => String(c[0]))).toEqual(['[consent-shadow] {"tenant":"ten_A","path":"hosted_confirm","way":"check_skips","why":"bounced","n":1}']);
    info.mockRestore();
  });

  it("check: transactional, so only a bounce or a spam report stops it; the answer is the same and the sign-up keeps why", async () => {
    on("CONSENT_CHECK_ENABLED");
    expect((await post({ email: "maya@example.com" })).status).toBe(201);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    for (const [block, why] of [
      ["hard_bounce", "bounced"],
      ["spam", "spam"],
    ] as const) {
      m.block = block;
      const res = await post({ email: "maya@example.com" });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ status: "unverified", needsVerification: true });
      expect(m.updateSignup).toHaveBeenLastCalledWith("sig_1", { confirmationSkip: why });
    }
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.deleteSignup).not.toHaveBeenCalled();
  });

  it("check: an address whose own unsubscribe from everything stands is asked to confirm, not agreed at once", async () => {
    on("CONSENT_CHECK_ENABLED");
    m.campaign = { ...CAMPAIGN, usesSignupVerification: false };
    await post({ email: "maya@example.com" });
    expect(m.createSignup.mock.calls.at(-1)?.[3]).not.toHaveProperty("requireVerification");
    m.stopped = true;
    await post({ email: "maya@example.com" });
    expect(m.createSignup.mock.calls.at(-1)?.[3]).toMatchObject({ requireVerification: true });
    // Off: never asked.
    vi.stubEnv("CONSENT_CHECK_ENABLED", "false");
    await post({ email: "maya@example.com" });
    expect(m.createSignup.mock.calls.at(-1)?.[3]).not.toHaveProperty("requireVerification");
  });

  it("check: a read that fails sends the confirmation, as today, and never strands the sign-up", async () => {
    on("CONSENT_CHECK_ENABLED");
    m.readConsentInputs.mockRejectedValue(new Error("UNAVAILABLE"));
    const res = await post({ email: "maya@example.com" });
    expect(res.status).toBe(201);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.deleteSignup).not.toHaveBeenCalled();
  });
});

describe("POST /api/waitlist/[campaignId]/signup: the agreement comes before the journey (F2)", () => {
  it("records a sign-up's agreement before it syncs and enrols them", async () => {
    const order: string[] = [];
    m.consentOnSignup.mockImplementation(async () => void order.push("consent"));
    const { syncSignupToAudience } = await import("@/lib/mailchimp");
    const { enrolSignupInWaitlistJourney } = await import("@/lib/journey/router");
    vi.mocked(syncSignupToAudience).mockImplementation(async () => (order.push("sync"), { ok: true }));
    vi.mocked(enrolSignupInWaitlistJourney).mockImplementation(async () => (order.push("enrol"), "enqueued" as const));
    m.createSignup.mockResolvedValue({ alreadyJoined: false, signup: signup({ status: "verified_active", verificationToken: null }), totalSignups: 12 });
    await post({ email: "maya@example.com" });
    expect(order).toEqual(["consent", "sync", "enrol"]);
  });
});
