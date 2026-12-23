import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { launchNewsletterOf } from "./launch";
import { seedBrand, seedNewsletter } from "./testing/seed";

const ctxA = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" } as TenantContext;
const ctxB = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "usr_b", role: "admin" } as TenantContext;

describe("launchNewsletterOf", () => {
  beforeEach(() => vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true"));
  afterEach(() => vi.unstubAllEnvs());

  it("is null with the switch off, so the launch's screens stay as they were", async () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl", { lists: ["cmp_1"] });
    expect(await launchNewsletterOf(ctxA, "cmp_1", db)).toBeNull();
  });

  it("says whether the brand's newsletter sends to this launch's list", async () => {
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl", { lists: ["cmp_1"] });
    expect(await launchNewsletterOf(ctxA, "cmp_1", db)).toEqual({ newsletter: { id: "ws_nl", name: "Acme weekly", listed: true } });
    expect(await launchNewsletterOf(ctxA, "cmp_2", db)).toEqual({ newsletter: { id: "ws_nl", name: "Acme weekly", listed: false } });
  });

  it("has no newsletter while the brand has none, or it was archived", async () => {
    const db = new FakeFirestore();
    seedBrand(db, "ten_A");
    expect(await launchNewsletterOf(ctxA, "cmp_1", db)).toEqual({ newsletter: null });
    seedNewsletter(db, "ten_A", "ws_nl", { lists: ["cmp_1"] }, { archivedAt: "2026-12-01T00:00:00.000Z" });
    expect(await launchNewsletterOf(ctxA, "cmp_1", db)).toEqual({ newsletter: null });
  });

  it("never reads another brand's newsletter", async () => {
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl", { lists: ["cmp_1"] });
    seedBrand(db, "ten_B");
    expect(await launchNewsletterOf(ctxB, "cmp_1", db)).toEqual({ newsletter: null });
  });
});
