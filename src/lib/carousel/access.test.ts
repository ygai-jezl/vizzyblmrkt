import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { mayMakeCarousels } from "./access";

const ctx = { tenantId: "ten_acme" };
let db: FakeFirestore;

beforeEach(() => {
  db = new FakeFirestore();
  seedBrand(db, "ten_acme");
  seedBrand(db, "ten_granted", { grantedFeatures: ["carousels"] });
});
afterEach(() => vi.unstubAllEnvs());

describe("whether a brand may make carousels", () => {
  it("is no for everyone with the switch off, or set to anything but true", async () => {
    for (const value of ["", "false", "1", "TRUE"]) {
      vi.stubEnv("CAROUSELS_ENABLED", value);
      expect(await mayMakeCarousels({ tenantId: "ten_granted" }, db), value).toBe(false);
    }
  });

  it("is yes for every brand with it on, until it is held back to granted ones", async () => {
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    expect(await mayMakeCarousels(ctx, db)).toBe(true);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    expect(await mayMakeCarousels(ctx, db)).toBe(false);
    expect(await mayMakeCarousels({ tenantId: "ten_granted" }, db)).toBe(true);
  });
});
