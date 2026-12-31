import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { EmailSenderConfig, SenderDomain } from "@/lib/types/tenant";

// Settings › Sending › Verify: re-runs Mandrill's checks for one of this brand's domains and
// saves the result. With EMAIL_DOMAIN_RECORD_CHECKS_ENABLED it also looks up SPF and DMARC in
// DNS, so those rows get real ticks; the domain's status stays Mandrill's verdict. Here the brand
// has the domain to itself; ../ownRecord.test.ts is about two brands with one.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const registry = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => registry.db,
}));

const store = vi.hoisted(() => ({ config: { domains: [] } as EmailSenderConfig }));
vi.mock("@/lib/admin/senderConfig", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/senderConfig")>()),
  getSenderConfig: vi.fn(async () => store.config),
  mutateSenderConfig: vi.fn(async (_tenantId: string, mutate: (c: EmailSenderConfig) => EmailSenderConfig) => {
    store.config = mutate(store.config);
    return store.config;
  }),
}));

const provider = vi.hoisted(() => ({
  mandrillConfigured: vi.fn(() => true),
  addSendingDomain: vi.fn(),
  checkSendingDomain: vi.fn(),
  checkPublishedRecords: vi.fn(),
}));
vi.mock("@/lib/email/senderDomains", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/senderDomains")>()),
  ...provider,
}));

const { POST } = await import("./route");
const { senderDnsRecords } = await import("@/lib/email/senderDomains");
const { mutateSenderConfig } = await import("@/lib/admin/senderConfig");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };

/** Verified by Mandrill (ownership and DKIM), with SPF and DMARC not published yet. */
const verifiedByMandrill = {
  ok: true,
  dkimValid: true,
  spfValid: false,
  ownershipValid: true,
  verifyTxtKey: "KEY",
  status: "verified" as const,
};

function domainRow(): SenderDomain {
  return {
    domain: "mail.acme.example",
    status: "pending",
    dkimValid: false,
    spfValid: false,
    records: senderDnsRecords("mail.acme.example", "KEY"),
    addedAt: "2026-11-23T00:00:00.000Z",
    lastCheckedAt: "2026-11-23T00:00:00.000Z", // Mandrill said not verified yet when it was added
    verifyTxtKey: "KEY",
  };
}

const req = (body: unknown) =>
  new Request("http://localhost/api/admin/account/domains/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** The brand's one domain, as saved. */
const saved = () => store.config.domains[0]!;
const row = (host: string) => saved().records.find((r) => r.host === host && !r.value.startsWith("mandrill_verify."))!;

beforeEach(() => {
  vi.clearAllMocks();
  store.config = { domains: [domainRow()] };
  registry.db = new FakeFirestore();
  session.getAdminContext.mockResolvedValue(admin);
  provider.mandrillConfigured.mockReturnValue(true);
  provider.checkSendingDomain.mockResolvedValue(verifiedByMandrill);
  provider.checkPublishedRecords.mockResolvedValue({ spfFound: true, dmarcFound: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/account/domains/verify", () => {
  it("401s signed out, before reading anything", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await POST(req({ domain: "mail.acme.example" }))).status).toBe(401);
    expect(provider.checkSendingDomain).not.toHaveBeenCalled();
  });

  it("400s on bad input and 404s for a domain this brand doesn't have", async () => {
    expect((await POST(req({ nope: true }))).status).toBe(400);
    expect((await POST(req({ domain: "other.example" }))).status).toBe(404);
    expect(mutateSenderConfig).not.toHaveBeenCalled();
  });

  it("switch off: no DNS lookup, DMARC left unticked, recordChecks false", async () => {
    const res = await POST(req({ domain: "mail.acme.example" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.recordChecks).toBe(false);
    expect(provider.checkPublishedRecords).not.toHaveBeenCalled();
    expect(saved().status).toBe("verified");
    expect(row("mail.acme.example").valid).toBe(false); // SPF: Mandrill's verdict only
    expect(row("_dmarc.mail.acme.example")).toEqual({
      type: "TXT",
      host: "_dmarc.mail.acme.example",
      value: "v=DMARC1; p=none;",
      valid: false,
    });
  });

  it("switch on: SPF and DMARC found in DNS are ticked and saved; status stays Mandrill's", async () => {
    vi.stubEnv("EMAIL_DOMAIN_RECORD_CHECKS_ENABLED", "true");
    const res = await POST(req({ domain: "mail.acme.example", background: true }));
    const body = await res.json();
    expect(body.recordChecks).toBe(true);
    expect(provider.checkPublishedRecords).toHaveBeenCalledWith("mail.acme.example");
    expect(saved().records.every((r) => r.valid)).toBe(true);
    expect(body.domains[0].records.every((r: { valid: boolean }) => r.valid)).toBe(true);
    expect(saved().status).toBe("verified");
  });

  it("switch on: a DMARC covered by the parent domain is ticked and says so", async () => {
    vi.stubEnv("EMAIL_DOMAIN_RECORD_CHECKS_ENABLED", "true");
    provider.checkPublishedRecords.mockResolvedValue({ spfFound: false, dmarcFound: true, dmarcFrom: "acme.example" });
    await POST(req({ domain: "mail.acme.example" }));
    expect(row("_dmarc.mail.acme.example")).toMatchObject({ valid: true, inheritedFrom: "acme.example" });
    expect(row("mail.acme.example").valid).toBe(false);
  });

  it("switch on: DNS ticks never make a domain Verified that Mandrill hasn't", async () => {
    vi.stubEnv("EMAIL_DOMAIN_RECORD_CHECKS_ENABLED", "true");
    provider.checkSendingDomain.mockResolvedValue({ ...verifiedByMandrill, dkimValid: false, status: "pending" });
    await POST(req({ domain: "mail.acme.example" }));
    expect(saved().status).toBe("pending");
  });

  it("a check Mandrill didn't answer changes nothing but the note, so a verified domain keeps sending", async () => {
    store.config = { domains: [{ ...domainRow(), status: "verified", dkimValid: true, spfValid: true, records: senderDnsRecords("mail.acme.example", "KEY").map((r) => ({ ...r, valid: true })) }] };
    const before = structuredClone(saved());
    provider.checkSendingDomain.mockResolvedValue({ ok: false, dkimValid: false, spfValid: false, ownershipValid: false, status: "pending", detail: "timeout" });
    const body = await (await POST(req({ domain: "mail.acme.example", background: true }))).json();
    expect(body).toMatchObject({ ok: false, reason: "timeout" });
    expect(saved()).toEqual({ ...before, detail: "timeout", verifiedAt: expect.any(String) });
  });

  describe("a verified domain the provider no longer calls verified", () => {
    const T0 = Date.parse("2026-12-30T12:00:00.000Z");
    const MIN = 60_000;
    /** What Mandrill answers when it can't find the DKIM records. */
    const notFound = { ...verifiedByMandrill, dkimValid: false, status: "pending" as const, detail: "DKIM not found" };
    const check = async (at: number) => {
      vi.setSystemTime(at);
      expect((await POST(req({ domain: "mail.acme.example", background: true }))).status).toBe(200);
      return saved();
    };
    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      expect(await check(T0)).toMatchObject({ status: "verified", verifiedAt: new Date(T0).toISOString() });
      provider.checkSendingDomain.mockResolvedValue(notFound);
    });
    afterEach(() => vi.useRealTimers());

    it("goes on sending after one such answer, and shows which records weren't found", async () => {
      const after = await check(T0 + MIN);
      expect(after).toMatchObject({ status: "verified", dkimValid: false, detail: "DKIM not found", doubtedAt: new Date(T0 + MIN).toISOString() });
      expect(after.records.some((r) => r.host.includes("_domainkey") && !r.valid)).toBe(true);
      // Asked again and again meanwhile, it still counts from the first.
      expect(await check(T0 + 5 * MIN)).toMatchObject({ status: "verified", doubtedAt: new Date(T0 + MIN).toISOString() });
    });

    it("goes back to pending when the answer is the same 5 minutes on, and is verified again as soon as it is found", async () => {
      await check(T0 + MIN);
      const back = await check(T0 + 6 * MIN);
      expect(back.status).toBe("pending");
      expect(back.doubtedAt).toBeUndefined();
      provider.checkSendingDomain.mockResolvedValue(verifiedByMandrill);
      expect((await check(T0 + 7 * MIN)).status).toBe("verified");
    });

    it("forgets the doubt once the provider finds the records, so the next bad look is a first one again", async () => {
      await check(T0 + MIN);
      provider.checkSendingDomain.mockResolvedValue(verifiedByMandrill);
      expect((await check(T0 + 2 * MIN)).doubtedAt).toBeUndefined();
      provider.checkSendingDomain.mockResolvedValue(notFound);
      expect(await check(T0 + 60 * MIN)).toMatchObject({ status: "verified", doubtedAt: new Date(T0 + 60 * MIN).toISOString() });
    });

    it("a check the provider didn't answer is no second answer", async () => {
      await check(T0 + MIN);
      provider.checkSendingDomain.mockResolvedValue({ ok: false, dkimValid: false, spfValid: false, ownershipValid: false, status: "pending", detail: "timeout" });
      expect(await check(T0 + 30 * MIN)).toMatchObject({ status: "verified", doubtedAt: new Date(T0 + MIN).toISOString(), detail: "timeout" });
    });
  });

  it("a press of Verify asks for the ownership key a domain has none of, and the page's own looks never do", async () => {
    const { verifyTxtKey: _none, ...noKey } = domainRow();
    store.config = { ...store.config, domains: [noKey] };
    provider.checkSendingDomain.mockResolvedValue({ ...verifiedByMandrill, status: "pending", verifyTxtKey: undefined });
    provider.addSendingDomain.mockResolvedValue({ ...verifiedByMandrill, status: "pending", verifyTxtKey: "NEW" });
    await POST(req({ domain: "mail.acme.example", background: true }));
    expect(provider.addSendingDomain).not.toHaveBeenCalled();
    expect(saved().verifyTxtKey).toBeUndefined();
    await POST(req({ domain: "mail.acme.example" }));
    expect(provider.addSendingDomain).toHaveBeenCalledWith("mail.acme.example");
    expect(saved().verifyTxtKey).toBe("NEW");
    expect(saved().records.map((r) => r.value)).toContain("mandrill_verify.NEW");
  });

  it("logs who pressed Verify when a domain first counts, and nothing on a later look", async () => {
    const log = () => (registry.db as FakeFirestore).dump("domain_grants");
    await POST(req({ domain: "mail.acme.example" }));
    expect(log()).toEqual([expect.objectContaining({ tenantId: "ten_A", host: "mail.acme.example", action: "grant", use: "sending", method: "mandrill_dns", actorUid: "usr_admin" })]);
    await POST(req({ domain: "mail.acme.example" }));
    expect(log()).toHaveLength(1);
  });

  it("without an email provider, returns the domain unchanged and does no DNS lookup", async () => {
    vi.stubEnv("EMAIL_DOMAIN_RECORD_CHECKS_ENABLED", "true");
    provider.mandrillConfigured.mockReturnValue(false);
    const body = await (await POST(req({ domain: "mail.acme.example" }))).json();
    expect(body).toMatchObject({ ok: false, reason: "provider_not_configured", recordChecks: true });
    expect(provider.checkPublishedRecords).not.toHaveBeenCalled();
    expect(mutateSenderConfig).not.toHaveBeenCalled();
  });
});
