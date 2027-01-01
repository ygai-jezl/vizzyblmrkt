import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { LOOP_DAYS } from "@/lib/tenant/loops";
import { forTenant } from "@/lib/tenant";
import { setTenantEmailStyle } from "@/lib/tenant/control";
import { suppressEmailCategory } from "@/lib/email/suppression";
import type { EmailResult } from "@/lib/email";
import type { ProductContext } from "@/lib/connect/protocol";
import type { DeliveryMode } from "@/lib/types/lifecycle";
import { eraseProductUserHistory } from "@/lib/connect/erase";
import { enrolUser, enrolmentDocId, counterDocId } from "./enrol";
import { personIdForAddress, personIdForProductUser } from "@/lib/ontology/personRef";
import { recordConsent } from "@/lib/tenant";
import { processEnrolment, RunCache, runEnrolmentNow } from "./runner";
import { WHATS_NEW_ON, whatsNewDraftRow } from "@/lib/whatsNew/testing/drafts";
import { publishLifecycleJourney, saveLifecycleDraft, setLifecycleJourneyStatus } from "./service";
import {
  CONNECTION_ID,
  STEPS,
  T0,
  TENANT_ID,
  contextStub,
  ctx,
  productContext,
  publishOnboarding,
  seedUser,
  seedWorld,
  sendStub,
  setJourneyStyle,
  system,
} from "./testing/fixtures";

const MIN = 60_000;
const HOUR = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const ALL_DONE = STEPS.map((s) => s.id);

beforeEach(() => {
  process.env.EMAIL_LINK_ORIGIN = "https://mk.test";
  process.env.LIFECYCLE_MODE_CEILING = "live";
});
afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.EMAIL_LINK_ORIGIN;
  delete process.env.LIFECYCLE_MODE_CEILING;
});

async function world(
  opts: {
    mode?: DeliveryMode;
    users?: string[];
    testUserIds?: string[];
    shadowInbox?: string | null;
    caps?: { sendsPerDay: number; enrolmentsPerDay: number };
    consent?: "consent" | "none";
    /** Every email after the welcome is marketing (the template's are all service). */
    marketing?: boolean;
  } = {},
) {
  const db = new FakeFirestore();
  seedWorld(db);
  const users = (opts.users ?? ["alex"]).map((u) =>
    seedUser(db, u, opts.consent === "none" ? { consent: { basis: "none", assertedBasis: "none", source: null, at: iso(T0) } } : {}),
  );
  const { journey, version } = await publishOnboarding(db, {
    mode: opts.mode ?? "test",
    testUserIds: opts.testUserIds ?? users.map((u) => u.externalUserId),
    shadowInbox: opts.shadowInbox,
    caps: opts.caps,
    marketing: opts.marketing,
  });
  for (const user of users) {
    const r = await enrolUser(system, { journey, version, user, source: "trigger", anchorAt: iso(T0) }, { db, nowMs: T0 });
    expect(r.outcome).toBe("enrolled");
  }

  let now = T0;
  let context: ProductContext | null = productContext();
  let result: (m: unknown) => EmailResult = () => ({ sent: true, provider: "mandrill", id: "m_1" });
  const ctxStub = contextStub(() => context);
  const sends = sendStub((m) => result(m));
  const deps = { db, now: () => now, send: sends.send, fetchContext: ctxStub.fetchContext };
  const idOf = (u = users[0]!) => enrolmentDocId(journey.id, u.id);
  return {
    db,
    journey,
    users,
    sent: sends.sent,
    contextCalls: ctxStub.calls,
    deps,
    setNow: (ms: number) => (now = ms),
    setContext: (c: ProductContext | null) => (context = c),
    setResult: (r: (m: unknown) => EmailResult) => (result = r),
    get: async (u = users[0]!) => (await forTenant(system, db).lifecycleEnrolments.getById(idOf(u)))!,
    run: (at: number, u = users[0]!) => {
      now = at;
      return processEnrolment(system, idOf(u), deps);
    },
  };
}

/** Enrol → the welcome goes out 15 minutes after sign-up. Returns the next run time. */
async function throughWelcome(w: Awaited<ReturnType<typeof world>>): Promise<number> {
  expect(await w.run(T0)).toBe("waiting");
  expect(await w.run(T0 + 15 * MIN)).toBe("sent");
  return Date.parse((await w.get()).nextRunAt!);
}

describe("lifecycle runner", () => {
  it("sends the welcome 15 minutes after sign-up, then waits for the next business morning", async () => {
    const w = await world();
    expect(await w.run(T0)).toBe("waiting");
    expect(w.contextCalls).toHaveLength(0); // a run that only reaches a wait never calls the product
    let e = await w.get();
    expect(e.cursor).toEqual({ nodeId: "email_welcome" });
    expect(e.nextRunAt).toBe(iso(T0 + 15 * MIN));

    expect(await w.run(T0 + 15 * MIN)).toBe("sent");
    expect(w.contextCalls).toEqual([{ userId: "alex", purpose: "send" }]);
    const m = w.sent[0]!;
    expect(m).toMatchObject({
      to: "alex@customer.test",
      subject: "Welcome to Sandbox, Alex",
      fromEmail: "jez@sandbox.test",
      fromName: "Jez at Sandbox",
      replyTo: "jez@sandbox.test",
      track: { opens: false, clicks: false },
      tags: ["lifecycle"],
      metadata: {
        tenantId: "ten_life",
        nodeId: "email_welcome",
        variantId: "w",
        campaignId: "",
        recipientKind: "product_user",
        connectionId: CONNECTION_ID,
        signupId: w.users[0]!.id,
      },
    });
    expect(m.listUnsubscribe?.url).toMatch(/^https:\/\/mk\.test\/api\/unsubscribe\?u=/);
    expect(m.html).toContain("☐");
    expect(m.html).toContain("1 High Street, London");
    expect(m.text).toContain("Unsubscribe (https://mk.test/unsubscribe?u=");

    e = await w.get();
    expect(e.sentItems).toMatchObject([{ nodeId: "email_welcome", poolId: "welcome", itemId: "w", status: "sent", mode: "test" }]);
    expect(e.pendingSend).toBeNull();
    expect(e.leaseId).toBeNull();
    expect(e.cursor).toEqual({ nodeId: "cond_1" });
    // Tuesday 22 Sep, inside the 09:00–10:30 London window.
    const next = Date.parse(e.nextRunAt!);
    expect(next).toBeGreaterThanOrEqual(Date.parse("2026-09-22T08:00:00Z"));
    expect(next).toBeLessThan(Date.parse("2026-09-22T09:30:00Z"));

    const events = await forTenant(system, w.db).emailEvents.find();
    // It is a test's, and says whether a click in it would be known.
    expect(events).toMatchObject([{ type: "send", variantId: "w", recipientKind: "product_user", campaignId: "", test: true, clicksTracked: false }]);
  });

  it("says a founder's brand comes through this copy until its domain is verified, and nowhere in the email itself", async () => {
    vi.stubEnv("EMAIL_FROM", "YouGrow <hello@copy.example>");
    const w = await world();
    const brand = w.db.raw("tenants", "ten_life") as { emailSenderConfig: Record<string, unknown> };
    // Made with a sign-up link (Work task 81), and its domain is no longer verified.
    w.db.seed("tenants", "ten_life", { ...brand, signupLink: { id: `sul_${"a".repeat(20)}` }, emailSenderConfig: { ...brand.emailSenderConfig, domains: [{ domain: "sandbox.test", status: "pending", addedAt: iso(T0) }] } });
    await throughWelcome(w);
    expect(w.sent[0]).toMatchObject({ fromEmail: undefined, fromName: "Jez at Sandbox via YouGrow" });
    expect(`${w.sent[0]!.html}${w.sent[0]!.text}`).not.toContain("via YouGrow");
  });

  it("switches to education once onboarding is complete, with the product's insight", async () => {
    const w = await world();
    const next = await throughWelcome(w);
    w.setContext(productContext({ done: ALL_DONE }));
    expect(await w.run(next)).toBe("sent");
    expect(w.sent[1]!.subject).toBe("How to read your first results");
    expect(w.sent[1]!.html).toContain("ChatGPT mentioned you in 3 of 10 answers.");
    const e = await w.get();
    expect(e.sentItems.map((s) => s.itemId)).toEqual(["w", "e1"]);
    expect(e.usedInsightIds).toEqual(["i_sov"]);
    expect(e.cursor).toEqual({ nodeId: "cond_2" });
  });

  it("nudges towards the exact next step while onboarding is incomplete", async () => {
    const w = await world();
    const next = await throughWelcome(w);
    w.setContext(
      productContext({
        done: ["create_brand"],
        nextStep: { id: "run_audit", label: "Run an audit", url: "https://app.example.com/audits?new=1" },
      }),
    );
    await w.run(next);
    const m = w.sent[1]!;
    expect(m.subject).toBe("Your next step: Run an audit");
    expect(m.html).toContain('href="https://app.example.com/audits?new=1"');
    // The insight that supports the next step wins over a heavier one.
    expect(m.html).toContain("Your audit found 4 quick fixes.");
  });

  it("falls back to the stored profile when the product can't be reached", async () => {
    const w = await world();
    const next = await throughWelcome(w);
    w.setContext(null);
    expect(await w.run(next)).toBe("sent");
    const m = w.sent[1]!;
    expect(m.subject).toBe("Your next step: Add your brand");
    expect(m.html).not.toContain("ChatGPT mentioned you");
    const e = await w.get();
    expect(e.log.some((l) => l.event === "context_unavailable")).toBe(true);
  });

  it("two overlapping runs send exactly once", async () => {
    const w = await world();
    await w.run(T0);
    w.setNow(T0 + 15 * MIN);
    const id = enrolmentDocId(w.journey.id, w.users[0]!.id);
    const outcomes = await Promise.all([processEnrolment(system, id, w.deps), processEnrolment(system, id, w.deps)]);
    expect(outcomes.sort()).toEqual(["not_due", "sent"]);
    expect(w.sent).toHaveLength(1);
  });

  it("a send interrupted mid-flight is recorded as unknown and never resent", async () => {
    const w = await world();
    await w.run(T0);
    const id = enrolmentDocId(w.journey.id, w.users[0]!.id);
    await forTenant(system, w.db).lifecycleEnrolments.update(id, {
      pendingSend: { nodeId: "email_welcome", poolId: "welcome", itemId: "w", at: iso(T0 + 15 * MIN) },
      leaseId: "crashed",
      leaseUntil: iso(T0 + 18 * MIN),
    });
    expect(await w.run(T0 + 17 * MIN)).toBe("not_due"); // still leased by the crashed run
    expect(await w.run(T0 + 19 * MIN)).toBe("waiting");
    expect(w.sent).toHaveLength(0);
    const e = await w.get();
    expect(e.sentItems).toMatchObject([{ itemId: "w", status: "unknown", reason: "interrupted" }]);
    expect(e.pendingSend).toBeNull();
    expect(e.cursor).toEqual({ nodeId: "cond_1" });
  });

  it("an ambiguous provider answer counts as sent-unknown and moves on", async () => {
    const w = await world();
    w.setResult(() => ({ sent: false, provider: "mandrill", ambiguous: true, reason: "timeout" }));
    await w.run(T0);
    expect(await w.run(T0 + 15 * MIN)).toBe("sent");
    const e = await w.get();
    expect(e.sentItems).toMatchObject([{ itemId: "w", status: "unknown", reason: "timeout" }]);
    expect(e.cursor).toEqual({ nodeId: "cond_1" });
    expect(await forTenant(system, w.db).emailEvents.find()).toHaveLength(0);
  });

  it("a definite failure gives the day's slot back and retries later", async () => {
    const w = await world();
    w.setResult(() => ({ sent: false, provider: "mandrill", reason: "http_400" }));
    await w.run(T0);
    expect(await w.run(T0 + 15 * MIN)).toBe("failed");
    let e = await w.get();
    expect(e).toMatchObject({ failures: 1, pendingSend: null, cursor: { nodeId: "email_welcome" }, nextRunAt: iso(T0 + 20 * MIN) });
    const counter = await forTenant(system, w.db).lifecycleCounters.getById(counterDocId(w.journey.id, T0));
    expect(counter?.sends).toBe(0);

    w.setResult(() => ({ sent: true, provider: "mandrill", id: "m_2" }));
    expect(await w.run(T0 + 20 * MIN)).toBe("sent");
    e = await w.get();
    expect(e.failures).toBe(0);
    expect(e.sentItems.map((s) => s.status)).toEqual(["sent"]);
  });

  it("an unsubscribe from the category ends the journey", async () => {
    const w = await world();
    const next = await throughWelcome(w);
    await suppressEmailCategory(system, { email: "alex@customer.test", category: "onboarding", source: "list-unsubscribe" }, w.db);
    expect(await w.run(next)).toBe("exited");
    expect(await w.get()).toMatchObject({ status: "exited", stopReason: "unsubscribed", cursor: null, nextRunAt: null });
    expect(w.sent).toHaveLength(1);
  });

  it("sends every getting started email to someone who never agreed to marketing", async () => {
    const w = await world({ consent: "none" });
    await throughWelcome(w);
    for (let i = 0; i < 40 && (await w.get()).status === "active"; i++) await w.run(Date.parse((await w.get()).nextRunAt!));
    const e = await w.get();
    expect(e.sentItems.map((s) => s.status)).toEqual(Array(5).fill("sent"));
    expect(w.sent).toHaveLength(5);
    expect(e.log.some((l) => l.event === "waiting_for_consent")).toBe(false);
  });

  it("without a marketing basis only the (service) welcome goes out; the rest waits for consent", async () => {
    const w = await world({ consent: "none", marketing: true });
    const next = await throughWelcome(w);
    expect(await w.run(next)).toBe("held");
    let e = await w.get();
    expect(e.log.at(-1)).toMatchObject({ event: "waiting_for_consent" });
    expect(e.cursor).toEqual({ nodeId: "cond_1" }); // conditions are re-checked next time
    const retry = Date.parse(e.nextRunAt!);
    expect(retry).toBeGreaterThan(next + 12 * HOUR);

    await forTenant(system, w.db).productUsers.update(w.users[0]!.id, {
      consent: { basis: "consent", assertedBasis: "consent", source: "in_app", at: iso(next) },
    });
    expect(await w.run(retry)).toBe("sent");
    e = await w.get();
    expect(e.sentItems.map((s) => s.itemId)).toEqual(["w", "r1"]);
  });

  it("test mode only enrols listed test users", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const stranger = seedUser(db, "stranger");
    const { journey, version } = await publishOnboarding(db, { mode: "test", testUserIds: ["someone_else"] });
    const r = await enrolUser(system, { journey, version, user: stranger, source: "trigger", anchorAt: iso(T0) }, { db, nowMs: T0 });
    expect(r).toEqual({ outcome: "skipped", reason: "not_a_test_recipient" });
  });

  it("the environment's mode ceiling holds a live journey's real users", async () => {
    const w = await world({ mode: "live", testUserIds: [] });
    delete process.env.LIFECYCLE_MODE_CEILING; // unset = test
    await w.run(T0);
    expect(await w.run(T0 + 15 * MIN)).toBe("held");
    const e = await w.get();
    expect(e.log.at(-1)).toMatchObject({ event: "mode_blocked" });
    expect(e.nextRunAt).toBe(iso(T0 + 45 * MIN));
    expect(w.sent).toHaveLength(0);
  });

  it("shadow mode mails the shadow inbox with a banner and no real unsubscribe token", async () => {
    const w = await world({ mode: "shadow", shadowInbox: "jez@sandbox.test", testUserIds: [] });
    await w.run(T0);
    expect(await w.run(T0 + 15 * MIN)).toBe("sent");
    const m = w.sent[0]!;
    expect(m.to).toBe("jez@sandbox.test");
    expect(m.html).toContain("Shadow mode");
    expect(m.html).toContain("alex@customer.test");
    expect(m.listUnsubscribe).toBeUndefined();
    expect(m.metadata).toBeUndefined();
    expect(m.html).not.toContain("/unsubscribe?u=");
    expect(await forTenant(system, w.db).emailEvents.find()).toHaveLength(0);
    expect((await w.get()).sentItems[0]).toMatchObject({ mode: "shadow", status: "sent" });
  });

  it("the daily cap is exact: the second user waits for tomorrow's window", async () => {
    const w = await world({ users: ["alex", "bea"], caps: { sendsPerDay: 1, enrolmentsPerDay: 10 } });
    const [alex, bea] = w.users;
    await w.run(T0, alex);
    await w.run(T0, bea);
    expect(await w.run(T0 + 15 * MIN, alex)).toBe("sent");
    expect(await w.run(T0 + 15 * MIN, bea)).toBe("held");
    const e = await w.get(bea);
    expect(e.log.at(-1)).toMatchObject({ event: "daily_cap" });
    expect(Date.parse(e.nextRunAt!)).toBeGreaterThanOrEqual(Date.parse("2026-09-22T08:00:00Z"));
    expect(w.sent).toHaveLength(1);
  });

  it("honours the product's exit and hold directives", async () => {
    const w = await world({ users: ["alex", "bea"] });
    const [alex, bea] = w.users;
    await w.run(T0, alex);
    await w.run(T0, bea);
    w.setContext(productContext({ exit: { reason: "staff account" } }));
    expect(await w.run(T0 + 15 * MIN, alex)).toBe("exited");
    expect((await w.get(alex)).stopReason).toBe("product_exit: staff account");
    w.setContext(productContext({ hold: { reason: "deletion pending" } }));
    expect(await w.run(T0 + 15 * MIN, bea)).toBe("held");
    expect((await w.get(bea)).nextRunAt).toBe(iso(T0 + 15 * MIN + 6 * HOUR));
    expect(w.sent).toHaveLength(0);
  });

  it("skips an item it can't fully render and sends the next eligible one", async () => {
    const w = await world();
    const draft = structuredClone(w.journey.draft);
    const welcome = draft.pools.find((p) => p.id === "welcome")!;
    welcome.items = [
      { ...welcome.items[0]!, id: "needs_fact", subject: "Your score: {{fact.missing_score}}" },
      { ...welcome.items[0]!, id: "plain" },
    ];
    expect((await saveLifecycleDraft(ctx, w.journey.id, draft, { db: w.db })).ok).toBe(true);
    const published = await publishLifecycleJourney(ctx, w.journey.id, { db: w.db });
    if (!published.ok) throw new Error(published.error);
    await forTenant(system, w.db).lifecycleJourneys.update(w.journey.id, { testRecipients: { userIds: ["alex", "cal"], emails: [] } });
    const journey = (await forTenant(system, w.db).lifecycleJourneys.getById(w.journey.id))!;
    const user = seedUser(w.db, "cal");
    const enrolled = await enrolUser(
      system,
      { journey, version: published.value.version, user, source: "manual", anchorAt: iso(T0) },
      { db: w.db, nowMs: T0 },
    );
    expect(enrolled.outcome).toBe("enrolled");

    await w.run(T0, user);
    expect(await w.run(T0 + 15 * MIN, user)).toBe("sent");
    expect(w.sent.at(-1)!.subject).toBe("Welcome to Sandbox, Alex");
    const e = await w.get(user);
    expect(e.sentItems.map((s) => s.itemId)).toEqual(["plain"]);
    expect(e.log.some((l) => l.event === "item_skipped" && l.detail?.startsWith("needs_fact"))).toBe(true);
  });

  it("a paused journey holds its enrolments; resuming picks them up again", async () => {
    const w = await world();
    await w.run(T0);
    await setLifecycleJourneyStatus(ctx, w.journey.id, "paused", { db: w.db });
    expect(await w.run(T0 + 15 * MIN)).toBe("held");
    expect((await w.get()).nextRunAt).toBe(iso(T0 + 45 * MIN));
    await setLifecycleJourneyStatus(ctx, w.journey.id, "active", { db: w.db });
    expect(await w.run(T0 + 45 * MIN)).toBe("sent"); // still inside the welcome's exemption
  });

  it("'run next step now' skips the wait for a test enrolment, but never for live", async () => {
    const w = await world();
    await throughWelcome(w);
    w.setNow(T0 + 30 * MIN);
    const r = await runEnrolmentNow(system, enrolmentDocId(w.journey.id, w.users[0]!.id), w.deps);
    expect(r).toEqual({ ok: true, outcome: "sent" });
    expect(w.sent.map((m) => m.subject)).toEqual(["Welcome to Sandbox, Alex", "Your next step: Add your brand"]);

    const live = await world({ mode: "live" });
    await live.run(T0);
    const denied = await runEnrolmentNow(system, enrolmentDocId(live.journey.id, live.users[0]!.id), live.deps);
    expect(denied).toEqual({ ok: false, error: "live" });
  });
});

describe("API v2 state in the runner", () => {
  const repo = (w: Awaited<ReturnType<typeof world>>) => forTenant(system, w.db);

  it("an excluded user leaves the journey without the product being asked", async () => {
    const w = await world();
    await repo(w).productUsers.update(w.users[0]!.id, { excluded: { reason: "staff", at: iso(T0) } });
    expect(await w.run(T0)).toBe("exited");
    expect(await w.get()).toMatchObject({ status: "exited", stopReason: "excluded: staff" });
    expect(w.contextCalls).toHaveLength(0);
  });

  it("the product's own opt-out (subscribed: false) ends the journey", async () => {
    const w = await world();
    await repo(w).productUsers.update(w.users[0]!.id, { subscribed: false });
    expect(await w.run(T0)).toBe("exited");
    expect((await w.get()).stopReason).toBe("unsubscribed_in_product");
  });

  it("with no context endpoint: no pull, stored steps and facts, and health isn't marked failing", async () => {
    const w = await world();
    await repo(w).productConnections.update(CONNECTION_ID, { contextEndpoint: null });
    await repo(w).productUsers.update(w.users[0]!.id, { facts: { share_of_voice: { value: 12, at: iso(T0) } } });
    await throughWelcome(w);
    expect(w.contextCalls).toHaveLength(0);
    const conn = await repo(w).productConnections.getById(CONNECTION_ID);
    expect(conn?.health?.consecutiveContextFailures ?? 0).toBe(0);
    expect(conn?.health?.lastContextError ?? null).toBeNull();
  });

  it("after 3 failed pulls in a row, skips pulling for 15 minutes and uses the stored state", async () => {
    const w = await world();
    await repo(w).productConnections.update(CONNECTION_ID, {
      health: { consecutiveContextFailures: 3, lastContextError: "timeout", lastContextErrorAt: iso(T0 + 10 * MIN) },
    });
    expect(await w.run(T0)).toBe("waiting");
    expect(await w.run(T0 + 15 * MIN)).toBe("sent");
    expect(w.contextCalls).toHaveLength(0);
    expect((await w.get()).log.some((l) => l.event === "context_skipped")).toBe(true);
  });
});

describe("consent at send (LIFECYCLE_CONSENT_AT_SEND)", () => {
  beforeEach(() => {
    process.env.LIFECYCLE_CONSENT_AT_SEND = "true";
  });
  afterEach(() => {
    delete process.env.LIFECYCLE_CONSENT_AT_SEND;
  });

  /** Keep running the enrolment until it sends (or stops, or 10 runs pass). */
  async function runUntilSent(w: Awaited<ReturnType<typeof world>>): Promise<string> {
    let last = "";
    for (let i = 0; i < 10; i += 1) {
      const e = await w.get();
      if (e.status !== "active" || !e.nextRunAt) break;
      last = await w.run(Date.parse(e.nextRunAt));
      if (last === "sent") break;
    }
    return last;
  }

  it("skips a marketing email that's due without consent, instead of holding it", async () => {
    const w = await world({ consent: "none", marketing: true });
    const next = await throughWelcome(w);
    expect(await w.run(next)).not.toBe("held");
    const e = await w.get();
    expect(e.sentItems.map((s) => [s.itemId, s.status])).toEqual([
      ["w", "sent"],
      ["r1", "skipped"],
    ]);
    expect(e.sentItems[1]).toMatchObject({ reason: "no_marketing_consent" });
    expect(e.log.some((l) => l.event === "waiting_for_consent")).toBe(false);
    expect(w.sent).toHaveLength(1); // only the service welcome
  });

  it("sends later marketing emails once consent arrives, but never the skipped one", async () => {
    const w = await world({ consent: "none", marketing: true });
    const next = await throughWelcome(w);
    await w.run(next);
    await forTenant(system, w.db).productUsers.update(w.users[0]!.id, {
      consent: { basis: "consent", assertedBasis: "consent", source: "in_app", at: iso(next) },
    });
    expect(await runUntilSent(w)).toBe("sent");
    const e = await w.get();
    expect(e.sentItems.filter((s) => s.itemId === "r1").map((s) => s.status)).toEqual(["skipped"]);
    expect(e.sentItems.at(-1)).toMatchObject({ status: "sent" });
    expect(e.sentItems.at(-1)!.itemId).not.toBe("r1");
    expect(w.sent).toHaveLength(2);
  });

  it("releases an enrolment the old rule held by skipping its email, not sending it late", async () => {
    delete process.env.LIFECYCLE_CONSENT_AT_SEND;
    const w = await world({ consent: "none", marketing: true });
    const next = await throughWelcome(w);
    expect(await w.run(next)).toBe("held");
    process.env.LIFECYCLE_CONSENT_AT_SEND = "true";
    expect(await w.run(Date.parse((await w.get()).nextRunAt!))).not.toBe("held");
    expect((await w.get()).sentItems.find((s) => s.itemId === "r1")).toMatchObject({ status: "skipped", reason: "no_marketing_consent" });
    expect(w.sent).toHaveLength(1);
  });
});

describe("going live (LIFECYCLE_GO_LIVE_SWEEP)", () => {
  afterEach(() => {
    delete process.env.LIFECYCLE_GO_LIVE_SWEEP;
  });

  it("under a test ceiling, a live journey skips a real person at enrolment instead of holding them", async () => {
    process.env.LIFECYCLE_GO_LIVE_SWEEP = "true";
    delete process.env.LIFECYCLE_MODE_CEILING; // unset = test
    const db = new FakeFirestore();
    seedWorld(db);
    const user = seedUser(db, "alex");
    const { journey, version } = await publishOnboarding(db, { mode: "live", testUserIds: [] });
    const r = await enrolUser(system, { journey, version, user, source: "trigger", anchorAt: iso(T0) }, { db, nowMs: T0 });
    expect(r).toEqual({ outcome: "skipped", reason: "not_a_test_recipient" });
  });

  it("an enrolment held for its mode that never started leaves once its window has passed", async () => {
    const w = await world({ mode: "live", testUserIds: [] }); // enrolled while the ceiling was live
    delete process.env.LIFECYCLE_MODE_CEILING; // now it's test
    process.env.LIFECYCLE_GO_LIVE_SWEEP = "true";
    await w.run(T0);
    expect(await w.run(T0 + 15 * MIN)).toBe("held"); // inside its 72-hour window: still waiting
    expect(await w.run(T0 + 73 * HOUR)).toBe("exited");
    expect(await w.get()).toMatchObject({ status: "exited", stopReason: "window_passed" });
    expect(w.sent).toHaveLength(0);
  });
});

describe("Email style", () => {
  const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e.png";
  const STYLE = {
    logo: { id: "logo_1", filename: FILE, width: 120, height: 40 },
    companyName: null,
    headerColor: "#0b1f3a",
    accentColor: "#1d4ed8",
  };

  /** Save the style, then send the (branded) welcome. */
  async function styledWelcome() {
    const w = await world();
    await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
    await throughWelcome(w);
    return w.sent[0]!;
  }

  it("sends the band colour, this tenant's logo and the button colour", async () => {
    const m = await styledWelcome();
    expect(m.html).toContain('bgcolor="#0b1f3a"');
    expect(m.html).toContain(`src="https://mk.test/api/brand-logo/${TENANT_ID}/${FILE}"`);
    expect(m.html).toContain('<td bgcolor="#1d4ed8"');
    expect(m.text).not.toContain("brand-logo");
  });

  // Pinned byte-for-byte: the welcome a styled tenant sends, on a journey with no style of its
  // own, must stay exactly this. The signed unsubscribe token carries the signing time, so it's
  // masked.
  const masked = (s: string | undefined) => (s ?? "").replace(/([?&]u=)[^"&\s)]+/g, "$1<token>");

  it("pins today's styled welcome", async () => {
    const m = await styledWelcome();
    expect(masked(m.html)).toMatchInlineSnapshot(`
      "<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"></head><body style="margin:0;background:#f6f6f6">
        <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#ffffff">Your first steps, and where you are with them</div><!--[if mso]><table role="presentation" width="608" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]--><table role="presentation" width="100%" align="center" cellpadding="0" cellspacing="0" bgcolor="#0b1f3a" style="width:100%;max-width:608px;margin:0 auto;background-color:#0b1f3a"><tr><td bgcolor="#0b1f3a" align="left" style="padding:16px 24px;background-color:#0b1f3a"><img src="https://mk.test/api/brand-logo/ten_life/0f8fad5b-d9cb-469f-a165-70867728950e.png" width="120" height="40" alt="Jez at Sandbox" style="display:block;width:120px;height:40px;border:0;outline:none;text-decoration:none;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:18px;line-height:1.3;font-weight:700;color:#ffffff" /></td></tr></table><!--[if mso]></td></tr></table><![endif]-->
        <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111;background:#fff">
          
          <p>Hi Alex,</p>
      <p>Welcome to Sandbox. Getting set up takes a few minutes — here's where you are:</p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;border-collapse:collapse"><tr><td style="padding:4px 10px 4px 0;font-size:16px;vertical-align:top">☐</td><td style="padding:4px 0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#111"><a href="https://app.example.com/brand" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8;text-decoration:underline">Add your brand</a></td></tr><tr><td style="padding:4px 10px 4px 0;font-size:16px;vertical-align:top">☐</td><td style="padding:4px 0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#111"><a href="https://app.example.com/audits?new=1" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8;text-decoration:underline">Run an audit</a></td></tr><tr><td style="padding:4px 10px 4px 0;font-size:16px;vertical-align:top">☐</td><td style="padding:4px 0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#111"><a href="https://app.example.com/prompts" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8;text-decoration:underline">Monitor prompts</a></td></tr></table>
      <div style="margin:8px 0 20px"><table role="presentation" cellpadding="0" cellspacing="0" style="display:inline-block;border-collapse:separate"><tr><td bgcolor="#1d4ed8" style="background:#1d4ed8;border-radius:8px"><a href="https://app.example.com/brand" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">Add your brand →</a></td></tr></table></div>
      <p>Reply to this email if anything gets in your way — it comes straight to me.</p><div data-vzb-footer="1" style="text-align:center;margin:28px 0 0;padding-top:20px;border-top:1px solid #ededed;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:12px;line-height:1.7;color:#999999">This email was sent by Jez at Sandbox.<br />1 High Street, London<br /><a href="https://mk.test/unsubscribe?u=<token>" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Manage preferences</a> &nbsp;|&nbsp; <a href="https://mk.test/unsubscribe?u=<token>" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Unsubscribe</a> &nbsp;|&nbsp; <a href="https://sandbox.test/privacy" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Privacy Policy</a></div>
        </div>
      </body></html>"
    `);
    expect(masked(m.text)).toMatchInlineSnapshot(`
      "Hi Alex,

      Welcome to Sandbox. Getting set up takes a few minutes — here's where you are:

      ☐Add your brand (https://app.example.com/brand)☐Run an audit (https://app.example.com/audits?new=1)☐Monitor prompts (https://app.example.com/prompts)
      Add your brand → (https://app.example.com/brand)

      Reply to this email if anything gets in your way — it comes straight to me.
      This email was sent by Jez at Sandbox.
      1 High Street, London
      Manage preferences (https://mk.test/unsubscribe?u=<token>) | Unsubscribe (https://mk.test/unsubscribe?u=<token>) | Privacy Policy (https://sandbox.test/privacy)"
    `);
  });

  describe("a journey's own style", () => {
    const CUSTOM = { headerColor: "#14532d", accentColor: "#c2410c" };

    /** A styled tenant's world, with Custom in the journey's draft (published unless told not to). */
    async function customWorld(opts: { publish?: boolean } = {}) {
      const w = await world();
      await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
      await setJourneyStyle(w.db, w.journey.id, CUSTOM, { publish: opts.publish, nowMs: T0 - 30 * MIN });
      return w;
    }

    it("a Custom style saved in the draft only keeps the brand's look", async () => {
      const w = await customWorld({ publish: false });
      const stored = (await forTenant(system, w.db).lifecycleJourneys.getById(w.journey.id))!;
      expect(stored.draft.settings.emailStyle).toEqual(CUSTOM);
      expect(stored.emailStyle ?? null).toBeNull();
      await throughWelcome(w);
      const m = w.sent[0]!;
      expect(m.html).toContain('bgcolor="#0b1f3a"');
      expect(m.html).toContain('<td bgcolor="#1d4ed8"');
      expect(m.html).not.toContain(CUSTOM.headerColor);
      expect(m.html).not.toContain(CUSTOM.accentColor);
    });

    it("once published, the journey's colours on the brand's logo, in every mode", async () => {
      for (const mode of ["test", "shadow", "live"] as const) {
        const w = await world({ mode, shadowInbox: mode === "shadow" ? "ops@sandbox.test" : undefined });
        await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
        await setJourneyStyle(w.db, w.journey.id, CUSTOM, { nowMs: T0 - 30 * MIN });
        await throughWelcome(w);
        const m = w.sent[0]!;
        expect(m.html).toContain(`<td bgcolor="${CUSTOM.headerColor}" align="left"`);
        expect(m.html).toContain(`src="https://mk.test/api/brand-logo/${TENANT_ID}/${FILE}" width="120" height="40" alt="Jez at Sandbox"`);
        expect(m.html).toContain(`<td bgcolor="${CUSTOM.accentColor}"`);
        expect(m.html).not.toContain("#0b1f3a");
        expect(m.html).not.toContain("#1d4ed8");
        expect(m.text).not.toContain(CUSTOM.headerColor);
      }
    });

    it("after publishing, an enrolment still on v1 gets Custom on its next email", async () => {
      const w = await world();
      await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
      const next = await throughWelcome(w);
      const v1 = (await w.get()).versionId;
      await setJourneyStyle(w.db, w.journey.id, CUSTOM, { nowMs: T0 + HOUR });
      expect((await w.get()).versionId).toBe(v1);
      w.setContext(productContext({ done: ALL_DONE }));
      expect(await w.run(next)).toBe("sent");
      const [before, after] = w.sent;
      expect(before!.html).toContain('bgcolor="#0b1f3a"');
      expect(after!.subject).toBe("How to read your first results");
      expect(after!.html).toContain(`bgcolor="${CUSTOM.headerColor}"`);
      expect(after!.html).toContain(`border-left:3px solid ${CUSTOM.accentColor}`);
      expect(after!.html).toContain(`/api/brand-logo/${TENANT_ID}/${FILE}`);
      expect(after!.html).not.toContain("#0b1f3a");
      expect(after!.html).not.toContain("#1d4ed8");
    });

    it("a letter stays plain", async () => {
      const w = await customWorld();
      const next = await throughWelcome(w);
      expect(await w.run(next)).toBe("sent");
      expect((await w.get()).sentItems.map((s) => s.itemId)).toEqual(["w", "r1"]);
      expect(w.sent[0]!.html).toContain(`bgcolor="${CUSTOM.headerColor}"`);
      const letter = w.sent[1]!;
      expect(letter.html).not.toContain(CUSTOM.headerColor);
      expect(letter.html).not.toContain(CUSTOM.accentColor);
      expect(letter.html).not.toContain("color-scheme");
    });
  });
});

describe("the person on a product journey's send (ONTOLOGY_PERSON_IDS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("EMAIL_SEND_RECORDS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  async function personOf(w: Awaited<ReturnType<typeof world>>) {
    const connection = await forTenant(system, w.db).productConnections.getById(CONNECTION_ID);
    return personIdForProductUser(system.tenantId, w.users[0]!, connection);
  }

  it("is on the send record and the send row, never in the metadata", async () => {
    const w = await world();
    await throughWelcome(w);
    const person = await personOf(w);
    expect(person).toMatch(/^ct_/);
    const [record] = w.db.dump("email_sends");
    expect(record).toMatchObject({ engine: "lifecycle", signupId: w.users[0]!.id, personId: person });
    expect(w.db.dump("email_events")).toEqual([expect.objectContaining({ type: "send", personId: person })]);
  });

  it("is on the send row of an email named by its enrolment (LIFECYCLE_SEND_TRACKING)", async () => {
    vi.stubEnv("LIFECYCLE_SEND_TRACKING", "true");
    const w = await world();
    await throughWelcome(w);
    expect(w.db.dump("email_events")).toEqual([expect.objectContaining({ type: "send", enrolmentId: (await w.get()).id, personId: await personOf(w) })]);
  });

  it("is nowhere for shadow mail, which goes to the operator", async () => {
    const w = await world({ mode: "shadow", shadowInbox: "jez@sandbox.test", testUserIds: [] });
    await throughWelcome(w);
    expect(w.db.dump("email_events")).toHaveLength(0);
    expect(w.db.dump("email_sends")).toHaveLength(0);
  });

  it("is not written while the switch is off", async () => {
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const w = await world();
    await throughWelcome(w);
    expect(w.db.dump("email_sends")[0]).not.toHaveProperty("personId");
    expect(w.db.dump("email_events")[0]).not.toHaveProperty("personId");
  });
});

describe("what made an email (LOOPS_ENABLED, learning loops step 5)", () => {
  /** Every count the run wrote, its weeks and shards added up. */
  const counted = (db: FakeFirestore) => db.dump(LOOP_DAYS).map((d) => d.d);
  afterEach(() => vi.unstubAllEnvs());

  it("counts the welcome made once as send_time, in one write when the run ends, with its stamp on the send record", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    vi.stubEnv("EMAIL_SEND_RECORDS_ENABLED", "true");
    const w = await world();
    await throughWelcome(w);
    expect(counted(w.db)).toEqual([{ c: { send_time: { send_time: { v0: { none: { made: 1 } } } } }, t: { email_send: { made: 1 } } }]);
    expect(w.db.dump("email_sends")[0]?.made).toMatchObject({ kind: "send_time" });
  });

  it("counts records_off beside made when no record keeps the stamp: send records off, or an email named by its enrolment", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const off = await world();
    await throughWelcome(off);
    expect(counted(off.db)).toEqual([{ c: { send_time: { send_time: { v0: { none: { made: 1 } } } } }, t: { email_send: { made: 1 } }, u: { send_time: { records_off: 1 } } }]);

    vi.stubEnv("EMAIL_SEND_RECORDS_ENABLED", "true");
    vi.stubEnv("LIFECYCLE_SEND_TRACKING", "true");
    const tracked = await world();
    await throughWelcome(tracked);
    // The enrolment form writes no send record, so the stamp is kept nowhere and coverage says so.
    expect(tracked.db.dump("email_sends")).toHaveLength(0);
    expect(counted(tracked.db)).toEqual([{ c: { send_time: { send_time: { v0: { none: { made: 1 } } } } }, t: { email_send: { made: 1 } }, u: { send_time: { records_off: 1 } } }]);
  });

  it("counts records_off once the email went, never for an attempt that failed and was tried again", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const w = await world();
    w.setResult(() => ({ sent: false, provider: "mandrill", reason: "http_400" }));
    await w.run(T0);
    expect(await w.run(T0 + 15 * MIN)).toBe("failed");
    expect(counted(w.db)).toEqual([]);
    w.setResult(() => ({ sent: true, provider: "mandrill", id: "m_2" }));
    expect(await w.run(T0 + 20 * MIN)).toBe("sent");
    expect(counted(w.db)).toEqual([{ c: { send_time: { send_time: { v0: { none: { made: 1 } } } } }, t: { email_send: { made: 1 } }, u: { send_time: { records_off: 1 } } }]);
  });

  it("with LOOPS_ENABLED off sends the same email and never opens loop_days (decision 22)", async () => {
    const w = await world();
    await throughWelcome(w);
    expect(w.sent).toHaveLength(1);
    expect(w.db.collectionCalls(LOOP_DAYS)).toBe(0);
  });
});

describe("the consent check (piece F2)", () => {
  const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
  beforeEach(() => {
    for (const x of RECORD) process.env[x] = "true";
  });
  afterEach(() => {
    for (const x of [...RECORD, "CONSENT_CHECK_ENABLED", "CONSENT_CHECK_SHADOW_ENABLED"]) delete process.env[x];
  });
  const ALEX = "alex@customer.test";

  /** Alex's consent record: their product agreed, then any stops given, in that order. */
  async function record(w: Awaited<ReturnType<typeof world>>, changes: Array<"product" | "brand" | "marketing" | "topic">) {
    const personId = personIdForAddress(TENANT_ID, ALEX)!;
    w.db.seed("contacts", personId, { tenantId: TENANT_ID, contactKey: ALEX, email: ALEX, campaigns: [], createdAt: iso(T0 - 48 * HOUR) });
    for (const [i, c] of changes.entries()) {
      const at = iso(T0 - 24 * HOUR + i * MIN);
      if (c === "product") {
        await recordConsent(system, { personId, purpose: "product_email", scope: `product:${CONNECTION_ID}`, state: "granted", basis: "consent", how: "your_app", source: "your_app", at, refs: { connectionId: CONNECTION_ID } }, { db: w.db });
      } else {
        const stop = c === "topic" ? "topic:onboarding" : c;
        await recordConsent(system, { personId, stop, how: c === "marketing" ? "withdrawn" : c === "topic" ? "unsubscribed_topic" : "unsubscribed", source: c === "marketing" ? "hand" : "one_click", at, ...(c === "marketing" ? { recordedBy: "u_admin" } : {}) }, { db: w.db });
      }
    }
  }

  it("shadow: the emails go as today, and the record's disagreement on the marketing email is counted", async () => {
    process.env.CONSENT_CHECK_SHADOW_ENABLED = "true";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const w = await world({ marketing: true });
    await record(w, ["marketing"]);
    const next = await throughWelcome(w);
    await w.run(next);
    expect(w.sent.length).toBeGreaterThanOrEqual(2);
    const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[consent-shadow]"));
    expect(lines).toContain(`[consent-shadow] {"tenant":"${TENANT_ID}","path":"product_journey_marketing","way":"check_skips","why":"withdrew","n":1}`);
    expect(lines.join("")).not.toContain("customer.test");
    info.mockRestore();
  });

  it("check: service emails need no agreement; marketing class ones go on the product's live basis, which the record then keeps", async () => {
    process.env.CONSENT_CHECK_ENABLED = "true";
    const w = await world({ marketing: true });
    await record(w, []);
    const next = await throughWelcome(w);
    await w.run(next);
    expect((await w.get()).sentItems.map((s) => [s.itemId, s.status])).toEqual([
      ["w", "sent"],
      ["r1", "sent"],
    ]);
    const kept = w.db.dump("ontology_events").filter((e) => e.kind === "consent.recorded");
    expect(kept.map((e) => (e.properties as { source?: string }).source)).toEqual(["your_app"]);

    // A product that sent no basis: the marketing email waits for consent as before, the record never asked.
    const none = await world({ consent: "none", marketing: true });
    const n2 = await throughWelcome(none);
    await none.run(n2);
    expect((await none.get()).sentItems.map((s) => s.itemId)).toEqual(["w"]);
  });

  it("check: the product's word after their own unsubscribe from everything never lifts it", async () => {
    process.env.CONSENT_CHECK_ENABLED = "true";
    const w = await world();
    await record(w, ["brand", "product"]);
    await w.run(T0);
    expect(await w.get()).toMatchObject({ status: "exited", stopReason: "consent: unsubscribed" });
    expect(w.sent).toHaveLength(0);
  });

  it("check: an admin's Withdraw stops marketing class emails while the service welcome goes on", async () => {
    process.env.CONSENT_CHECK_ENABLED = "true";
    const w = await world({ marketing: true });
    await record(w, ["product", "marketing"]);
    const next = await throughWelcome(w);
    await w.run(next);
    const e = await w.get();
    expect(e.sentItems.map((s) => [s.itemId, s.status, s.reason ?? null])).toEqual([
      ["w", "sent", null],
      ["r1", "skipped", "consent: withdrew"],
    ]);
  });

  it("check: an admin's Withdraw leaves getting started emails going, and a later no in the product ends them", async () => {
    process.env.CONSENT_CHECK_ENABLED = "true";
    const w = await world();
    await record(w, ["product", "marketing"]);
    const next = await throughWelcome(w);
    await w.run(next);
    expect((await w.get()).sentItems.map((s) => [s.itemId, s.status])).toEqual([
      ["w", "sent"],
      ["r1", "sent"],
    ]);
    await forTenant(system, w.db).productUsers.update(w.users[0]!.id, { subscribed: false });
    await w.run(Date.parse((await w.get()).nextRunAt!));
    expect(await w.get()).toMatchObject({ status: "exited", stopReason: "unsubscribed_in_product" });
    expect(w.sent).toHaveLength(2);
  });

  it("check: their own unsubscribe from everything, or a one-click on the category, stops the journey with why", async () => {
    process.env.CONSENT_CHECK_ENABLED = "true";
    for (const [stop, why] of [
      ["brand", "unsubscribed"],
      ["topic", "topic_off"],
    ] as const) {
      const w = await world();
      await record(w, ["product", stop]);
      await w.run(T0);
      expect(await w.get()).toMatchObject({ status: "exited", stopReason: `consent: ${why}` });
      expect(w.sent).toHaveLength(0);
    }
  });
});

describe("the What's new block (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED, Work task 39)", () => {
  const DAY = 24 * HOUR;
  afterEach(() => vi.unstubAllEnvs());

  /** A world whose welcome email has the block, the product's What's new on, and a section approved `daysAgo` before the send. */
  async function withSection(daysAgo: number) {
    const w = await world();
    const draft = structuredClone(w.journey.draft);
    const welcome = draft.pools.find((p) => p.id === "welcome")!;
    welcome.items = [{ ...welcome.items[0]!, body: `${welcome.items[0]!.body}\n{{block.whats_new}}` }];
    expect((await saveLifecycleDraft(ctx, w.journey.id, draft, { db: w.db })).ok).toBe(true);
    const published = await publishLifecycleJourney(ctx, w.journey.id, { db: w.db });
    if (!published.ok) throw new Error(published.error);
    await forTenant(system, w.db).lifecycleEnrolments.update(enrolmentDocId(w.journey.id, w.users[0]!.id), { versionId: published.value.version.id });
    w.db.seed("product_connections", CONNECTION_ID, { ...w.db.raw("product_connections", CONNECTION_ID)!, whatsNew: WHATS_NEW_ON });
    w.db.seed(
      "whats_new_drafts",
      "wnd_life",
      whatsNewDraftRow({ id: "wnd_life", tenantId: TENANT_ID, connectionId: CONNECTION_ID, status: "approved", approvedAt: iso(T0 - daysAgo * DAY), approvedBy: "usr_a" }) as unknown as Record<string, unknown>,
    );
    return w;
  }
  const on = () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
  };

  it("puts the product's approved section in the email, word for word", async () => {
    on();
    const w = await withSection(3);
    await throughWelcome(w);
    expect(w.sent[0]!.html).toContain("<strong>CSV export</strong>");
    expect(w.sent[0]!.html).toContain("Download any report as a CSV file.");
  });

  it("sends the email without it while the switch is off, the section is older than 14 days, or the product's setting is off", async () => {
    const off = await withSection(3);
    await throughWelcome(off);
    expect(off.sent[0]!.html).not.toContain("CSV export");

    on();
    const old = await withSection(20);
    await throughWelcome(old);
    expect(old.sent[0]!.html).not.toContain("CSV export");

    const settingOff = await withSection(3);
    settingOff.db.seed("product_connections", CONNECTION_ID, { ...settingOff.db.raw("product_connections", CONNECTION_ID)!, whatsNew: { ...WHATS_NEW_ON, enabled: false } });
    await throughWelcome(settingOff);
    expect(settingOff.sent[0]!.html).not.toContain("CSV export");
  });

  it("reads a product's section once a run, however many emails have the block", async () => {
    on();
    const w = await withSection(3);
    const cache = new RunCache(system, w.db);
    const first = cache.whatsNew(CONNECTION_ID, T0);
    expect(cache.whatsNew(CONNECTION_ID, T0)).toBe(first);
    expect((await first)?.draftId).toBe("wnd_life");
  });
});

describe("what YouGrow chose for an email (RULE_RESULTS_KEPT_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
    vi.stubEnv("EMAIL_SEND_RECORDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  /** The welcome, then the next email with the product's insight in it. */
  async function twoEmails() {
    const w = await world();
    const next = await throughWelcome(w);
    w.setContext(productContext({ done: ALL_DONE }));
    expect(await w.run(next)).toBe("sent");
    return { w, at: [T0 + 15 * MIN, next] };
  }
  const hourIn = (tz: string, ms: number) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(ms));

  it("is on the person's place in the journey and on the send record: the hour in their own zone, and the insight's id when it had one", async () => {
    const { w, at } = await twoEmails();
    const zone = w.users[0]!.timezone ?? "UTC";
    const [welcome, second] = (await w.get()).sentItems;
    expect(welcome).toMatchObject({ itemId: "w", hour: hourIn(zone, at[0]!) });
    expect(welcome).not.toHaveProperty("insightId");
    expect(second).toMatchObject({ itemId: "e1", hour: hourIn(zone, at[1]!), insightId: "i_sov" });
    expect(w.db.dump("email_sends").map((r) => [r.variantId, r.hour, r.insightId])).toEqual([
      ["w", hourIn(zone, at[0]!), null],
      ["e1", hourIn(zone, at[1]!), "i_sov"],
    ]);
    for (const m of w.sent) expect(Object.keys(m.metadata ?? {})).toEqual(["t", "s"]);
  });

  it("is on the place in the journey for an email named by its enrolment, which has no send record", async () => {
    vi.stubEnv("LIFECYCLE_SEND_TRACKING", "true");
    const { w } = await twoEmails();
    expect(w.db.dump("email_sends")).toEqual([]);
    expect((await w.get()).sentItems.map((s) => [s.itemId, typeof s.hour, s.insightId])).toEqual([["w", "number", undefined], ["e1", "number", "i_sov"]]);
  });

  it("says the hour it went, not the hour of a try that failed", async () => {
    const w = await world();
    await w.run(T0);
    w.setResult(() => ({ sent: false, provider: "mandrill", reason: "down" }));
    expect(await w.run(T0 + 15 * MIN)).toBe("failed");
    w.setResult(() => ({ sent: true, provider: "mandrill", id: "m_2" }));
    // Out of its first hours by the next try, so it goes in the next morning's window.
    expect(await w.run(T0 + 15 * MIN + 3 * HOUR)).toBe("waiting");
    const later = Date.parse((await w.get()).nextRunAt!);
    expect(await w.run(later)).toBe("sent");
    expect(new Date(later).getUTCHours()).not.toBe(new Date(T0 + 15 * MIN).getUTCHours());
    const hour = hourIn(w.users[0]!.timezone ?? "UTC", later);
    expect(w.db.dump("email_sends")).toEqual([expect.objectContaining({ hour })]);
    expect((await w.get()).sentItems).toEqual([expect.objectContaining({ hour })]);
  });

  it("goes with the person", async () => {
    const { w } = await twoEmails();
    await eraseProductUserHistory(system, w.users[0]!.id, w.db);
    expect(JSON.stringify([w.db.dump("lifecycle_enrolments"), w.db.dump("email_sends")])).toBe("[[],[]]");
  });

  it("is nowhere while the switch is off", async () => {
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "");
    const { w } = await twoEmails();
    for (const row of [...(await w.get()).sentItems, ...w.db.dump("email_sends")]) {
      expect(row).not.toHaveProperty("hour");
      expect(row).not.toHaveProperty("insightId");
    }
  });
});
