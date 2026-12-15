import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { connectPage, recordSeen, __resetSeenPages } from "./launchPages";
import { PAGE_CHECKS, runPageChecks } from "./pageCheckLane";

// The daily check of connected pages: due pages only, a few a tick, within the deadline.

const NOW = Date.parse("2026-12-12T10:00:00Z");
const DAY = 24 * 60 * 60_000;
const A = { tenantId: "ten_fernhill", region: "us" } as const;
const tenant = (over: Partial<Tenant> = {}) => ({ id: "ten_fernhill", region: "us", status: "active", allowedOrigins: ["https://fernhill.example"], ...over }) as unknown as Tenant;
const pagesOf = (db: FirestoreLike) => forTenant({ ...A, source: "system" } as TenantContext, db).launchPages.find({ where: [["campaignId", "==", "spring"]] });

beforeEach(() => {
  vi.stubEnv("SITES_PAGES_ENABLED", "true");
  __resetSeenPages();
});
afterEach(() => vi.unstubAllEnvs());

describe("runPageChecks", () => {
  it("does nothing with the switch off", async () => {
    vi.stubEnv("SITES_PAGES_ENABLED", "");
    const listTenants = vi.fn(async () => [tenant()]);
    expect(await runPageChecks({ deadlineMs: NOW + 60_000 }, { listTenants, clock: () => NOW })).toEqual({ brands: 0, checked: 0, changed: 0, dropped: 0 });
    expect(listTenants).not.toHaveBeenCalled();
  });

  it("checks connected pages a day after their last check, and a seen page once", async () => {
    const fake = new FakeFirestore();
    fake.seed("campaigns", "spring", { tenantId: "ten_fernhill", waitlistName: "Spring" });
    const db = fake as unknown as FirestoreLike;
    await connectPage(A, "spring", "https://fernhill.example/old", "not_seen", { db, nowMs: NOW - 2 * DAY });
    await connectPage(A, "spring", "https://fernhill.example/new", "not_seen", { db, nowMs: NOW - 60_000 });
    await recordSeen(A, "spring", "https://fernhill.example/seen", { db, nowMs: NOW - 2 * DAY });
    const read = vi.fn(async () => `<div data-vizzybl-campaign="spring"></div>`);
    const out = await runPageChecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [tenant()], clock: () => NOW, read });
    expect(out).toEqual({ brands: 1, checked: 2, changed: 2, dropped: 0 });
    expect(read.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual(["https://fernhill.example/old", "https://fernhill.example/seen"]);
    const pages = await pagesOf(db);
    expect(pages.find((p) => p.url.endsWith("/old"))?.lastCheck).toEqual({ result: "live", at: "2026-12-12T10:00:00.000Z" });
    expect(pages.find((p) => p.url.endsWith("/seen"))?.lastCheck).toEqual({ result: "live", at: "2026-12-12T10:00:00.000Z" });
    const again = await runPageChecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [tenant()], clock: () => NOW + 60_000, read });
    expect(again.checked).toBe(0);
  });

  it("keeps a seen page it can't read, saying so, and drops one off the verified domains", async () => {
    const fake = new FakeFirestore();
    fake.seed("campaigns", "spring", { tenantId: "ten_fernhill", waitlistName: "Spring" });
    const db = fake as unknown as FirestoreLike;
    await recordSeen(A, "spring", "https://fernhill.example/behind-a-screen", { db, nowMs: NOW - DAY });
    await recordSeen(A, "spring", "https://old.fernhill.example/x", { db, nowMs: NOW - DAY });
    await connectPage(A, "spring", "https://fernhill.example/down", "live", { db, nowMs: NOW - 2 * DAY });
    const out = await runPageChecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [tenant()], clock: () => NOW, read: async () => null });
    expect(out).toMatchObject({ checked: 3, dropped: 1 });
    const pages = await pagesOf(db);
    expect(pages.map((p) => p.url).sort()).toEqual(["https://fernhill.example/behind-a-screen", "https://fernhill.example/down"]);
    expect(pages.every((p) => p.lastCheck?.result === "unreachable")).toBe(true);
  });

  it("stops at its page budget, its deadline, and skips a suspended brand", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    for (let i = 0; i < PAGE_CHECKS.PAGES_PER_BRAND + 3; i += 1) await connectPage(A, "spring", `https://fernhill.example/p${i}`, "not_seen", { db, nowMs: NOW - 2 * DAY });
    const read = vi.fn(async () => null);
    const out = await runPageChecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [tenant()], clock: () => NOW, read });
    expect(out.checked).toBe(PAGE_CHECKS.PAGES_PER_BRAND);
    const late = await runPageChecks({ deadlineMs: NOW + 1_000 }, { db, listTenants: async () => [tenant()], clock: () => NOW, read });
    expect(late.checked).toBe(0);
    const suspended = await runPageChecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [tenant({ status: "suspended" } as Partial<Tenant>)], clock: () => NOW, read });
    expect(suspended.brands).toBe(0);
  });

  it("checks a page on a proven tag address with that switch on, and calls it not verified with it off", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await connectPage(A, "spring", "https://fernhill.base44.app/join", "live", { db, nowMs: NOW - 2 * DAY });
    const brand = tenant({ pageTagOrigins: ["https://fernhill.base44.app"] } as Partial<Tenant>);
    const read = vi.fn(async () => `<div data-vizzybl-campaign="spring"></div>`);
    await runPageChecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [brand], clock: () => NOW, read });
    expect(read).not.toHaveBeenCalled();
    expect((await pagesOf(db))[0]?.lastCheck?.result).toBe("not_verified");
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    await runPageChecks({ deadlineMs: NOW + 2 * DAY + 60_000 }, { db, listTenants: async () => [brand], clock: () => NOW + 2 * DAY, read });
    expect(read).toHaveBeenCalledWith("https://fernhill.base44.app/join", ["https://fernhill.example", "https://fernhill.base44.app"]);
    expect((await pagesOf(db))[0]?.lastCheck?.result).toBe("live");
  });

  it("calls a page no longer on a verified domain not verified, without reading it", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await connectPage(A, "spring", "https://fernhill.example/x", "live", { db, nowMs: NOW - 2 * DAY });
    const read = vi.fn(async () => "<html></html>");
    await runPageChecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [tenant({ allowedOrigins: [] } as Partial<Tenant>)], clock: () => NOW, read });
    expect(read).not.toHaveBeenCalled();
    expect((await pagesOf(db))[0]?.lastCheck?.result).toBe("not_verified");
  });
});
