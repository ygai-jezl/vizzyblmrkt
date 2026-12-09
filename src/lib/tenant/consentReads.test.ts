import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { CONSENT_READ_BATCH, readConsentDocs } from "./index";
import type { FirestoreLike, TenantContext } from "./types";
import { deterministicContactId } from "@/lib/crm/identifiers";

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const other: TenantContext = { ...ctx, tenantId: "ten_B" };
const T0 = "2026-09-03T10:00:00.000Z";
const person = (n: number) => deterministicContactId("ten_A", `p${n}@example.com`);

function seedPerson(db: FakeFirestore, id: string, tenantId = "ten_A") {
  db.seed("contacts", id, { tenantId, contactKey: id, consents: { x: 1 }, campaigns: [{ campaignId: "camp1", status: "unverified" }], createdAt: T0 });
}

describe("readConsentDocs", () => {
  it("reads a person's record and their opt-out rows, in the order asked", async () => {
    const db = new FakeFirestore();
    seedPerson(db, person(1));
    db.seed("email_suppressions", "sup_1", { tenantId: "ten_A", reason: "unsubscribe", createdAt: T0, email: "p1@example.com" });
    db.seed("email_suppressions", "supc_1", { tenantId: "ten_A", reason: "unsubscribe", scope: "category", category: "tips", createdAt: T0 });
    const docs = await readConsentDocs(
      ctx,
      [
        { personId: person(2), optOutId: "sup_2" },
        { personId: person(1), optOutId: "sup_1", topicOptOutId: "supc_1" },
      ],
      { db },
    );
    expect(docs[0]).toEqual({ contact: null, optOut: null, topicOptOut: null });
    expect(docs[1]).toEqual({
      contact: { consents: { x: 1 }, campaigns: [{ campaignId: "camp1", status: "unverified" }] },
      optOut: { reason: "unsubscribe", createdAt: T0, latestAt: null },
      topicOptOut: { createdAt: T0, category: "tips" },
    });
    // Never the address: only what a send asks.
    expect(JSON.stringify(docs)).not.toContain("example.com");
  });

  it("reads another brand's documents as missing", async () => {
    const db = new FakeFirestore();
    seedPerson(db, person(1), "ten_B");
    db.seed("email_suppressions", "sup_1", { tenantId: "ten_B", reason: "spam", createdAt: T0 });
    const [mine] = await readConsentDocs(ctx, [{ personId: person(1), optOutId: "sup_1" }], { db });
    expect(mine).toEqual({ contact: null, optOut: null, topicOptOut: null });
    const [theirs] = await readConsentDocs(other, [{ personId: person(1), optOutId: "sup_1" }], { db });
    expect(theirs?.optOut).toEqual({ reason: "spam", createdAt: T0, latestAt: null });
  });

  it("asks for up to 100 people per round trip", async () => {
    const db = new FakeFirestore();
    for (let n = 0; n < 250; n += 1) seedPerson(db, person(n));
    const asks = Array.from({ length: 250 }, (_, n) => ({ personId: person(n), optOutId: `sup_${n}` }));
    const docs = await readConsentDocs(ctx, asks, { db });
    expect(CONSENT_READ_BATCH).toBe(100);
    expect(docs).toHaveLength(250);
    expect(docs.every((d) => d.contact !== null)).toBe(true);
    // Three round trips, each a person's record and their opt-out row.
    expect(db.getAllCalls).toEqual([200, 200, 100]);
  });

  it("reads one at a time from a database without getAll", async () => {
    const fake = new FakeFirestore();
    seedPerson(fake, person(1));
    const db: FirestoreLike = { collection: (n) => fake.collection(n), runTransaction: (fn) => fake.runTransaction(fn) };
    const [d] = await readConsentDocs(ctx, [{ personId: person(1), optOutId: "sup_1" }], { db });
    expect(d?.contact).not.toBeNull();
    expect(fake.getAllCalls).toEqual([]);
  });
});
