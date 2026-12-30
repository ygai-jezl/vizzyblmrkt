import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { changeTenantRuleNumbers } from "./control";
import { getTenantById } from "./registry";

// The numbers an admin accepted in place of YouGrow's own, on the brand's record.

function seeded(over: Record<string, unknown> = {}): FakeFirestore {
  const db = new FakeFirestore();
  for (const id of ["ten_A", "ten_B"]) {
    db.seed("tenants", id, {
      tenantName: `Example ${id}`,
      rootDomain: "example.com",
      status: "active",
      region: "us",
      allowedOrigins: ["https://example.com"],
      billingTier: "mvp_free",
      ownerId: "usr_owner",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
      brandVoice: { summary: "Warm" },
      ...over,
    });
  }
  return db;
}
const read = async (db: FakeFirestore, id = "ten_A") => (await getTenantById(id, db))?.ruleNumbers;

describe("the numbers an admin accepted", () => {
  it("are none until one is, and a damaged one reads as none without the brand", async () => {
    expect(await read(seeded())).toBeUndefined();
    expect(await read(seeded({ ruleNumbers: "200" }))).toBeUndefined();
    expect(await read(seeded({ ruleNumbers: { signals: { rising_search: "lots" } } }))).toEqual({});
    expect(await read(seeded({ ruleNumbers: { signals: { someone: 5 } } }))).toEqual({});
  });

  it("change from what they are now, and leave the rest of the brand and another brand alone", async () => {
    const db = seeded({ ruleNumbers: { signals: { losing_page: 40 } } });
    expect(await changeTenantRuleNumbers("ten_A", (now) => ({ ...now, signals: { ...now.signals, rising_search: 200 } }), db)).toEqual({ signals: { losing_page: 40, rising_search: 200 } });
    expect(await read(db)).toEqual({ signals: { losing_page: 40, rising_search: 200 } });
    expect(db.raw("tenants", "ten_A")!.brandVoice).toEqual({ summary: "Warm" });
    expect(await read(db, "ten_B")).toEqual({ signals: { losing_page: 40 } });
    // Put back: the part is gone, not kept beside the new one.
    expect(await changeTenantRuleNumbers("ten_A", () => ({ signals: { losing_page: 40 } }), db)).toEqual({ signals: { losing_page: 40 } });
    expect(await read(db)).toEqual({ signals: { losing_page: 40 } });
  });

  it("stay as they are when the change says so, or there is no such brand", async () => {
    const db = seeded();
    expect(await changeTenantRuleNumbers("ten_A", () => null, db)).toBeNull();
    expect(db.raw("tenants", "ten_A")).toMatchObject({ updatedAt: "2026-09-01T00:00:00.000Z" });
    expect(await changeTenantRuleNumbers("ten_missing", () => ({ signals: { rising_search: 200 } }), db)).toBeNull();
  });
});
