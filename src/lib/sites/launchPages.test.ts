import { beforeEach, describe, expect, it } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { __resetSeenPages, connectPage, getLaunchPage, launchPageId, listPages, MAX_LAUNCH_PAGES, pageStatus, recordSeen, removePage } from "./launchPages";

// Your pages: a page joins by its first counted visit or by Connect a page.

const A = { tenantId: "ten_fernhill", region: "us" } as const;
const B = { tenantId: "ten_other", region: "us" } as const;
const NOW = Date.parse("2026-12-12T10:00:00Z");
const HOUR = 60 * 60_000;
const PAGE = "https://fernhill.example/plants/";

const repo = (db: FirestoreLike, ctx: { tenantId: string; region: "us" } = A) => forTenant({ ...ctx, source: "system" } as TenantContext, db).launchPages;

beforeEach(() => __resetSeenPages());

describe("recordSeen", () => {
  it("adds a page on its first visit, then notes its latest visit at most once an hour", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    const id = launchPageId("spring", PAGE);
    expect(await repo(db).getById(id)).toMatchObject({ campaignId: "spring", url: PAGE, found: "seen", connected: false, firstVisitAt: "2026-12-12T10:00:00.000Z", lastVisitAt: "2026-12-12T10:00:00.000Z" });
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW + 10 * 60_000 });
    expect((await repo(db).getById(id))?.lastVisitAt).toBe("2026-12-12T10:00:00.000Z");
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW + 2 * HOUR });
    expect((await repo(db).getById(id))?.lastVisitAt).toBe("2026-12-12T12:00:00.000Z");
  });

  it("keeps at most 50 pages a launch", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    for (let i = 0; i < MAX_LAUNCH_PAGES + 2; i += 1) await recordSeen(A, "busy", `https://fernhill.example/p${i}`, { db, nowMs: NOW });
    expect(await repo(db).count([["campaignId", "==", "busy"]])).toBe(MAX_LAUNCH_PAGES);
  });

  it("never touches another brand's page of the same id", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    await recordSeen(B, "spring", PAGE, { db, nowMs: NOW + 2 * HOUR });
    expect((await repo(db).getById(launchPageId("spring", PAGE)))?.lastVisitAt).toBe("2026-12-12T10:00:00.000Z");
    expect(await repo(db, B).getById(launchPageId("spring", PAGE))).toBeNull();
  });
});

describe("connectPage", () => {
  it("connects a page with its check, and turns a seen page into a connected one", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    const out = await connectPage(A, "spring", "https://fernhill.example/pots/", "not_seen", { db, nowMs: NOW });
    expect(out).toMatchObject({ ok: true, page: { found: "connected", connected: true, lastCheck: { result: "not_seen" } } });
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    const again = await connectPage(A, "spring", PAGE, "live", { db, nowMs: NOW + HOUR });
    expect(again).toMatchObject({ ok: true, page: { found: "seen", connected: true, lastCheck: { result: "live" }, firstVisitAt: "2026-12-12T10:00:00.000Z" } });
  });

  it("refuses a page past the launch's 50", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    for (let i = 0; i < MAX_LAUNCH_PAGES; i += 1) await recordSeen(A, "busy", `https://fernhill.example/p${i}`, { db, nowMs: NOW });
    expect(await connectPage(A, "busy", "https://fernhill.example/new", "live", { db, nowMs: NOW })).toEqual({ ok: false, error: "too_many_pages" });
    expect((await connectPage(A, "busy", "https://fernhill.example/p3", "live", { db, nowMs: NOW })).ok).toBe(true);
  });
});

describe("reading and removing", () => {
  it("lists a launch's pages, newest visit first, and finds a page only under its own launch", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    await connectPage(A, "spring", "https://fernhill.example/a", "not_seen", { db, nowMs: NOW });
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    await recordSeen(A, "autumn", "https://fernhill.example/b", { db, nowMs: NOW });
    expect((await listPages(A, "spring", { db })).map((p) => p.url)).toEqual([PAGE, "https://fernhill.example/a"]);
    const id = launchPageId("spring", PAGE);
    expect(await getLaunchPage(A, "autumn", id, { db })).toBeNull();
    const page = await getLaunchPage(A, "spring", id, { db });
    await removePage(A, page!, { db });
    expect(await repo(db).getById(id)).toBeNull();
  });
});

describe("pageStatus", () => {
  it("is live after a visit in the last 30 days, else the last check, else not seen yet", () => {
    expect(pageStatus({ lastVisitAt: "2026-12-01T00:00:00.000Z", lastCheck: { result: "not_seen", at: "x" } }, NOW)).toBe("live");
    expect(pageStatus({ lastVisitAt: "2026-10-01T00:00:00.000Z", lastCheck: { result: "unreachable", at: "x" } }, NOW)).toBe("unreachable");
    expect(pageStatus({ lastVisitAt: "2026-10-01T00:00:00.000Z" }, NOW)).toBe("not_seen");
    expect(pageStatus({ lastCheck: { result: "not_verified", at: "x" } }, NOW)).toBe("not_verified");
  });
});
