import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { setTenantLook } from "./control";
import { getTenantById } from "./registry";

// The brand's look on its record (Brand › Look): a deck look also sets where new decks start.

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
      raiseDeckLook: "paper",
      brandVoice: { summary: "Warm" },
      ...over,
    });
  }
  return db;
}
const NOW = new Date("2026-12-13T10:00:00.000Z");

describe("the brand's look", () => {
  it("reads as none until it is picked, and a damaged value reads as none", async () => {
    expect((await getTenantById("ten_A", seeded()))?.look).toBeUndefined();
    expect((await getTenantById("ten_A", seeded({ look: { key: "Not A Key" } })))?.look).toBeUndefined();
    expect((await getTenantById("ten_A", seeded({ look: "clean" })))?.look).toBeUndefined();
  });

  it("a deck look is also where new decks start, in the same write", async () => {
    const db = seeded();
    expect(await setTenantLook("ten_A", { key: "bold", by: "usr_1" }, db, NOW)).toEqual({ key: "bold", by: "usr_1", at: NOW.toISOString() });
    const raw = db.raw("tenants", "ten_A")!;
    expect(raw.look).toEqual({ key: "bold", by: "usr_1", at: NOW.toISOString() });
    expect(raw.raiseDeckLook).toBe("bold");
    expect(raw.brandVoice).toEqual({ summary: "Warm" });
    expect((await getTenantById("ten_A", db))?.look).toEqual({ key: "bold", by: "usr_1", at: NOW.toISOString() });
  });

  it("Showcase and Friendly leave the deck default as it was", async () => {
    const db = seeded();
    await setTenantLook("ten_A", { key: "friendly" }, db, NOW);
    expect(db.raw("tenants", "ten_A")).toMatchObject({ look: { key: "friendly", at: NOW.toISOString() }, raiseDeckLook: "paper" });
    expect(db.raw("tenants", "ten_A")!.look).not.toHaveProperty("by");
  });

  it("refuses a key that isn't one of the six, and leaves another brand alone", async () => {
    const db = seeded();
    await expect(setTenantLook("ten_A", { key: "neon" }, db)).rejects.toThrow("invalid_look");
    await setTenantLook("ten_A", { key: "dark" }, db, NOW);
    expect(db.raw("tenants", "ten_B")).toMatchObject({ raiseDeckLook: "paper" });
    expect(db.raw("tenants", "ten_B")!.look).toBeUndefined();
  });
});
