import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { connectPage, recordSeen, __resetSeenPages } from "./launchPages";
import { PAGE_CHECKS, TAG_CHECKS, runPageChecks, runPageLane, runTagRechecks } from "./pageCheckLane";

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
    const brand = tenant({
      pageTagOrigins: ["https://fernhill.base44.app"],
      pageTagClaims: [{ origin: "https://fernhill.base44.app", token: "a".repeat(32), state: "proven", addedAt: "2026-12-01T00:00:00Z", provenAt: "2026-12-01T00:00:00Z", lastCheckAt: "2026-12-12T00:00:00Z", lastFoundAt: "2026-12-12T00:00:00Z" }],
    } as Partial<Tenant>);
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

describe("runTagRechecks", () => {
  const ORIGIN = "https://fernhill.base44.app";
  const TOKEN = "0123456789abcdef0123456789abcdef";
  const TAG = `<meta name="yougrow-site-verification" content="${TOKEN}">`;
  const WEEK = 7 * DAY;
  const proven = (over: Record<string, unknown> = {}) => ({ origin: ORIGIN, token: TOKEN, state: "proven", addedAt: "2026-12-01T00:00:00.000Z", provenAt: "2026-12-01T00:00:00.000Z", lastCheckAt: new Date(NOW - WEEK).toISOString(), ...over });
  const brandWith = (claims: unknown[], over: Record<string, unknown> = {}) =>
    ({ id: "ten_fernhill", region: "us", status: "active", tenantName: "Fernhill", rootDomain: "fernhill.example", ownerId: "u", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", allowedOrigins: ["https://fernhill.example"], pageTagOrigins: claims.filter((c) => (c as { state: string }).state === "proven").map((c) => (c as { origin: string }).origin), pageTagClaims: claims, ...over }) as unknown as Tenant;
  function seeded(t: Tenant) {
    const fake = new FakeFirestore();
    const { id, ...data } = t as unknown as { id: string } & Record<string, unknown>;
    fake.seed("tenants", id, data);
    return fake;
  }
  const on = () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
  };

  it("does nothing with the switch off", async () => {
    const listTenants = vi.fn(async () => [brandWith([proven()])]);
    expect(await runTagRechecks({ deadlineMs: NOW + 60_000 }, { listTenants, clock: () => NOW })).toEqual({ brands: 0, checked: 0, dropped: 0 });
    expect(listTenants).not.toHaveBeenCalled();
  });

  it("reads a proven address a week after its last check, and leaves it proven while the tag is there", async () => {
    on();
    const t = brandWith([proven()]);
    const fake = seeded(t);
    const readHome = vi.fn(async () => `<head>${TAG}</head>`);
    const out = await runTagRechecks({ deadlineMs: NOW + 60_000 }, { db: fake as unknown as FirestoreLike, listTenants: async () => [t], clock: () => NOW, readHome });
    expect(out).toEqual({ brands: 1, checked: 1, dropped: 0 });
    expect(readHome).toHaveBeenCalledWith(ORIGIN);
    expect((fake.raw("tenants", "ten_fernhill")?.pageTagClaims as Array<Record<string, unknown>>)[0]).toMatchObject({ state: "proven", lastCheckAt: new Date(NOW).toISOString(), misses: 0 });
  });

  it("skips an address checked within the week, a pending one and a dropped one", async () => {
    on();
    const t = brandWith([
      proven({ lastCheckAt: new Date(NOW - WEEK + 60_000).toISOString() }),
      { origin: "https://shop.base44.app", token: TOKEN, state: "pending", addedAt: "2026-12-01T00:00:00.000Z" },
      { origin: "https://old.base44.app", token: TOKEN, state: "dropped", addedAt: "2026-12-01T00:00:00.000Z", droppedWhy: "tag_gone" },
    ]);
    const readHome = vi.fn(async () => null);
    expect(await runTagRechecks({ deadlineMs: NOW + 60_000 }, { db: seeded(t) as unknown as FirestoreLike, listTenants: async () => [t], clock: () => NOW, readHome })).toEqual({ brands: 0, checked: 0, dropped: 0 });
    expect(readHome).not.toHaveBeenCalled();
  });

  it("drops an address on its second miss in a row, so its pages stop taking sign-ups", async () => {
    on();
    const t = brandWith([proven({ misses: 1 })]);
    const fake = seeded(t);
    const out = await runTagRechecks({ deadlineMs: NOW + 60_000 }, { db: fake as unknown as FirestoreLike, listTenants: async () => [t], clock: () => NOW, readHome: async () => "<head></head>" });
    expect(out).toEqual({ brands: 1, checked: 1, dropped: 1 });
    expect(fake.raw("tenants", "ten_fernhill")?.pageTagOrigins).toEqual([]);
    expect(fake.dump("domain_grants")).toMatchObject([{ action: "revoke", method: "page_tag", host: "fernhill.base44.app" }]);
  });

  it(`checks at most ${TAG_CHECKS.PER_TICK} a tick, stops at its deadline, and skips a suspended brand`, async () => {
    on();
    const claims = Array.from({ length: 5 }, (_, i) => proven({ origin: `https://app${i}.base44.app` }));
    const t = brandWith(claims);
    const readHome = vi.fn(async () => null);
    const db = seeded(t) as unknown as FirestoreLike;
    expect((await runTagRechecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [t], clock: () => NOW, readHome })).checked).toBe(TAG_CHECKS.PER_TICK);
    expect((await runTagRechecks({ deadlineMs: NOW + 1_000 }, { db, listTenants: async () => [t], clock: () => NOW, readHome })).checked).toBe(0);
    expect((await runTagRechecks({ deadlineMs: NOW + 60_000 }, { db, listTenants: async () => [brandWith(claims, { status: "suspended" })], clock: () => NOW, readHome })).checked).toBe(0);
  });
});

describe("runPageLane", () => {
  it("reads the brands once for every part", async () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    const listTenants = vi.fn(async () => [tenant()]);
    const out = await runPageLane({ deadlineMs: NOW + 60_000 }, { db: new FakeFirestore() as unknown as FirestoreLike, listTenants, clock: () => NOW, read: async () => null, readHome: async () => null });
    expect(out).toEqual({ brands: 0, checked: 0, changed: 0, dropped: 0, tags: { brands: 0, checked: 0, dropped: 0 }, addresses: { brands: 0, rebuilt: 0, finished: 0, cleared: 0, failed: 0 } });
    expect(listTenants).toHaveBeenCalledTimes(1);
  });
});
