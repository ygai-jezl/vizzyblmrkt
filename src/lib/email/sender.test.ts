import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { inboxName, resolveSender, resolveFooterBrand, type CampaignSenderOverrides } from "./sender";
import type { EmailSenderConfig, Tenant } from "@/lib/types/tenant";

/** Minimal tenant carrying only the sender config the resolver reads. */
function tenantWith(cfg: EmailSenderConfig | undefined): Tenant {
  return { emailSenderConfig: cfg } as unknown as Tenant;
}

const verifiedDomain = (domain: string) => ({
  domain,
  status: "verified" as const,
  dkimValid: true,
  spfValid: true,
  records: [],
  addedAt: "2026-01-01T00:00:00.000Z",
});

describe("resolveSender", () => {
  it("returns all-undefined with no tenant config", () => {
    expect(resolveSender(null)).toEqual({});
  });

  it("composes From from a VERIFIED tenant domain", () => {
    const t = tenantWith({
      senderName: "Acme Team",
      fromLocalPart: "hello",
      fromDomain: "mail.acme.com",
      replyTo: "replies@mail.acme.com",
      domains: [verifiedDomain("mail.acme.com")],
    });
    expect(resolveSender(t)).toEqual({
      fromName: "Acme Team",
      fromEmail: "hello@mail.acme.com",
      replyTo: "replies@mail.acme.com",
    });
  });

  it("drops the From address when the domain is NOT verified, keeping name + reply-to", () => {
    const t = tenantWith({
      senderName: "Acme Team",
      fromLocalPart: "hello",
      fromDomain: "mail.acme.com",
      replyTo: "replies@mail.acme.com",
      domains: [{ ...verifiedDomain("mail.acme.com"), status: "pending" }],
    });
    expect(resolveSender(t)).toEqual({
      fromName: "Acme Team",
      fromEmail: undefined,
      replyTo: "replies@mail.acme.com",
    });
  });

  it("lets a per-campaign override win over the tenant default", () => {
    const t = tenantWith({
      senderName: "Acme Team",
      fromLocalPart: "hello",
      fromDomain: "mail.acme.com",
      replyTo: "replies@mail.acme.com",
      domains: [verifiedDomain("mail.acme.com"), verifiedDomain("news.acme.com")],
    });
    expect(
      resolveSender(t, {
        emailFromName: "Acme News",
        emailFromAddress: "news@news.acme.com",
        emailReplyTo: "inbox@news.acme.com",
      }),
    ).toEqual({
      fromName: "Acme News",
      fromEmail: "news@news.acme.com",
      replyTo: "inbox@news.acme.com",
    });
  });

  it("drops a campaign From address whose domain is not verified (no custom From)", () => {
    const t = tenantWith({
      fromLocalPart: "hello",
      fromDomain: "mail.acme.com",
      domains: [verifiedDomain("mail.acme.com")],
    });
    // An explicit campaign override is the sole From candidate; when its domain
    // isn't verified we drop it (env/provider default applies) rather than
    // silently substituting the tenant address.
    expect(
      resolveSender(t, { emailFromAddress: "x@unverified.com" }),
    ).toEqual({
      fromName: undefined,
      fromEmail: undefined,
      replyTo: undefined,
    });
  });
});

describe("resolveFooterBrand", () => {
  afterEach(() => {
    delete process.env.EMAIL_FROM;
  });

  it("prefers the verified-domain sender name", () => {
    const t = tenantWith({ senderName: "Acme Team", domains: [] });
    expect(resolveFooterBrand({ ...t, tenantName: "Acme Inc" } as Tenant)).toBe("Acme Team");
  });

  it("lets a per-campaign fromName override the tenant sender name", () => {
    const t = tenantWith({ senderName: "Acme Team", domains: [] });
    expect(resolveFooterBrand(t, { emailFromName: "Acme News" })).toBe("Acme News");
  });

  it("falls back to the tenant name, then env, then the app default", () => {
    expect(resolveFooterBrand({ tenantName: "Acme Inc" } as Tenant)).toBe("Acme Inc");
    process.env.EMAIL_FROM = "Env Brand <hi@x.com>";
    expect(resolveFooterBrand(null)).toBe("Env Brand");
    delete process.env.EMAIL_FROM;
    expect(resolveFooterBrand(null)).toBe("YouGrow.ai");
  });
});

describe("inboxName, the name an email shows in an inbox", () => {
  /** A brand somebody made with a sign-up link. */
  const founders = (cfg: Partial<EmailSenderConfig> = {}): Tenant =>
    ({ tenantName: "Tidewell Bike Repairs", signupLink: { id: `sul_${"a".repeat(20)}` }, emailSenderConfig: { senderName: "Tidewell", domains: [], ...cfg } }) as unknown as Tenant;
  const nameOf = (tenant: Tenant | null, campaign?: CampaignSenderOverrides) => inboxName(tenant, resolveSender(tenant, campaign));
  const own = { fromLocalPart: "hello", fromDomain: "tidewell.example", domains: [verifiedDomain("tidewell.example")] };

  beforeEach(() => vi.stubEnv("EMAIL_FROM", "YouGrow <hello@example.com>"));
  afterEach(() => vi.unstubAllEnvs());

  it("says whose address it comes from until a founder's own domain is verified", () => {
    expect(nameOf(founders())).toBe("Tidewell via YouGrow");
    expect(nameOf(founders(), { emailFromName: "Tidewell News" })).toBe("Tidewell News via YouGrow");
    expect(nameOf(founders({ ...own, domains: [{ ...verifiedDomain("tidewell.example"), status: "pending" }] }))).toBe("Tidewell via YouGrow");
    expect(nameOf(founders(own))).toBe("Tidewell");
    // A launch that names an address they haven't proved goes from this copy's, so it says so again.
    expect(nameOf(founders(own), { emailFromAddress: "hello@bank.example" })).toBe("Tidewell via YouGrow");
  });

  it("is the brand's own name until a founder gives a sender name, never this copy's alone", () => {
    for (const senderName of [undefined, "", "  "]) {
      expect(nameOf(founders({ senderName }))).toBe("Tidewell Bike Repairs via YouGrow");
      expect(nameOf(founders({ ...own, senderName }))).toBe("Tidewell Bike Repairs");
    }
    // As their brand is made: with nothing set up for its emails at all.
    expect(nameOf({ ...founders(), emailSenderConfig: undefined } as unknown as Tenant)).toBe("Tidewell Bike Repairs via YouGrow");
  });

  it("leaves every other brand's name as it is, and a brand with none to this copy's own", () => {
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    expect(nameOf(tenantWith({ senderName: "Acme Team", domains: [] }))).toBe("Acme Team");
    expect(nameOf({ ...tenantWith({ domains: [] }), tenantName: "Acme Inc" } as Tenant)).toBeUndefined();
  });

  it("says so for a brand that couldn't be read, only where this copy has sign-up links", () => {
    expect(nameOf(null, { emailFromName: "Acme News" })).toBe("Acme News");
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    expect(nameOf(null, { emailFromName: "Acme News" })).toBe("Acme News via YouGrow");
  });

  it("keeps this copy's name last, however long the brand's is or however EMAIL_FROM is written", () => {
    expect(nameOf(founders({ senderName: "T".repeat(400) }))).toBe(`${"T".repeat(120)} via YouGrow`);
    // A brand that takes this copy's name is still told apart from it.
    expect(nameOf(founders({ senderName: "YouGrow" }))).toBe("YouGrow via YouGrow");
    for (const from of ["hello@mail.example.com", "<hello@mail.example.com>"]) {
      vi.stubEnv("EMAIL_FROM", from);
      expect(nameOf(founders())).toBe("Tidewell via mail.example.com");
    }
    // Quotes are how an address writes such a name, not part of it.
    vi.stubEnv("EMAIL_FROM", '"YouGrow, by Acme" <hello@mail.example.com>');
    expect(nameOf(founders())).toBe("Tidewell via YouGrow, by Acme");
    vi.stubEnv("EMAIL_FROM", '"" <hello@mail.example.com>');
    expect(nameOf(founders())).toBe("Tidewell via mail.example.com");
    vi.stubEnv("EMAIL_FROM", undefined);
    expect(nameOf(founders())).toBe("Tidewell via YouGrow.ai");
  });

  it("is never the footer's name, which is the brand's alone", () => {
    expect(resolveFooterBrand(founders())).toBe("Tidewell");
  });
});

describe("every email this copy sends for a brand", () => {
  const sources = (dir: string): string[] =>
    readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
    );
  const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
  const files = sources("src");

  it("goes out through sendEmail, the one place that talks to a provider", () => {
    expect(files.filter((f) => /mandrillapp\.com\/api\/1\.0\/messages|api\.resend\.com/.test(read(f)))).toEqual(["src/lib/email/index.ts"]);
  });

  // A new place that sends one goes through inboxName too, and is added here.
  it("carries the name inboxName gives it", () => {
    const named = files
      .filter((f) => /import \{[^}]*\bsendEmail\b[^}]*\} from "@\/lib\/email"/.test(read(f)))
      .map((f) => [f, [...read(f).matchAll(/\bfromName: ((?:\([^()]*\)|[^(),}\n])+)/g)].map((m) => m[1]!.trim())]);
    expect(Object.fromEntries(named)).toEqual({
      "src/app/api/waitlist/[campaignId]/signup/route.ts": ["inboxName(tenant, sender)", "inboxName(opts.tenant, sender)"],
      // This copy's own email: its own name.
      "src/lib/auth/emailCode.ts": [],
      // The first two are campaigns in the brand's own Mailchimp, which its own account sends.
      "src/lib/email/delivery.ts": ["sender.fromName ?? resolveProductName(campaign)", "sender.fromName ?? (tenant?.tenantName || ws.name)", "inboxName(tenant, sender)", "inboxName(tenant, sender)"],
      "src/lib/invites/adminApi.ts": ["inboxName(tenant, sender)"],
      "src/lib/invites/send.ts": ["inboxName(tenant, sender)"],
      "src/lib/lifecycle/runner.ts": ["inboxName(tenant, sender)"],
      "src/lib/lifecycle/waitlist/runner.ts": ["inboxName(tenant, sender)"],
      // fromLine's name, which is inboxName's, kept with the update for every email of it (review.test.ts).
      "src/lib/raise/updates/send.ts": ["brand", "from.name.slice(0, 200)", "from.name", "u.sent.fromName"],
      "src/lib/waitlist/siteSignup.ts": ["inboxName(tenant, sender)"],
    });
  });
});
