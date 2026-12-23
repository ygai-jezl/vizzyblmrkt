import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { productNewsletterOf } from "./product";
import { seedBrand, seedNewsletter } from "./testing/seed";

const ctxA = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" } as TenantContext;
const ctxB = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "usr_b", role: "admin" } as TenantContext;

describe("productNewsletterOf", () => {
  beforeEach(() => vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true"));
  afterEach(() => vi.unstubAllEnvs());

  it("is null with the switch off", async () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl", { whatsNew: { productIds: ["pcn_app"], heading: "Shipped" } });
    expect(await productNewsletterOf(ctxA, "pcn_app", db)).toBeNull();
  });

  it("says whether the newsletter takes What's new from this product, with its heading", async () => {
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl", { whatsNew: { productIds: ["pcn_app"], heading: "Shipped" } });
    expect(await productNewsletterOf(ctxA, "pcn_app", db)).toEqual({ newsletter: { id: "ws_nl", name: "Acme weekly", ticked: true, heading: "Shipped" } });
    expect(await productNewsletterOf(ctxA, "pcn_site", db)).toEqual({ newsletter: { id: "ws_nl", name: "Acme weekly", ticked: false, heading: "Shipped" } });
  });

  it("names the default heading when Settings name none, and nothing while there's no newsletter", async () => {
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl", {});
    expect((await productNewsletterOf(ctxA, "pcn_app", db))?.newsletter?.heading).toBe("What's new");
    seedBrand(db, "ten_B");
    expect(await productNewsletterOf(ctxB, "pcn_app", db)).toEqual({ newsletter: null });
  });
});
