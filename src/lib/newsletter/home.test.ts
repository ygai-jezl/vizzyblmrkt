import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Workspace } from "@/lib/types/workspace";
import { newsletterHomeFor } from "./home";
import { seedBrand, seedNewsletter } from "./testing/seed";

const ctxA = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1" } as TenantContext;
const ctxB = { tenantId: "ten_B", region: "us", source: "agent", userId: "u2" } as TenantContext;
const prog = { id: "ws_prog", name: "Programme" } as Workspace;
const newsletter = { strategy: { objective: "newsletter_signups" }, topology: { hubChannel: "newsletter" } };

describe("newsletterHomeFor", () => {
  beforeEach(() => vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true"));
  afterEach(() => vi.unstubAllEnvs());

  it("sends a newsletter to the brand's one newsletter", async () => {
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl");
    expect((await newsletterHomeFor(ctxA, prog, newsletter, db)).id).toBe("ws_nl");
  });

  it("keeps a blog, an email sequence, the switch off and a brand without one where asked", async () => {
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl");
    seedBrand(db, "ten_B");
    expect(await newsletterHomeFor(ctxA, prog, { ...newsletter, topology: { hubChannel: "blog" } }, db)).toBe(prog);
    expect(await newsletterHomeFor(ctxA, prog, { ...newsletter, strategy: { objective: "email_sequence" } }, db)).toBe(prog);
    expect(await newsletterHomeFor(ctxB, prog, newsletter, db)).toBe(prog);
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    expect(await newsletterHomeFor(ctxA, prog, newsletter, db)).toBe(prog);
  });
});
