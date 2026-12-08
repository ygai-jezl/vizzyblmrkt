import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { forgetProductConsents, forTenant, moveProductConsents, recordConsent, TenantIsolationError } from "./index";
import type { TenantContext } from "./types";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { CONSENT_RECORD_CAP, readRecord, type ConsentEntryChange, type ConsentRecord, type ConsentStopChange } from "@/lib/ontology/consent";

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const other: TenantContext = { ...ctx, tenantId: "ten_B" };
const SAM = deterministicContactId("ten_A", "sam@example.com");
const T0 = "2026-09-03T10:00:00.000Z";
const T1 = "2026-10-20T08:00:00.000Z";
const T2 = "2026-11-02T10:14:00.000Z";

function seedSam(db: FakeFirestore, extra: Record<string, unknown> = {}, tenantId = "ten_A") {
  db.seed("contacts", SAM, { tenantId, contactKey: "sam@example.com", email: "sam@example.com", status: "active", consentStatus: "verified_active", campaigns: [], firstSeenAt: T0, updatedAt: T0, createdAt: T0, ...extra });
}

const grant = (over: Partial<ConsentEntryChange> = {}): ConsentEntryChange => ({
  personId: SAM,
  purpose: "marketing_email",
  scope: "idea:camp1",
  state: "granted",
  basis: "consent",
  how: "confirmed_by_email",
  source: "confirm_link",
  at: T0,
  refs: { signupId: "su_1" },
  ...over,
});
const unsubscribe = (over: Partial<ConsentStopChange> = {}): ConsentStopChange => ({ personId: SAM, stop: "brand", how: "unsubscribed", source: "one_click", at: T1, ...over });

const events = (db: FakeFirestore) => db.dump("ontology_events").filter((e) => e.kind === "consent.recorded");
const record = (db: FakeFirestore) => (db.raw("contacts", SAM)?.consents ?? {}) as ConsentRecord;

describe("recordConsent", () => {
  it("writes the event and the entry together, with the event as the entry's proof", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    const r = await recordConsent(ctx, grant(), { db, nowIso: T0 });
    expect(r).toMatchObject({ outcome: "recorded", onRecord: true, movedOut: [] });
    expect(events(db)[0]).toMatchObject({ tenantId: "ten_A", personId: SAM, refs: { signupId: "su_1" }, properties: { scope: "idea:camp1", source: "confirm_link", state: "granted" } });
    expect(r.outcome === "recorded" && r.eventId).toMatch(/^ev_[0-9a-f]{40}$/);
    expect(record(db)["marketing_email|idea:camp1"]).toMatchObject({ state: "granted", eventId: r.outcome === "recorded" ? r.eventId : null, at: T0, refs: { signupId: "su_1" } });
    expect(db.raw("contacts", SAM)?.updatedAt).toBe(T0);
  });

  it("writes a retried change once", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    await recordConsent(ctx, grant({ keyPart: "su_1" }), { db });
    const again = await recordConsent(ctx, grant({ keyPart: "su_1", at: T2 }), { db });
    expect(again.outcome).toBe("duplicate");
    expect(events(db)).toHaveLength(1);
    expect(record(db)["marketing_email|idea:camp1"]).toMatchObject({ at: T0 });
  });

  it("never deletes an earlier event: a stop and a later grant each add one", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    await recordConsent(ctx, grant(), { db });
    await recordConsent(ctx, unsubscribe(), { db });
    await recordConsent(ctx, grant({ at: T2, source: "site_confirm", how: "confirmed_on_site" }), { db });
    expect(events(db)).toHaveLength(3);
    const { entries, stops } = readRecord(record(db));
    expect(stops).toEqual([expect.objectContaining({ stop: "brand", at: T1 })]);
    expect(entries).toEqual([expect.objectContaining({ scope: "idea:camp1", at: T2, firstAt: T0, source: "site_confirm" })]);
  });

  it("keeps the newer change on the record when an older one arrives, and still keeps the older one's proof", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    await recordConsent(ctx, grant({ at: T2 }), { db });
    const late = await recordConsent(ctx, grant({ at: T0, state: "withdrawn", basis: null, source: "before_f", how: "unsubscribed" }), { db });
    expect(late).toMatchObject({ outcome: "recorded", onRecord: false });
    expect(events(db)).toHaveLength(2);
    expect(record(db)["marketing_email|idea:camp1"]).toMatchObject({ state: "granted", at: T2 });
  });

  it("writes nothing for someone with no person record: no event that an erase or an export couldn't reach", async () => {
    const db = new FakeFirestore();
    expect(await recordConsent(ctx, grant(), { db })).toEqual({ outcome: "rejected", reason: "not_found" });
    expect(await recordConsent(ctx, unsubscribe(), { db })).toEqual({ outcome: "rejected", reason: "not_found" });
    expect(events(db)).toEqual([]);
    expect(db.raw("contacts", SAM)).toBeUndefined();
  });

  it("writes nothing when `unless` holds for the record as it stands", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    await recordConsent(ctx, grant({ scope: "brand" }), { db });
    const r = await recordConsent(ctx, grant({ scope: "brand", at: T2 }), { db, unless: ({ entries }) => entries.some((e) => e.scope === "brand" && e.state === "granted") });
    expect(r).toMatchObject({ outcome: "unchanged", entries: [expect.objectContaining({ scope: "brand" })] });
    expect(events(db)).toHaveLength(1);
  });

  it("changes more of the record in the same commit when asked", async () => {
    const db = new FakeFirestore();
    seedSam(db, { reach: "no" });
    await recordConsent(ctx, grant({ scope: "brand" }), { db, alsoPatch: (_c, rec) => ({ reach: Object.keys(rec).length ? "yes" : "no" }) });
    expect(db.raw("contacts", SAM)).toMatchObject({ reach: "yes", consents: { "marketing_email|brand": expect.any(Object) } });
  });

  it("caps the record, moving the oldest withdrawn idea entries to the event history only", async () => {
    const db = new FakeFirestore();
    const full: ConsentRecord = {};
    for (let i = 0; i < CONSENT_RECORD_CAP; i++) {
      const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
      full[`marketing_email|idea:c${i}`] = {
        purpose: "marketing_email",
        scope: `idea:c${i}`,
        state: i === 5 ? "withdrawn" : "granted",
        basis: null,
        how: "unsubscribed",
        source: "before_f",
        at,
        firstAt: null,
        agreedAt: null,
        textVersion: null,
        eventId: `ev_${i}`,
        refs: null,
        recordedBy: null,
        note: null,
      };
    }
    seedSam(db, { consents: full });
    const r = await recordConsent(ctx, grant({ scope: "idea:new" }), { db });
    expect(r).toMatchObject({ outcome: "recorded", movedOut: ["marketing_email|idea:c5"] });
    expect(Object.keys(record(db))).toHaveLength(CONSENT_RECORD_CAP);
  });

  it("refuses a person id that isn't one, and a change that names an address", async () => {
    const db = new FakeFirestore();
    await expect(recordConsent(ctx, grant({ personId: "sam@example.com" }), { db })).rejects.toThrow(/ct_ id/);
    await expect(recordConsent(ctx, grant({ refs: { emailSendId: "sam@example.com" } }), { db })).rejects.toThrow(/bad_event/);
    expect(events(db)).toEqual([]);
  });
});

describe("recordConsent keeps brands apart", () => {
  it("never changes another brand's person record, and writes nothing then", async () => {
    const db = new FakeFirestore();
    // The same id held by another brand (ids hash the brand, so only a forged one can collide).
    seedSam(db, {}, "ten_B");
    await expect(recordConsent(ctx, grant(), { db })).rejects.toBeInstanceOf(TenantIsolationError);
    expect(db.raw("contacts", SAM)?.consents).toBeUndefined();
    expect(events(db)).toEqual([]);
  });

  it("files each event under its own brand: another brand reads none of them", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    await recordConsent(ctx, grant(), { db });
    await recordConsent(ctx, unsubscribe(), { db });
    expect(await forTenant(ctx, db).ontologyEvents.count([["personId", "==", SAM]])).toBe(2);
    expect(await forTenant(other, db).ontologyEvents.count()).toBe(0);
    expect(await forTenant(other, db).contacts.getById(SAM)).toBeNull();
  });

  it("files the same change for two brands as two events, one each", async () => {
    const db = new FakeFirestore();
    const bobA = deterministicContactId("ten_A", "bob@example.com");
    const bobB = deterministicContactId("ten_B", "bob@example.com");
    for (const [id, tenantId] of [[bobA, "ten_A"], [bobB, "ten_B"]] as const) db.seed("contacts", id, { tenantId, contactKey: "bob@example.com" });
    await recordConsent(ctx, grant({ personId: bobA }), { db });
    await recordConsent(other, grant({ personId: bobB }), { db });
    expect(await forTenant(ctx, db).ontologyEvents.count()).toBe(1);
    expect(await forTenant(other, db).ontologyEvents.count()).toBe(1);
  });
});

describe("a product's consent follows its user", () => {
  const OTHER = deterministicContactId("ten_A", "sam@new.example.com");
  const product = (over: Partial<ConsentEntryChange> = {}) =>
    grant({ purpose: "product_email", scope: "product:pc_1", how: "your_app", source: "your_app", refs: { connectionId: "pc_1" }, productUserId: "pu_1", ...over });
  const topic = (over: Partial<ConsentStopChange> = {}) => unsubscribe({ stop: "topic:onboarding", how: "unsubscribed_topic", refs: { connectionId: "pc_1" }, productUserId: "pu_1", ...over });

  it("moves that product's entry and its one-click stops to their new person, and leaves the rest", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    db.seed("contacts", OTHER, { tenantId: "ten_A", contactKey: "sam@new.example.com" });
    await recordConsent(ctx, product(), { db });
    await recordConsent(ctx, topic(), { db });
    await recordConsent(ctx, grant(), { db });
    await recordConsent(ctx, unsubscribe({ stop: "topic:billing", how: "unsubscribed_topic", refs: { connectionId: "pc_2" } }), { db });
    expect(await moveProductConsents(ctx, { from: SAM, to: OTHER, connectionId: "pc_1" }, { db })).toEqual({ moved: 2 });
    expect(Object.keys(record(db)).sort()).toEqual(["marketing_email|idea:camp1", "stop|topic:billing"]);
    expect(Object.keys((db.raw("contacts", OTHER)?.consents ?? {}) as object).sort()).toEqual(["product_email|product:pc_1", "stop|topic:onboarding"]);
    // Again: nothing left to move.
    expect(await moveProductConsents(ctx, { from: SAM, to: OTHER, connectionId: "pc_1" }, { db })).toEqual({ moved: 0 });
  });

  it("forgets that product's entry and its one-click stops when its user is erased", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    await recordConsent(ctx, product(), { db });
    await recordConsent(ctx, topic(), { db });
    await recordConsent(ctx, grant(), { db });
    expect(await forgetProductConsents(ctx, { personId: SAM, connectionId: "pc_1" }, { db })).toEqual({ removed: 2 });
    expect(Object.keys(record(db))).toEqual(["marketing_email|idea:camp1"]);
  });

  it("files a product's change under its product user, so the user's erase and repoint reach it", async () => {
    const db = new FakeFirestore();
    seedSam(db);
    await recordConsent(ctx, product(), { db });
    expect(events(db)[0]).toMatchObject({ productUserId: "pu_1" });
  });
});
