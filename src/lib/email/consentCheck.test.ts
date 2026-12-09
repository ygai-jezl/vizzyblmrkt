import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordConsent, type TenantContext } from "@/lib/tenant";
import type { ConsentEntryChange, ConsentStopChange } from "@/lib/ontology/consent";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { categorySuppressionDocId, suppressEmail, suppressionDocId } from "./suppression";
import { mayEmail, mayEmailMany } from "./consentCheck";

/**
 * mayEmail (piece F2): the record's answer for one send, with the address's opt-out rows as the
 * safety net. Made-up people at example.com.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const ADA = "ada@example.com";
const ADA_ID = personIdForAddress("ten_A", ADA)!;
const T0 = "2026-09-01T10:00:00.000Z";
const T1 = "2026-10-01T10:00:00.000Z";
const T2 = "2026-11-01T10:00:00.000Z";
const T3 = "2026-11-20T10:00:00.000Z";

function world(extra: Record<string, unknown> = {}, email = ADA, tenantId = "ten_A") {
  const db = new FakeFirestore();
  seed(db, email, extra, tenantId);
  return db;
}
function seed(db: FakeFirestore, email: string, extra: Record<string, unknown> = {}, tenantId = "ten_A") {
  db.seed("contacts", personIdForAddress(tenantId, email)!, { tenantId, contactKey: email, email, status: "active", campaigns: [], createdAt: T0, updatedAt: T0, ...extra });
}
const optOut = (db: FakeFirestore, reason: "unsubscribe" | "spam" | "hard_bounce", at = T1, email = ADA, tenantId = "ten_A") =>
  db.seed("email_suppressions", suppressionDocId(tenantId, email), { tenantId, normalizedEmail: email, email, reason, source: "footer", scope: "all", createdAt: at });

const grant = (over: Partial<ConsentEntryChange> = {}): ConsentEntryChange => ({
  personId: ADA_ID,
  purpose: "marketing_email",
  scope: "idea:camp1",
  state: "granted",
  basis: "consent",
  how: "confirmed_by_email",
  source: "confirm_link",
  at: T0,
  ...over,
});
const stop = (over: Partial<ConsentStopChange> = {}): ConsentStopChange => ({ personId: ADA_ID, stop: "brand", how: "unsubscribed", source: "one_click", at: T1, ...over });
const product = (over: Partial<ConsentEntryChange> = {}) =>
  grant({ purpose: "product_email", scope: "product:conn1", how: "your_app", source: "your_app", refs: { connectionId: "conn1" }, ...over });

const idea = (scope: `idea:${string}` = "idea:camp1") => ({ email: ADA, purpose: "marketing_email" as const, scope });
const service = { email: ADA, purpose: "product_email" as const, scope: "product:conn1" as const, service: true, productAllows: true, topic: "tips" };
const marketingClass = { email: ADA, purpose: "product_email" as const, scope: "product:conn1" as const, marketingClass: true, productAllows: true, topic: "tips" };

describe("mayEmail", () => {
  it("says never agreed with nothing recorded, and not confirmed while they haven't confirmed", async () => {
    expect(await mayEmail(ctx, idea(), { db: world() })).toEqual({ ok: false, why: "never_agreed", proof: null });
    const db = world({ campaigns: [{ campaignId: "camp1", signupId: "s1", status: "unverified", joinedAt: T0 }] });
    expect(await mayEmail(ctx, idea(), { db })).toEqual({ ok: false, why: "not_confirmed", proof: null });
    expect(await mayEmail(ctx, { ...idea(), email: "" }, { db })).toEqual({ ok: false, why: "never_agreed", proof: null });
  });

  it("says yes for a place they agreed to, with its event as the proof", async () => {
    const db = world();
    const r = await recordConsent(ctx, grant(), { db });
    const answer = await mayEmail(ctx, idea(), { db });
    expect(answer).toEqual({ ok: true, why: null, proof: r.outcome === "recorded" ? r.eventId : "x" });
    // All of the brand's marketing counts for every idea.
    const brand = world({}, "bo@example.com");
    await recordConsent(ctx, grant({ personId: personIdForAddress("ten_A", "bo@example.com")!, scope: "brand", how: "in_person", source: "hand" }), { db: brand });
    expect((await mayEmail(ctx, { ...idea("idea:other"), email: "bo@example.com" }, { db: brand })).ok).toBe(true);
  });

  it("stops every place granted before an unsubscribe, and confirming again turns on only that place", async () => {
    const db = world();
    await recordConsent(ctx, grant(), { db });
    await recordConsent(ctx, grant({ scope: "idea:camp2" }), { db });
    const unsub = await recordConsent(ctx, stop(), { db });
    expect(await mayEmail(ctx, idea(), { db })).toEqual({ ok: false, why: "unsubscribed", proof: unsub.outcome === "recorded" ? unsub.eventId : "x" });
    await recordConsent(ctx, grant({ at: T2, source: "site_confirm", how: "confirmed_on_site" }), { db });
    expect((await mayEmail(ctx, idea(), { db })).ok).toBe(true);
    expect(await mayEmail(ctx, idea("idea:camp2"), { db })).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("an admin's Withdraw stops marketing email, while the product's service emails keep going", async () => {
    const db = world();
    await recordConsent(ctx, grant(), { db });
    await recordConsent(ctx, product(), { db });
    await recordConsent(ctx, stop({ stop: "marketing", how: "withdrawn", source: "hand", recordedBy: "u_admin" }), { db });
    expect(await mayEmail(ctx, idea(), { db })).toMatchObject({ ok: false, why: "withdrew" });
    expect(await mayEmail(ctx, marketingClass, { db })).toMatchObject({ ok: false, why: "withdrew" });
    expect(await mayEmail(ctx, service, { db })).toMatchObject({ ok: true, why: null });
  });

  it("their own unsubscribe from everything stops marketing and product email, transactional still goes", async () => {
    const db = world();
    await recordConsent(ctx, grant(), { db });
    await recordConsent(ctx, product(), { db });
    await recordConsent(ctx, stop(), { db });
    for (const ask of [idea(), marketingClass, service]) expect(await mayEmail(ctx, ask, { db })).toMatchObject({ ok: false, why: "unsubscribed" });
    expect(await mayEmail(ctx, { email: ADA, purpose: "transactional" }, { db })).toEqual({ ok: true, why: null, proof: null });
    // The product's word after it never lifts their own stop: only they can, by confirming.
    await recordConsent(ctx, product({ at: T2 }), { db });
    expect(await mayEmail(ctx, service, { db })).toMatchObject({ ok: false, why: "unsubscribed" });
    expect(await mayEmail(ctx, { ...marketingClass, productLive: true }, { db })).toMatchObject({ ok: false, why: "unsubscribed" });
    // Nor does a sign-up that needed no confirming; confirming does, for that idea only.
    await recordConsent(ctx, grant({ scope: "idea:camp2", at: T2, how: "signed_up", source: "sign_up_form" }), { db });
    expect(await mayEmail(ctx, idea("idea:camp2"), { db })).toMatchObject({ ok: false, why: "unsubscribed" });
    await recordConsent(ctx, grant({ scope: "idea:camp2", at: T3, how: "confirmed_by_email", source: "confirm_link" }), { db });
    expect((await mayEmail(ctx, idea("idea:camp2"), { db })).ok).toBe(true);
    expect((await mayEmail(ctx, idea(), { db })).ok).toBe(false);
  });

  it("a spam report stops everything, whatever is agreed later, even with no opt-out row", async () => {
    const db = world();
    await recordConsent(ctx, stop({ how: "reported_spam", source: "spam_report" }), { db });
    await recordConsent(ctx, grant({ at: T2, how: "confirmed_by_email", source: "confirm_link" }), { db });
    expect(await mayEmail(ctx, idea(), { db })).toMatchObject({ ok: false, why: "spam" });
    expect(await mayEmail(ctx, { email: ADA, purpose: "transactional" }, { db })).toMatchObject({ ok: false, why: "spam" });
  });

  it("an admin's Withdraw is lifted by any later agreement; their own stop isn't", async () => {
    const db = world();
    await recordConsent(ctx, stop({ stop: "marketing", how: "withdrawn", source: "hand", recordedBy: "u_admin" }), { db });
    await recordConsent(ctx, grant({ at: T2, how: "signed_up", source: "sign_up_form" }), { db });
    expect((await mayEmail(ctx, idea(), { db })).ok).toBe(true);
  });

  it("a one-click on a category stops that category only", async () => {
    const db = world();
    await recordConsent(ctx, product(), { db });
    await recordConsent(ctx, stop({ stop: "topic:tips", how: "unsubscribed_topic", refs: { connectionId: "conn1" } }), { db });
    expect(await mayEmail(ctx, service, { db })).toMatchObject({ ok: false, why: "topic_off" });
    expect(await mayEmail(ctx, { ...service, topic: "news" }, { db })).toMatchObject({ ok: true });
  });

  it("the product keeps the final say: its own live no; service emails follow it, not what the record kept", async () => {
    const db = world();
    await recordConsent(ctx, product(), { db });
    expect(await mayEmail(ctx, { ...marketingClass, productAllows: false }, { db })).toMatchObject({ ok: false, why: "product_says_no" });
    expect(await mayEmail(ctx, { ...service, productAllows: false }, { db })).toMatchObject({ ok: false, why: "product_says_no" });
    await recordConsent(ctx, product({ state: "withdrawn", basis: null, how: "unsubscribed_in_app", at: T1 }), { db });
    expect(await mayEmail(ctx, marketingClass, { db })).toMatchObject({ ok: false, why: "product_says_no" });
    // They subscribed in the product again, with basis none: the record kept nothing new, the live answer says yes.
    expect((await mayEmail(ctx, service, { db })).ok).toBe(true);
  });

  it("a marketing class email goes on the product's live basis when no stop names it, a sandbox's too", async () => {
    const db = world();
    expect(await mayEmail(ctx, marketingClass, { db })).toMatchObject({ ok: false, why: "never_agreed" });
    expect(await mayEmail(ctx, { ...marketingClass, productLive: true }, { db })).toEqual({ ok: true, why: null, proof: null });
    expect((await mayEmail(ctx, { ...marketingClass, email: "nobody@example.com", productLive: true }, { db: new FakeFirestore() })).ok).toBe(true);
    await recordConsent(ctx, stop({ stop: "marketing", how: "withdrawn", source: "hand", recordedBy: "u_admin" }), { db });
    expect(await mayEmail(ctx, { ...marketingClass, productLive: true }, { db })).toMatchObject({ ok: false, why: "withdrew" });
  });

  it("an opt-out row whose time can't be read fails closed", async () => {
    const db = world();
    await recordConsent(ctx, grant({ at: T3, how: "confirmed_by_email", source: "confirm_link" }), { db });
    db.seed("email_suppressions", suppressionDocId("ten_A", ADA), { tenantId: "ten_A", email: ADA, reason: "unsubscribe", scope: "all" });
    expect(await mayEmail(ctx, idea(), { db })).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("a product's service emails need no basis: a product that sent none doesn't stop them", async () => {
    const db = world();
    await recordConsent(ctx, product({ state: "withdrawn", basis: null, how: "no_basis" }), { db });
    expect((await mayEmail(ctx, service, { db })).ok).toBe(true);
    expect(await mayEmail(ctx, marketingClass, { db })).toMatchObject({ ok: false, why: "product_says_no" });
    expect((await mayEmail(ctx, service, { db: world() })).ok).toBe(true);
  });

  it("transactional email goes unless the address bounced or reported spam; a sign-in code always goes", async () => {
    const tx = { email: ADA, purpose: "transactional" as const };
    expect((await mayEmail(ctx, tx, { db: world() })).ok).toBe(true);
    const spam = world();
    optOut(spam, "spam");
    await recordConsent(ctx, grant(), { db: spam });
    expect(await mayEmail(ctx, tx, { db: spam })).toEqual({ ok: false, why: "spam", proof: null });
    expect(await mayEmail(ctx, idea(), { db: spam })).toMatchObject({ ok: false, why: "spam" });
    const bounced = world();
    optOut(bounced, "hard_bounce");
    expect(await mayEmail(ctx, tx, { db: bounced })).toEqual({ ok: false, why: "bounced", proof: null });
    expect((await mayEmail(ctx, { ...tx, signInCode: true }, { db: bounced })).ok).toBe(true);
    // A transactional ask reads the address's row and the record (a spam report kept there) in one round trip.
    const reads = world();
    await mayEmail(ctx, tx, { db: reads });
    expect(reads.getAllCalls).toEqual([2]);
  });

  it("an opt-out row the record missed still stops them, until a later agreement for that place", async () => {
    const db = world();
    await recordConsent(ctx, grant(), { db });
    optOut(db, "unsubscribe", T1);
    expect(await mayEmail(ctx, idea(), { db })).toEqual({ ok: false, why: "unsubscribed", proof: null });
    await recordConsent(ctx, grant({ at: T3, source: "site_confirm", how: "confirmed_on_site" }), { db });
    expect((await mayEmail(ctx, idea(), { db })).ok).toBe(true);
    // A category's row stops that category.
    const cat = world();
    await recordConsent(ctx, product(), { db: cat });
    cat.seed("email_suppressions", categorySuppressionDocId("ten_A", ADA, "tips"), { tenantId: "ten_A", reason: "unsubscribe", scope: "category", category: "tips", createdAt: T1 });
    expect(await mayEmail(ctx, service, { db: cat })).toEqual({ ok: false, why: "topic_off", proof: null });
  });

  it("never reads another brand's record or rows", async () => {
    const db = world({}, ADA, "ten_B");
    const theirs: TenantContext = { ...ctx, tenantId: "ten_B" };
    const bId = personIdForAddress("ten_B", ADA)!;
    await recordConsent(theirs, grant({ personId: bId }), { db });
    optOut(db, "spam", T1, ADA, "ten_B");
    expect(await mayEmail(theirs, idea(), { db })).toMatchObject({ ok: false, why: "spam" });
    // Brand A has neither: never agreed, and no spam block borrowed from B.
    expect(await mayEmail(ctx, idea(), { db })).toEqual({ ok: false, why: "never_agreed", proof: null });
    expect((await mayEmail(ctx, { email: ADA, purpose: "transactional" }, { db })).ok).toBe(true);
  });
});

describe("stops that come after confirming again (piece F2)", () => {
  const CHECK = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_CHECK_ENABLED"];

  it("a spam report or a bounce after confirming again blocks everything, the kept unsubscribe row upgraded", async () => {
    for (const s of CHECK) vi.stubEnv(s, "true");
    try {
      for (const [reason, why] of [
        ["spam", "spam"],
        ["hard_bounce", "bounced"],
      ] as const) {
        const db = world();
        await recordConsent(ctx, grant(), { db });
        await suppressEmail(ctx, { email: ADA, reason: "unsubscribe", source: "footer" }, db);
        await recordConsent(ctx, grant({ at: new Date(Date.now() + 60_000).toISOString(), how: "confirmed_on_site", source: "site_confirm" }), { db });
        expect((await mayEmail(ctx, idea(), { db })).ok).toBe(true);
        await suppressEmail(ctx, { email: ADA, reason, source: `mandrill-${reason}` }, db);
        expect(await mayEmail(ctx, idea(), { db })).toMatchObject({ ok: false, why });
        expect(await mayEmail(ctx, { email: ADA, purpose: "transactional" }, { db })).toMatchObject({ ok: false, why });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("unsubscribing again after confirming again stops them again, through the kept row's newer time", async () => {
    for (const s of CHECK) vi.stubEnv(s, "true");
    try {
      const db = world();
      await suppressEmail(ctx, { email: ADA, reason: "unsubscribe", source: "footer" }, db);
      const back = new Date(Date.now() + 1000).toISOString();
      await recordConsent(ctx, grant({ at: back, how: "confirmed_on_site", source: "site_confirm" }), { db });
      expect((await mayEmail(ctx, idea(), { db })).ok).toBe(true);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.parse(back) + 60_000);
      await suppressEmail(ctx, { email: ADA, reason: "unsubscribe", source: "footer" }, db);
      vi.useRealTimers();
      expect(await mayEmail(ctx, idea(), { db })).toMatchObject({ ok: false, why: "unsubscribed" });
    } finally {
      vi.unstubAllEnvs();
      vi.useRealTimers();
    }
  });
});

describe("mayEmailMany", () => {
  it("answers in the order asked, reading 100 people per round trip", async () => {
    const db = new FakeFirestore();
    const emails = Array.from({ length: 150 }, (_, n) => `p${n}@example.com`);
    for (const [n, email] of emails.entries()) {
      seed(db, email);
      if (n % 3 === 0) await recordConsent(ctx, grant({ personId: personIdForAddress("ten_A", email)! }), { db });
      if (n % 5 === 0) optOut(db, "hard_bounce", T1, email);
    }
    db.getAllCalls.length = 0;
    const answers = await mayEmailMany(ctx, emails.map((email) => ({ email, purpose: "marketing_email", scope: "idea:camp1" })), { db });
    expect(db.getAllCalls).toEqual([200, 100]);
    answers.forEach((a, n) => {
      if (n % 5 === 0) expect(a.why, String(n)).toBe("bounced");
      else if (n % 3 === 0) expect(a.ok, String(n)).toBe(true);
      else expect(a.why, String(n)).toBe("never_agreed");
    });
  });
});
