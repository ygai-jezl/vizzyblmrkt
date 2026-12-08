import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Broadcasts through Mailchimp follow the consent record (piece F2, decision 7). Mailchimp is never
// called: its HTTP calls go to a fake fetch, and the tenant registry is stubbed. Made-up people.
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, getTenantById: vi.fn(async () => null) };
});

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordConsent, type TenantContext } from "@/lib/tenant";
import type { ConsentEntryChange, ConsentStopChange } from "@/lib/ontology/consent";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { createCampaign, segmentOptsFor, subscriberHash } from "@/lib/mailchimp/client";
import { syncSignupToAudience, syncSignupToWeekly } from "@/lib/mailchimp/sync";
import { suppressEmail } from "@/lib/email/suppression";
import { enqueueBroadcast, processEmailJobs } from "@/lib/email/delivery";
import { readConsentInputs } from "@/lib/email/consentCheck";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { grantInMailchimp, stopInMailchimp, stopTag, syncAllowed, tagsAfterGrant } from "./mailchimpStop";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
const ADA = "ada@example.com";
const ADA_ID = personIdForAddress("ten_A", ADA)!;
const T0 = "2026-09-01T10:00:00.000Z";
const T1 = "2026-10-01T10:00:00.000Z";
const T2 = "2026-11-01T10:00:00.000Z";
const cfg = { apiKey: "key-us21", serverPrefix: "us21", audienceId: "aud1", source: "shared" as const };

const checkOn = () => {
  for (const s of RECORD) vi.stubEnv(s, "true");
  vi.stubEnv("CONSENT_CHECK_ENABLED", "true");
};

/** Mailchimp, faked: every call recorded, answered by path. */
let calls: Array<{ method: string; path: string; body: unknown }>;
let segments: Array<{ id: number; name: string }>;
beforeEach(() => {
  calls = [];
  segments = [{ id: 11, name: "waitlist-camp1" }];
  vi.stubEnv("MAILCHIMP_API_KEY", "key-us21");
  vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "aud1");
  vi.stubEnv("EMAIL_REPLY_TO", "hello@example.com");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
      const path = new URL(url).pathname.replace("/3.0", "");
      const method = init.method ?? "GET";
      calls.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (path.endsWith("/segments")) return json({ segments });
      if (method === "POST" && path === "/campaigns") return json({ id: "mc_1" });
      if (method === "GET" && path === "/campaigns/mc_1") return json({ status: "save" });
      if (path.endsWith("/actions/send")) return new Response(null, { status: 204 });
      return json({ id: "ok" });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function world() {
  const db = new FakeFirestore();
  db.seed("contacts", ADA_ID, { tenantId: "ten_A", contactKey: ADA, email: ADA, campaigns: [], createdAt: T0 });
  return db;
}
const grant = (db: FakeFirestore, scope: ConsentEntryChange["scope"], at = T0) =>
  recordConsent(ctx, { personId: ADA_ID, purpose: "marketing_email", scope, state: "granted", basis: "consent", how: "signed_up", source: "sign_up_form", at }, { db });
const stop = (db: FakeFirestore, s: ConsentStopChange["stop"] = "brand", at = T1) => recordConsent(ctx, { personId: ADA_ID, stop: s, how: "unsubscribed", source: "one_click", at }, { db });
const tagCalls = () => calls.filter((c) => c.path === `/lists/aud1/members/${subscriberHash(ADA)}/tags`).map((c) => (c.body as { tags: unknown }).tags);

describe("the campaign's recipients (Mailchimp's segment_opts)", () => {
  it("are the launch's tag, or with a stop tag the launch's tag AND NOT the stop tag", () => {
    expect(segmentOptsFor(undefined)).toBeNull();
    expect(segmentOptsFor(11)).toEqual({ saved_segment_id: 11 });
    expect(segmentOptsFor(11, 99)).toEqual({
      match: "all",
      conditions: [
        { condition_type: "StaticSegment", field: "static_segment", op: "static_is", value: 11 },
        { condition_type: "StaticSegment", field: "static_segment", op: "static_not", value: 99 },
      ],
    });
  });

  it("go to Mailchimp that way", async () => {
    await createCampaign(cfg, { subject: "S", title: "T", fromName: "F", replyTo: "r@example.com", segmentId: 11, excludeSegmentId: 99 });
    expect(calls[0]).toMatchObject({ method: "POST", path: "/campaigns", body: { recipients: { list_id: "aud1", segment_opts: segmentOptsFor(11, 99) } } });
  });
});

describe("the brand's stop tag", () => {
  it("is per brand, beside its launch tags", () => {
    expect(stopTag("ten_A")).toBe("yg-stop-ten_A");
    expect(stopTag("ten_B")).not.toBe(stopTag("ten_A"));
  });

  it("goes on a member with a stop, and nothing happens while the check is off", async () => {
    await stopInMailchimp(ctx, ADA);
    expect(calls).toEqual([]);
    checkOn();
    await stopInMailchimp(ctx, ADA);
    expect(tagCalls()).toEqual([[{ name: "yg-stop-ten_A", status: "active" }]]);
  });

  it("goes on with every brand-wide opt-out, a second unsubscribe after confirming again too", async () => {
    checkOn();
    const db = world();
    await suppressEmail(ctx, { email: ADA, reason: "unsubscribe", source: "footer" }, db);
    await suppressEmail(ctx, { email: ADA, reason: "unsubscribe", source: "footer" }, db);
    expect(tagCalls()).toEqual([[{ name: "yg-stop-ten_A", status: "active" }], [{ name: "yg-stop-ten_A", status: "active" }]]);
    vi.unstubAllEnvs();
    calls = [];
    await suppressEmail(ctx, { email: "bo@example.com", reason: "hard_bounce", source: "mandrill-hard_bounce" }, db);
    expect(calls).toEqual([]);
  });
});

describe("after a new agreement", () => {
  it("the stop tag comes off and each launch still stopped loses its tags (decision 3)", async () => {
    const db = world();
    await grant(db, "idea:camp1");
    await grant(db, "idea:camp2");
    await stop(db);
    await recordConsent(ctx, { personId: ADA_ID, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "confirmed_by_email", source: "confirm_link", at: T2 }, { db });
    const [inputs] = await readConsentInputs(ctx, [{ email: ADA }], { db });
    expect(tagsAfterGrant("ten_A", inputs!)).toEqual([
      { name: "yg-stop-ten_A", status: "inactive" },
      { name: "waitlist-camp2", status: "inactive" },
      { name: "weekly-camp2", status: "inactive" },
    ]);
    checkOn();
    await grantInMailchimp(ctx, ADA, { db });
    expect(tagCalls()).toEqual([tagsAfterGrant("ten_A", inputs!)]);
  });

  it("changes nothing with no stop, with nothing on yet, or for an address that bounced or reported spam", async () => {
    const plain = world();
    await grant(plain, "idea:camp1");
    expect(tagsAfterGrant("ten_A", (await readConsentInputs(ctx, [{ email: ADA }], { db: plain }))[0]!)).toBeNull();
    const stopped = world();
    await grant(stopped, "idea:camp1");
    await stop(stopped);
    expect(tagsAfterGrant("ten_A", (await readConsentInputs(ctx, [{ email: ADA }], { db: stopped }))[0]!)).toBeNull();
    const bounced = world();
    await stop(bounced);
    await grant(bounced, "idea:camp1", T2);
    await suppressEmail(ctx, { email: ADA, reason: "hard_bounce", source: "mandrill-hard_bounce" }, bounced);
    expect(tagsAfterGrant("ten_A", (await readConsentInputs(ctx, [{ email: ADA }], { db: bounced }))[0]!)).toBeNull();
  });
});

describe("the sync", () => {
  const campaign = { id: "camp1", waitlistName: "Beta", linkOnly: false } as unknown as Campaign;
  const signup = { id: "s1", campaignId: "camp1", email: ADA } as unknown as Signup;

  it("never sets a bounced or complaining address back to subscribed, with the check on", async () => {
    checkOn();
    const db = world();
    await suppressEmail(ctx, { email: ADA, reason: "spam", source: "mandrill-spam" }, db);
    expect(await syncAllowed(ctx, ADA, "camp1", { withAgreement: true, db })).toEqual({ ok: false, why: "spam" });
  });

  it("the weekly step asks the record for the launch; a sync with a new agreement doesn't", async () => {
    checkOn();
    const db = world();
    await grant(db, "idea:camp1");
    await stop(db);
    expect(await syncAllowed(ctx, ADA, "camp1", { withAgreement: false, db })).toEqual({ ok: false, why: "unsubscribed" });
    expect(await syncAllowed(ctx, ADA, "camp1", { withAgreement: true, db })).toEqual({ ok: true });
    vi.stubEnv("CONSENT_CHECK_ENABLED", "false");
    expect(await syncAllowed(ctx, ADA, "camp1", { withAgreement: false, db })).toEqual({ ok: true });
  });

  it("off: syncs as today, reading nothing", async () => {
    const r = await syncSignupToAudience(ctx, campaign, signup);
    expect(r.ok).toBe(true);
    expect(calls.some((c) => c.method === "PUT" && c.path === `/lists/aud1/members/${subscriberHash(ADA)}`)).toBe(true);
    calls = [];
    expect((await syncSignupToWeekly(ctx, campaign, signup)).ok).toBe(true);
  });
});

describe("a broadcast", () => {
  async function queued(db: FakeFirestore) {
    db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Beta", archivedAt: null });
    db.seed("broadcasts", "b1", { tenantId: "ten_A", campaignId: "camp1", name: "Week 8", subject: "Week 8 update", body: "Hello", status: "queued", audienceMode: "launch", createdAt: T0 });
    await enqueueBroadcast(ctx, "b1", "camp1", undefined, db);
  }
  const recipients = () => (calls.find((c) => c.method === "POST" && c.path === "/campaigns")?.body as { recipients: unknown } | undefined)?.recipients;

  it("off: goes to the launch's tag, as today", async () => {
    const db = new FakeFirestore();
    segments.push({ id: 99, name: "yg-stop-ten_A" });
    await queued(db);
    await processEmailJobs(ctx, 25, db);
    expect(recipients()).toEqual({ list_id: "aud1", segment_opts: { saved_segment_id: 11 } });
  });

  it("with the check on: the launch's tag AND NOT the brand's stop tag, once anyone carries it", async () => {
    checkOn();
    const db = new FakeFirestore();
    await queued(db);
    await processEmailJobs(ctx, 25, db);
    expect(recipients()).toEqual({ list_id: "aud1", segment_opts: { saved_segment_id: 11 } });
    calls = [];
    segments.push({ id: 99, name: "yg-stop-ten_A" });
    const again = new FakeFirestore();
    await queued(again);
    await processEmailJobs(ctx, 25, again);
    expect(recipients()).toEqual({ list_id: "aud1", segment_opts: segmentOptsFor(11, 99) });
    expect(again.raw("broadcasts", "b1")).toMatchObject({ status: "sent" });
  });
});
