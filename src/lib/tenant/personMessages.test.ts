import { describe, expect, it } from "vitest";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { FakeFirestore } from "./testing/fakeFirestore";
import { TenantValidationError } from "./errors";
import { CONTACT_BYTES, joinHistory, MESSAGES_MOVED_AT_ONCE, movePersonMessages, recordPersonMessage, type PersonMessagePlan } from "./personMessages";
import { RECORD_BYTE_BUDGET } from "./recordFieldWrites";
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

describe("joinHistory", () => {
  const EARLIER = "2026-11-01T09:00:00.000Z";
  const whole = (since: string) => ({ raiseMessages: { since, complete: true } });
  const intro = (at: string, body: string) => ({ channel: "linkedin", subject: "", body, privacyLine: null, offered: null, drafted: false, edited: true, docId: null, n: null, at, by: "u_admin" });

  it("keeps the earlier start, whole only when each side was whole or had nothing", () => {
    expect(joinHistory(whole(AT), whole(EARLIER), [], [EARLIER], AT).raiseMessages).toEqual({ since: EARLIER, complete: true });
    expect(joinHistory({}, whole(EARLIER), [], [EARLIER], AT).raiseMessages).toEqual({ since: EARLIER, complete: true });
    expect(joinHistory(whole(AT), {}, [], [], AT).raiseMessages).toBeNull();
    expect(joinHistory(whole(AT), { raiseMessages: { since: EARLIER, complete: false } }, [], [], AT).raiseMessages).toEqual({ since: EARLIER, complete: false });
    expect(joinHistory({}, {}, [], [], AT)).toEqual({ raiseMessages: null, raiseIntro: null });
  });

  it("counts a side with intros kept on its contact, or a record already gone, as maybe holding earlier contact", () => {
    const old = { raiseIntro: { draft: null, sent: [intro("2026-10-01T09:00:00.000Z", "Hi Kim")] } };
    const joined = joinHistory(whole(AT), old, [], [], AT);
    expect(joined.raiseMessages).toEqual({ since: AT, complete: false });
    expect(joined.raiseIntro?.sent.map((s) => s.body)).toEqual(["Hi Kim"]);
    expect(joinHistory(whole(AT), null, [], [EARLIER], AT).raiseMessages).toEqual({ since: EARLIER, complete: false });
    // Joined again: nothing more changes.
    const again = { ...whole(AT), raiseMessages: joined.raiseMessages, raiseIntro: joined.raiseIntro };
    expect(joinHistory(again, old, [], [], AT)).toEqual({ raiseMessages: null, raiseIntro: null });
  });

  it("calls a message moved in from before the start not whole, and keeps the newest 10 intros", () => {
    expect(joinHistory(whole(AT), whole(AT), [], [EARLIER], AT).raiseMessages).toEqual({ since: EARLIER, complete: false });
    const many = (n: number, from: number) => Array.from({ length: n }, (_, i) => intro(`2026-10-${String(from + i).padStart(2, "0")}T09:00:00.000Z`, `m${from + i}`));
    const joined = joinHistory({ raiseIntro: { draft: null, sent: many(6, 1) } }, { raiseIntro: { draft: { id: "ind_x" }, sent: many(6, 10) } }, [], [], AT);
    expect(joined.raiseIntro?.sent).toHaveLength(10);
    expect(joined.raiseIntro?.sent[0]!.body).toBe("m3");
    expect(joined.raiseIntro?.draft).toEqual({ id: "ind_x" });
  });
});

describe("movePersonMessages", () => {
  const LI = deterministicContactId("ten_a", "li:sam-sample");
  const EARLIER = "2026-11-01T09:00:00.000Z";
  const stored = (db: FakeFirestore, id: string, tenantId: string, personId: string, at = AT) =>
    db.seed("person_messages", id, { tenantId, personId, direction: "out", channel: "linkedin", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at, by: "u_admin" });

  it("moves only that brand's messages off a record left behind, with the new start, once", async () => {
    const db = world();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [], raiseMessages: { since: EARLIER, complete: true } });
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: AT, complete: true } });
    stored(db, "pm_li1", "ten_a", LI, EARLIER);
    stored(db, "pm_other1", "ten_b", LI, EARLIER);
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 1, erased: 0, skipped: null });
    expect(db.raw("person_messages", "pm_li1")).toMatchObject({ personId: SAM, tenantId: "ten_a" });
    expect(db.raw("person_messages", "pm_other1")).toMatchObject({ personId: LI, tenantId: "ten_b" });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: true } });
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, erased: 0, skipped: null });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: true } });
  });

  it("says more are left when one call can't move them all, and the next call takes the rest", async () => {
    const db = world();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [], raiseMessages: { since: EARLIER, complete: true } });
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: AT, complete: true } });
    const oneCall = MESSAGES_MOVED_AT_ONCE * 3;
    for (let i = 0; i <= oneCall; i += 1) stored(db, `pm_li${String(i).padStart(5, "0")}`, "ten_a", LI, EARLIER);
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: oneCall, erased: 0, skipped: null, more: true });
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 1, erased: 0, skipped: null });
    expect(db.dump("person_messages").filter((m) => m.personId === LI)).toEqual([]);
  }, 60_000);

  it("says nothing more when exactly one call's worth moved", async () => {
    const db = world();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [], raiseMessages: { since: EARLIER, complete: true } });
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: AT, complete: true } });
    const oneCall = MESSAGES_MOVED_AT_ONCE * 3;
    for (let i = 0; i < oneCall; i += 1) stored(db, `pm_li${String(i).padStart(5, "0")}`, "ten_a", LI, EARLIER);
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: oneCall, erased: 0, skipped: null });
  }, 60_000);

  it("carries the intros kept on a record left behind with no messages, and the history is no longer whole", async () => {
    const db = world();
    const old = { channel: "linkedin", subject: "", body: "Hi Sam", privacyLine: null, offered: null, drafted: false, edited: true, docId: null, n: null, at: "2026-10-01T09:00:00.000Z", by: "u_admin" };
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [], raiseIntro: { draft: null, sent: [old] } });
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: AT, complete: true } });
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, erased: 0, skipped: null });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: AT, complete: false }, raiseIntro: { sent: [old] } });
    expect(db.raw("contacts", LI)).toMatchObject({ raiseIntro: { draft: null, sent: [] } });
  });

  it("judges a record already gone by the record the caller had, and changes nothing when there is nothing under it", async () => {
    const db = world();
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: AT, complete: true } });
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, erased: 0, skipped: null });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: AT, complete: true } });
    stored(db, "pm_li1", "ten_a", LI, EARLIER);
    await movePersonMessages(A, { from: LI, to: SAM, fromRecord: { tenantId: "ten_a", raiseMessages: { since: EARLIER, complete: true } } }, { db });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: true } });
    stored(db, "pm_li2", "ten_a", LI, EARLIER);
    await movePersonMessages(A, { from: LI, to: SAM }, { db });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: false } });
  });

  it("after a join, carries nothing from the record that went: a draft cleared since stays cleared", async () => {
    const db = world();
    const was = { tenantId: "ten_a", raiseMessages: { since: EARLIER, complete: true }, raiseIntro: { draft: { id: "ind_li" }, sent: [{ channel: "linkedin", subject: "", body: "Hi Sam", at: "2026-10-01T09:00:00.000Z" }] } };
    db.seed("contacts", SAM, { tenantId: "ten_a", email: "sam@example.test", raiseMessages: { since: EARLIER, complete: true }, raiseIntro: { draft: null, sent: [] } });
    expect(await movePersonMessages(A, { from: LI, to: SAM, fromRecord: was, eraseIfNobody: true }, { db })).toEqual({ moved: 0, erased: 0, skipped: null });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseIntro: { draft: null, sent: [] } });
    // One written as the join ran is moved and judged by that record, still carrying nothing.
    stored(db, "pm_li1", "ten_a", LI, EARLIER);
    expect(await movePersonMessages(A, { from: LI, to: SAM, fromRecord: was, eraseIfNobody: true }, { db })).toEqual({ moved: 1, erased: 0, skipped: null });
    expect(db.raw("person_messages", "pm_li1")).toMatchObject({ personId: SAM });
    expect(db.raw("contacts", SAM)).toMatchObject({ raiseMessages: { since: EARLIER, complete: true }, raiseIntro: { draft: null, sent: [] } });
  });

  it("keeps a contact's byte budget in step with the field writes'", () => {
    expect(CONTACT_BYTES).toBe(RECORD_BYTE_BUDGET);
  });

  it("erases messages whose old and new records are both gone, only when asked", async () => {
    const db = world();
    const GONE = deterministicContactId("ten_a", "gone@example.test");
    stored(db, "pm_li1", "ten_a", LI);
    expect(await movePersonMessages(A, { from: LI, to: GONE }, { db })).toEqual({ moved: 0, erased: 0, skipped: null, noTarget: true });
    expect(db.raw("person_messages", "pm_li1")).toBeDefined();
    expect(await movePersonMessages(A, { from: LI, to: GONE, eraseIfNobody: true }, { db })).toEqual({ moved: 0, erased: 1, skipped: null });
    expect(db.raw("person_messages", "pm_li1")).toBeUndefined();
    // An old record still there keeps them, whatever the caller asks.
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [] });
    stored(db, "pm_li2", "ten_a", LI);
    expect(await movePersonMessages(A, { from: LI, to: GONE, eraseIfNobody: true }, { db })).toEqual({ moved: 0, erased: 0, skipped: null, noTarget: true });
  });

  it("leaves a record that is still someone in People, refuses another brand's record, and needs a target of this brand", async () => {
    const db = world();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: ["all"], needsSync: true });
    stored(db, "pm_li1", "ten_a", LI);
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, erased: 0, skipped: "still_a_person", owesSync: true, holds: true });
    db.seed("contacts", LI, { tenantId: "ten_b", memberOf: [] });
    await expect(movePersonMessages(A, { from: LI, to: SAM }, { db })).rejects.toThrow();
    db.seed("contacts", LI, { tenantId: "ten_a", memberOf: [] });
    await expect(movePersonMessages(B, { from: LI, to: SAM }, { db })).rejects.toThrow();
    // A target that is another brand's: nothing moves.
    db.seed("contacts", SAM, { tenantId: "ten_b", email: "sam@example.test" });
    expect(await movePersonMessages(A, { from: LI, to: SAM }, { db })).toEqual({ moved: 0, erased: 0, skipped: null });
    expect(db.raw("person_messages", "pm_li1")).toMatchObject({ personId: LI });
    expect(db.raw("contacts", SAM)).not.toHaveProperty("raiseMessages");
    await expect(movePersonMessages(A, { from: LI, to: "not-a-person" }, { db })).rejects.toBeInstanceOf(TenantValidationError);
  });
});
