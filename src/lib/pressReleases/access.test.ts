import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { mayWriteReleases } from "./access";

const ctx = { tenantId: "ten_wrenfold" };
let db: FakeFirestore;

beforeEach(() => {
  db = new FakeFirestore();
  seedBrand(db, "ten_wrenfold");
  seedBrand(db, "ten_granted", { grantedFeatures: ["press_releases"] });
});
afterEach(() => vi.unstubAllEnvs());

describe("whether a brand may write press releases", () => {
  it("is no for everyone with the switch off, or set to anything but true", async () => {
    for (const value of ["", "false", "1", "TRUE"]) {
      vi.stubEnv("PRESS_RELEASES_ENABLED", value);
      expect(await mayWriteReleases({ tenantId: "ten_granted" }, db), value).toBe(false);
    }
  });

  it("is yes for every brand with it on, until it is held back to granted ones", async () => {
    vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
    expect(await mayWriteReleases(ctx, db)).toBe(true);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    expect(await mayWriteReleases(ctx, db)).toBe(false);
    expect(await mayWriteReleases({ tenantId: "ten_granted" }, db)).toBe(true);
  });
});
