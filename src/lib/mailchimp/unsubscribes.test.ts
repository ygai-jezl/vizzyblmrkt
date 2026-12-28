import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveMailchimpWebhookKey, mailchimpWebhookKeyMatches } from "@/lib/email/mailchimpWebhookAuth";
import type { MailchimpWebhook } from "./client";
import { hearUnsubscribes, hearsUnsubscribes, stopHearingUnsubscribes, unsubscribeWebhookUrl, type WebhookClient } from "./unsubscribes";

const MASTER = "made-up-webhook-root";
const ORIGIN = "https://app.example.com";
const cfg = { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: "abc123", source: "tenant" as const };

/** One audience's webhooks, kept in memory. */
function mailchimp(start: MailchimpWebhook[] = [], refuse: { list?: boolean; add?: boolean } = {}) {
  const hooks = [...start];
  const client: WebhookClient = {
    listWebhooks: vi.fn(async () => (refuse.list ? { ok: false, reason: "timeout" } : { ok: true, data: [...hooks] })),
    addWebhook: vi.fn(async (_cfg, url: string) => {
      if (refuse.add) return { ok: false, reason: "Forbidden", status: 403 };
      hooks.push({ id: `wh${hooks.length + 1}`, url, events: { unsubscribe: true, cleaned: true }, sources: { user: true, admin: true } });
      return { ok: true, data: { id: "new" } };
    }),
    deleteWebhook: vi.fn(async (_cfg, id: string) => {
      hooks.splice(hooks.findIndex((h) => h.id === id), 1);
      return { ok: true };
    }),
  };
  return { hooks, client };
}

beforeEach(() => vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", MASTER));
afterEach(() => vi.unstubAllEnvs());

describe("the address Mailchimp calls", () => {
  it("carries a key for that audience alone, which the webhook accepts", () => {
    const key = new URL(unsubscribeWebhookUrl("abc123", ORIGIN)!).searchParams.get("key")!;
    expect(mailchimpWebhookKeyMatches(key, deriveMailchimpWebhookKey("abc123", MASTER))).toBe(true);
    expect(mailchimpWebhookKeyMatches(key, deriveMailchimpWebhookKey("another", MASTER))).toBe(false);
    expect(key).not.toContain(MASTER);
  });

  it("is none without the webhook key, or on a machine Mailchimp can't reach", () => {
    for (const origin of ["", "http://app.example.com", "https://localhost:3002", "http://localhost:3002", "https://127.0.0.1"]) expect(unsubscribeWebhookUrl("abc123", origin), origin).toBeNull();
    vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", "");
    expect(unsubscribeWebhookUrl("abc123", ORIGIN)).toBeNull();
  });
});

describe("hearing about unsubscribes", () => {
  const url = () => unsubscribeWebhookUrl("abc123", ORIGIN)!;

  it("asks once, and never again while it still listens", async () => {
    const m = mailchimp([{ id: "theirs", url: "https://crm.example.com/hook", events: { unsubscribe: true, cleaned: true } }]);
    expect(await hearsUnsubscribes(cfg, ORIGIN, m.client)).toBe("off");
    expect(await hearUnsubscribes(cfg, ORIGIN, m.client)).toBe("on");
    expect(await hearUnsubscribes(cfg, ORIGIN, m.client)).toBe("on");
    expect(m.client.addWebhook).toHaveBeenCalledTimes(1);
    expect(await hearsUnsubscribes(cfg, ORIGIN, m.client)).toBe("on");
    expect(m.hooks.map((h) => h.id)).toContain("theirs");
  });

  it("replaces one of its own that listens to less", async () => {
    const m = mailchimp([{ id: "old", url: url(), events: { unsubscribe: true, cleaned: false }, sources: { user: true, admin: true } }]);
    expect(await hearsUnsubscribes(cfg, ORIGIN, m.client)).toBe("off");
    expect(await hearUnsubscribes(cfg, ORIGIN, m.client)).toBe("on");
    expect(m.hooks.map((h) => h.id)).not.toContain("old");
  });

  it("says when Mailchimp refused, couldn't be asked, or this copy can't be told", async () => {
    expect(await hearUnsubscribes(cfg, ORIGIN, mailchimp([], { add: true }).client)).toBe("off");
    const down = mailchimp([], { list: true });
    expect(await hearUnsubscribes(cfg, ORIGIN, down.client)).toBe("unknown");
    expect(await hearsUnsubscribes(cfg, ORIGIN, down.client)).toBe("unknown");
    expect(down.client.addWebhook).not.toHaveBeenCalled();
    vi.stubEnv("MAILCHIMP_WEBHOOK_KEY", "");
    const m = mailchimp();
    expect(await hearUnsubscribes(cfg, ORIGIN, m.client)).toBe("not_set_up");
    expect(await hearsUnsubscribes(cfg, ORIGIN, m.client)).toBe("not_set_up");
    expect(m.client.listWebhooks).not.toHaveBeenCalled();
  });

  it("takes only its own away", async () => {
    const m = mailchimp([{ id: "theirs", url: "https://crm.example.com/hook" }, { id: "ours", url: url() }]);
    await stopHearingUnsubscribes(cfg, ORIGIN, m.client);
    expect(m.hooks.map((h) => h.id)).toEqual(["theirs"]);
    await expect(stopHearingUnsubscribes(cfg, ORIGIN, mailchimp([], { list: true }).client)).resolves.toBeUndefined();
  });
});
