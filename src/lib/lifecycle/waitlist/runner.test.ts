import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { EmailMessage, EmailResult } from "@/lib/email";
import { suppressionDocId } from "@/lib/email/suppression";
import { setTenantEmailStyle } from "@/lib/tenant/control";
import { allocateVariant } from "@/lib/journey/allocation";
import type { Signup } from "@/lib/types/signup";
import type { WaitlistEnrolment } from "@/lib/types/lifecycle";
import { enrolUser } from "../enrol";
import { processEnrolment } from "../runner";
import { setLifecycleJourneyStatus } from "../service";
import { publishOnboarding, seedUser, sendStub, setJourneyStyle } from "../testing/fixtures";
import { enrolWaitlistSignup, releaseHeldWaitlistEnrolments } from "./enrol";
import { waitlistEnrolmentId } from "./ids";
import { drainWaitlistTenant, processWaitlistEnrolment } from "./runner";
import { CAMPAIGN_ID, publishWaitlist, seedLaunch, seedSignup, system, T0, TENANT_ID, welcomeDraft } from "./testing/fixtures";
import { personIdForAddress, personIdForSignup } from "@/lib/ontology/personRef";
import { recordConsent } from "@/lib/tenant";
import { metadataBytes, METADATA_LIMIT_BYTES } from "@/lib/email/mandrillWebhook";

/**
 * Waitlist journeys on the lifecycle engine (engine move D2): the runner sends
 * as the original engine does, with the lifecycle engine's guarantees. Every
 * address is on example.test; sends go to a stub.
 */

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

beforeEach(() => {
  vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://mk.test");
  vi.stubEnv("LIFECYCLE_MODE_CEILING", "test");
});
afterEach(() => vi.unstubAllEnvs());

async function world(
  opts: {
    people?: string[];
    draft?: ReturnType<typeof welcomeDraft>;
    mode?: "test" | "shadow" | "live";
    shadowInbox?: string | null;
    testEmails?: string[];
    caps?: { sendsPerDay: number; enrolmentsPerDay: number };
    signup?: Partial<Omit<Signup, "id" | "tenantId">>;
  } = {},
) {
  const db = new FakeFirestore();
  seedLaunch(db);
  const people = (opts.people ?? ["ada"]).map((p) => seedSignup(db, p, opts.signup));
  const { journey, version } = await publishWaitlist(db, {
    draft: opts.draft,
    mode: opts.mode,
    shadowInbox: opts.shadowInbox,
    testEmails: opts.testEmails,
    caps: opts.caps,
  });
  const campaign = (await forTenant(system, db).campaigns.getById(CAMPAIGN_ID))!;
  for (const signup of people) {
    const r = await enrolWaitlistSignup(system, { journey, version, campaign, signup, source: "trigger" }, { db, nowMs: T0 });
    expect(r.outcome).toBe("enrolled");
  }
  let now = T0;
  let result: (m: EmailMessage) => EmailResult = () => ({ sent: true, provider: "mandrill", id: "m_1" });
  const sends = sendStub((m) => result(m));
  const weekly = vi.fn(async () => ({ ok: true }));
  const deps = { db, now: () => now, send: sends.send, syncWeekly: weekly };
  const idOf = (p = people[0]!) => waitlistEnrolmentId(journey.id, p.id);
  const enrolment = async (p = people[0]!) => (await forTenant(system, db).waitlistEnrolments.getById(idOf(p)))!;
  const run = (p = people[0]!) => processWaitlistEnrolment(system, idOf(p), deps);
  return {
    db,
    journey,
    version,
    campaign,
    people,
    sent: sends.sent,
    weekly,
    deps,
    idOf,
    enrolment,
    run,
    setNow: (ms: number) => (now = ms),
    setResult: (r: (m: EmailMessage) => EmailResult) => (result = r),
  };
}

describe("waitlist journeys on the lifecycle engine", () => {
  it("sends the welcome at once, as the original engine does, then the next email a day after the previous step", async () => {
    const w = await world();
    expect(await w.run()).toBe("sent");
    expect(w.sent).toHaveLength(1);
    const m = w.sent[0]!;
    expect(m.to).toBe("ada@example.test");
    expect(m.subject).toBe("Welcome to Fernlight");
    expect(m.html).toContain("Hi Ada, you&#39;re #1.");
    expect(m.html).toContain("https://cdn.example.test/hero.png");
    expect(m.fromEmail).toBe("jez@sandbox.test");
    expect(m.track).toEqual({ opens: true, clicks: true });
    expect(m.tags).toEqual(["journey", "node-email1"]);
    expect(m.metadata).toMatchObject({ tenantId: TENANT_ID, campaignId: CAMPAIGN_ID, journeyId: w.journey.id, nodeId: "email1", signupId: "ada", variantId: "control", recipientKind: "signup" });
    expect(m.listUnsubscribe?.url).toMatch(/^https:\/\/mk\.test\/api\/unsubscribe\?u=/);

    const e = await w.enrolment();
    expect(e.cursor?.nodeId).toBe("cond1");
    expect(e.nextRunAt).toBe(iso(T0 + 24 * HOUR));
    const events = await forTenant(system, w.db).emailEvents.find({ where: [["journeyId", "==", w.journey.id]] });
    expect(events.map((x) => [x.type, x.campaignId, x.recipientKind, x.nodeId])).toEqual([["send", CAMPAIGN_ID, "signup", "email1"]]);
    expect(events[0]).not.toHaveProperty("test");

    // A day later: hasn't used the voice chat (missing = hasn't, as on the original engine) → the nudge.
    w.setNow(T0 + 24 * HOUR);
    expect(await w.run()).toBe("sent");
    expect(w.sent.map((x) => x.subject)).toEqual(["Welcome to Fernlight", "Try the voice chat"]);
    expect((await w.enrolment()).status).toBe("completed");
  });

  it("says on the send's row that it was a test, which isn't an email that went out", async () => {
    const w = await world({ mode: "test", testEmails: ["ada@example.test"] });
    expect(await w.run()).toBe("sent");
    expect(w.sent.map((m) => m.to)).toEqual(["ada@example.test"]);
    expect(w.db.dump("email_events")).toEqual([expect.objectContaining({ type: "send", test: true })]);
  });

  it("reads signup.* conditions like the original engine (someone who used the voice chat gets the other branch)", async () => {
    const w = await world({ signup: { aiConversation: { completed: true, transcript: [{ role: "user", text: "Faster invoicing, please." }] } } as Partial<Signup> });
    await w.run();
    w.setNow(T0 + 24 * HOUR);
    await w.run();
    expect(w.sent.map((x) => x.subject)).toEqual(["Welcome to Fernlight", "Thanks for chatting"]);
  });

  it("sends once when two runs race", async () => {
    const w = await world();
    const outcomes = await Promise.all([w.run(), w.run()]);
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
    expect(w.sent).toHaveLength(1);
  });

  it("records a send interrupted by a crash as unknown and never resends it", async () => {
    const w = await world();
    await forTenant(system, w.db).waitlistEnrolments.update(w.idOf(), {
      pendingSend: { nodeId: "email1", poolId: "p_email1", itemId: "control", at: iso(T0) },
    });
    expect(await w.run()).toBe("waiting");
    expect(w.sent).toHaveLength(0);
    const e = await w.enrolment();
    expect(e.sentItems).toMatchObject([{ nodeId: "email1", status: "unknown", reason: "interrupted" }]);
    expect(e.cursor?.nodeId).toBe("cond1");
  });

  it("records an ambiguous provider answer as unknown and moves on", async () => {
    const w = await world();
    w.setResult(() => ({ sent: false, provider: "mandrill", reason: "timeout", ambiguous: true }));
    expect(await w.run()).toBe("sent");
    expect((await w.enrolment()).sentItems).toMatchObject([{ status: "unknown" }]);
  });

  it("retries a definite failure later and gives the day's slot back", async () => {
    const w = await world();
    w.setResult(() => ({ sent: false, provider: "mandrill", reason: "rejected" }));
    expect(await w.run()).toBe("failed");
    const e = await w.enrolment();
    expect(e.failures).toBe(1);
    expect(e.cursor?.nodeId).toBe("email1");
    const counter = await forTenant(system, w.db).lifecycleCounters.getById(`${w.journey.id}_20260921`);
    expect(counter?.sends).toBe(0);
  });

  it("parks people while the journey is paused, still enrols newcomers, and releases everyone on resume", async () => {
    const w = await world();
    const paused = await setLifecycleJourneyStatus(system, w.journey.id, "paused", { db: w.db, nowMs: T0 });
    expect(paused.ok).toBe(true);
    expect(await w.run()).toBe("held");
    let e = await w.enrolment();
    expect(e).toMatchObject({ status: "active", nextRunAt: null, heldReason: "journey_paused" });
    expect(w.sent).toHaveLength(0);

    // A newcomer joins the paused journey and waits (owner decision 1).
    const grace = seedSignup(w.db, "grace");
    const journey = (await forTenant(system, w.db).lifecycleJourneys.getById(w.journey.id))!;
    const r = await enrolWaitlistSignup(system, { journey, version: w.version, campaign: w.campaign, signup: grace, source: "trigger" }, { db: w.db, nowMs: T0 });
    expect(r).toMatchObject({ outcome: "enrolled", held: true });
    expect((await drainWaitlistTenant(system, w.deps)).due).toBe(0);

    w.setNow(T0 + HOUR);
    const resumed = await setLifecycleJourneyStatus(system, w.journey.id, "active", { db: w.db, nowMs: T0 + HOUR });
    expect(resumed.ok && resumed.value.released).toEqual({ released: 2, expired: 0 });
    e = await w.enrolment();
    expect(e).toMatchObject({ heldReason: null, nextRunAt: iso(T0 + HOUR) });
    const drained = await drainWaitlistTenant(system, w.deps);
    expect(drained.outcomes.sent).toBe(2);
    expect(w.sent.map((m) => m.to).sort()).toEqual(["ada@example.test", "grace@example.test"]);
  });

  it("lets people held for more than 90 days leave on resume", async () => {
    const w = await world();
    await setLifecycleJourneyStatus(system, w.journey.id, "paused", { db: w.db, nowMs: T0 });
    await w.run();
    await forTenant(system, w.db).lifecycleJourneys.update(w.journey.id, { status: "active" });
    const summary = await releaseHeldWaitlistEnrolments(system, { id: w.journey.id, status: "active" }, { db: w.db, now: T0 + 91 * DAY });
    expect(summary).toEqual({ released: 0, expired: 1 });
    expect(await w.enrolment()).toMatchObject({ status: "exited", stopReason: "hold_expired" });
  });

  it("counts someone as held since their email came due, so one due months before a stopped brand opened never goes", async () => {
    const w = await world({ people: ["ada", "bo"] });
    await setLifecycleJourneyStatus(system, w.journey.id, "paused", { db: w.db, nowMs: T0 });
    // Nothing ran for 100 days: the brand was stopped. Bo's next email came due yesterday.
    const now = T0 + 100 * DAY;
    w.setNow(now);
    const id = (who: string) => waitlistEnrolmentId(w.journey.id, who);
    const enrolments = forTenant(system, w.db).waitlistEnrolments;
    await enrolments.update(id("bo"), { nextRunAt: iso(now - DAY) });
    const due = (await enrolments.getById(id("ada")))!.nextRunAt;
    expect((await drainWaitlistTenant(system, w.deps)).outcomes).toEqual({ held: 2 });
    expect(await enrolments.getById(id("ada"))).toMatchObject({ heldReason: "journey_paused", heldAt: due });
    expect(await enrolments.getById(id("bo"))).toMatchObject({ heldReason: "journey_paused", heldAt: iso(now - DAY) });
    const resumed = await setLifecycleJourneyStatus(system, w.journey.id, "active", { db: w.db, nowMs: now });
    expect(resumed.ok && resumed.value.released).toEqual({ released: 1, expired: 1 });
    await drainWaitlistTenant(system, w.deps);
    expect(w.sent.map((m) => m.to)).toEqual(["bo@example.test"]);
  });

  it("lets them leave too when it is turned on before the runner has parked them, and never emails one", async () => {
    const people = ["ada", "bo", "cy", "di"];
    const w = await world({ people });
    await setLifecycleJourneyStatus(system, w.journey.id, "paused", { db: w.db, nowMs: T0 });
    // Nothing ran for 100 days. Bo's next email came due 89 days ago, and a run is on Cy this minute.
    const now = T0 + 100 * DAY;
    w.setNow(now);
    const id = (who: string) => waitlistEnrolmentId(w.journey.id, who);
    const enrolments = forTenant(system, w.db).waitlistEnrolments;
    await enrolments.update(id("bo"), { nextRunAt: iso(now - 89 * DAY) });
    await enrolments.update(id("cy"), { leaseId: "l1", leaseUntil: iso(now + 60_000) });
    await enrolments.update(id("di"), { status: "completed", nextRunAt: null });
    const resumed = await setLifecycleJourneyStatus(system, w.journey.id, "active", { db: w.db, nowMs: now });
    expect(resumed.ok && resumed.value.released).toEqual({ released: 0, expired: 1 });
    expect(await enrolments.getById(id("ada"))).toMatchObject({ status: "exited", stopReason: "hold_expired", nextRunAt: null });
    expect((await enrolments.getById(id("cy")))?.status).toBe("active");
    expect((await enrolments.getById(id("di")))?.status).toBe("completed");
    await drainWaitlistTenant(system, w.deps);
    expect(w.sent.map((m) => m.to)).toEqual(["bo@example.test"]);
  });

  it("parks people while the launch is archived, and won't resume or publish it until it's restored", async () => {
    const w = await world();
    await forTenant(system, w.db).campaigns.update(CAMPAIGN_ID, { archivedAt: iso(T0) });
    expect(await w.run()).toBe("held");
    expect(await w.enrolment()).toMatchObject({ heldReason: "launch_archived", nextRunAt: null });
    await setLifecycleJourneyStatus(system, w.journey.id, "paused", { db: w.db, nowMs: T0 });
    const resumed = await setLifecycleJourneyStatus(system, w.journey.id, "active", { db: w.db, nowMs: T0 });
    expect(resumed).toMatchObject({ ok: false, status: 409, error: "launch_archived" });
  });

  it("holds everyone while the kill switch is off, touching nothing, and carries on when it's back on", async () => {
    const w = await world();
    vi.stubEnv("WAITLIST_ENGINE_ENABLED", "false");
    const before = await w.enrolment();
    expect(await w.run()).toBe("held");
    expect(await drainWaitlistTenant(system, w.deps)).toEqual({ due: 0, outcomes: {}, deferred: 0 });
    expect(await w.enrolment()).toEqual(before);
    expect(w.sent).toHaveLength(0);
    vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
    expect(await w.run()).toBe("sent");
  });

  it("sends live with the prod ceiling at test, while a product journey stays held", async () => {
    const w = await world();
    expect(await w.run()).toBe("sent");
    expect(w.sent[0]!.to).toBe("ada@example.test");

    const { journey, version } = await publishOnboarding(w.db, { mode: "live" });
    const user = seedUser(w.db, "alex");
    const r = await enrolUser(system, { journey, version, user, source: "trigger", anchorAt: iso(T0) }, { db: w.db, nowMs: T0 });
    expect(r.outcome).toBe("enrolled");
    const productSends = sendStub();
    const outcome = await processEnrolment(system, r.outcome === "enrolled" ? r.enrolmentId : "", {
      db: w.db,
      now: () => T0 + 15 * 60_000,
      send: productSends.send,
      fetchContext: async () => ({ ok: false, error: "timeout", latencyMs: 1 }),
    });
    expect(outcome).toBe("held");
    expect(productSends.sent).toHaveLength(0);
  });

  it("never drops anyone over the daily cap: the next person waits for tomorrow", async () => {
    const w = await world({ people: ["ada", "grace"], caps: { sendsPerDay: 1, enrolmentsPerDay: 1 } });
    expect(await w.run(w.people[0])).toBe("sent");
    expect(await w.run(w.people[1])).toBe("held");
    const e = await w.enrolment(w.people[1]);
    expect(e).toMatchObject({ status: "active", nextRunAt: "2026-09-22T00:00:00.000Z" });
    w.setNow(Date.parse("2026-09-22T00:00:00.000Z"));
    expect(await w.run(w.people[1])).toBe("sent");
  });

  it("stops for people who are unverified or unsubscribed, and removes a deleted person's enrolment", async () => {
    const w = await world({ people: ["ada", "grace", "lin"] });
    await forTenant(system, w.db).signups.update("ada", { status: "offboarded" });
    w.db.seed("email_suppressions", suppressionDocId(TENANT_ID, "grace@example.test"), { tenantId: TENANT_ID, email: "grace@example.test", reason: "unsubscribe" });
    await forTenant(system, w.db).signups.delete("lin");
    expect(await w.run(w.people[0])).toBe("exited");
    expect(await w.run(w.people[1])).toBe("exited");
    expect(await w.run(w.people[2])).toBe("exited");
    expect((await w.enrolment(w.people[0])).stopReason).toBe("not_verified");
    expect((await w.enrolment(w.people[1])).stopReason).toBe("unsubscribed");
    expect(await forTenant(system, w.db).waitlistEnrolments.getById(w.idOf(w.people[2]))).toBeNull();
    expect(w.sent).toHaveLength(0);
  });

  it("stops for someone the original engine emails", async () => {
    const w = await world();
    await forTenant(system, w.db).signups.update("ada", { journeyEngine: "legacy" });
    expect(await w.run()).toBe("exited");
    expect((await w.enrolment()).stopReason).toBe("on_original_engine");
    expect(w.sent).toHaveLength(0);
  });

  it("gives each person the same A/B arm as the original engine, and everyone the promoted winner", async () => {
    const people = ["ada", "grace", "lin", "noor", "omar", "priya", "quinn", "rosa"];
    const w = await world({ people, draft: welcomeDraft({ abTest: { splitPercent: 50 } }) });
    for (const p of w.people) await w.run(p);
    const legacy = { enabled: true, status: "running" as const, splitPercent: 50, variants: [{ variantId: "var_b", subject: "", body: "" }] };
    for (const [i, p] of w.people.entries()) {
      const expected = allocateVariant("email1", p.id, legacy).variantId;
      expect(w.sent[i]!.metadata?.variantId).toBe(expected);
    }
    expect(new Set(w.sent.map((m) => m.metadata?.variantId))).toEqual(new Set(["control", "var_b"]));

    await forTenant(system, w.db).lifecycleJourneys.update(w.journey.id, { abWinners: { p_email1: "var_b" } });
    const late = seedSignup(w.db, "sam");
    const journey = (await forTenant(system, w.db).lifecycleJourneys.getById(w.journey.id))!;
    await enrolWaitlistSignup(system, { journey, version: w.version, campaign: w.campaign, signup: late, source: "trigger" }, { db: w.db, nowMs: T0 });
    await w.run(late);
    expect(w.sent.at(-1)!.metadata?.variantId).toBe("var_b");
  });

  it("hands people to the weekly newsletter at a weekly exit", async () => {
    const w = await world({ draft: welcomeDraft({ exitTarget: "weekly" }) });
    await w.run();
    w.setNow(T0 + 24 * HOUR);
    await w.run();
    expect(w.weekly).toHaveBeenCalledTimes(1);
    expect((await w.enrolment()).status).toBe("completed");
  });

  it("rehearses in shadow: only the shadow inbox gets mail, with no unsubscribe token or attribution, and nobody is stamped", async () => {
    const w = await world({ people: [] });
    await forTenant(system, w.db).lifecycleJourneys.update(w.journey.id, { shadowInbox: "jez@sandbox.test" });
    const journey = (await forTenant(system, w.db).lifecycleJourneys.getById(w.journey.id))!;
    const ada = seedSignup(w.db, "ada", { journeyEngine: "legacy" });
    const r = await enrolWaitlistSignup(system, { journey, version: w.version, campaign: w.campaign, signup: ada, source: "backfill", rehearsal: true }, { db: w.db, nowMs: T0 });
    expect(r.outcome).toBe("enrolled");
    const id = r.outcome === "enrolled" ? r.enrolmentId : "";
    expect(await processWaitlistEnrolment(system, id, w.deps)).toBe("sent");
    const m = w.sent[0]!;
    expect(m.to).toBe("jez@sandbox.test");
    expect(m.listUnsubscribe).toBeUndefined();
    expect(m.metadata).toBeUndefined();
    expect(m.tags).toEqual(["lifecycle-shadow"]);
    expect((await forTenant(system, w.db).signups.getById("ada"))!.journeyEngine).toBe("legacy");
    expect(await forTenant(system, w.db).emailEvents.find({})).toHaveLength(0);
  });

  it("keeps the enrolment's version when the journey is republished", async () => {
    const w = await world();
    const e: WaitlistEnrolment = await w.enrolment();
    expect(e.versionId).toBe(w.version.id);
  });
});

// Pinned byte-for-byte: a launch's welcome on this engine, for a tenant with an Email style and a
// journey with no style of its own, must stay exactly this. The signed unsubscribe token carries
// the signing time, so it's masked.
describe("waitlist journeys on the lifecycle engine: today's styled send", () => {
  const STYLE = {
    logo: { id: "logo_1", filename: "0f8fad5b-d9cb-469f-a165-70867728950e.png", width: 120, height: 40 },
    companyName: null,
    headerColor: "#0b1f3a",
    accentColor: "#1d4ed8",
  };
  const masked = (s: string | undefined) => (s ?? "").replace(/([?&]u=)[^"&\s)]+/g, "$1<token>");

  it("pins the welcome's html and text", async () => {
    const w = await world();
    await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
    expect(await w.run()).toBe("sent");
    expect(masked(w.sent[0]!.html)).toMatchInlineSnapshot(`
      "<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"></head><body style="margin:0;background:#f6f6f6">
        <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#ffffff">Hi Ada, you&#39;re #1. This email was sent by Jez at Sandbox. Manage preferences &nbsp;|&nbsp; Unsubscribe &nbsp;|&nbsp; Privacy Policy</div><!--[if mso]><table role="presentation" width="608" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]--><table role="presentation" width="100%" align="center" cellpadding="0" cellspacing="0" bgcolor="#0b1f3a" style="width:100%;max-width:608px;margin:0 auto;background-color:#0b1f3a"><tr><td bgcolor="#0b1f3a" align="left" style="padding:16px 24px;background-color:#0b1f3a"><img src="https://mk.test/api/brand-logo/ten_life/0f8fad5b-d9cb-469f-a165-70867728950e.png" width="120" height="40" alt="Jez at Sandbox" style="display:block;width:120px;height:40px;border:0;outline:none;text-decoration:none;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:18px;line-height:1.3;font-weight:700;color:#ffffff" /></td></tr></table><!--[if mso]></td></tr></table><![endif]-->
        <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111;background:#fff">
          <img src="https://cdn.example.test/hero.png" alt="" style="display:block;width:100%;max-width:560px;border-radius:12px;margin:0 0 20px"/>
          <p>Hi Ada, you&#39;re #1.</p><div data-vzb-footer="1" style="text-align:center;margin:28px 0 0;padding-top:20px;border-top:1px solid #ededed;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:12px;line-height:1.7;color:#999999">This email was sent by Jez at Sandbox.<br /><a href="https://mk.test/unsubscribe?u=<token>" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Manage preferences</a> &nbsp;|&nbsp; <a href="https://mk.test/unsubscribe?u=<token>" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Unsubscribe</a> &nbsp;|&nbsp; <a href="https://sandbox.test/privacy" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Privacy Policy</a></div>
        </div>
      </body></html>"
    `);
    expect(masked(w.sent[0]!.text)).toMatchInlineSnapshot(`
      "Hi Ada, you're #1.
      This email was sent by Jez at Sandbox.
      Manage preferences (https://mk.test/unsubscribe?u=<token>) | Unsubscribe (https://mk.test/unsubscribe?u=<token>) | Privacy Policy (https://sandbox.test/privacy)"
    `);
  });
});

// A launch's welcome journey on this engine in its own look: live from Publish, for everyone
// already part-way through too. The original engine has no journey style.
describe("waitlist journeys on the lifecycle engine: a journey's own style", () => {
  const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e.png";
  const STYLE = {
    logo: { id: "logo_1", filename: FILE, width: 120, height: 40 },
    companyName: null,
    headerColor: "#0b1f3a",
    accentColor: "#1d4ed8",
  };
  const CUSTOM = { headerColor: "#14532d", accentColor: "#c2410c" };
  const masked = (s: string | undefined) => (s ?? "").replace(/([?&]u=)[^"&\s)]+/g, "$1<token>");

  /** A styled tenant's launch, with Custom in its welcome journey's draft (published unless told not to). */
  async function styled(custom?: { publish?: boolean }) {
    const w = await world();
    await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
    if (custom) await setJourneyStyle(w.db, w.journey.id, CUSTOM, { publish: custom.publish, nowMs: T0 - HOUR / 2 });
    return w;
  }
  /** The welcome a launch on the brand's style sends today (pinned above). */
  async function brandWelcome(): Promise<EmailMessage> {
    const w = await styled();
    expect(await w.run()).toBe("sent");
    return w.sent[0]!;
  }

  it("a Custom style saved in the draft only keeps the brand's look", async () => {
    const w = await styled({ publish: false });
    expect(await w.run()).toBe("sent");
    expect(masked(w.sent[0]!.html)).toBe(masked((await brandWelcome()).html));
  });

  it("after publishing, someone still on v1 gets Custom on their next email", async () => {
    const w = await styled();
    expect(await w.run()).toBe("sent");
    await setJourneyStyle(w.db, w.journey.id, CUSTOM, { nowMs: T0 + HOUR });
    expect((await w.enrolment()).versionId).toBe(w.version.id);
    w.setNow(T0 + 24 * HOUR);
    expect(await w.run()).toBe("sent");
    const [before, after] = w.sent;
    expect(before!.html).toContain('bgcolor="#0b1f3a"');
    expect(after!.subject).toBe("Try the voice chat");
    expect(after!.html).toContain(`<td bgcolor="${CUSTOM.headerColor}" align="left"`);
    expect(after!.html).toContain(`src="https://mk.test/api/brand-logo/${TENANT_ID}/${FILE}"`);
    expect(after!.html).not.toContain("#0b1f3a");
    expect(after!.text).not.toContain(CUSTOM.headerColor);
  });
});

describe("the hour a waitlist journey's email went (RULE_RESULTS_KEPT_ENABLED)", () => {
  it("is on the person's place in the journey and on the send record, in the journey's zone, and nowhere with the switch off", async () => {
    vi.stubEnv("EMAIL_SEND_RECORDS_ENABLED", "true");
    const off = await world();
    await off.run();
    expect((await off.enrolment()).sentItems[0]).not.toHaveProperty("hour");
    expect(off.db.dump("email_sends")[0]).not.toHaveProperty("hour");
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
    const w = await world();
    expect(await w.run()).toBe("sent");
    const zone = w.version.settings.sendPolicy.fallbackTimezone;
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(T0));
    expect((await w.enrolment()).sentItems).toEqual([expect.objectContaining({ hour })]);
    expect((await w.enrolment()).sentItems[0]).not.toHaveProperty("insightId");
    expect(w.db.dump("email_sends")).toEqual([expect.objectContaining({ hour })]);
  });
});

describe("the person on a waitlist journey's send (ONTOLOGY_PERSON_IDS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("EMAIL_SEND_RECORDS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });

  it("is on the send record and the send row, never in the metadata", async () => {
    const w = await world();
    expect(await w.run()).toBe("sent");
    const person = personIdForSignup(TENANT_ID, { email: "ada@example.test", phone: null });
    const m = w.sent[0]!;
    expect(Object.keys(m.metadata ?? {})).toEqual(["t", "s"]);
    expect(JSON.stringify(m.metadata)).not.toContain("ct_");
    expect(metadataBytes(m.metadata!)).toBeLessThanOrEqual(METADATA_LIMIT_BYTES);
    expect(w.db.raw("email_sends", m.metadata!.s!)).toMatchObject({ engine: "waitlist_v2", signupId: "ada", personId: person });
    expect(w.db.dump("email_events")).toEqual([expect.objectContaining({ type: "send", signupId: "ada", personId: person })]);
  });

  it("is nowhere for a shadow rehearsal", async () => {
    const w = await world({ people: [] });
    await forTenant(system, w.db).lifecycleJourneys.update(w.journey.id, { shadowInbox: "jez@sandbox.test" });
    const journey = (await forTenant(system, w.db).lifecycleJourneys.getById(w.journey.id))!;
    const ada = seedSignup(w.db, "ada", { journeyEngine: "legacy" });
    const r = await enrolWaitlistSignup(system, { journey, version: w.version, campaign: w.campaign, signup: ada, source: "backfill", rehearsal: true }, { db: w.db, nowMs: T0 });
    const id = r.outcome === "enrolled" ? r.enrolmentId : "";
    expect(await processWaitlistEnrolment(system, id, w.deps)).toBe("sent");
    expect(w.db.dump("email_sends")).toHaveLength(0);
    expect(w.db.dump("email_events")).toHaveLength(0);
    expect(w.db.raw("waitlist_enrolments", id)).not.toHaveProperty("personId");
  });

  it("is not written while the switch is off", async () => {
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const w = await world();
    await w.run();
    expect(w.db.dump("email_sends")[0]).not.toHaveProperty("personId");
    expect(w.db.dump("email_events")[0]).not.toHaveProperty("personId");
  });
});

describe("the consent check (piece F2)", () => {
  const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
  const on = (s: string) => {
    for (const x of RECORD) vi.stubEnv(x, "true");
    vi.stubEnv(s, "true");
  };
  async function withRecord(w: Awaited<ReturnType<typeof world>>, changes: Array<"grant" | "stop">) {
    const email = "ada@example.test";
    const personId = personIdForAddress(TENANT_ID, email)!;
    w.db.seed("contacts", personId, { tenantId: TENANT_ID, contactKey: email, email, campaigns: [], createdAt: iso(T0) });
    for (const [i, c] of changes.entries()) {
      const at = iso(T0 - DAY + i * HOUR);
      if (c === "grant") await recordConsent(system, { personId, purpose: "marketing_email", scope: `idea:${CAMPAIGN_ID}`, state: "granted", basis: "consent", how: "signed_up", source: "sign_up_form", at }, { db: w.db });
      else await recordConsent(system, { personId, stop: "brand", how: "unsubscribed", source: "one_click", at }, { db: w.db });
    }
  }

  it("shadow: the welcome goes as today, and only the disagreement is counted", async () => {
    on("CONSENT_CHECK_SHADOW_ENABLED");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const w = await world();
    expect(await w.run()).toBe("sent");
    expect(info.mock.calls.map((c) => String(c[0]))).toEqual([`[consent-shadow] {"tenant":"${TENANT_ID}","path":"waitlist_journey","way":"check_skips","why":"never_agreed","n":1}`]);
    info.mockRestore();
  });

  it("check: a confirmed sign-up with nothing on the record is written again from the sign-up, or waits", async () => {
    on("CONSENT_CHECK_ENABLED");
    const never = await world();
    await withRecord(never, []);
    expect(await never.run()).toBe("sent");
    // No person record to write it on: it waits for one, never stopped for it.
    const waiting = await world();
    expect(await waiting.run()).toBe("held");
    expect(await waiting.enrolment()).toMatchObject({ status: "active" });
    expect((await waiting.enrolment()).log.at(-1)).toMatchObject({ event: "consent_missing" });
    expect(waiting.sent).toHaveLength(0);
  });

  it("check: the wait is 7 days from the first hold, kept once, then the enrolment stops with why", async () => {
    on("CONSENT_CHECK_ENABLED");
    const w = await world();
    expect(await w.run()).toBe("held");
    expect((await w.enrolment()).consentHeldSince).toBe(iso(T0));
    // Later holds keep the first hold's time.
    w.setNow(T0 + DAY);
    expect(await w.run()).toBe("held");
    w.setNow(T0 + 6 * DAY);
    expect(await w.run()).toBe("held");
    expect(await w.enrolment()).toMatchObject({ status: "active", consentHeldSince: iso(T0) });
    // Day 7: it stops the normal way for a consent skip.
    w.setNow(T0 + 7 * DAY);
    expect(await w.run()).toBe("exited");
    expect(await w.enrolment()).toMatchObject({ status: "exited", stopReason: "consent: never_agreed" });
    expect(w.sent).toHaveLength(0);
  });

  it("check: once the record answers, the first hold's time is cleared", async () => {
    on("CONSENT_CHECK_ENABLED");
    const w = await world();
    expect(await w.run()).toBe("held");
    await withRecord(w, ["grant"]);
    w.setNow(T0 + DAY);
    expect(await w.run()).toBe("sent");
    expect((await w.enrolment()).consentHeldSince).toBeNull();
  });

  it("check: the record decides, and the stop keeps why", async () => {
    on("CONSENT_CHECK_ENABLED");

    const agreed = await world();
    await withRecord(agreed, ["grant"]);
    expect(await agreed.run()).toBe("sent");

    const stopped = await world();
    await withRecord(stopped, ["grant", "stop"]);
    expect(await stopped.run()).toBe("exited");
    expect((await stopped.enrolment()).stopReason).toBe("consent: unsubscribed");
  });
});
