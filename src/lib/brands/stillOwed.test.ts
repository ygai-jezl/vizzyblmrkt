import { createHmac } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mandrillSignedData } from "@/lib/email/mandrillWebhook";
import { deriveMailchimpWebhookKey } from "@/lib/email/mailchimpWebhookAuth";
import { isSuppressed, isSuppressedFor } from "@/lib/email/suppression";
import { signUnsubscribeToken, signUnsubscribeTokenV2 } from "@/lib/email/unsubscribeToken";
import type { TenantContext } from "@/lib/tenant/types";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";

/**
 * What a stopped brand still owes the people it emailed (Work task 81): a way to say stop, and a
 * bounce or a spam report that counts, through the real routes. A stopped brand sends nothing, but
 * started again it must know who said no. A deleted one never sends again, and says so to whoever
 * asks it to stop. Made-up brand and people only.
 */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const unsubscribe = await import("@/app/api/unsubscribe/route");
const mandrill = await import("@/app/api/webhooks/mandrill/route");
const mailchimp = await import("@/app/api/webhooks/mailchimp/route");
const { default: PreferencesPage } = await import("@/app/unsubscribe/page");

const ctx: TenantContext = { tenantId: "ten_a", region: "us", source: "system" };
const ORIGIN = "https://mk.test";
const MANDRILL_URL = `${ORIGIN}/api/webhooks/mandrill`;
let db: FakeFirestore;

beforeEach(() => {
  for (const [k, v] of Object.entries({ UNSUBSCRIBE_SIGNING_KEY: "test-unsub", MANDRILL_WEBHOOK_KEY: "test-mandrill", MANDRILL_WEBHOOK_URL: MANDRILL_URL, MAILCHIMP_WEBHOOK_KEY: "test-mailchimp" })) vi.stubEnv(k, v);
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_a", { tenantName: "Hearth Bakery", mailchimpConfig: { audienceId: "list1" } });
  setStopped(db, "ten_a", true);
});
afterEach(() => vi.unstubAllEnvs());

const footer = (email: string) => signUnsubscribeToken({ tenantId: "ten_a", campaignId: "spring", signupId: "s1", email });
const tips = (email: string) => signUnsubscribeTokenV2({ tenantId: "ten_a", email, recipientId: "pu_1", connectionId: "pcn_1", category: "onboarding", categoryLabel: "Onboarding tips" });
const oneClick = (token: string) =>
  unsubscribe.POST(new Request(`${ORIGIN}/api/unsubscribe?u=${encodeURIComponent(token)}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" }));
const page = async (token: string) => renderToStaticMarkup(createElement("div", null, await PreferencesPage({ searchParams: Promise.resolve({ u: token }) })));

/** What Mandrill sends about two emails this brand sent before. */
const bounceAndSpam = () => {
  const events = [
    { event: "hard_bounce", ts: 1_790_000_000, msg: { _id: "m1", email: "gone@customer.test", metadata: { tenantId: "ten_a", campaignId: "spring", signupId: "s1", journeyId: "j1", nodeId: "n1", variantId: "a" } } },
    { event: "spam", ts: 1_790_000_060, msg: { _id: "m2", email: "cross@customer.test", metadata: { t: "ten_a" } } },
  ];
  const body = new URLSearchParams({ mandrill_events: JSON.stringify(events) }).toString();
  const signature = createHmac("sha1", "test-mandrill").update(mandrillSignedData(MANDRILL_URL, body), "utf8").digest("base64");
  return mandrill.POST(new Request(MANDRILL_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-mandrill-signature": signature }, body }));
};

describe("a stopped brand", () => {
  it("still takes an unsubscribe, from an inbox and from the preferences page", async () => {
    expect((await oneClick(footer("sam@customer.test"))).status).toBe(200);
    expect(await isSuppressed(ctx, "sam@customer.test")).toBe(true);
    expect((await oneClick(tips("alex@customer.test"))).status).toBe(200);
    expect(await isSuppressedFor(ctx, "alex@customer.test", "onboarding")).toBe(true);

    expect(await page(footer("jo@customer.test"))).toContain("Hearth Bakery");
    const button = await unsubscribe.POST(new Request(`${ORIGIN}/api/unsubscribe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ u: tips("jo@customer.test"), scope: "all" }) }));
    expect(await button.json()).toEqual({ ok: true, scope: "all" });
    expect(await isSuppressed(ctx, "jo@customer.test")).toBe(true);
  });

  it("still counts bounces and spam reports on email sent before it was stopped", async () => {
    expect(await (await bounceAndSpam()).json()).toMatchObject({ ok: true, recorded: 1 });
    expect(db.dump("email_suppressions").map((r) => [r.email, r.reason]).sort()).toEqual([["cross@customer.test", "spam"], ["gone@customer.test", "hard_bounce"]]);
  });

  it("still takes an unsubscribe made in Mailchimp", async () => {
    const key = encodeURIComponent(deriveMailchimpWebhookKey("list1", "test-mailchimp"));
    const res = await mailchimp.POST(
      new Request(`${ORIGIN}/api/webhooks/mailchimp?key=${key}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ type: "unsubscribe", fired_at: "2026-12-20 08:00:00", "data[email]": "sam@customer.test", "data[list_id]": "list1" }).toString(),
      }),
    );
    expect(await res.json()).toEqual({ ok: true, tenants: 1 });
    expect(await isSuppressed(ctx, "sam@customer.test")).toBe(true);
  });
});

describe("a deleted brand", () => {
  /** The collections with anything in them. */
  const kept = () => [...db.cols].flatMap(([name, rows]) => (rows.size ? [name] : []));
  beforeEach(() => void db.cols.get("tenants")!.clear());

  it("tells someone who unsubscribes that there is nothing left to, and keeps nothing about them", async () => {
    for (const token of [footer("sam@customer.test"), tips("sam@customer.test")]) {
      expect((await oneClick(token)).status).toBe(200);
      const html = await page(token);
      expect(html).toContain("You won’t get any more of these emails. The sender’s account has been deleted, so there is nothing left to unsubscribe from.");
      expect(html).not.toContain("<button");
    }
    expect(kept()).toEqual([]);
  });

  it("keeps nothing of a bounce or a spam report that comes in late", async () => {
    expect(await (await bounceAndSpam()).json()).toMatchObject({ ok: true, recorded: 0, skipped: 2 });
    expect(kept()).toEqual([]);
  });
});

it("one that can't be read just now asks for another try, and never says it is done", async () => {
  db.getFails = (collection) => collection === "tenants";
  for (const token of [footer("sam@customer.test"), tips("sam@customer.test")]) {
    expect((await oneClick(token)).status).toBe(503);
    expect(await page(token)).toMatch(/<button[^>]*>(?:Unsubscribe|Stop onboarding tips)<\/button>/);
  }
});
