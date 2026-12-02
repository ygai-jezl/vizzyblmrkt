import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { PUBLISHER_LIMITS, type PublisherDay, type PublisherDayPost } from "@/lib/types/publisher";
import { CLEAN_LOOKBACK_DAYS, cleanOldDays, countPosts, latestPosts, readDays, topSubjects, writeDay } from "./days";
import { dayDocId, daysBefore } from "./posts";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = Date.parse("2026-12-02T12:00:00Z");
const P1 = "pub_aaaaaaaaaaaa";
const P2 = "pub_bbbbbbbbbbbb";
const GONE = "pub_cccccccccccc";

const post = (p: string, t: string, s: string[] = []): PublisherDayPost => ({ t, p, s, u: `https://www.health-desk.example/${t.toLowerCase().replace(/\s+/g, "-")}` });
const h = (n: number) => n.toString(16).padStart(16, "0");

describe("a brand's days", () => {
  it("writes posts into a day once: writing them again (a retried step) changes nothing", async () => {
    const db = new FakeFirestore();
    const posts = { [h(1)]: post(P1, "Running after 50", ["sub_runs01"]), [h(2)]: post(P1, "Oats for energy") };
    expect(await writeDay(A, "2026-12-01", posts, "2026-12-02T00:00:00Z", { db })).toBe(2);
    const first = db.raw("publisher_days", dayDocId("ten_A", "2026-12-01"));
    expect(await writeDay(A, "2026-12-01", posts, "2026-12-02T00:00:00Z", { db })).toBe(0);
    expect(db.raw("publisher_days", dayDocId("ten_A", "2026-12-01"))).toEqual(first);
    const [day] = await readDays(A, ["2026-12-01"], { db });
    expect(countPosts([day!], [P1]).posts).toBe(2);
  });

  it("keeps a post's subjects when it is written again without any", async () => {
    const db = new FakeFirestore();
    await writeDay(A, "2026-12-01", { [h(1)]: post(P1, "Running after 50", ["sub_runs01"]) }, "x", { db });
    await writeDay(A, "2026-12-01", { [h(1)]: post(P1, "Running after 50", []) }, "x", { db });
    const [day] = await readDays(A, ["2026-12-01"], { db });
    expect(day!.posts[h(1)]!.s).toEqual(["sub_runs01"]);
  });

  it("takes no new posts into a full day", async () => {
    const db = new FakeFirestore();
    const many = Object.fromEntries(Array.from({ length: PUBLISHER_LIMITS.DAY_POSTS + 5 }, (_, i) => [h(i), post(P1, `Post ${i}`)]));
    expect(await writeDay(A, "2026-12-01", many, "x", { db })).toBe(PUBLISHER_LIMITS.DAY_POSTS);
    const [day] = await readDays(A, ["2026-12-01"], { db });
    expect(Object.keys(day!.posts)).toHaveLength(PUBLISHER_LIMITS.DAY_POSTS);
  });

  it("counts only publishers still watched, per publisher and per subject", () => {
    const days: PublisherDay[] = [
      { id: "d1", tenantId: "ten_A", day: "2026-12-01", updatedAt: "", posts: { [h(1)]: post(P1, "A", ["sub_runs01", "sub_knee01"]), [h(2)]: post(P2, "B", ["sub_knee01"]), [h(3)]: post(GONE, "C", ["sub_knee01"]) } },
      { id: "d2", tenantId: "ten_A", day: "2026-12-02", updatedAt: "", posts: { [h(4)]: post(P1, "D"), [h(5)]: post(P2, "E", ["sub_food01"]) } },
    ];
    const c = countPosts(days, [P1, P2]);
    expect(c.byPublisher[P1]).toEqual({ posts: 2, onSubjects: 1, bySubject: { sub_runs01: 1, sub_knee01: 1 } });
    expect(c.byPublisher[P2]).toEqual({ posts: 2, onSubjects: 2, bySubject: { sub_knee01: 1, sub_food01: 1 } });
    expect(c.byPublisher[GONE]).toBeUndefined();
    expect(c.bySubject).toEqual({ sub_runs01: 1, sub_knee01: 2, sub_food01: 1 });
    expect([c.posts, c.onSubjects]).toEqual([4, 3]);
    expect(topSubjects(c.bySubject, 2)).toEqual([{ id: "sub_knee01", posts: 2 }, { id: "sub_food01", posts: 1 }]);
    // A publisher with nothing yet still has a row of zeros.
    expect(countPosts([], [P1]).byPublisher[P1]).toEqual({ posts: 0, onSubjects: 0, bySubject: {} });
    expect(latestPosts(days, P1, 5).map((x) => [x.day, x.title])).toEqual([["2026-12-02", "D"], ["2026-12-01", "A"]]);
  });

  it("deletes days 120 days old or older by id, and leaves newer days and other brands alone", async () => {
    const db = new FakeFirestore();
    const keep = daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS - 1);
    const old = [daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS), daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS + 5)];
    for (const d of [keep, ...old]) await writeDay(A, d, { [h(1)]: post(P1, "A") }, "x", { db });
    await writeDay(B, old[0]!, { [h(1)]: post(P2, "B") }, "x", { db });
    const reads = db.collectionCalls("publisher_days");
    expect(await cleanOldDays(A, NOW, { db })).toBe(2);
    // By id only: one read per day looked at, and one delete per day there.
    expect(db.collectionCalls("publisher_days") - reads).toBeLessThanOrEqual(CLEAN_LOOKBACK_DAYS + 2 * 2);
    expect(db.raw("publisher_days", dayDocId("ten_A", keep))).toBeDefined();
    for (const d of old) expect(db.raw("publisher_days", dayDocId("ten_A", d))).toBeUndefined();
    expect(db.raw("publisher_days", dayDocId("ten_B", old[0]!))).toBeDefined();
    expect(await cleanOldDays(A, NOW, { db })).toBe(0);
  });
});
