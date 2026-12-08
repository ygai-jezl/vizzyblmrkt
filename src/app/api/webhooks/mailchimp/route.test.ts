import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Mailchimp webhook's stops on the consent record (CONSENT_RECORD_ENABLED): at the time
// Mailchimp says it happened, keyed so a retried event is recorded once. Addresses are .test.
const m = vi.hoisted(() => ({ suppressEmail: vi.fn(async () => undefined), consentOnStop: vi.fn(async () => undefined) }));
vi.mock("@/lib/tenant", () => ({
  getTenantById: vi.fn(async () => null),
  getTenantsByMailchimpAudience: vi.fn(async (list: string) => (list === "list1" ? [{ id: "ten_a", region: "eu" }] : [])),
}));
vi.mock("@/lib/email/suppression", () => ({ suppressEmail: m.suppressEmail }));
vi.mock("@/lib/consent/record", () => ({ consentOnStop: m.consentOnStop }));

const { POST } = await import("./route");
const { deriveMailchimpWebhookKey } = await import("@/lib/email/mailchimpWebhookAuth");

const MASTER = "test-master-key";
const post = (fields: Record<string, string>) =>
  POST(
    new Request(`https://mk.test/api/webhooks/mailchimp?key=${encodeURIComponent(deriveMailchimpWebhookKey("list1", MASTER))}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", MASTER);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/webhooks/mailchimp and the consent record", () => {
  it("records an unsubscribe at the time Mailchimp fired it, keyed by the event, and an abuse report as spam", async () => {
    await post({ type: "unsubscribe", fired_at: "2026-10-20 08:00:00", "data[email]": "sam@customer.test", "data[list_id]": "list1" });
    expect(m.consentOnStop).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_a" }), "sam@customer.test", "brand", "unsubscribed", "mailchimp", null, {
      nowIso: "2026-10-20T08:00:00.000Z",
      keyPart: "mailchimp:unsubscribe:2026-10-20T08:00:00.000Z",
    });
    await post({ type: "unsubscribe", fired_at: "2026-10-21 08:00:00", "data[email]": "sam@customer.test", "data[list_id]": "list1", "data[reason]": "abuse" });
    expect(m.consentOnStop).toHaveBeenLastCalledWith(expect.anything(), "sam@customer.test", "brand", "reported_spam", "mailchimp", null, expect.objectContaining({ nowIso: "2026-10-21T08:00:00.000Z" }));
  });

  it("records no stop for a cleaned address: a bounce is the address's alone", async () => {
    await post({ type: "cleaned", fired_at: "2026-10-20 08:00:00", "data[email]": "sam@customer.test", "data[list_id]": "list1" });
    expect(m.suppressEmail).toHaveBeenCalled();
    expect(m.consentOnStop).not.toHaveBeenCalled();
  });
});
