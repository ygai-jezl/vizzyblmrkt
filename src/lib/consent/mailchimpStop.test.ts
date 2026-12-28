import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Broadcasts through Mailchimp follow the consent record (piece F2, decision 7). Mailchimp is never
// called: its HTTP calls go to a fake fetch, and the tenant registry is stubbed. Made-up people.
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, getTenantById: vi.fn(async () => null) };
});

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getTenantById, recordConsent, type TenantContext } from "@/lib/tenant";
import type { ConsentEntryChange, ConsentStopChange } from "@/lib/ontology/consent";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { createCampaign, segmentOptsFor, subscriberHash } from "@/lib/mailchimp/client";
import { syncSignupToAudience, syncSignupToWeekly } from "@/lib/mailchimp/sync";
import { suppressEmail } from "@/lib/email/suppression";
import { enqueueBroadcast, processEmailJobs } from "@/lib/email/delivery";
import { readConsentInputs } from "@/lib/email/consentCheck";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { grantInMailchimp, reconcileTags, stopInMailchimp, StopTagBatch, stopTag, syncAllowed } from "./mailchimpStop";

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
/** Make the segments read fail (an outage), or hang (a slow Mailchimp). */
let segmentsFail = false;
let hang = false;
/** The tags Mailchimp holds for the member asked about. */
let memberTagNames: string[] = [];
beforeEach(() => {
  calls = [];
  segments = [{ id: 11, name: "waitlist-camp1" }];
  segmentsFail = false;
  hang = false;
  memberTagNames = [];
  vi.stubEnv("MAILCHIMP_API_KEY", "key-us21");
  vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "aud1");
  vi.stubEnv("EMAIL_REPLY_TO", "hello@example.com");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = new URL(url);
      const path = u.pathname.replace("/3.0", "");
      const method = init.method ?? "GET";
      calls.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
      if (hang) await new Promise(() => {});
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (path.endsWith("/segments") && method === "GET") {
        if (segmentsFail) return json({ title: "Service Unavailable" }, 503);
        const offset = Number(u.searchParams.get("offset") ?? 0);
        const count = Number(u.searchParams.get("count") ?? 1000);
        return json({ segments: segments.slice(offset, offset + count) });
      }
      if (/\/members\/[0-9a-f]+\/tags$/.test(path) && method === "GET") return json({ tags: memberTagNames.map((name) => ({ name })) });
      if (path.endsWith("/segments") && method === "POST") {
        const made = { id: 900 + segments.length, name: String((JSON.parse(init.body ?? "{}") as { name?: string }).name) };
        segments.push(made);
        return json(made);
      }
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
const tagCalls = () => calls.filter((c) => c.method === "POST" && c.path === `/lists/aud1/members/${subscriberHash(ADA)}/tags`).map((c) => (c.body as { tags: unknown }).tags);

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

  describe("that Mailchimp didn't take", () => {
    const dueOf = (db: FakeFirestore) => (db.raw("tenants", "ten_A") as { mailchimpConfig?: { stopsDue?: string } }).mailchimpConfig?.stopsDue;
    const brand = (config?: Record<string, unknown>) => {
      const db = new FakeFirestore();
      db.seed("tenants", "ten_A", { tenantName: "Acme", ...(config ? { mailchimpConfig: config } : {}) });
      return db;
    };
    const answer = (r: { ok: boolean; status?: number; reason?: string }) => async () => r;

    it("is noted, so the next broadcast puts it there first, and nothing else in the settings changes", async () => {
      checkOn();
      vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "true");
      for (const r of [{ ok: false, reason: "timeout" }, { ok: false, status: 401, reason: "API Key Invalid" }]) {
        const db = brand({ requiresOwnApiKey: true, audienceId: "bikes" });
        await stopInMailchimp(ctx, ADA, { db, tag: answer(r) });
        expect(dueOf(db), r.reason).toBeTruthy();
        expect(db.raw("tenants", "ten_A")).toMatchObject({ mailchimpConfig: { requiresOwnApiKey: true, audienceId: "bikes" } });
      }
    });

    it("is noted when the brand's key won't open or its record can't be read, and never tagged in the shared account", async () => {
      checkOn();
      vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "true");
      vi.mocked(getTenantById).mockResolvedValueOnce({ id: "ten_A", mailchimpConfig: { requiresOwnApiKey: false, apiKeyEnc: { ct: "x", iv: "x", tag: "x" }, audienceId: "bikes" } } as never);
      const locked = brand({ requiresOwnApiKey: false, audienceId: "bikes" });
      await stopInMailchimp(ctx, ADA, { db: locked });
      expect(dueOf(locked)).toBeTruthy();
      vi.mocked(getTenantById).mockRejectedValueOnce(new Error("unavailable"));
      const unread = brand();
      await stopInMailchimp(ctx, ADA, { db: unread });
      expect(dueOf(unread)).toBeTruthy();
      expect(calls).toEqual([]);
    });

    it("isn't noted when it went through, or they aren't in the audience, or no brand can connect its own", async () => {
      checkOn();
      const db = brand();
      await stopInMailchimp(ctx, ADA, { db, tag: answer({ ok: false, reason: "timeout" }) });
      vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "true");
      await stopInMailchimp(ctx, ADA, { db, tag: answer({ ok: true }) });
      await stopInMailchimp(ctx, ADA, { db, tag: answer({ ok: false, status: 404, reason: "Resource Not Found" }) });
      expect(dueOf(db)).toBeUndefined();
    });

    it("is noted for a batch of them too, and only for the brand it happened to", async () => {
      checkOn();
      vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "true");
      const ok = brand();
      const batch = new StopTagBatch();
      batch.add(ctx, ADA);
      await batch.flush({ db: ok });
      expect(dueOf(ok)).toBeUndefined();
      segmentsFail = true;
      const down = brand();
      batch.add(ctx, ADA);
      expect(await batch.flush({ db: down })).toEqual({ tagged: 0, missed: 1 });
      expect(dueOf(down)).toBeTruthy();
    });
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
  const ours = new Set(["camp1", "camp2", "camp3"]);
  const inputsOf = async (db: FakeFirestore) => (await readConsentInputs(ctx, [{ email: ADA }], { db }))[0]!;

  it("the stop tag comes off and every launch tag of the brand the record still stops goes inactive (decision 3)", async () => {
    const db = world();
    await grant(db, "idea:camp1");
    await grant(db, "idea:camp2");
    await stop(db);
    await recordConsent(ctx, { personId: ADA_ID, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "confirmed_by_email", source: "confirm_link", at: T2 }, { db });
    // Mailchimp holds tags the record has no entry for (camp3) and another brand's launch (other1): only ours change.
    const tags = ["waitlist-camp1", "waitlist-camp2", "weekly-camp2", "waitlist-camp3", "waitlist-other1", "yg-stop-ten_A", "yg-stop-ten_B"];
    expect(reconcileTags("ten_A", await inputsOf(db), tags, ours)).toEqual([
      { name: "yg-stop-ten_A", status: "inactive" },
      { name: "waitlist-camp2", status: "inactive" },
      { name: "weekly-camp2", status: "inactive" },
      { name: "waitlist-camp3", status: "inactive" },
    ]);
  });

  it("reads the member's tags from Mailchimp, and only this brand's launches count as ours", async () => {
    const db = world();
    db.seed("campaigns", "camp1", { tenantId: "ten_A", waitlistName: "Beta" });
    db.seed("campaigns", "camp2", { tenantId: "ten_A", waitlistName: "Gamma" });
    db.seed("campaigns", "other1", { tenantId: "ten_B", waitlistName: "Theirs" });
    await grant(db, "idea:camp2");
    await stop(db);
    await recordConsent(ctx, { personId: ADA_ID, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "confirmed_by_email", source: "confirm_link", at: T2 }, { db });
    memberTagNames = ["waitlist-camp1", "waitlist-camp2", "waitlist-other1", "yg-stop-ten_A"];
    checkOn();
    await grantInMailchimp(ctx, ADA, { db });
    expect(tagCalls()).toEqual([
      [
        { name: "yg-stop-ten_A", status: "inactive" },
        { name: "waitlist-camp2", status: "inactive" },
      ],
    ]);
  });

  it("keeps the stop tag while nothing is on, puts it back if it was lost, and never lifts a bounced or spam address", async () => {
    const stopped = world();
    await grant(stopped, "idea:camp1");
    await stop(stopped);
    expect(reconcileTags("ten_A", await inputsOf(stopped), ["waitlist-camp1", "yg-stop-ten_A"], ours)).toEqual([{ name: "waitlist-camp1", status: "inactive" }]);
    expect(reconcileTags("ten_A", await inputsOf(stopped), [], ours)).toEqual([{ name: "yg-stop-ten_A", status: "active" }]);
    const plain = world();
    await grant(plain, "idea:camp1");
    expect(reconcileTags("ten_A", await inputsOf(plain), ["waitlist-camp1"], ours)).toBeNull();
    const bounced = world();
    await stop(bounced);
    await recordConsent(ctx, { personId: ADA_ID, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "confirmed_by_email", source: "confirm_link", at: T2 }, { db: bounced });
    await suppressEmail(ctx, { email: ADA, reason: "hard_bounce", source: "mandrill-hard_bounce" }, bounced);
    expect(reconcileTags("ten_A", await inputsOf(bounced), ["yg-stop-ten_A"], ours)).toBeNull();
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

  it("with the check on: always the launch's tag AND NOT the brand's stop tag, made empty when nobody carries it yet", async () => {
    checkOn();
    const db = new FakeFirestore();
    await queued(db);
    await processEmailJobs(ctx, 25, db);
    const made = segments.find((x) => x.name === "yg-stop-ten_A")!;
    expect(calls.some((c) => c.method === "POST" && c.path === "/lists/aud1/segments")).toBe(true);
    expect(recipients()).toEqual({ list_id: "aud1", segment_opts: segmentOptsFor(11, made.id) });
    expect(db.raw("broadcasts", "b1")).toMatchObject({ status: "sent" });
  });

  it("with the check on: finds the tags past the first 1000, and never sends when the lookup fails", async () => {
    checkOn();
    segments = [...Array.from({ length: 1500 }, (_, i) => ({ id: 2000 + i, name: `waitlist-other${i}` })), { id: 11, name: "waitlist-camp1" }, { id: 99, name: "yg-stop-ten_A" }];
    const db = new FakeFirestore();
    await queued(db);
    await processEmailJobs(ctx, 25, db);
    expect(recipients()).toEqual({ list_id: "aud1", segment_opts: segmentOptsFor(11, 99) });
    // An outage: the job fails and retries, and no campaign is made.
    calls = [];
    segments = [{ id: 11, name: "waitlist-camp1" }];
    const down = new FakeFirestore();
    await queued(down);
    segmentsFail = true;
    await processEmailJobs(ctx, 25, down);
    expect(recipients()).toBeUndefined();
    expect(down.raw("email_jobs", "broadcast:b1")).toMatchObject({ status: "pending" });
    expect(String(down.raw("email_jobs", "broadcast:b1")?.lastError)).toMatch(/^no_audience_segment_for_launch|^stop_tag:/);
  });
});

describe("a webhook's batch of stops", () => {
  it("tags each brand's addresses with one segment call, after the batch", async () => {
    checkOn();
    const batch = new StopTagBatch();
    batch.add(ctx, "ada@example.com");
    batch.add(ctx, "BO@example.com");
    batch.add(ctx, "ada@example.com");
    expect(calls).toEqual([]);
    expect(await batch.flush({ deadlineMs: 2000 })).toEqual({ tagged: 2, missed: 0 });
    const posts = calls.filter((c) => c.method === "POST" && /\/segments\/\d+$/.test(c.path));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ members_to_add: ["ada@example.com", "bo@example.com"] });
    expect(batch.size).toBe(0);
  });

  it("never holds the request past its deadline, and leaves the rest to the re-tag script", async () => {
    checkOn();
    hang = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const batch = new StopTagBatch();
    batch.add(ctx, "ada@example.com");
    const started = Date.now();
    expect(await batch.flush({ deadlineMs: 50 })).toEqual({ tagged: 0, missed: 1 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(warn.mock.calls.map((c) => String(c[0])).join(" ")).not.toContain("@");
    warn.mockRestore();
  });

  it("does nothing while the check is off", async () => {
    const batch = new StopTagBatch();
    batch.add(ctx, "ada@example.com");
    expect(await batch.flush()).toEqual({ tagged: 0, missed: 0 });
    expect(calls).toEqual([]);
  });
});
