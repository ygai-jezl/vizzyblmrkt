import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSearchConsole } from "@/lib/connectors/testing/signals";
import { MEANINGS, numberKeys } from "@/lib/metrics/meanings";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { FreshnessDueItem } from "@/lib/types/freshness";
import { agentArticlesDue, NEWER_SOURCE_NOTE, NOTE, RESULTS_NOTE, THEIR_POINTS_NOTE } from "./freshnessAgentApi";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1" } as TenantContext;

const item = (planId: string, state: FreshnessDueItem["state"]): FreshnessDueItem => ({
  planId,
  workspaceId: "ws1",
  title: `Article ${planId}`,
  url: `https://acme.example/blog/${planId}`,
  state,
  reasons: [{ kind: "age", detail: "21 days since its last update or check, on a 20-day clock", hard: true }],
  dueAt: "2026-11-01T00:00:00.000Z",
  clockDays: 20,
  subjectId: null,
});

function seed(db: FakeFirestore) {
  db.seed("freshness_watch", "fw_ten_A", {
    tenantId: "ten_A",
    nextAt: "2026-11-25T00:00:00.000Z",
    counts: { fresh: 4, soon: 1, due: 1 },
    byClock: { "20": 2, "30": 3, "45": 1 },
    pages: [],
    due: [item("p1", "due"), item("p2", "soon")],
    linksDay: "2026-11-24",
    linksToday: 0,
    updatedAt: "2026-11-24T06:00:00.000Z",
  });
  db.seed("freshness_watch", "fw_ten_B", { tenantId: "ten_B", counts: { fresh: 0, soon: 0, due: 9 }, byClock: {}, pages: [], due: [item("other", "due")], updatedAt: "" });
}

beforeEach(() => {
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_PAGES_ENABLED", "true");
  vi.stubEnv("BLOG_DATES_ENABLED", "true");
  vi.stubEnv("BLOG_FRESHNESS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Vizzy's articles due a refresh", () => {
  it("lists the brand's own due and soon articles, with links, counts by clock and a meaning for every number", async () => {
    const db = new FakeFirestore();
    seed(db);
    const r = await agentArticlesDue(A, { db });
    expect(r.status).toBe(200);
    const body = r.body as Record<string, unknown> & { articles: Array<Record<string, unknown>>; meanings: Record<string, unknown> };
    expect(body).toMatchObject({ lookedAt: "2026-11-24T06:00:00.000Z", articlesDue: 1, articlesReviewSoon: 1, articlesFresh: 4, note: NOTE });
    expect(body.byClock).toEqual([
      { clockDays: 20, liveArticles: 2 },
      { clockDays: 30, liveArticles: 3 },
      { clockDays: 45, liveArticles: 1 },
    ]);
    expect(body.articles).toEqual([
      {
        articleId: "p1",
        title: "Article p1",
        liveAddress: "https://acme.example/blog/p1",
        state: "due a refresh",
        dueAt: "2026-11-01T00:00:00.000Z",
        clockDays: 20,
        reasons: ["21 days since its last update or check, on a 20-day clock"],
        link: "/admin/workspace/ws1/create/p1?freshness=1",
      },
      expect.objectContaining({ title: "Article p2", state: "review soon" }),
    ]);
    for (const key of numberKeys(body)) expect(MEANINGS, key).toHaveProperty(key);
    expect(Object.keys(body.meanings).sort()).toEqual(["articlesDue", "articlesFresh", "articlesReviewSoon", "clockDays", "liveArticles"]);
  });

  it("says when the watch hasn't looked yet, and reads nothing while freshness is off", async () => {
    const db = new FakeFirestore();
    const empty = (await agentArticlesDue(A, { db })).body as { lookedAt: null; articles: unknown[]; note: string };
    expect(empty).toMatchObject({ lookedAt: null, articles: [] });
    expect(empty.note).toContain("hasn't looked at this brand's live articles yet");
    seed(db);
    vi.stubEnv("BLOG_FRESHNESS_ENABLED", "false");
    expect(((await agentArticlesDue(A, { db })).body as { articles: unknown[] }).articles).toEqual([]);
  });

  it("adds which clock works, with a meaning for every number, while refresh reviews are on", async () => {
    const db = new FakeFirestore();
    seed(db);
    const before = (await agentArticlesDue(A, { db })).body as Record<string, unknown>;
    expect(before).not.toHaveProperty("whichClockWorks");
    vi.stubEnv("BLOG_REFRESH_ENABLED", "true");
    const body = (await agentArticlesDue(A, { db })).body as { whichClockWorks: { says: string; clocks: Array<{ clockDays: number; refreshes: number; clickLiftRange: string | null }> }; meanings: Record<string, unknown> };
    expect(body.whichClockWorks.says).toMatch(/^No refreshes yet/);
    expect(body.whichClockWorks.clocks.map((c) => [c.clockDays, c.refreshes, c.clickLiftRange])).toEqual([
      [20, 0, null],
      [30, 0, null],
      [45, 0, null],
    ]);
    for (const k of numberKeys(body)) expect(MEANINGS, k).toHaveProperty(k);
    expect(body.meanings).toHaveProperty("resultsNeeded");
  });
});

describe("list_articles_due and what articles got from Google (RULE_RESULTS_KEPT_ENABLED)", () => {
  const CONN = `dcn_${"a".repeat(20)}`;
  const part = { clicks: 56, impressions: 1120, position: 8, days: 28, daysCut: 2 };
  const kept = (planId: string, over: Record<string, unknown> = {}) => ({ tenantId: "ten_A", planId, workspaceId: "ws1", began: "live", startDay: "2026-08-30", cameFrom: "next_up", connectionId: CONN, gen: 0, changedOn: null, d28: part, d56: { clicks: null, impressions: null, position: null, days: 0, daysCut: 0 }, d90: null, ...over });

  it("gives each part with a meaning for every number, newest first, only from connections Vizzy may read", async () => {
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
    const db = new FakeFirestore();
    seed(db);
    await seedSearchConsole(A, db, CONN);
    db.seed("freshness_watch", "fw_ten_A", { ...(db.raw("freshness_watch", "fw_ten_A") as object), pages: ["p1", "p2"].map((p) => ({ key: `acme.example/blog/${p}`, planId: p, workspaceId: "ws1" })) });
    expect((await agentArticlesDue(A, { db })).body).not.toHaveProperty("articleResults");
    db.seed("article_results", "ares_p1_live", kept("p1"));
    db.seed("article_results", "ares_p1_rv", kept("p1", { began: "refresh", startDay: "2026-10-10", changedOn: "2026-11-01" }));
    db.seed("article_results", "ares_p2_live", kept("p2", { connectionId: `dcn_${"b".repeat(20)}` }));
    db.seed("article_results", "ares_gone_live", kept("gone"));
    db.seed("article_results", "ares_theirs", kept("p1", { tenantId: "ten_B" }));
    const body = (await agentArticlesDue(A, { db })).body as { articleResults: Array<Record<string, unknown>>; note: string; meanings: Record<string, unknown> };
    expect(body.articleResults).toEqual([
      expect.objectContaining({ articleId: "p1", began: "its page showed a refresh", beganOn: "2026-10-10", pageChangedAgainOn: "2026-11-01" }),
      {
        articleId: "p1",
        page: "acme.example/blog/p1",
        began: "went live",
        beganOn: "2026-08-30",
        ideaCameFrom: "one of Next up's picks",
        parts: [
          { days: "1 to 28", searchClicks: 56, searchImpressions: 1120, searchPosition: 8, daysCollected: 28, daysPageCut: 2 },
          { days: "29 to 56", searchClicks: null, searchImpressions: null, searchPosition: null, daysCollected: 0, daysPageCut: 0 },
        ],
      },
    ]);
    expect(body.note).toBe(NOTE + RESULTS_NOTE);
    for (const k of numberKeys(body)) expect(MEANINGS, k).toHaveProperty(k);
    expect(body.meanings).toHaveProperty("daysCollected");
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "false");
    expect((await agentArticlesDue(A, { db })).body).not.toHaveProperty("articleResults");
  });
});

describe("list_articles_due and a competitor's new points (REFRESH_THEIR_POINTS_ENABLED)", () => {
  const detail = "Heel Clinic published on this on 26 Nov and covers 2 points yours doesn't: warm up before deep squats; when a click comes with swelling";

  it("names the reason in its words, and the note says how to use it only while it is on", async () => {
    const db = new FakeFirestore();
    seed(db);
    db.seed("freshness_watch", "fw_ten_A", { ...(db.raw("freshness_watch", "fw_ten_A") as object), due: [{ ...item("p1", "due"), reasons: [{ kind: "their_new_points", detail, hard: true }] }] });
    const off = (await agentArticlesDue(A, { db })).body as { articles: Array<{ reasons: string[] }>; note: string };
    expect(off.articles[0]!.reasons).toEqual([detail]);
    expect(off.note).toBe(NOTE);
    for (const s of ["BLOG_REFRESH_ENABLED", "COMPETITORS_ENABLED", "COMPETITOR_ARTICLES_ENABLED", "COMPETITOR_ARTICLES_PLANNING_ENABLED", "COMPETITOR_COVERAGE_ENABLED", "REFRESH_THEIR_POINTS_ENABLED"]) vi.stubEnv(s, "true");
    const on = (await agentArticlesDue(A, { db })).body as { note: string };
    expect(on.note).toBe(NOTE + THEIR_POINTS_NOTE);
  });
});

describe("list_articles_due and a newer source (PUBLISHER_REFRESH_ENABLED)", () => {
  const detail = `Runners' Weekly reported a 2026 figure from Example Research, newer than your sources: "Of them, 62% of people with clicking knees reported no pain at all."`;

  it("names the reason in its words, and the note says how to use it only while it is on", async () => {
    const db = new FakeFirestore();
    seed(db);
    db.seed("freshness_watch", "fw_ten_A", { ...(db.raw("freshness_watch", "fw_ten_A") as object), due: [{ ...item("p1", "due"), reasons: [{ kind: "newer_source", detail, hard: true }] }] });
    const off = (await agentArticlesDue(A, { db })).body as { articles: Array<{ reasons: string[] }>; note: string };
    expect(off.articles[0]!.reasons).toEqual([detail]);
    expect(off.note).toBe(NOTE);
    for (const s of ["BLOG_REFRESH_ENABLED", "COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED", "PUBLISHER_REFRESH_ENABLED"]) vi.stubEnv(s, "true");
    const on = (await agentArticlesDue(A, { db })).body as { note: string };
    expect(on.note).toBe(NOTE + NEWER_SOURCE_NOTE);
    // With keeping up with them on too, both are said.
    for (const s of ["COMPETITOR_ARTICLES_ENABLED", "COMPETITOR_ARTICLES_PLANNING_ENABLED", "COMPETITOR_COVERAGE_ENABLED", "REFRESH_THEIR_POINTS_ENABLED"]) vi.stubEnv(s, "true");
    expect(((await agentArticlesDue(A, { db })).body as { note: string }).note).toBe(NOTE + THEIR_POINTS_NOTE + NEWER_SOURCE_NOTE);
  });

  it("says nothing of newer sources to a brand without both grants, or whose record can't be read", async () => {
    const db = new FakeFirestore();
    seed(db);
    for (const s of ["BLOG_REFRESH_ENABLED", "COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED", "PUBLISHER_REFRESH_ENABLED"]) vi.stubEnv(s, "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "article_refresh,publisher_articles");
    const note = async (loadTenant: (id: string) => Promise<never>) => ((await agentArticlesDue(A, { db, loadTenant })).body as { note: string }).note;
    for (const granted of [[], ["article_refresh"], ["publisher_articles"]]) {
      expect(await note(async (id) => ({ id, grantedFeatures: granted }) as never), granted.join(",")).toBe(NOTE);
    }
    expect(await note(async () => Promise.reject(new Error("down")))).toBe(NOTE);
    expect(await note(async (id) => ({ id, grantedFeatures: ["article_refresh", "publisher_articles"] }) as never)).toBe(NOTE + NEWER_SOURCE_NOTE);
  });
});
