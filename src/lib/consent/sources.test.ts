import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { patchUser } from "@/lib/connect/v2/users";
import { eraseProductUser } from "@/lib/connect/erase";
import { productUserDocId } from "@/lib/connect/profile";
import { suppressEmailCategory } from "@/lib/email/suppression";
import { CONNECTION_ID, T0, TENANT_ID, ctx, seedWorld } from "@/lib/lifecycle/testing/fixtures";
import { decide, readRecord } from "@/lib/ontology/consent";
import { personIdOf } from "@/lib/audience/personSync";
import type { Contact } from "@/lib/types/contact";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import { productConsentChange } from "./product";
import { consentAfterProductWrites, consentOnSignup, consentOnStop, recordConsentSafely } from "./record";

/**
 * Every source writes through the one writer while CONSENT_RECORD_ENABLED is on (with the one
 * People list and the person ids it needs), and nothing at all while it's off. Never throws.
 * Addresses are .test.
 */

const SWITCHES = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];
const ADA = personIdOf(TENANT_ID, "ada@customer.test");
const consentEvents = (db: FakeFirestore) => db.dump("ontology_events").filter((e) => e.kind === "consent.recorded");
const recordOf = (db: FakeFirestore, id = ADA) => readRecord((db.raw("contacts", id) as Contact | undefined)?.consents);
const connectionOf = (db: FakeFirestore) => ({ id: CONNECTION_ID, ...(db.raw("product_connections", CONNECTION_ID) as object) }) as ProductConnection;

function seedAda(db: FakeFirestore) {
  db.seed("contacts", ADA, { tenantId: TENANT_ID, contactKey: "ada@customer.test", email: "ada@customer.test", status: "active", consentStatus: "verified_active", campaigns: [], firstSeenAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", createdAt: "2026-09-01T00:00:00.000Z" });
}

const signup = { id: "sig_1", campaignId: "camp1", email: "ada@customer.test", phone: null };

describe("product consent changes", () => {
  const user = (over: Partial<ProductUser> = {}) => ({ status: "active", consent: { basis: "consent", at: "x" }, subscribed: undefined, ...over }) as ProductUser;

  it("record a first grant, never a first no", () => {
    expect(productConsentChange(null, user())).toEqual({ state: "granted", basis: "consent", how: "your_app" });
    expect(productConsentChange(null, user({ consent: null }))).toBeNull();
    expect(productConsentChange(null, user({ consent: { basis: "none", at: "x" } }))).toBeNull();
  });

  it("record an unsubscribe in the product, consent taken away, and a new basis", () => {
    expect(productConsentChange(user(), user({ subscribed: false }))).toEqual({ state: "withdrawn", how: "unsubscribed_in_app" });
    expect(productConsentChange(user(), user({ consent: null }))).toEqual({ state: "withdrawn", how: "no_basis" });
    expect(productConsentChange(user(), user({ consent: { basis: "none", at: "x" } }))).toEqual({ state: "withdrawn", how: "no_basis" });
    expect(productConsentChange(user(), user({ consent: { basis: "soft_opt_in", at: "y" } }))).toEqual({ state: "granted", basis: "soft_opt_in", how: "your_app" });
    expect(productConsentChange(user({ subscribed: false }), user({ subscribed: true }))).toMatchObject({ state: "granted" });
  });

  it("record nothing when nothing changed, or for an erased user", () => {
    expect(productConsentChange(user(), user({ consent: { basis: "consent", at: "later" } }))).toBeNull();
    expect(productConsentChange(user({ subscribed: false }), user({ subscribed: false }))).toBeNull();
    expect(productConsentChange(user(), user({ status: "deleted" }))).toBeNull();
  });
});

describe("with the consent record off", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("writes nothing from any source", async () => {
    for (const s of SWITCHES.slice(0, 3)) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_RECORD_ENABLED", "false");
    const db = new FakeFirestore();
    seedWorld(db);
    seedAda(db);
    await consentOnSignup(ctx, signup, "sign_up_form", { db });
    await consentOnStop(ctx, "ada@customer.test", "brand", "unsubscribed", "one_click", null, { db });
    await patchUser(ctx, connectionOf(db), "ada", { email: "ada@customer.test", consent: "consent" }, { db, nowMs: T0 });
    expect(consentEvents(db)).toEqual([]);
    expect((db.raw("contacts", ADA) as Contact).consents).toBeUndefined();
  });

  it("needs the person ids too", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    vi.stubEnv("CONSENT_RECORD_ENABLED", "true");
    const db = new FakeFirestore();
    await consentOnSignup(ctx, signup, "sign_up_form", { db });
    expect(consentEvents(db)).toEqual([]);
  });
});

describe("with the consent record on", () => {
  beforeEach(() => {
    for (const s of SWITCHES) vi.stubEnv(s, "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("records a sign-up's grant once, keyed by the sign-up", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, signup, "sign_up_form", { db, nowIso: "2026-09-03T10:00:00.000Z" });
    await consentOnSignup(ctx, signup, "sign_up_form", { db, nowIso: "2026-09-03T10:05:00.000Z" });
    expect(consentEvents(db)).toHaveLength(1);
    expect(consentEvents(db)[0]).toMatchObject({ refs: { signupId: "sig_1" }, properties: { scope: "idea:camp1", source: "sign_up_form", how: "signed_up" } });
    expect(recordOf(db).entries).toEqual([expect.objectContaining({ scope: "idea:camp1", state: "granted", source: "sign_up_form" })]);
  });

  it("writes nothing for someone with no person record: after an erase, a late webhook or an old link reaches nobody", async () => {
    const db = new FakeFirestore();
    await consentOnStop(ctx, "gone@customer.test", "brand", "reported_spam", "spam_report", null, { db });
    await consentOnStop(ctx, "gone@customer.test", "brand", "unsubscribed", "mailchimp", null, { db });
    await consentOnSignup(ctx, { ...signup, email: "gone@customer.test" }, "confirm_link", { db });
    expect(consentEvents(db)).toEqual([]);
  });

  it("records nothing for a sign-up with no address", async () => {
    const db = new FakeFirestore();
    await consentOnSignup(ctx, { ...signup, email: null, phone: "+44 7700 900000" }, "sign_up_form", { db });
    expect(consentEvents(db)).toEqual([]);
  });

  it("turns on only the place confirmed again after an unsubscribe, keeping every event", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, signup, "confirm_link", { db, nowIso: "2026-09-03T10:00:00.000Z" });
    await consentOnSignup(ctx, { ...signup, id: "sig_2", campaignId: "camp2" }, "confirm_link", { db, nowIso: "2026-09-04T10:00:00.000Z" });
    await consentOnStop(ctx, "Ada@Customer.test", "brand", "unsubscribed", "one_click", { emailSendId: "es_week6" }, { db, nowIso: "2026-10-20T08:00:00.000Z" });
    await consentOnSignup(ctx, signup, "site_confirm", { db, nowIso: "2026-11-02T10:14:00.000Z" });
    expect(consentEvents(db)).toHaveLength(4);
    const { entries, stops } = recordOf(db);
    expect(stops).toEqual([expect.objectContaining({ stop: "brand", source: "one_click", refs: { emailSendId: "es_week6" } })]);
    expect(decide(entries, stops, { purpose: "marketing_email", scope: "idea:camp1" })).toMatchObject({ ok: true });
    expect(decide(entries, stops, { purpose: "marketing_email", scope: "idea:camp2" })).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("records a retried webhook's stop once, at its own time, so a later confirm still stands", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnStop(ctx, "ada@customer.test", "brand", "reported_spam", "spam_report", null, { db, nowIso: "2026-10-20T08:00:00.000Z", keyPart: "mandrill:m_7:spam" });
    await consentOnSignup(ctx, signup, "site_confirm", { db, nowIso: "2026-11-02T10:00:00.000Z" });
    // The same event arrives again later: no second stop, and the confirm after it stands.
    await consentOnStop(ctx, "ada@customer.test", "brand", "reported_spam", "spam_report", null, { db, nowIso: "2026-10-20T08:00:00.000Z", keyPart: "mandrill:m_7:spam" });
    expect(consentEvents(db)).toHaveLength(2);
    const { entries, stops } = recordOf(db);
    expect(decide(entries, stops, { purpose: "marketing_email", scope: "idea:camp1" })).toMatchObject({ ok: true });
  });

  it("records a product's one-click as a stop on its category only", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnStop(ctx, "ada@customer.test", "topic:onboarding", "unsubscribed_topic", "one_click", { connectionId: CONNECTION_ID }, { db });
    expect(recordOf(db).stops).toEqual([expect.objectContaining({ stop: "topic:onboarding", refs: { connectionId: CONNECTION_ID } })]);
    // A category no key can hold is left to the opt-out row.
    await consentOnStop(ctx, "ada@customer.test", "topic:has space" as never, "unsubscribed_topic", "one_click", null, { db });
    expect(consentEvents(db)).toHaveLength(1);
  });

  it("records a product's grant and its withdrawal from the product's own writes", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const c = connectionOf(db);
    await patchUser(ctx, c, "ada", { email: "ada@customer.test", consent: "consent" }, { db, nowMs: T0 });
    await patchUser(ctx, c, "ada", { firstName: "Ada" }, { db, nowMs: T0 + 1000 });
    await patchUser(ctx, c, "ada", { subscribed: false }, { db, nowMs: T0 + 2000 });
    const rows = consentEvents(db);
    expect(rows.map((e) => (e.properties as { state: string }).state)).toEqual(["granted", "withdrawn"]);
    expect(rows[0]).toMatchObject({ source: { system: "connect", connectionId: CONNECTION_ID }, refs: { connectionId: CONNECTION_ID }, properties: { scope: `product:${CONNECTION_ID}`, source: "your_app" } });
    const { entries } = recordOf(db);
    expect(entries).toEqual([expect.objectContaining({ purpose: "product_email", scope: `product:${CONNECTION_ID}`, state: "withdrawn", how: "unsubscribed_in_app" })]);
  });

  it("erasing a product user takes that product's consent off their person, with its events; the opt-out row stays", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    db.seed("signups", "sig_1", { tenantId: TENANT_ID, campaignId: "camp1", email: "ada@customer.test", status: "verified_active", verified: true, amountReferred: 0, referralToken: "r", score: 0, createdAt: new Date(T0).toISOString() });
    const c = connectionOf(db);
    await patchUser(ctx, c, "ada", { email: "ada@customer.test", consent: "consent" }, { db, nowMs: T0 });
    const pu = productUserDocId(CONNECTION_ID, "ada");
    await suppressEmailCategory(ctx, { email: "ada@customer.test", category: "onboarding", source: "list-unsubscribe", connectionId: CONNECTION_ID, recipientId: pu }, db);
    await consentOnStop(ctx, "ada@customer.test", "topic:onboarding", "unsubscribed_topic", "one_click", { connectionId: CONNECTION_ID }, { db, productUserId: pu });
    await consentOnSignup(ctx, signup, "sign_up_form", { db });
    expect(Object.keys((db.raw("contacts", ADA) as Contact).consents ?? {}).sort()).toEqual(["marketing_email|idea:camp1", `product_email|product:${CONNECTION_ID}`, "stop|topic:onboarding"]);
    await eraseProductUser(ctx, CONNECTION_ID, pu, db, T0 + 1000);
    const left = db.raw("contacts", ADA) as Contact | undefined;
    // Ada stays (her sign-up holds her), without that product's consent.
    expect(Object.keys(left?.consents ?? {})).toEqual(["marketing_email|idea:camp1"]);
    expect(consentEvents(db).map((e) => (e.properties as { scope?: string; stop?: string }).stop ?? (e.properties as { scope?: string }).scope)).toEqual(["idea:camp1"]);
    expect(db.dump("email_suppressions")).toHaveLength(1);
  });

  it("records nothing for a product user whose product isn't one of the brand's people sources", async () => {
    const db = new FakeFirestore();
    await consentAfterProductWrites(ctx, { id: CONNECTION_ID, kind: "sandbox", status: "active" } as never, [{ user: { id: "pu_1", emailNormalized: "ada@customer.test", status: "active" } as ProductUser, consentChange: { state: "granted", basis: "consent", how: "your_app" } }], { db });
    expect(consentEvents(db)).toEqual([]);
  });

  it("never throws: a writer failure is logged with the brand and source, never the address", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = new FakeFirestore();
    vi.spyOn(db, "runTransaction").mockRejectedValue(new Error("contention"));
    await expect(consentOnStop(ctx, "ada@customer.test", "brand", "reported_spam", "spam_report", null, { db })).resolves.toBeUndefined();
    expect(await recordConsentSafely(ctx, { personId: ADA, stop: "brand", how: "unsubscribed", source: "mailchimp", at: new Date(T0).toISOString() }, { db })).toBeNull();
    const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain(`tenant=${TENANT_ID}`);
    expect(logged).not.toContain("ada@customer.test");
    warn.mockRestore();
  });
});

describe("a sign-up's words (CONSENT_WORDING_ENABLED, F3)", () => {
  beforeEach(() => {
    for (const s of SWITCHES) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_WORDING_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());
  const words = { ...signup, consentTextVersion: "3", consentOffersVersion: "d1.offers" };

  it("keeps the version the form showed, at once on an idea that needs no confirming", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, { ...signup, consentTextVersion: "3" }, "sign_up_form", { db, nowIso: "2026-12-01T10:00:00.000Z" });
    expect(consentEvents(db).map((e) => e.properties)).toEqual([expect.objectContaining({ scope: "idea:camp1", textVersion: "3" })]);
    expect(consentEvents(db)[0]!.properties).not.toHaveProperty("formVersion");
    expect(recordOf(db).entries[0]).toMatchObject({ textVersion: "3" });
  });

  it("at the confirm link, keeps the version the sign-up kept, and the ticked box as its own grant for all of the brand", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, words, "confirm_link", { db, nowIso: "2026-12-01T10:00:00.000Z" });
    await consentOnSignup(ctx, words, "confirm_link", { db, nowIso: "2026-12-01T10:05:00.000Z" });
    expect(consentEvents(db).map((e) => [(e.properties as { scope: string }).scope, (e.properties as { textVersion: string }).textVersion, e.refs])).toEqual([
      ["idea:camp1", "3", { signupId: "sig_1" }],
      ["brand", "d1.offers", { signupId: "sig_1" }],
    ]);
    const { entries, stops } = recordOf(db);
    expect(entries.find((e) => e.scope === "brand")).toMatchObject({ state: "granted", source: "confirm_link", how: "confirmed_by_email", textVersion: "d1.offers" });
    expect(decide(entries, stops, { purpose: "marketing_email", scope: "idea:another" })).toMatchObject({ ok: true });
  });

  it("a site confirm keeps what its own form sent: the version it named, none, or nothing for a sign-up from before", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, { ...signup, consentFormVersion: "7" }, "site_confirm", { db, nowIso: "2026-12-01T10:00:00.000Z", words: { textVersion: "d1.newsletter" } });
    await consentOnSignup(ctx, { ...signup, consentFormVersion: null }, "site_confirm", { db, nowIso: "2026-12-02T10:00:00.000Z", words: { textVersion: "d1.newsletter" } });
    // Taken while the switch was off: the sign-up holds no such field, so the proof says nothing of its form.
    await consentOnSignup(ctx, signup, "site_confirm", { db, nowIso: "2026-12-03T10:00:00.000Z", words: { textVersion: null } });
    const props = consentEvents(db).map((e) => e.properties as Record<string, unknown>);
    expect(props.map((p) => [p.textVersion, p.formVersion])).toEqual([
      ["d1.newsletter", "7"],
      ["d1.newsletter", null],
      [null, undefined],
    ]);
    expect(props[2]).not.toHaveProperty("formVersion");
  });

  it("a tick from someone already on the list is its own grant, newer than an admin's Withdraw, never than their own stop", async () => {
    const { consentOnOffersTick } = await import("./record");
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, signup, "sign_up_form", { db, nowIso: "2026-12-01T10:00:00.000Z" });
    await recordConsentSafely(ctx, { personId: ADA, stop: "marketing", how: "withdrawn", source: "hand", at: "2026-12-02T10:00:00.000Z" }, { db });
    const before = recordOf(db);
    expect(decide(before.entries, before.stops, { purpose: "marketing_email", scope: "idea:other" })).toMatchObject({ ok: false, why: "withdrew" });
    // The owner's answer (10 Dec): a genuine box tick lifts an admin's Withdraw, with no confirm.
    await consentOnOffersTick(ctx, signup, "d1.offers", { db, nowIso: "2026-12-03T10:00:00.000Z" });
    const after = recordOf(db);
    expect(after.entries.find((e) => e.scope === "brand")).toMatchObject({ state: "granted", source: "sign_up_form", textVersion: "d1.offers" });
    expect(decide(after.entries, after.stops, { purpose: "marketing_email", scope: "idea:other" })).toMatchObject({ ok: true });
    // Their own unsubscribe from everything still needs a verified agreement.
    await consentOnStop(ctx, "ada@customer.test", "brand", "unsubscribed", "one_click", null, { db, nowIso: "2026-12-04T10:00:00.000Z" });
    await consentOnOffersTick(ctx, signup, "d1.offers", { db, nowIso: "2026-12-05T10:00:00.000Z" });
    const stopped = recordOf(db);
    expect(decide(stopped.entries, stopped.stops, { purpose: "marketing_email", scope: "idea:other" })).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("never keeps something that isn't a version id", async () => {
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, { ...signup, consentTextVersion: "ada@customer.test", consentOffersVersion: "not one" }, "sign_up_form", { db });
    expect(consentEvents(db)).toHaveLength(1);
    expect(consentEvents(db)[0]!.properties).toMatchObject({ textVersion: null });
  });

  it("with the switch off, records as before: no version, no box", async () => {
    vi.stubEnv("CONSENT_WORDING_ENABLED", "false");
    const db = new FakeFirestore();
    seedAda(db);
    await consentOnSignup(ctx, words, "confirm_link", { db });
    expect(consentEvents(db)).toHaveLength(1);
    expect(consentEvents(db)[0]!.properties).toMatchObject({ scope: "idea:camp1", textVersion: null });
  });
});
