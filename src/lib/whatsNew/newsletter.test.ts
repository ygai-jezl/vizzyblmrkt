import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { approvedSectionFor, bodyWithSection, SECTION_FRESH_DAYS } from "./newsletter";
import { WHATS_NEW_ON, whatsNewDraftRow } from "./testing/drafts";

const A: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", userId: "usr_a" };
const B: TenantContext = { ...A, tenantId: "ten_B" };
const NOW = new Date("2026-12-18T12:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function seed(product: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  db.seed("product_connections", "pcn_app", { tenantId: "ten_A", name: "Acme app", kind: "custom", status: "active", whatsNew: WHATS_NEW_ON, catalog: {}, ...product });
  db.seed("whats_new_drafts", "wnd_old", whatsNewDraftRow({ id: "wnd_old", status: "approved", approvedAt: daysAgo(9), createdAt: daysAgo(10), markdown: "## What's new\n\n- Older." }) as unknown as Record<string, unknown>);
  db.seed("whats_new_drafts", "wnd_new", whatsNewDraftRow({ id: "wnd_new", status: "approved", approvedAt: daysAgo(2), createdAt: daysAgo(3) }) as unknown as Record<string, unknown>);
  db.seed("whats_new_drafts", "wnd_open", whatsNewDraftRow({ id: "wnd_open", status: "draft", createdAt: daysAgo(1), markdown: "## What's new\n\n- Not approved." }) as unknown as Record<string, unknown>);
  return db;
}

beforeEach(() => vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("approvedSectionFor", () => {
  it("is the newest section a person approved in the last 14 days, never an open draft", async () => {
    expect(await approvedSectionFor(A, "pcn_app", { db: seed(), now: () => NOW })).toEqual({
      draftId: "wnd_new",
      markdown: "## What's new\n\n- **CSV export**: Download any report as a CSV file.",
      approvedAt: daysAgo(2),
    });
  });

  it("is none for a brand without whats_new, even one approved while it had it", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "whats_new");
    const db = seed();
    db.seed("tenants", "ten_A", { tenantName: "Acme", rootDomain: "acme.test", status: "active", region: "eu", allowedOrigins: [], billingTier: "pro", ownerId: "usr_1", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z", grantedFeatures: [] });
    expect(await approvedSectionFor(A, "pcn_app", { db, now: () => NOW })).toBeNull();
    db.seed("tenants", "ten_A", { tenantName: "Acme", rootDomain: "acme.test", status: "active", region: "eu", allowedOrigins: [], billingTier: "pro", ownerId: "usr_1", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z", grantedFeatures: ["whats_new"] });
    expect((await approvedSectionFor(A, "pcn_app", { db, now: () => NOW }))?.draftId).toBe("wnd_new");
  });

  it("is none past 14 days, with the switch or the product's setting off, for a product that's gone, or another brand's", async () => {
    const db = seed();
    expect(await approvedSectionFor(A, "pcn_app", { db, now: () => new Date(NOW.getTime() + (SECTION_FRESH_DAYS - 1) * 86_400_000) })).toBeNull();
    expect(await approvedSectionFor(A, "pcn_app", { db: seed({ whatsNew: { ...WHATS_NEW_ON, enabled: false } }), now: () => NOW })).toBeNull();
    expect(await approvedSectionFor(A, "pcn_app", { db: seed({ status: "revoked" }), now: () => NOW })).toBeNull();
    expect(await approvedSectionFor(A, "pcn_none", { db, now: () => NOW })).toBeNull();
    expect(await approvedSectionFor(A, null, { db, now: () => NOW })).toBeNull();
    expect(await approvedSectionFor(B, "pcn_app", { db, now: () => NOW })).toBeNull();
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect(await approvedSectionFor(A, "pcn_app", { db, now: () => NOW })).toBeNull();
  });
});

describe("bodyWithSection", () => {
  it("puts the section after the opening, and refuses a body it would make too long", () => {
    const section = "## What's new\n\n- **CSV export**: Download any report as a CSV file.";
    expect(bodyWithSection("# This week\n\nHello all.\n\n## Story\n\nText.", section, 20_000)).toBe(`# This week\n\nHello all.\n\n${section}\n\n## Story\n\nText.`);
    expect(bodyWithSection("x".repeat(19_990), section, 20_000)).toBeNull();
  });
});
