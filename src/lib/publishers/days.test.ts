import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { parsePublisherDay, PUBLISHER_LIMITS, type PublisherDay, type PublisherDayPost } from "@/lib/types/publisher";
import { cleanOldDays, cleanUpOverdue, countPosts, countsFromCounters, latestPosts, mergePost, postBytes, readCounters, readDayPosts, topSubjects, writeDay } from "./days";
import { dayDocId, daysBefore, dayStateId } from "./posts";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = Date.parse("2026-12-02T12:00:00Z");
const ISO = new Date(NOW).toISOString();
const P1 = "pub_aaaaaaaaaaaa";
const P2 = "pub_bbbbbbbbbbbb";
const GONE = "pub_cccccccccccc";

const post = (p: string | string[], t: string, s: string[] | null = []): PublisherDayPost => ({
  t,
  ps: Array.isArray(p) ? p : [p],
  s,
  u: `https://www.health-desk.example/${t.toLowerCase().replace(/\s+/g, "-")}`,
});
const h = (n: number) => n.toString(16).padStart(16, "0");
const day = (d: string, posts: Record<string, PublisherDayPost>): PublisherDay => ({ id: `pd_ten_A_${d}`, tenantId: "ten_A", day: d, month: d.slice(0, 7), posts, c: {}, updatedAt: "" });

describe("a brand's days", () => {
  it("writes posts into a day once: writing them again (a retried step) changes nothing, and returns what it kept", async () => {
    const db = new FakeFirestore();
    const posts = { [h(1)]: post(P1, "Running after 50", ["sub_runs01"]), [h(2)]: post(P1, "Oats for energy") };
    expect(await writeDay(A, "2026-12-01", posts, ISO, { db })).toEqual([h(1), h(2)]);
    const first = db.raw("publisher_days", dayDocId("ten_A", "2026-12-01"));
    expect(await writeDay(A, "2026-12-01", posts, ISO, { db })).toEqual([h(1), h(2)]);
    expect(db.raw("publisher_days", dayDocId("ten_A", "2026-12-01"))).toEqual(first);
    // Its month, for one equality query, an expireAt 121 days after the day, and counters in the same write.
    expect(first).toMatchObject({ day: "2026-12-01", month: "2026-12", expireAt: new Date("2027-04-01T00:00:00Z"), c: { [P1]: { n: 2, m: 2, o: 1, s: { sub_runs01: 1 } } } });
    // An older copy can still read who carried it.
    expect((first!.posts as Record<string, { p: string }>)[h(1)]!.p).toBe(P1);
  });

  it("keeps a post pending (null) until it is matched, and keeps its subjects when written again pending", async () => {
    const db = new FakeFirestore();
    await writeDay(A, "2026-12-01", { [h(1)]: post(P1, "Running after 50", null) }, ISO, { db });
    let [d] = await readDayPosts(A, ["2026-12-01"], { db });
    expect(d!.posts[h(1)]!.s).toBeNull();
    expect(d!.c[P1]).toEqual({ n: 1, m: 0, o: 0, s: {} });
    await writeDay(A, "2026-12-01", { [h(1)]: post(P1, "Running after 50", ["sub_runs01"]) }, ISO, { db });
    await writeDay(A, "2026-12-01", { [h(1)]: post(P1, "Running after 50", null) }, ISO, { db });
    [d] = await readDayPosts(A, ["2026-12-01"], { db });
    expect(d!.posts[h(1)]!.s).toEqual(["sub_runs01"]);
    expect(d!.c[P1]).toEqual({ n: 1, m: 1, o: 1, s: { sub_runs01: 1 } });
    // Matched to none is [], not pending.
    await writeDay(A, "2026-12-01", { [h(2)]: post(P1, "Naps", []) }, ISO, { db });
    [d] = await readDayPosts(A, ["2026-12-01"], { db });
    expect(d!.posts[h(2)]!.s).toEqual([]);
    expect(d!.c[P1]).toMatchObject({ n: 2, m: 2, o: 1 });
  });

  it("reads an older copy's post (one publisher `p`, subjects missing) leniently", () => {
    const d = parsePublisherDay({ id: "pd_ten_A_2026-12-01", tenantId: "ten_A", day: "2026-12-01", posts: { [h(1)]: { t: "Old", p: P1, s: ["sub_runs01"], u: "https://x.example/a" }, [h(2)]: { t: "Old", p: P1, u: "https://x.example/b" } } });
    expect(d!.posts[h(1)]).toEqual({ t: "Old", ps: [P1], s: ["sub_runs01"], u: "https://x.example/a" });
    expect(d!.posts[h(2)]!.s).toBeNull();
    expect(d!.month).toBe("2026-12");
  });

  it("joins a second publisher that carries the same post, counting it for each and once for the brand", async () => {
    const db = new FakeFirestore();
    await writeDay(A, "2026-12-01", { [h(1)]: post(P1, "Running after 50", ["sub_runs01"]) }, ISO, { db });
    await writeDay(A, "2026-12-01", { [h(1)]: post(P2, "Running after 50", ["sub_runs01"]) }, ISO, { db });
    const days = await readDayPosts(A, ["2026-12-01"], { db });
    expect(days[0]!.posts[h(1)]!.ps).toEqual([P1, P2]);
    const c = countPosts(days, [P1, P2]);
    expect(c.byPublisher[P1]!.posts).toBe(1);
    expect(c.byPublisher[P2]!.posts).toBe(1);
    expect([c.posts, c.onSubjects, c.bySubject]).toEqual([1, 1, { sub_runs01: 1 }]);
    const counters = countsFromCounters(await readCounters(A, ["2026-12"], { db }), [P1, P2]);
    expect(counters[P1]).toEqual({ posts: 1, onSubjects: 1, pending: 0, bySubject: { sub_runs01: 1 } });
    expect(counters[P2]!.posts).toBe(1);
  });

  it("caps a day document by bytes, spills into up to 3 more, and keeps out what none has room for", async () => {
    const db = new FakeFirestore();
    const long = (i: number) => post(P1, `Post ${i} ${"x".repeat(180)}`);
    const per = Math.floor(PUBLISHER_LIMITS.DAY_BYTES / postBytes(h(0), long(0)));
    const total = per * (1 + PUBLISHER_LIMITS.OVERFLOW_DOCS) + 7;
    const many = Object.fromEntries(Array.from({ length: total }, (_, i) => [h(i), long(i)]));
    const kept = await writeDay(A, "2026-12-01", many, ISO, { db });
    expect(kept.length).toBeGreaterThan(per * PUBLISHER_LIMITS.OVERFLOW_DOCS);
    expect(kept.length).toBeLessThan(total);
    for (let n = 1; n <= PUBLISHER_LIMITS.OVERFLOW_DOCS; n += 1) expect(db.raw("publisher_days", dayDocId("ten_A", "2026-12-01", n))).toBeDefined();
    expect(db.raw("publisher_days", dayDocId("ten_A", "2026-12-01", PUBLISHER_LIMITS.OVERFLOW_DOCS + 1))).toBeUndefined();
    for (const id of [0, 1, 2, 3].map((n) => dayDocId("ten_A", "2026-12-01", n))) {
      const posts = db.raw("publisher_days", id)!.posts as Record<string, PublisherDayPost>;
      const bytes = Object.entries(posts).reduce((sum, [k, p]) => sum + postBytes(k, { ...p, ps: p.ps }), 0);
      expect(bytes).toBeLessThanOrEqual(PUBLISHER_LIMITS.DAY_BYTES);
    }
    // Reads and counters take in every document of the day.
    const days = await readDayPosts(A, ["2026-12-01"], { db });
    expect(days).toHaveLength(1 + PUBLISHER_LIMITS.OVERFLOW_DOCS);
    expect(countPosts(days, [P1]).posts).toBe(kept.length);
    expect(countsFromCounters(await readCounters(A, ["2026-12"], { db }), [P1])[P1]!.posts).toBe(kept.length);
    // Written again: the same posts are found where they are, and nothing is counted twice.
    expect(await writeDay(A, "2026-12-01", Object.fromEntries(kept.slice(-3).map((k) => [k, many[k]!])), ISO, { db })).toEqual(kept.slice(-3));
    expect(countPosts(await readDayPosts(A, ["2026-12-01"], { db }), [P1]).posts).toBe(kept.length);
  });

  it("counts only publishers still watched, and leaves pending posts out of every side", () => {
    const days: PublisherDay[] = [
      day("2026-12-01", { [h(1)]: post(P1, "A", ["sub_runs01", "sub_knee01"]), [h(2)]: post(P2, "B", ["sub_knee01"]), [h(3)]: post(GONE, "C", ["sub_knee01"]), [h(6)]: post(P1, "F", null) }),
      day("2026-12-02", { [h(4)]: post(P1, "D"), [h(5)]: post(P2, "E", ["sub_food01"]), [h(7)]: post(P2, "G", null) }),
    ];
    const c = countPosts(days, [P1, P2]);
    expect(c.byPublisher[P1]).toEqual({ posts: 2, onSubjects: 1, pending: 1, bySubject: { sub_runs01: 1, sub_knee01: 1 } });
    expect(c.byPublisher[P2]).toEqual({ posts: 2, onSubjects: 2, pending: 1, bySubject: { sub_knee01: 1, sub_food01: 1 } });
    expect(c.byPublisher[GONE]).toBeUndefined();
    expect(c.bySubject).toEqual({ sub_runs01: 1, sub_knee01: 2, sub_food01: 1 });
    expect([c.posts, c.onSubjects, c.pending]).toEqual([4, 3, 2]);
    expect(topSubjects(c.bySubject, 2)).toEqual([
      { id: "sub_knee01", posts: 2 },
      { id: "sub_food01", posts: 1 },
    ]);
    expect(countPosts([], [P1]).byPublisher[P1]).toEqual({ posts: 0, onSubjects: 0, pending: 0, bySubject: {} });
    expect(latestPosts(days, P1, 5).map((x) => [x.day, x.title, x.subjects])).toEqual([
      ["2026-12-02", "D", []],
      ["2026-12-01", "A", ["sub_runs01", "sub_knee01"]],
      ["2026-12-01", "F", null],
    ]);
  });

  it("reads a month's counters by one equality query, without the posts", async () => {
    const db = new FakeFirestore();
    await writeDay(A, "2026-12-01", { [h(1)]: post(P1, "A", ["sub_runs01"]), [h(2)]: post(P1, "B", null) }, ISO, { db });
    await writeDay(A, "2026-11-30", { [h(3)]: post(P1, "C", ["sub_runs01"]) }, ISO, { db });
    await writeDay(B, "2026-12-01", { [h(4)]: post(P2, "Theirs", []) }, ISO, { db });
    const rows = await readCounters(A, ["2026-12"], { db });
    expect(rows).toEqual([{ day: "2026-12-01", c: { [P1]: { n: 2, m: 1, o: 1, s: { sub_runs01: 1 } } } }]);
    expect(rows[0]).not.toHaveProperty("posts");
    expect(countsFromCounters(rows, [P1, GONE])).toEqual({ [P1]: { posts: 1, onSubjects: 1, pending: 1, bySubject: { sub_runs01: 1 } }, [GONE]: { posts: 0, onSubjects: 0, pending: 0, bySubject: {} } });
  });
});

describe("writing into the document that holds a post", () => {
  it("merges a post into the overflow document that already holds it, never a second copy, and rewrites nothing unchanged", async () => {
    const db = new FakeFirestore();
    const d = "2026-12-01";
    // The post lives in the first overflow document (the first was full when it came), and the first has room again.
    const others = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [h(100 + i), post(P1, `Other ${i}`)]));
    db.seed("publisher_days", dayDocId("ten_A", d), { tenantId: "ten_A", day: d, month: "2026-12", posts: others, c: {} });
    db.seed("publisher_days", dayDocId("ten_A", d, 1), { tenantId: "ten_A", day: d, month: "2026-12", posts: { [h(1)]: post(P1, "Running after 50", null) }, c: {} });
    // Written again by a second publisher: merged where it lives, never copied into the first.
    expect(await writeDay(A, d, { [h(1)]: post(P2, "Running after 50", ["sub_runs01"]) }, ISO, { db })).toEqual([h(1)]);
    expect((db.raw("publisher_days", dayDocId("ten_A", d))!.posts as Record<string, unknown>)[h(1)]).toBeUndefined();
    expect((db.raw("publisher_days", dayDocId("ten_A", d, 1))!.posts as Record<string, PublisherDayPost>)[h(1)]).toMatchObject({ ps: [P1, P2], s: ["sub_runs01"] });
    // The same write again changes nothing, so neither document is written.
    const before = JSON.stringify([db.raw("publisher_days", dayDocId("ten_A", d)), db.raw("publisher_days", dayDocId("ten_A", d, 1))]);
    expect(await writeDay(A, d, { [h(1)]: post(P2, "Running after 50", ["sub_runs01"]) }, "2026-12-02T13:00:00.000Z", { db })).toEqual([h(1)]);
    expect(JSON.stringify([db.raw("publisher_days", dayDocId("ten_A", d)), db.raw("publisher_days", dayDocId("ten_A", d, 1))])).toBe(before);
  });

  it("joins the matched subjects of a shared post, nearest first, 3 at most, and a pending write never takes them away", () => {
    const old = post(P1, "Running after 50", ["sub_runs01", "sub_knee01"]);
    expect(mergePost(old, post(P2, "Running after 50", ["sub_age01", "sub_runs01"])).s).toEqual(["sub_age01", "sub_runs01", "sub_knee01"]);
    expect(mergePost(old, post(P2, "Running after 50", ["a", "b", "c"])).s).toEqual(["a", "b", "c"]);
    expect(mergePost(old, post(P2, "Running after 50", null)).s).toEqual(["sub_runs01", "sub_knee01"]);
    expect(mergePost(old, post(P2, "Running after 50", [])).s).toEqual(["sub_runs01", "sub_knee01"]);
    expect(mergePost(post(P1, "x", null), post(P2, "x", [])).s).toEqual([]);
  });
});

describe("cleaning up old days", () => {
  /** A day's document as the clean up finds it (writeDay never makes a day this old again). */
  const seedDay = (db: FakeFirestore, tenant: string, d: string, n = 0) =>
    db.seed("publisher_days", dayDocId(tenant, d, n), { tenantId: tenant, day: d, month: d.slice(0, 7), posts: { [h(1)]: post(P1, "A") }, c: {} });

  it("deletes every document of each day 120 days old or older, from a marker, and leaves newer days and other brands alone", async () => {
    const db = new FakeFirestore();
    const keep = daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS - 1);
    const old = [daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS), daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS + 20)];
    await writeDay(A, keep, { [h(1)]: post(P1, "A") }, ISO, { db });
    for (const d of old) seedDay(db, "ten_A", d);
    seedDay(db, "ten_A", old[0]!, 1);
    seedDay(db, "ten_B", old[0]!);
    // First run: from the brand's oldest day (20 days past the line, so it is found, not guessed).
    expect(await cleanOldDays(A, NOW, { db })).toBe(3);
    expect(db.raw("publisher_days", dayDocId("ten_A", keep))).toBeDefined();
    for (const d of old) expect(db.raw("publisher_days", dayDocId("ten_A", d))).toBeUndefined();
    expect(db.raw("publisher_days", dayDocId("ten_A", old[0]!, 1))).toBeUndefined();
    expect(db.raw("publisher_days", dayDocId("ten_B", old[0]!))).toBeDefined();
    expect(db.raw("publisher_days", dayStateId("ten_A"))).toMatchObject({ cleanedThrough: daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS), cleanedAt: new Date(NOW).toISOString() });
    // The next day: only the one new day past the line is looked at.
    const tomorrow = NOW + 86_400_000;
    seedDay(db, "ten_A", daysBefore(tomorrow, PUBLISHER_LIMITS.KEEP_DAYS));
    const before = db.collectionCalls("publisher_days");
    expect(await cleanOldDays(A, tomorrow, { db })).toBe(1);
    expect(db.collectionCalls("publisher_days") - before).toBeLessThanOrEqual(6);
    expect(await cleanOldDays(A, tomorrow, { db })).toBe(0);
  });

  it("never makes a day at or before the cut off again, so nothing older than the marker appears", async () => {
    const db = new FakeFirestore();
    const cutOff = daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS);
    expect(await writeDay(A, cutOff, { [h(1)]: post(P1, "Late", ["sub_runs01"]) }, ISO, { db })).toEqual([]);
    expect(db.raw("publisher_days", dayDocId("ten_A", cutOff))).toBeUndefined();
    expect(await writeDay(A, daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS - 1), { [h(1)]: post(P1, "In time") }, ISO, { db })).toEqual([h(1)]);
  });

  it("carries on from its marker when a brand is far behind, never missing an older day", async () => {
    const db = new FakeFirestore();
    seedDay(db, "ten_A", daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS + 45));
    seedDay(db, "ten_A", daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS + 1));
    expect(await cleanOldDays(A, NOW, { db })).toBe(1);
    expect(db.raw("publisher_days", dayStateId("ten_A"))!.cleanedThrough).toBe(daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS + 45 - 29));
    expect(await cleanOldDays(A, NOW, { db })).toBe(1);
    expect(db.raw("publisher_days", dayStateId("ten_A"))!.cleanedThrough).toBe(daysBefore(NOW, PUBLISHER_LIMITS.KEEP_DAYS));
  });

  it("says a brand's clean up is overdue when its marker is more than a day old, or it has none but has days", async () => {
    const db = new FakeFirestore();
    expect(await cleanUpOverdue(A, NOW, { db })).toBe(false);
    // A due record alone (no day, no clean up yet) isn't a reason.
    db.seed("publisher_days", dayStateId("ten_A"), { tenantId: "ten_A", nextDueAt: null });
    expect(await cleanUpOverdue(A, NOW, { db })).toBe(false);
    seedDay(db, "ten_A", daysBefore(NOW, 3));
    expect(await cleanUpOverdue(A, NOW, { db })).toBe(true);
    await cleanOldDays(A, NOW, { db });
    expect(await cleanUpOverdue(A, NOW + 3_600_000, { db })).toBe(false);
    expect(await cleanUpOverdue(A, NOW + 2 * 86_400_000, { db })).toBe(true);
  });
});
