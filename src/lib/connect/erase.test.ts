import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME_APP, acmeApp, seedUsers } from "@/lib/brandFigures/testing/product";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { countDeleted, eraseProductUser } from "./erase";
import { productUserDocId } from "./profile";
import { deleteUser } from "./v2/users";

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "api_key", userId: "usr_admin", role: "admin" };
const NOW = Date.parse("2026-12-20T10:00:00.000Z");

let db: FakeFirestore;
const kept = () => (db.raw("connection_diagnostics", ACME_APP) as { deletedByMonth?: Record<string, number> } | undefined)?.deletedByMonth;

beforeEach(() => {
  vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
  db = new FakeFirestore();
  seedUsers(db, [
    { person: 1, signedUpAt: "2026-11-10T09:00:00.000Z" },
    { person: 2, signedUpAt: "2026-11-12T09:00:00.000Z" },
    { person: 3, signedUpAt: "2026-06-01T09:00:00.000Z", heardAt: "2026-10-12T09:00:00.000Z" },
  ]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("counting a deleted account", () => {
  it("keeps how many of each month's are gone, once each, and nothing else about them", async () => {
    for (const person of [1, 2, 3, 1]) await eraseProductUser(ACME, ACME_APP, `pu_ten_acme_${person}`, db, NOW);
    expect(kept()).toEqual({ "2026-11": 2, "2026-10": 1 });
    expect(JSON.stringify(db.raw("connection_diagnostics", ACME_APP))).not.toMatch(/user-\d|pu_|@|Robin/);
  });

  it("counts one the product deletes itself the same way", async () => {
    const id = productUserDocId(ACME_APP, "user-9");
    db.seed("product_users", id, { ...(db.raw("product_users", "pu_ten_acme_1") as Record<string, unknown>), externalUserId: "user-9" });
    const product = { ...acmeApp(), id: ACME_APP };
    for (let i = 0; i < 2; i++) await deleteUser(ACME, product, "user-9", { db, nowMs: NOW + i });
    // One YouGrow never knew says nothing of a month's sign ups.
    await deleteUser(ACME, product, "user-10", { db, nowMs: NOW });
    expect(kept()).toEqual({ "2026-11": 1 });
  });

  it("keeps 12 months, and leaves the rest of the product's record alone", async () => {
    db.seed("connection_diagnostics", ACME_APP, { tenantId: "ten_acme", observedEvents: { booking_made: { count: 3, lastAt: "x" } }, observedTraits: {}, recentRejections: [], updatedAt: "x" });
    for (let i = 0; i < 14; i++) await countDeleted(ACME, { status: "active", steps: {}, milestones: {}, connectionId: ACME_APP, createdAt: new Date(Date.UTC(2025, 10 + i, 5)).toISOString() }, { db, nowMs: NOW });
    expect(Object.keys(kept()!)).toHaveLength(12);
    expect(kept()).toMatchObject({ "2026-12": 1, "2026-01": 1 });
    expect(db.raw("connection_diagnostics", ACME_APP)).toMatchObject({ observedEvents: { booking_made: { count: 3 } } });
  });

  it("does nothing with the switch off, and never stops an erase", async () => {
    vi.stubEnv("BRAND_FIGURES_ENABLED", "false");
    expect(await eraseProductUser(ACME, ACME_APP, "pu_ten_acme_1", db, NOW)).toBe(true);
    expect(kept()).toBeUndefined();
    vi.stubEnv("BRAND_FIGURES_ENABLED", "true");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "connection_diagnostics") throw new Error("down");
      return real(name);
    });
    expect(await eraseProductUser(ACME, ACME_APP, "pu_ten_acme_2", db, NOW)).toBe(true);
    expect(db.raw("product_users", "pu_ten_acme_2")).toMatchObject({ status: "deleted" });
  });
});
