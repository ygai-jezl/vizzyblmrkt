import { describe, expect, it } from "vitest";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { setTenantRaiseBrief } from "./control";
import { getTenantById } from "./registry";
import { FakeFirestore } from "./testing/fakeFirestore";

// What a brand is raising, on its record: the answers, who saved them and when.

const at = "2026-09-01T00:00:00.000Z";
const NOW = new Date("2026-12-30T10:00:00.000Z");
const ANSWERS: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };
const SAVED = { ...ANSWERS, by: "usr_1", at: NOW.toISOString() };

function seeded(over: Record<string, unknown> = {}): FakeFirestore {
  const db = new FakeFirestore();
  for (const id of ["ten_A", "ten_B"])
    db.seed("tenants", id, {
      tenantName: `Example ${id}`,
      rootDomain: "example.com",
      status: "active",
      region: "us",
      allowedOrigins: ["https://example.com"],
      billingTier: "mvp_free",
      ownerId: "usr_owner",
      createdAt: at,
      updatedAt: at,
      brandVoice: { summary: "Warm" },
      ...over,
    });
  return db;
}
const read = async (raiseBrief: unknown) => (await getTenantById("ten_A", seeded({ raiseBrief })))?.raiseBrief;

describe("what the brand is raising", () => {
  it("is saved whole with who and when, and leaves the rest of the brand and other brands alone", async () => {
    const db = seeded();
    expect(await setTenantRaiseBrief("ten_A", ANSWERS, "usr_1", db, NOW)).toEqual(SAVED);
    expect((await getTenantById("ten_A", db))?.raiseBrief).toEqual(SAVED);
    expect(db.raw("tenants", "ten_A")).toMatchObject({ brandVoice: { summary: "Warm" }, updatedAt: NOW.toISOString() });
    expect(db.raw("tenants", "ten_B")).not.toHaveProperty("raiseBrief");
  });

  it("a later save replaces every answer", async () => {
    const db = seeded();
    await setTenantRaiseBrief("ten_A", { ...ANSWERS, sectors: ["home", "food_drink"] }, "usr_1", db, NOW);
    await setTenantRaiseBrief("ten_A", { ...ANSWERS, round: "seed", sectors: ["money"], stage: "running" }, "usr_2", db, NOW);
    expect((await getTenantById("ten_A", db))?.raiseBrief).toEqual({ ...SAVED, round: "seed", sectors: ["money"], stage: "running", by: "usr_2" });
  });

  it("reads as none when it is missing or damaged, and the brand still reads", async () => {
    expect(await read(undefined)).toBeUndefined();
    expect(await read(SAVED)).toEqual(SAVED);
    for (const damaged of [
      "seed",
      { ...SAVED, round: "series_z" },
      { ...SAVED, amount: "250000" },
      { ...SAVED, sectors: [] },
      { ...SAVED, sectors: ["home", "home"] },
      { ...SAVED, sectors: ["home", "pets", "shops", "travel"] },
      { ...SAVED, country: "United Kingdom" },
      { ...SAVED, by: "someone@example.com" },
    ])
      expect(await read(damaged)).toBeUndefined();
  });

  it("refuses what isn't an answer, and writes nothing", async () => {
    const db = seeded();
    await expect(setTenantRaiseBrief("ten_A", { ...ANSWERS, amount: 12 }, "usr_1", db, NOW)).rejects.toThrow();
    await expect(setTenantRaiseBrief("ten_A", ANSWERS, "someone@example.com", db, NOW)).rejects.toThrow();
    expect(db.raw("tenants", "ten_A")).not.toHaveProperty("raiseBrief");
  });
});
