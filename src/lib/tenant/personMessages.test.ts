import { describe, expect, it } from "vitest";
import { deterministicContactId } from "@/lib/crm/identifiers";
import { FakeFirestore } from "./testing/fakeFirestore";
import { TenantValidationError } from "./errors";
import { recordPersonMessage, type PersonMessagePlan } from "./personMessages";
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
