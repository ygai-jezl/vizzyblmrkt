import { describe, expect, it } from "vitest";
import {
  applyToRecord,
  CONSENT_PURPOSES,
  CONSENT_RECORD_CAP,
  ConsentRecordedPropertiesSchema,
  ConsentRecordSchema,
  consentEventKey,
  decide,
  entryKey,
  itemFromEvent,
  itemOf,
  readRecord,
  recordReach,
  stopKey,
  type ConsentEntry,
  type ConsentRecord,
  type ConsentRecordedProperties,
  type ConsentStop,
} from "./consent";
import { consentChangeEvent, consentRecordedEvent } from "./eventBuilders";

const ok: ConsentRecordedProperties = {
  purpose: "marketing_email",
  state: "granted",
  how: "signed_form",
  note: null,
  recordedBy: "uid_member_1",
  agreedAt: "2026-11-19T09:00:00.000Z",
};

const PERSON = `ct_${"a".repeat(40)}`;

function entry(over: Partial<ConsentEntry> = {}): ConsentEntry {
  return {
    purpose: "marketing_email",
    scope: "idea:camp1",
    state: "granted",
    basis: "consent",
    how: "confirmed_by_email",
    source: "confirm_link",
    at: "2026-09-03T10:00:00.000Z",
    firstAt: null,
    agreedAt: null,
    textVersion: null,
    eventId: "ev_grant",
    refs: null,
    recordedBy: null,
    note: null,
    ...over,
  };
}

function stop(over: Partial<ConsentStop> = {}): ConsentStop {
  return { stop: "brand", how: "unsubscribed", source: "one_click", at: "2026-10-20T08:00:00.000Z", eventId: "ev_stop", refs: null, recordedBy: null, note: null, ...over };
}

describe("consent purposes", () => {
  it("are exactly marketing, product and transactional email", () => {
    expect([...CONSENT_PURPOSES]).toEqual(["marketing_email", "product_email", "transactional"]);
  });

  it("record who by id, how by a short code, and a short note", () => {
    expect(ConsentRecordedPropertiesSchema.safeParse(ok).success).toBe(true);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...ok, state: "withdrawn", agreedAt: null, note: "Said yes on the phone." }).success).toBe(true);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...ok, recordedBy: "lee@example.com" }).success).toBe(false);
    for (const how of ["Signed form", "signed-form", "", "x".repeat(41)]) {
      expect(ConsentRecordedPropertiesSchema.safeParse({ ...ok, how }).success, how).toBe(false);
    }
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...ok, purpose: "support" }).success).toBe(false);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...ok, note: "x".repeat(501) }).success).toBe(false);
  });

  it("still read B's rows, and read piece F's place, basis, source, version and stop", () => {
    // B's shape, exactly as B wrote it.
    expect(ConsentRecordedPropertiesSchema.safeParse({ purpose: "marketing_email", state: "granted", how: "in_person", note: null, recordedBy: "u_admin", agreedAt: null }).success).toBe(true);
    const f = { ...ok, recordedBy: null, scope: "idea:camp1", basis: "consent", source: "confirm_link", textVersion: null, stop: null };
    expect(ConsentRecordedPropertiesSchema.safeParse(f).success).toBe(true);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...f, scope: "idea:has space" }).success).toBe(false);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...f, scope: "everywhere" }).success).toBe(false);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...f, source: "footer" }).success).toBe(false);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...f, basis: "none" }).success).toBe(false);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...f, stop: "topic:onboarding", state: "withdrawn" }).success).toBe(true);
    expect(ConsentRecordedPropertiesSchema.safeParse({ ...f, stop: "everything" }).success).toBe(false);
  });
});

describe("decide", () => {
  const idea = { purpose: "marketing_email" as const, scope: "idea:camp1" as const };

  it("sends sign-in codes always, and nothing else to a spam report or a bounce", () => {
    expect(decide([], [], { ...idea, signInCode: true, addressBlock: "spam" })).toEqual({ ok: true, why: null, proof: null });
    expect(decide([entry()], [], { ...idea, addressBlock: "spam" })).toMatchObject({ ok: false, why: "spam" });
    expect(decide([entry()], [], { ...idea, addressBlock: "hard_bounce" })).toMatchObject({ ok: false, why: "bounced" });
    expect(decide([], [], { purpose: "transactional", scope: "brand", addressBlock: "hard_bounce" })).toMatchObject({ ok: false, why: "bounced" });
  });

  it("always sends transactional email, whatever stops say", () => {
    expect(decide([], [stop(), stop({ stop: "marketing" })], { purpose: "transactional", scope: "brand" })).toEqual({ ok: true, why: null, proof: null });
  });

  it("says yes for a granted place, with its event as the proof", () => {
    expect(decide([entry()], [], idea)).toEqual({ ok: true, why: null, proof: "ev_grant" });
  });

  it("counts all of the brand's marketing for any idea, but never an idea for another idea", () => {
    expect(decide([entry({ scope: "brand", eventId: "ev_brand" })], [], idea)).toEqual({ ok: true, why: null, proof: "ev_brand" });
    expect(decide([entry({ scope: "idea:camp2" })], [], idea)).toMatchObject({ ok: false, why: "never_agreed" });
    // An idea's grant never stands for all of the brand.
    expect(decide([entry()], [], { purpose: "marketing_email", scope: "brand" })).toMatchObject({ ok: false, why: "never_agreed" });
  });

  it("blocks every place granted before an unsubscribe, and only the place confirmed again after it", () => {
    const stopped = stop({ at: "2026-10-20T08:00:00.000Z" });
    const before = [entry(), entry({ scope: "idea:camp2", eventId: "ev_two" })];
    expect(decide(before, [stopped], idea)).toEqual({ ok: false, why: "unsubscribed", proof: "ev_stop" });
    expect(decide(before, [stopped], { ...idea, scope: "idea:camp2" })).toMatchObject({ ok: false, why: "unsubscribed" });
    // Confirmed camp1 again on 2 Nov: only camp1 is on again.
    const again = [entry({ at: "2026-11-02T10:14:00.000Z", eventId: "ev_again" }), entry({ scope: "idea:camp2", eventId: "ev_two" })];
    expect(decide(again, [stopped], idea)).toEqual({ ok: true, why: null, proof: "ev_again" });
    expect(decide(again, [stopped], { ...idea, scope: "idea:camp2" })).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("treats a grant at the same moment as the stop as before it", () => {
    expect(decide([entry({ at: "2026-10-20T08:00:00.000Z" })], [stop()], idea)).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("follows the latest stop that names the purpose", () => {
    const stops = [stop({ at: "2026-09-01T00:00:00.000Z", eventId: "ev_old" }), stop({ stop: "marketing", how: "withdrawn", source: "hand", at: "2026-10-01T00:00:00.000Z", eventId: "ev_withdraw" })];
    expect(decide([entry({ at: "2026-09-15T00:00:00.000Z" })], stops, idea)).toEqual({ ok: false, why: "withdrew", proof: "ev_withdraw" });
    expect(decide([entry({ at: "2026-10-02T00:00:00.000Z" })], stops, idea)).toMatchObject({ ok: true });
  });

  it("names a spam report as spam, an admin's Withdraw as withdrew, and an unsubscribe as unsubscribed", () => {
    expect(decide([entry()], [stop({ source: "spam_report", how: "reported_spam" })], idea).why).toBe("spam");
    expect(decide([entry()], [stop({ source: "mailchimp", how: "reported_spam" })], idea).why).toBe("spam");
    expect(decide([entry()], [stop({ source: "mailchimp", how: "unsubscribed" })], idea).why).toBe("unsubscribed");
    expect(decide([entry()], [stop({ stop: "marketing", source: "hand", how: "withdrawn" })], idea).why).toBe("withdrew");
  });

  it("an admin's Withdraw stops marketing email and a product's marketing class, never its service emails", () => {
    const product = entry({ purpose: "product_email", scope: "product:pc_1", source: "your_app", how: "your_app", eventId: "ev_product" });
    const withdraw = stop({ stop: "marketing", source: "hand", how: "withdrawn", eventId: "ev_w" });
    const ask = { purpose: "product_email" as const, scope: "product:pc_1" as const, productAllows: true };
    expect(decide([product], [withdraw], ask)).toEqual({ ok: true, why: null, proof: "ev_product" });
    expect(decide([product], [withdraw], { ...ask, marketingClass: true })).toEqual({ ok: false, why: "withdrew", proof: "ev_w" });
    expect(decide([entry()], [withdraw], idea)).toMatchObject({ ok: false, why: "withdrew" });
  });

  it("their own unsubscribe from everything stops product email too", () => {
    const product = entry({ purpose: "product_email", scope: "product:pc_1", source: "your_app" });
    expect(decide([product], [stop()], { purpose: "product_email", scope: "product:pc_1", productAllows: true })).toMatchObject({ ok: false, why: "unsubscribed" });
  });

  it("blocks a category a one-click stopped, and only that category", () => {
    const product = entry({ purpose: "product_email", scope: "product:pc_1", source: "your_app" });
    const topic = stop({ stop: "topic:onboarding", eventId: "ev_topic" });
    const ask = { purpose: "product_email" as const, scope: "product:pc_1" as const, productAllows: true };
    expect(decide([product], [topic], { ...ask, topic: "onboarding" })).toEqual({ ok: false, why: "topic_off", proof: "ev_topic" });
    expect(decide([product], [topic], { ...ask, topic: "tips" })).toMatchObject({ ok: true });
    expect(decide([product], [topic], ask)).toMatchObject({ ok: true });
  });

  it("lets the product keep the final say", () => {
    const product = entry({ purpose: "product_email", scope: "product:pc_1", source: "your_app" });
    expect(decide([product], [], { purpose: "product_email", scope: "product:pc_1", productAllows: false })).toEqual({ ok: false, why: "product_says_no", proof: null });
  });

  it("says why when nothing allows it: withdrawn, not confirmed, or never agreed", () => {
    expect(decide([], [], idea)).toEqual({ ok: false, why: "never_agreed", proof: null });
    expect(decide([], [], { ...idea, awaitingConfirm: true })).toMatchObject({ why: "not_confirmed" });
    const appNo = entry({ purpose: "product_email", scope: "product:pc_1", state: "withdrawn", source: "your_app", how: "unsubscribed_in_app", eventId: "ev_no" });
    expect(decide([appNo], [], { purpose: "product_email", scope: "product:pc_1" })).toEqual({ ok: false, why: "product_says_no", proof: "ev_no" });
    expect(decide([entry({ scope: "brand", state: "withdrawn", source: "hand", how: "withdrawn" })], [], idea)).toMatchObject({ why: "withdrew" });
    // A stop with no entry at all still says why.
    expect(decide([], [stop()], idea)).toMatchObject({ why: "unsubscribed" });
  });

  it("lets a later grant to all of the brand's marketing turn every idea on again", () => {
    const brand = entry({ scope: "brand", source: "hand", how: "in_person", at: "2026-11-05T00:00:00.000Z", eventId: "ev_brand" });
    expect(decide([entry(), brand], [stop()], idea)).toEqual({ ok: true, why: null, proof: "ev_brand" });
    // Product email stays stopped: only marketing was agreed again.
    expect(decide([brand], [stop()], { purpose: "product_email", scope: "product:pc_1", productAllows: true })).toMatchObject({ ok: false, why: "unsubscribed" });
  });
});

describe("recordReach", () => {
  it("is yes when any place may be emailed", () => {
    expect(recordReach([entry()], [])).toEqual({ ok: true, why: null, places: 1 });
  });

  it("says why when none can", () => {
    expect(recordReach([], [])).toEqual({ ok: false, why: "never_agreed", places: 0 });
    expect(recordReach([], [], { awaitingConfirm: true }).why).toBe("not_confirmed");
    expect(recordReach([entry()], [stop()]).why).toBe("unsubscribed");
    expect(recordReach([entry()], [], { addressBlock: "hard_bounce" }).why).toBe("bounced");
    expect(recordReach([entry({ state: "withdrawn", source: "hand", how: "withdrawn" })], []).why).toBe("withdrew");
  });
});

describe("the record", () => {
  const grant = (over: Partial<ConsentEntry> = {}) => entry(over);

  it("keeps each purpose and place under its own key, and stops beside them", () => {
    let r: ConsentRecord = {};
    r = applyToRecord(r, grant()).record;
    r = applyToRecord(r, stop()).record;
    r = applyToRecord(r, stop({ stop: "marketing", eventId: "ev_m" })).record;
    r = applyToRecord(r, stop({ stop: "topic:onboarding", eventId: "ev_t" })).record;
    expect(Object.keys(r).sort()).toEqual(["marketing_email|idea:camp1", "stop|brand", "stop|marketing|brand", "stop|topic:onboarding"]);
    expect(entryKey("product_email", "product:pc_1")).toBe("product_email|product:pc_1");
    expect(stopKey("marketing")).toBe("stop|marketing|brand");
    expect(ConsentRecordSchema.safeParse(r).success).toBe(true);
    expect(readRecord(r)).toEqual({ entries: [grant()], stops: expect.arrayContaining([stop()]) });
  });

  it("never lets an older change undo a newer one", () => {
    const newer = applyToRecord({}, grant({ at: "2026-11-02T00:00:00.000Z", eventId: "ev_new" })).record;
    const r = applyToRecord(newer, grant({ state: "withdrawn", at: "2026-10-01T00:00:00.000Z", eventId: "ev_old" }));
    expect(r.changed).toBe(false);
    expect(r.record).toBe(newer);
  });

  it("never lets a change from before the record take the proof of a live change at the same moment", () => {
    const live = applyToRecord({}, grant({ scope: "brand", source: "hand", eventId: "ev_live" })).record;
    const copy = applyToRecord(live, grant({ scope: "brand", source: "before_f", eventId: "ev_copy" }));
    expect(copy.changed).toBe(false);
    expect(copy.record["marketing_email|brand"]).toMatchObject({ eventId: "ev_live" });
  });

  it("keeps the first grant's time when they agree again", () => {
    let r = applyToRecord({}, grant({ at: "2026-09-03T00:00:00.000Z" })).record;
    r = applyToRecord(r, grant({ at: "2026-11-02T00:00:00.000Z", eventId: "ev_again" })).record;
    expect(r["marketing_email|idea:camp1"]).toMatchObject({ at: "2026-11-02T00:00:00.000Z", firstAt: "2026-09-03T00:00:00.000Z", eventId: "ev_again" });
  });

  it("caps the keys, moving the oldest withdrawn idea entries out first", () => {
    let r: ConsentRecord = {};
    for (let i = 0; i < CONSENT_RECORD_CAP; i++) {
      const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
      r = applyToRecord(r, grant({ scope: `idea:c${i}`, state: i < 3 ? "withdrawn" : "granted", at })).record;
    }
    const next = applyToRecord(r, grant({ scope: "idea:new", at: "2026-12-01T00:00:00.000Z" }));
    expect(next.movedOut).toEqual(["marketing_email|idea:c0"]);
    expect(Object.keys(next.record)).toHaveLength(CONSENT_RECORD_CAP);
    expect(next.record["marketing_email|idea:c1"]).toBeDefined();
  });

  it("leaves out anything stored that doesn't parse or sits under the wrong key", () => {
    const bad = { "marketing_email|idea:camp2": grant(), "stop|brand": stop(), junk: 1 } as unknown;
    expect(readRecord(bad)).toEqual({ entries: [], stops: [stop()] });
    expect(readRecord(null)).toEqual({ entries: [], stops: [] });
  });
});

describe("events and changes", () => {
  it("make an F row with the place, source and ids in refs, keyed once per moment", () => {
    const change = {
      personId: PERSON,
      purpose: "marketing_email" as const,
      scope: "idea:camp1" as const,
      state: "granted" as const,
      basis: "consent" as const,
      how: "confirmed_by_email",
      source: "confirm_link" as const,
      at: "2026-09-03T10:00:00Z",
      refs: { signupId: "su_1" },
    };
    const ev = consentChangeEvent(change, { type: "person", id: PERSON });
    expect(ev).toMatchObject({
      kind: "consent.recorded",
      key: `consent|${PERSON}|marketing_email|idea:camp1|granted|2026-09-03T10:00:00.000Z`,
      at: "2026-09-03T10:00:00.000Z",
      refs: { signupId: "su_1" },
      source: { system: "app" },
      properties: { purpose: "marketing_email", scope: "idea:camp1", basis: "consent", source: "confirm_link", recordedBy: null, stop: null },
    });
    expect(consentEventKey({ ...change, keyPart: "su_1" })).toBe(`consent|${PERSON}|marketing_email|idea:camp1|granted|su_1`);
    expect(itemOf(change, "ev_1", ev.at)).toMatchObject({ scope: "idea:camp1", eventId: "ev_1", refs: { signupId: "su_1" }, firstAt: null });
  });

  it("make a stop a withdrawal of marketing email, or a product's category", () => {
    const base = { personId: PERSON, how: "unsubscribed", source: "one_click" as const, at: "2026-10-20T08:00:00.000Z" };
    expect(consentChangeEvent({ ...base, stop: "brand" }, { type: "system", id: null }).properties).toMatchObject({ purpose: "marketing_email", state: "withdrawn", stop: "brand" });
    expect(consentChangeEvent({ ...base, stop: "topic:onboarding", refs: { connectionId: "pc_1" } }, { type: "system", id: null }).properties).toMatchObject({
      purpose: "product_email",
      stop: "topic:onboarding",
    });
    expect(consentChangeEvent({ ...base, source: "spam_report", how: "reported_spam", stop: "brand" }, { type: "system", id: null }).source).toEqual({ system: "mandrill" });
  });

  it("never put an address in refs, or anything but the three ids", () => {
    const base = { personId: PERSON, how: "unsubscribed", source: "one_click" as const, at: "2026-10-20T08:00:00.000Z", stop: "brand" as const };
    expect(() => consentChangeEvent({ ...base, refs: { emailSendId: "sam@example.com" } }, { type: "system", id: null })).toThrow(/bad_event/);
    expect(() => consentChangeEvent({ ...base, refs: { campaignId: "c1" } as never }, { type: "system", id: null })).toThrow(/bad_event:refs/);
  });

  it("read B's rows back as all of the brand's marketing, added by hand", () => {
    const b = consentRecordedEvent({ personId: PERSON as never, purpose: "marketing_email", how: "in_person", note: null, recordedBy: "u_admin", agreedAt: null, at: "2026-11-21T09:00:00.000Z", actor: { type: "member", id: "u_admin" } });
    expect(itemFromEvent("ev_b", b.at, b.properties)).toMatchObject({ purpose: "marketing_email", scope: "brand", source: "hand", state: "granted", basis: "consent", recordedBy: "u_admin" });
    const f = consentChangeEvent(
      { personId: PERSON, how: "unsubscribed", source: "one_click", at: "2026-10-20T08:00:00.000Z", stop: "brand", refs: { emailSendId: "snd_1" } },
      { type: "system", id: null },
    );
    expect(itemFromEvent("ev_f", f.at, f.properties, f.refs)).toEqual(stop({ eventId: "ev_f", refs: { emailSendId: "snd_1" } }));
    expect(itemFromEvent("ev_x", f.at, { nope: true })).toBeNull();
  });
});
