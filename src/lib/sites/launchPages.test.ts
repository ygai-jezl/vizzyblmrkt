import { beforeEach, describe, expect, it } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { pageKeyOf } from "@/lib/analytics/viewIngest";
import {
  __resetSeenPages,
  connectPage,
  getLaunchPage,
  launchPageId,
  listedPageKeys,
  listPages,
  MAX_CONNECTED_PAGES,
  MAX_SEEN_PAGES,
  NEW_SEEN_PER_HOUR,
  pageStatus,
  recordSeen,
  removePage,
} from "./launchPages";

// Your pages: a page joins by its first counted visit or by Connect a page, and seen pages never
// crowd out connected ones.

const A = { tenantId: "ten_fernhill", region: "us" } as const;
const B = { tenantId: "ten_other", region: "us" } as const;
const NOW = Date.parse("2026-12-12T10:00:00Z");
const HOUR = 60 * 60_000;
const PAGE = "https://fernhill.example/plants/";

const repo = (db: FirestoreLike, ctx: { tenantId: string; region: "us" } = A) => forTenant({ ...ctx, source: "system" } as TenantContext, db).launchPages;

function world(): FirestoreLike {
  const db = new FakeFirestore();
  for (const id of ["spring", "autumn", "busy"]) db.seed("campaigns", id, { tenantId: A.tenantId, waitlistName: id });
  return db as unknown as FirestoreLike;
}

beforeEach(() => __resetSeenPages());

describe("recordSeen", () => {
  it("adds a page on its first visit, then notes its latest visit at most once an hour", async () => {
    const db = world();
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    const id = launchPageId("spring", PAGE);
    expect(await repo(db).getById(id)).toMatchObject({ campaignId: "spring", url: PAGE, found: "seen", connected: false, lastCheck: null, firstVisitAt: "2026-12-12T10:00:00.000Z", lastVisitAt: "2026-12-12T10:00:00.000Z" });
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW + 10 * 60_000 });
    expect((await repo(db).getById(id))?.lastVisitAt).toBe("2026-12-12T10:00:00.000Z");
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW + 2 * HOUR });
    expect((await repo(db).getById(id))?.lastVisitAt).toBe("2026-12-12T12:00:00.000Z");
  });

  it("keeps at most 20 seen pages, dropping the one visited longest ago", async () => {
    const db = world();
    for (let i = 0; i <= MAX_SEEN_PAGES; i += 1) await recordSeen(A, "busy", `https://fernhill.example/p${i}`, { db, nowMs: NOW + i * HOUR });
    const urls = (await repo(db).find({ where: [["campaignId", "==", "busy"]] })).map((p) => p.url);
    expect(urls).toHaveLength(MAX_SEEN_PAGES);
    expect(urls).not.toContain("https://fernhill.example/p0");
    expect(urls).toContain(`https://fernhill.example/p${MAX_SEEN_PAGES}`);
  });

  it("takes at most 5 new seen pages an hour for a launch, whoever sends the visits", async () => {
    const db = world();
    for (let i = 0; i < NEW_SEEN_PER_HOUR + 3; i += 1) await recordSeen(A, "busy", `https://fernhill.example/n${i}`, { db, nowMs: NOW });
    expect(await repo(db).count([["campaignId", "==", "busy"]])).toBe(NEW_SEEN_PER_HOUR);
    await recordSeen(A, "busy", "https://fernhill.example/later", { db, nowMs: NOW + HOUR });
    expect(await repo(db).count([["campaignId", "==", "busy"]])).toBe(NEW_SEEN_PER_HOUR + 1);
  });

  it("never gives a launch that is gone a page back", async () => {
    const db = world();
    await recordSeen(A, "deleted-a-moment-ago", PAGE, { db, nowMs: NOW });
    expect(await repo(db).count([["campaignId", "==", "deleted-a-moment-ago"]])).toBe(0);
  });

  it("never touches another brand's launch or page", async () => {
    const db = world();
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    await recordSeen(B, "spring", PAGE, { db, nowMs: NOW + 2 * HOUR });
    expect((await repo(db).getById(launchPageId("spring", PAGE)))?.lastVisitAt).toBe("2026-12-12T10:00:00.000Z");
    expect(await repo(db, B).getById(launchPageId("spring", PAGE))).toBeNull();
  });
});

describe("connectPage", () => {
  it("connects a page with its check, and turns a seen page into a connected one", async () => {
    const db = world();
    const out = await connectPage(A, "spring", "https://fernhill.example/pots/", "not_seen", { db, nowMs: NOW });
    expect(out).toMatchObject({ ok: true, page: { found: "connected", connected: true, lastCheck: { result: "not_seen" } } });
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    const again = await connectPage(A, "spring", PAGE, "live", { db, nowMs: NOW + HOUR });
    expect(again).toMatchObject({ ok: true, page: { found: "seen", connected: true, lastCheck: { result: "live" }, firstVisitAt: "2026-12-12T10:00:00.000Z" } });
  });

  it("refuses a page past 50 connected ones, and seen pages never count against it", async () => {
    const db = world();
    for (let i = 0; i < MAX_SEEN_PAGES; i += 1) await recordSeen(A, "busy", `https://fernhill.example/seen${i}`, { db, nowMs: NOW + i * HOUR });
    for (let i = 0; i < MAX_CONNECTED_PAGES; i += 1) expect((await connectPage(A, "busy", `https://fernhill.example/c${i}`, "live", { db, nowMs: NOW })).ok).toBe(true);
    expect(await connectPage(A, "busy", "https://fernhill.example/new", "live", { db, nowMs: NOW })).toEqual({ ok: false, error: "too_many_pages" });
    expect((await connectPage(A, "busy", "https://fernhill.example/c3", "not_seen", { db, nowMs: NOW })).ok).toBe(true);
  });
});

describe("reading and removing", () => {
  it("lists a launch's pages, newest visit first, and finds a page only under its own launch", async () => {
    const db = world();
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

  it("remembers a launch's listed pages for a minute, and forgets them when the list changes", async () => {
    const db = world();
    expect([...(await listedPageKeys(A, "spring", { db, nowMs: NOW }))]).toEqual([]);
    await recordSeen(A, "spring", PAGE, { db, nowMs: NOW });
    expect([...(await listedPageKeys(A, "spring", { db, nowMs: NOW + 1_000 }))]).toEqual([pageKeyOf(PAGE)]);
    await repo(db).delete(launchPageId("spring", PAGE));
    expect([...(await listedPageKeys(A, "spring", { db, nowMs: NOW + 2_000 }))]).toEqual([pageKeyOf(PAGE)]);
    expect([...(await listedPageKeys(A, "spring", { db, nowMs: NOW + 62_000 }))]).toEqual([]);
  });
});

describe("pageStatus", () => {
  it("is live after a visit in the last 30 days, else the last check, else not seen yet", () => {
    expect(pageStatus({ lastVisitAt: "2026-12-01T00:00:00.000Z", lastCheck: { result: "not_seen", at: "2026-11-30T00:00:00.000Z" } }, NOW)).toBe("live");
    expect(pageStatus({ lastVisitAt: "2026-10-01T00:00:00.000Z", lastCheck: { result: "unreachable", at: "2026-10-02T00:00:00.000Z" } }, NOW)).toBe("unreachable");
    expect(pageStatus({ lastVisitAt: "2026-10-01T00:00:00.000Z" }, NOW)).toBe("not_seen");
    expect(pageStatus({ lastCheck: { result: "not_verified", at: "2026-12-01T00:00:00.000Z" } }, NOW)).toBe("not_verified");
  });

  it("lets a check newer than the last visit that couldn't read the page win over the visit", () => {
    expect(pageStatus({ lastVisitAt: "2026-12-10T00:00:00.000Z", lastCheck: { result: "unreachable", at: "2026-12-11T00:00:00.000Z" } }, NOW)).toBe("unreachable");
    expect(pageStatus({ lastVisitAt: "2026-12-11T00:00:00.000Z", lastCheck: { result: "unreachable", at: "2026-12-10T00:00:00.000Z" } }, NOW)).toBe("live");
  });
});
