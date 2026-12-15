import { describe, expect, it } from "vitest";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { FakeFirestore } from "./testing/fakeFirestore";
import { TenantValidationError } from "./errors";
import { joinedStart, movePersonMessages, recordPersonMessage, type PersonMessagePlan } from "./personMessages";
import type { TenantContext } from "./types";

/** The one writer of a message to a person: one brand only, the message and the contact change together. Made-up people only. */

const A: TenantContext = { tenantId: "ten_a", region: "eu", source: "idtoken", role: "admin", userId: "u_admin" };
const B: TenantContext = { ...A, tenantId: "ten_b" };
const AT = "2026-11-03T18:00:00.000Z";
const SAM = deterministicContactId("ten_a", "sam@example.test");

const plan = (extra: Record<string, unknown> = {}): PersonMessagePlan => ({
  message: { direction: "out", channel: "email", subject: "", body: "Hi", privacyLine: null, offered: null, drafted: false, edited: true, docId: null, n: null, source: "i_sent_it", at: AT, by: "u_admin", ...extra } as PersonMessagePlan["message"],
  contact: { raiseMessages: { since: AT, complete: true } },
});

function world() {
  const db = new FakeFirestore();
  db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test" });
  return db;
}

describe("recordPersonMessage", () => {
  it("writes the message and the contact change together, with the tenant and person from the server", async () => {
    const db = world();
    const m = await recordPersonMessage(A, SAM, "pm_one", () => plan({ tenantId: "ten_b", personId: "ct_other" }), { db });
    expect(m).toMatchObject({ id: "pm_one", tenantId: "ten_a", personId: SAM, body: "Hi" });
    expect(db.raw("person_messages", "pm_one")).toMatchObject({ tenantId: "ten_a", personId: SAM });
    expect(db.raw("contacts", SAM)).toMatchObject({ tenantId: "ten_a", raiseMessages: { since: AT, complete: true } });
  });

  it("writes nothing for another brand's person, someone with no record, or a plan that declines", async () => {
    const db = world();
    expect(await recordPersonMessage(B, SAM, "pm_b", () => plan(), { db })).toBeNull();
    expect(await recordPersonMessage(A, deterministicContactId("ten_a", "nobody@example.test"), "pm_none", () => plan(), { db })).toBeNull();
    expect(await recordPersonMessage(A, SAM, "pm_no", () => null, { db })).toBeNull();
    expect(await recordPersonMessage(A, "not-a-person", "pm_bad", () => plan(), { db })).toBeNull();
    expect(db.dump("person_messages")).toHaveLength(0);
    expect(db.raw("contacts", SAM)).not.toHaveProperty("raiseMessages");
  });

  it("refuses an id that isn't a message id", async () => {
    const db = world();
    await expect(recordPersonMessage(A, SAM, "../contacts/x", () => plan(), { db })).rejects.toBeInstanceOf(TenantValidationError);
  });

  it("never lets the contact change move the record to another brand", async () => {
    const db = world();
    await recordPersonMessage(A, SAM, "pm_two", () => ({ ...plan(), contact: { tenantId: "ten_b", id: "x", note: "kept" } }), { db });
    expect(db.raw("contacts", SAM)).toMatchObject({ tenantId: "ten_a", note: "kept" });
  });
});

describe("movePersonMessages", () => {
  const LI = deterministicContactId("ten_a", "li:sam-sample");
  const EARLIER = "2026-11-01T09:00:00.000Z";
  const stored = (db: FakeFirestore, id: string, tenantId: string, personId: string, at = AT) =>
    db.seed("person_messages", id, { tenantId, personId, direction: "out", channel: "linkedin", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at, by: "u_admin" });

  it("joins two starts: the earlier, whole only when both were", () => {
    const whole = (since: string) => ({ since, complete: true });
    expect(joinedStart(whole(AT), whole(EARLIER), AT)).toEqual(whole(EARLIER));
    expect(joinedStart(whole(AT), { since: EARLIER, complete: false }, AT)).toEqual({ since: EARLIER, complete: false });
    expect(joinedStart(null, whole(EARLIER), EARLIER)).toEqual({ since: EARLIER, complete: false });
    expect(joinedStart(whole(AT), null, EARLIER)).toEqual({ since: EARLIER, complete: false });
  });

  it("moves only that brand's messages off a record left behind, with the new start, once", async () => {
    const db = world();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [], raiseMessages: { since: EARLIER, complete: true } });
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: AT, complete: true } });
    stored(db, "pm_li1", "ten_a", LI, EARLIER);
    stored(db, "pm_other1", "ten_b", LI, EARLIER);
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 1, skipped: null });
    expect(db.raw("person_messages", "pm_li1")).toMatchObject({ personId: SAM, tenantId: "ten_a" });
    expect(db.raw("person_messages", "pm_other1")).toMatchObject({ personId: LI, tenantId: "ten_b" });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: true } });
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, skipped: null });
  });

  it("takes a gone record's start from the caller, and counts it not whole without one", async () => {
    const db = world();
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: AT, complete: true } });
    stored(db, "pm_li1", "ten_a", LI, EARLIER);
    await movePersonMessages(A, { from: LI, to: SAM, fromStart: { since: EARLIER, complete: true } }, { db });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: true } });
    stored(db, "pm_li2", "ten_a", LI, EARLIER);
    await movePersonMessages(A, { from: LI, to: SAM }, { db });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: false } });
  });

  it("leaves a record that is still someone in People, refuses another brand's record, and needs a target of this brand", async () => {
    const db = world();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: ["all"] });
    stored(db, "pm_li1", "ten_a", LI);
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, skipped: "still_a_person" });
    db.seed("contacts", LI, { tenantId: "ten_b", memberOf: [] });
    await expect(movePersonMessages(A, { from: LI, to: SAM }, { db })).rejects.toThrow();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [] });
    await expect(movePersonMessages(B, { from: LI, to: SAM }, { db })).rejects.toThrow();
    // A target that is another brand's: nothing moves.
    db.seed("contacts", SAM, { tenantId: "ten_b", email: "sam@example.test" });
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, skipped: null });
    expect(db.raw("person_messages", "pm_li1")).toMatchObject({ personId: LI });
    expect(db.raw("contacts", SAM)).not.toHaveProperty("raiseMessages");
    await expect(movePersonMessages(A, { from: LI, to: "not-a-person" }, { db })).rejects.toBeInstanceOf(TenantValidationError);
  });
});
