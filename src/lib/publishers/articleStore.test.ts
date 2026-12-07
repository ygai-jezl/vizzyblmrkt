import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { parsePublisherArticle, PUBLISHER_ARTICLE_LIMITS, publisherArticleId } from "@/lib/types/publisher";
import {
  articleState,
  articleStatesOnDay,
  claimPublisherArticle,
  deletePublisherArticles,
  publisherArticleIds,
  finishPublisherArticle,
  monthsBack,
  publisherReadArticlesIn,
  publisherReadsThisMonth,
  readArticlesForSearch,
  readArticlesIn,
  tryAgain,
} from "./articleStore";

/** The publisher_articles list: a record made when a post is claimed is its own lease, and is never read twice. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const T = Date.parse("2026-12-02T12:00:00Z");
const POST = { publisherId: "pub_aaaaaaaaaaaa", hash: "0123456789abcdef", day: "2026-12-01", url: "https://www.health-desk.example/running/knees", title: "Running after 50" };
const ID = publisherArticleId(POST.publisherId, POST.hash);

describe("publisher articles, stored", () => {
  it("makes the record when a post is claimed, held under its lease, and a second claim meanwhile gets nothing", async () => {
    const db = new FakeFirestore();
    const mine = await claimPublisherArticle(A, POST, "lease-1", { db, clock: () => T });
    expect(ID).toBe("pa_pub_aaaaaaaaaaaa_0123456789abcdef");
    expect(mine).toMatchObject({ id: ID, status: "reading", attempts: 1, leaseId: "lease-1", day: "2026-12-01", title: "Running after 50", readMonth: null });
    expect(await claimPublisherArticle(A, POST, "lease-2", { db, clock: () => T + 1_000 })).toBeNull();
    // Two claims at once: one makes it, the other sees it made and gets nothing.
    const other = { ...POST, hash: "fedcba9876543210" };
    const both = await Promise.all([claimPublisherArticle(A, other, "x", { db, clock: () => T }), claimPublisherArticle(A, other, "y", { db, clock: () => T })]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(db.writeCountFor("publisher_articles", publisherArticleId(other.publisherId, other.hash))).toBe(1);
  });

  it("never claims a post read, skipped or failed again, and saves only under its own lease", async () => {
    const db = new FakeFirestore();
    await claimPublisherArticle(A, POST, "lease-1", { db, clock: () => T });
    expect(await finishPublisherArticle(A, ID, "someone-else", { status: "read" }, { db, clock: () => T })).toBeNull();
    const done = await finishPublisherArticle(A, ID, "lease-1", { status: "read", readMonth: "2026-12", summary: "Knees take running well." }, { db, clock: () => T });
    expect(done).toMatchObject({ status: "read", leaseId: null, leaseUntil: null, summary: "Knees take running well." });
    // Days later, its lease long gone: still never read again.
    expect(await claimPublisherArticle(A, POST, "lease-3", { db, clock: () => T + 10 * 86_400_000 })).toBeNull();
    expect(parsePublisherArticle(db.raw("publisher_articles", ID) && { id: ID, ...db.raw("publisher_articles", ID) })?.status).toBe("read");
  });

  it("takes a post again after a read worth one more try, or one that stopped part way, and fails it after the last try", async () => {
    const db = new FakeFirestore();
    await claimPublisherArticle(A, POST, "a", { db, clock: () => T });
    // The first read couldn't reach the page: it waits with no lease.
    await finishPublisherArticle(A, ID, "a", tryAgain("unreachable"), { db, clock: () => T });
    expect(await articleState(A, ID, { db })).toMatchObject({ status: "reading", attempts: 1, leaseUntil: null });
    const second = await claimPublisherArticle(A, POST, "b", { db, clock: () => T + 120_000 });
    expect(second).toMatchObject({ attempts: PUBLISHER_ARTICLE_LIMITS.ATTEMPTS, leaseId: "b", problem: "unreachable" });
    // The second read stopped part way (its instance went): once its lease passes, it is failed, never read a third time.
    const later = T + 120_000 + PUBLISHER_ARTICLE_LIMITS.LEASE_MS + 1;
    expect(await claimPublisherArticle(A, POST, "c", { db, clock: () => later })).toBeNull();
    expect(await articleState(A, ID, { db })).toMatchObject({ status: "failed", attempts: 2 });
  });

  it("counts this month's reads by the month a model call counted against, and lists what was read, newest first", async () => {
    const db = new FakeFirestore();
    const seed = (hash: string, extra: Record<string, unknown>) =>
      db.seed("publisher_articles", publisherArticleId("pub_aaaaaaaaaaaa", hash), { tenantId: "ten_A", publisherId: "pub_aaaaaaaaaaaa", hash, ...extra });
    seed("0000000000000001", { status: "read", readMonth: "2026-12", day: "2026-12-01", title: "Newest", readAt: "2026-12-02T10:00:00Z" });
    seed("0000000000000002", { status: "read", readMonth: "2026-12", day: "2026-11-28", title: "Older" });
    // A listing page was asked about: it counts, but isn't shown as read.
    seed("0000000000000003", { status: "skipped", problem: "listing", readMonth: "2026-12", day: "2026-11-30" });
    seed("0000000000000004", { status: "read", readMonth: "2026-11", day: "2026-11-20", title: "Last month" });
    seed("0000000000000005", { status: "skipped", problem: "blocked", readMonth: null, day: "2026-12-01" });
    db.seed("publisher_articles", publisherArticleId("pub_bbbbbbbbbbbb", "0000000000000006"), { tenantId: "ten_B", publisherId: "pub_bbbbbbbbbbbb", status: "read", readMonth: "2026-12", day: "2026-12-01" });
    expect(await publisherReadsThisMonth(A, { db, clock: () => T })).toBe(3);
    expect(await publisherReadsThisMonth(B, { db, clock: () => T })).toBe(1);
    expect(monthsBack(T, 3)).toEqual(["2026-12", "2026-11", "2026-10"]);
    expect((await readArticlesIn(A, ["2026-12"], { db })).map((a) => a.title)).toEqual(["Newest", "Older"]);
    expect((await publisherReadArticlesIn(A, "pub_aaaaaaaaaaaa", monthsBack(T, 2), { db })).map((a) => a.title)).toEqual(["Newest", "Older", "Last month"]);
    expect((await articleStatesOnDay(A, "2026-12-01", { db })).map((s) => s.status).sort()).toEqual(["read", "skipped"]);
  });

  it("goes with its publisher, and another brand's articles stay", async () => {
    const db = new FakeFirestore();
    await claimPublisherArticle(A, POST, "a", { db, clock: () => T });
    await finishPublisherArticle(A, ID, "a", { status: "read", readMonth: "2026-12" }, { db, clock: () => T });
    await claimPublisherArticle(A, { ...POST, hash: "fedcba9876543210" }, "b", { db, clock: () => T });
    await claimPublisherArticle(B, { ...POST, publisherId: "pub_bbbbbbbbbbbb" }, "c", { db, clock: () => T });
    expect((await publisherArticleIds(A, "pub_aaaaaaaaaaaa", { db })).read).toEqual([ID]);
    expect(await deletePublisherArticles(A, "pub_aaaaaaaaaaaa", { db })).toBe(2);
    expect(db.dump("publisher_articles").map((d) => d.tenantId)).toEqual(["ten_B"]);
  });
});

describe("publisher articles for brand search's check (ADR-0025, 4 Dec addendum)", () => {
  const seed = (db: FakeFirestore, n: number, tenantId = "ten_A", status = "read", from = 0) => {
    for (let i = from; i < from + n; i++) {
      const id = publisherArticleId(POST.publisherId, i.toString(16).padStart(16, "0"));
      db.seed("publisher_articles", id, { tenantId, publisherId: POST.publisherId, status, title: `Post ${i}`, summary: "A summary.", question: "", angle: "", links: [{ url: "https://x.example/" }] });
    }
  };

  it("reads every read article, page by page, with only what search keeps, and only the brand's own", async () => {
    const db = new FakeFirestore();
    seed(db, 1_203);
    seed(db, 3, "ten_A", "reading", 10_000);
    seed(db, 2, "ten_B", "read", 20_000);
    const rows = await readArticlesForSearch(A, { db });
    expect(rows).toHaveLength(1_203);
    expect(new Set(rows.map((r) => r.id)).size).toBe(1_203);
    expect(Object.keys(rows[0]!).sort()).toEqual(["angle", "id", "publisherId", "question", "summary", "title"]);
  });

  it("refuses past its bound, so the check removes none of them", async () => {
    const db = new FakeFirestore();
    seed(db, 5_001);
    await expect(readArticlesForSearch(A, { db })).rejects.toThrow("publisher_articles_too_many");
  });
});
