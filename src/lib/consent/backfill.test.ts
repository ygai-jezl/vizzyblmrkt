import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { appendEvents, forTenant, recordConsent } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { CONNECTION_ID, seedWorld, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { categorySuppressionDocId, suppressionDocId } from "@/lib/email/suppression";
import { personIdOf } from "@/lib/audience/personSync";
import { consentRecordedEvent } from "@/lib/ontology/eventBuilders";
import { decide, readRecord } from "@/lib/ontology/consent";
import type { ContactPersonId } from "@/lib/ontology/person";
import type { Contact } from "@/lib/types/contact";
import { backfillConsent, countsLine } from "./backfill";

/** Made-up people at .test addresses: one brand's signals from before the record, and another brand's left alone. */

const ctx: TenantContext = { tenantId: TENANT_ID, region: "eu", source: "system" };
const other: TenantContext = { tenantId: "ten_other", region: "eu", source: "system" };
const T = (d: string) => `2026-${d}T09:00:00.000Z`;
const ADA = personIdOf(TENANT_ID, "ada@customer.test");
const BEA = personIdOf(TENANT_ID, "bea@customer.test");
const CAL = personIdOf(TENANT_ID, "cal@customer.test");
const DEV = personIdOf(TENANT_ID, "dev@customer.test");

function contact(db: FakeFirestore, id: string, key: string, extra: Record<string, unknown> = {}, tenantId = TENANT_ID) {
  db.seed("contacts", id, { tenantId, contactKey: key, email: key, status: "active", consentStatus: "verified_active", campaigns: [], firstSeenAt: T("09-01"), updatedAt: T("09-01"), createdAt: T("09-01"), ...extra });
}

function signup(db: FakeFirestore, id: string, email: string, over: Record<string, unknown> = {}, tenantId = TENANT_ID) {
  db.seed("signups", id, { tenantId, campaignId: "camp1", email, status: "verified_active", verified: true, verificationToken: null, createdAt: T("09-03"), ...over });
}

async function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  for (const [id, key] of [
    [ADA, "ada@customer.test"],
    [BEA, "bea@customer.test"],
    [CAL, "cal@customer.test"],
  ] as const)
    contact(db, id, key);
  // Ada: confirmed by email on camp1, then unsubscribed from everything.
  signup(db, "sig_ada", "ada@customer.test", { verificationToken: "tok_1" });
  db.seed("email_suppressions", suppressionDocId(TENANT_ID, "ada@customer.test"), { tenantId: TENANT_ID, normalizedEmail: "ada@customer.test", email: "ada@customer.test", reason: "unsubscribe", source: "footer", scope: "all", signupId: "sig_ada", createdAt: T("10-20") });
  // Bea: on an idea that needs no confirming, unsubscribed, then confirmed again on the site (the row was lifted).
  signup(db, "sig_bea", "bea@customer.test", { joinedVia: "site", unsubscribedAt: null, resubscribedAt: T("11-02") });
  signup(db, "sig_bea2", "bea@customer.test", { campaignId: "camp2", unsubscribedAt: T("10-21") });
  // Cal: still waiting to confirm, reported spam, and a one-click on a product's onboarding tips.
  signup(db, "sig_cal", "cal@customer.test", { status: "unverified", verified: false, verificationToken: "tok_3" });
  db.seed("email_suppressions", suppressionDocId(TENANT_ID, "cal@customer.test"), { tenantId: TENANT_ID, normalizedEmail: "cal@customer.test", email: "cal@customer.test", reason: "spam", source: "mandrill-spam", scope: "all", createdAt: T("10-25") });
  db.seed("email_suppressions", categorySuppressionDocId(TENANT_ID, "cal@customer.test", "onboarding"), { tenantId: TENANT_ID, normalizedEmail: "cal@customer.test", email: "cal@customer.test", reason: "unsubscribe", source: "list-unsubscribe", scope: "category", category: "onboarding", connectionId: CONNECTION_ID, createdAt: T("10-26") });
  // Dev: a bounce only, and an erased address's row (blanked).
  db.seed("email_suppressions", suppressionDocId(TENANT_ID, "dev@customer.test"), { tenantId: TENANT_ID, normalizedEmail: "dev@customer.test", email: "dev@customer.test", reason: "hard_bounce", source: "mandrill", scope: "all", createdAt: T("10-27") });
  db.seed("email_suppressions", "sup_blanked", { tenantId: TENANT_ID, normalizedEmail: "", email: "", reason: "unsubscribe", source: "footer", scope: "all", createdAt: T("10-28") });
  // A product user who agreed in the product, and a sandbox's test user.
  db.seed("product_users", "pu_ada", { tenantId: TENANT_ID, connectionId: CONNECTION_ID, externalUserId: "u_1", email: "ada@customer.test", emailNormalized: "ada@customer.test", status: "active", consent: { basis: "consent", at: T("11-12") }, firstSeenAt: T("11-12"), updatedAt: T("11-12"), createdAt: T("11-12") });
  db.seed("product_connections", "pcn_sandbox", { tenantId: TENANT_ID, name: "Try it", kind: "sandbox", status: "active", createdAt: T("09-01") });
  db.seed("product_users", "pu_test", { tenantId: TENANT_ID, connectionId: "pcn_sandbox", externalUserId: "t_1", email: "test@customer.test", emailNormalized: "test@customer.test", status: "active", consent: { basis: "consent", at: T("11-12") }, firstSeenAt: T("11-12"), updatedAt: T("11-12"), createdAt: T("11-12") });
  // Dev, added by hand with B's entry and its event.
  const handAt = T("11-21");
  contact(db, DEV, "dev@customer.test", {
    addedBy: { kind: "member", id: "u_admin", at: handAt, via: "form" },
    consent: { marketing_email: { state: "granted", how: "in_person", note: null, recordedBy: "u_admin", at: handAt, agreedAt: null } },
  });
  await appendEvents(ctx, [consentRecordedEvent({ personId: DEV as ContactPersonId, purpose: "marketing_email", how: "in_person", note: null, recordedBy: "u_admin", agreedAt: null, at: handAt, actor: { type: "member", id: "u_admin" } })], { db });
  // Another brand's confirmed sign-up and opt-out: never read or written.
  contact(db, personIdOf("ten_other", "ada@customer.test"), "ada@customer.test", {}, "ten_other");
  signup(db, "sig_other", "ada@customer.test", {}, "ten_other");
  db.seed("email_suppressions", suppressionDocId("ten_other", "ada@customer.test"), { tenantId: "ten_other", normalizedEmail: "ada@customer.test", email: "ada@customer.test", reason: "unsubscribe", source: "footer", scope: "all", createdAt: T("10-20") });
  return db;
}

const consentRows = (db: FakeFirestore, tenantId = TENANT_ID) => db.dump("ontology_events").filter((e) => e.kind === "consent.recorded" && e.tenantId === tenantId);
const recordOf = (db: FakeFirestore, id: string) => readRecord((db.raw("contacts", id) as Contact | undefined)?.consents);

describe("the consent backfill", () => {
  it("dry run: counts each brand's signals by kind and writes nothing", async () => {
    const db = await world();
    const c = await backfillConsent(ctx, { apply: false, db });
    expect(c.bySignal).toEqual({ sign_up: 3, confirmed_again: 1, unsubscribed: 2, spam_report: 1, topic: 1, product: 1, hand: 1 });
    expect(c.written).toBe(0);
    expect(consentRows(db)).toHaveLength(1); // B's own row only
    expect(countsLine(c, false)).toBe("sign_up 3, confirmed_again 1, unsubscribed 2, spam_report 1, topic 1, product 1, hand 1; recorded live 0, skipped 4");
  });

  it("apply: one event per signal from before F, at the original time, on each person's record", async () => {
    const db = await world();
    const c = await backfillConsent(ctx, { apply: true, db, nowIso: T("12-07") });
    // Every signal but the hand entry gets a row of its own; the hand entry's is B's.
    expect(c).toMatchObject({ written: 9, already: 1, failed: 0 });
    const rows = consentRows(db);
    expect(rows).toHaveLength(10);
    expect(rows.filter((e) => (e.properties as { source?: string }).source === "before_f")).toHaveLength(9);
    expect(JSON.stringify(rows)).not.toContain("@customer.test");

    const ada = recordOf(db, ADA);
    expect(ada.entries.find((e) => e.scope === "idea:camp1")).toMatchObject({ at: T("09-03"), how: "confirmed_by_email", source: "before_f" });
    // Her product came after an unsubscribe that still holds today: its grant is proof, kept off the record.
    expect(ada.entries.find((e) => e.scope === `product:${CONNECTION_ID}`)).toBeUndefined();
    expect(consentRows(db).some((e) => (e.properties as { scope?: string }).scope === `product:${CONNECTION_ID}`)).toBe(true);
    expect(decide(ada.entries, ada.stops, { purpose: "marketing_email", scope: "idea:camp1" })).toMatchObject({ ok: false, why: "unsubscribed" });

    // Bea confirmed camp1 again after unsubscribing (the row was lifted): camp1 only is on.
    const bea = recordOf(db, BEA);
    expect(bea.stops).toEqual([expect.objectContaining({ stop: "brand", at: T("10-21") })]);
    expect(decide(bea.entries, bea.stops, { purpose: "marketing_email", scope: "idea:camp1" })).toMatchObject({ ok: true });
    expect(decide(bea.entries, bea.stops, { purpose: "marketing_email", scope: "idea:camp2" })).toMatchObject({ ok: false, why: "unsubscribed" });

    // Cal: waiting to confirm, a spam report and a category stop; nothing granted.
    const cal = recordOf(db, CAL);
    expect(cal.entries).toEqual([]);
    expect(cal.stops.map((s) => s.stop).sort()).toEqual(["brand", "topic:onboarding"]);
    expect(decide(cal.entries, cal.stops, { purpose: "marketing_email", scope: "idea:camp1", awaitingConfirm: true })).toMatchObject({ why: "spam" });

    // Dev: the hand entry is on the record, proved by B's event; the bounce makes none.
    const dev = recordOf(db, DEV);
    expect(dev.entries).toEqual([expect.objectContaining({ scope: "brand", source: "hand", how: "in_person", recordedBy: "u_admin" })]);
    expect(dev.stops).toEqual([]);
  });

  it("is safe to run again: nothing is written twice, and a record made since takes its changes", async () => {
    const db = await world();
    await forTenant(ctx, db).contacts.delete(CAL);
    expect(await backfillConsent(ctx, { apply: true, db })).toMatchObject({ written: 7, noRecord: 2, failed: 0 });
    expect(recordOf(db, CAL).stops).toEqual([]);
    // Nothing is filed under Cal while no record holds them.
    expect(consentRows(db).filter((e) => e.personId === CAL)).toEqual([]);
    contact(db, CAL, "cal@customer.test");
    const again = await backfillConsent(ctx, { apply: true, db });
    expect(again).toMatchObject({ written: 2, already: 8, noRecord: 0, failed: 0 });
    expect(consentRows(db)).toHaveLength(10);
    expect(recordOf(db, CAL).stops.map((s) => s.stop).sort()).toEqual(["brand", "topic:onboarding"]);
    // The third run changes no record either.
    expect(await backfillConsent(ctx, { apply: true, db })).toMatchObject({ written: 0, onRecord: 0 });
  });

  it("never reads or writes another brand's rows", async () => {
    const db = await world();
    await backfillConsent(ctx, { apply: true, db });
    expect(consentRows(db, "ten_other")).toEqual([]);
    expect((db.raw("contacts", personIdOf("ten_other", "ada@customer.test")) as Contact).consents).toBeUndefined();
    const theirs = await backfillConsent(other, { apply: false, db });
    expect(theirs.bySignal).toMatchObject({ sign_up: 1, unsubscribed: 1, product: 0, hand: 0 });
  });
});

describe("the consent backfill never outranks what holds today", () => {
  it("dates a product's grant when the user first came, not at the product's last consent write", async () => {
    const db = await world();
    // The product re-sent consent on 12 Nov (consent.at moves on every write), after Ada's unsubscribe on 20 Oct.
    db.seed("product_users", "pu_ada", { tenantId: TENANT_ID, connectionId: CONNECTION_ID, externalUserId: "u_1", email: "ada@customer.test", emailNormalized: "ada@customer.test", status: "active", consent: { basis: "consent", at: T("11-12") }, firstSeenAt: T("09-05"), updatedAt: T("11-12"), createdAt: T("09-05") });
    await backfillConsent(ctx, { apply: true, db });
    const ada = recordOf(db, ADA);
    expect(ada.entries.find((e) => e.purpose === "product_email")).toMatchObject({ at: T("09-05") });
    expect(decide(ada.entries, ada.stops, { purpose: "product_email", scope: `product:${CONNECTION_ID}`, productAllows: true })).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("keeps a grant from before off the record when an opt-out that still holds came before it", async () => {
    const db = await world();
    // Ada joined another list after unsubscribing from everything: today her opt-out still stops it.
    signup(db, "sig_ada2", "ada@customer.test", { campaignId: "camp2", createdAt: T("11-05") });
    const c = await backfillConsent(ctx, { apply: true, db });
    expect(c.failed).toBe(0);
    const ada = recordOf(db, ADA);
    expect(decide(ada.entries, ada.stops, { purpose: "marketing_email", scope: "idea:camp2" })).toMatchObject({ ok: false, why: "unsubscribed" });
    // Its event is still written, as proof of the sign-up.
    expect(consentRows(db).some((e) => (e.refs as { signupId?: string } | null)?.signupId === "sig_ada2")).toBe(true);
  });
});

describe("the consent backfill after the switch is on", () => {
  it("writes nothing from the first live change on: no copy of a live sign-up, stop or Record", async () => {
    const db = await world();
    const live = T("12-01");
    // Live changes once the switch is on: Bea's unsubscribe, and an admin's Record for Dev (with B's entry, as the action writes it).
    await recordConsent(ctx, { personId: BEA, stop: "brand", how: "unsubscribed", source: "one_click", at: live }, { db });
    db.seed("signups", "sig_new", { tenantId: TENANT_ID, campaignId: "camp1", email: "cal@customer.test", status: "verified_active", verified: true, verificationToken: null, createdAt: T("12-02") });
    const recorded = await recordConsent(ctx, { personId: DEV, purpose: "marketing_email", scope: "brand", state: "granted", basis: "consent", how: "email_reply", source: "hand", at: T("12-03"), recordedBy: "u_admin" }, { db });
    const proofBefore = recordOf(db, DEV).entries.find((e) => e.scope === "brand")!.eventId;
    expect(recorded.outcome).toBe("recorded");
    await forTenant(ctx, db).contacts.update(DEV, { consent: { marketing_email: { state: "granted", how: "email_reply", note: null, recordedBy: "u_admin", at: T("12-03"), agreedAt: null } } });
    const c = await backfillConsent(ctx, { apply: true, db });
    expect(c.afterCutoff).toBeGreaterThanOrEqual(2);
    // Nothing from the live window was copied, and the live Record keeps its own proof.
    expect(consentRows(db).filter((e) => (e.properties as { source?: string }).source === "before_f" && String(e.at) >= live)).toEqual([]);
    expect(recordOf(db, DEV).entries.find((e) => e.scope === "brand")!.eventId).toBe(proofBefore);
    // An explicit cut off works the same.
    const dry = await backfillConsent(ctx, { apply: false, db, before: T("10-01") });
    expect(dry.bySignal.unsubscribed).toBe(0);
  });
});
