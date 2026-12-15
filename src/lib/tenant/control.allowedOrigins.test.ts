import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { addAllowedOrigin, removeAllowedOrigin } from "./control";

// A brand's verified origins (web routing). Two calls at once must agree on which one changed the
// list: provisionWebRouting takes back only an origin its own call added.

const ORIGIN = "https://example.com";

function seeded(): FakeFirestore {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_A", {
    tenantName: "Example Co",
    rootDomain: "example.com",
    status: "active",
    region: "us",
    allowedOrigins: [],
    ownerId: "usr_owner",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  });
  return db;
}

describe("allowed origins", () => {
  it("tells only one of two calls at once that it added the origin", async () => {
    const db = seeded();
    const both = await Promise.all([addAllowedOrigin("ten_A", ORIGIN, db), addAllowedOrigin("ten_A", ORIGIN, db)]);
    expect(both.filter((r) => r.added)).toHaveLength(1);
    expect(db.raw("tenants", "ten_A")?.allowedOrigins).toEqual([ORIGIN]);
  });

  it("tells only one of two calls at once that it removed the origin", async () => {
    const db = seeded();
    await addAllowedOrigin("ten_A", ORIGIN, db);
    const both = await Promise.all([removeAllowedOrigin("ten_A", ORIGIN, db), removeAllowedOrigin("ten_A", ORIGIN, db)]);
    expect(both.filter((r) => r.removed)).toHaveLength(1);
    expect(db.raw("tenants", "ten_A")?.allowedOrigins).toEqual([]);
  });

  it("refuses a brand that isn't there, and removing from one is a no-op", async () => {
    const db = seeded();
    await expect(addAllowedOrigin("ten_missing", ORIGIN, db)).rejects.toThrow(/not found/);
    expect(await removeAllowedOrigin("ten_missing", ORIGIN, db)).toEqual({ removed: false });
  });
});
