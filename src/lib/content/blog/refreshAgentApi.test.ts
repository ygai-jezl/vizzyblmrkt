import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { NO_USAGE } from "@/lib/agents/gemini";
import { BlogArticleMetaSchema, BlogBriefSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { agentReadReview, agentReviewArticle, NEWER_SOURCE_NOTE, NOTE } from "./refreshAgentApi";
import type { ReviewDeps } from "./refreshReview";
import { sampleHub, samplePlan } from "./testing/samplePlan";

/** Vizzy's review_article: it starts and moves a review, says what it proposes, and never applies. */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1" };
const PLANS = "workspaces/ws1/content_plans";
const NOW = new Date("2026-11-25T10:00:00.000Z");
const BODY = "# Visibility\n\nSee [the guide](https://gone.example.com/guide).\n\n" + Array.from({ length: 200 }, (_, i) => `word${i % 9}`).join(" ") + ".";
const live = { url: "https://acme.example/blog/visibility", at: "2026-10-03T09:00:00.000Z", by: "check" as const, titleMatched: true };

function seed(db: FakeFirestore) {
  db.seed(PLANS, "plan_123", samplePlan({ id: "plan_123", blog: BlogBriefSchema.parse({ primaryQuestion: "Visibility?" }) }, sampleHub({ status: "approved", body: BODY, blog: { ...BlogArticleMetaSchema.parse({}), live, dates: { published: { at: "2026-10-03", source: "page" } } } })));
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Acme" });
  db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [{ key: "acme.example/blog/visibility", planId: "plan_123", workspaceId: "ws1" }], due: [{ planId: "plan_123", title: "Visibility" }] });
}

const deps = (db: FakeFirestore): ReviewDeps => ({
  db,
  now: () => NOW,
  usage: NO_USAGE,
  loadTenant: async () => null,
  brand: async () => ({ name: "Acme", sites: [] }),
  checkLink: async (url) => (url.includes("gone.example.com") ? "dead" : "ok"),
  fetchPage: async () => null,
  research: async (input) => ({ brief: BlogBriefSchema.parse({ ...input.plan.blog }), searched: true, found: { questions: 0, links: 0, facts: 0, sources: 0, verifiedSources: 0 } }) as never,
  openQuestions: async () => [],
  retrieve: async () => null,
  pageSearches: async () => ({ rows: [], note: null }),
  generate: async () => JSON.stringify({ changes: [] }),
});

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED", "BLOG_REFRESH_ENABLED", "BLOG_REFRESH_CHAT_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("review_article", () => {
  it("refuses a bad or unknown article", async () => {
    const db = new FakeFirestore();
    seed(db);
    expect(await agentReviewArticle(ctx, { articleId: "../x" }, deps(db))).toMatchObject({ status: 400 });
    expect(await agentReviewArticle(ctx, { articleId: "plan_999" }, deps(db))).toMatchObject({ status: 404 });
    expect(await agentReadReview(ctx, "plan_999", { db })).toMatchObject({ status: 404 });
  });

  it("starts a review and moves it a step each call, then says what it proposes, applying nothing", async () => {
    const db = new FakeFirestore();
    seed(db);
    const first = await agentReviewArticle(ctx, { articleId: "plan_123" }, deps(db));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ articleId: "plan_123", title: "Visibility", started: true, reviewsLeftThisMonth: 19, review: { state: "running", now: "opening its sources", startedBy: "vizzy", changesProposed: 0 } });
    expect(Object.keys((first.body as { meanings: object }).meanings).sort()).toEqual(["changesProposed", "reviewsLeftThisMonth"]);
    let last = first;
    for (let i = 0; i < 4; i++) last = await agentReviewArticle(ctx, { articleId: "plan_123" }, deps(db));
    const review = (last.body as { review: { state: string; changes: Array<{ kind: string; replaces: string; with: string; evidence: string[]; movesUpdated: boolean }> } }).review;
    expect(review.state).toBe("ready for a person to look at");
    expect(review.changes).toEqual([{ kind: "Dead link · keeps the date", replaces: "[the guide](https://gone.example.com/guide)", with: "the guide", why: "The page it links to is gone", evidence: ["gone.example.com no longer opens"], movesUpdated: false }]);
    expect((db.raw(PLANS, "plan_123") as ContentPlan).graph.nodes[0]!.body).toBe(BODY);
    expect((await agentReadReview(ctx, "plan_123", { db })).body).toMatchObject({ review: { changesProposed: 1 } });
  });

  it("says which of the brand's own figures a person has to change (BRAND_FIGURES_ENABLED)", async () => {
    const db = new FakeFirestore();
    seed(db);
    await agentReviewArticle(ctx, { articleId: "plan_123" }, deps(db));
    const stored = db.raw("article_reviews", "ar_plan_123")!;
    expect((await agentReadReview(ctx, "plan_123", { db })).body).not.toHaveProperty("review.toChangeByHand");
    const said = "Your team withdrew “1,437 clinics took a booking in November 2026”.";
    db.seed("article_reviews", "ar_plan_123", { ...stored, state: "ready", byHand: [said] });
    expect((await agentReadReview(ctx, "plan_123", { db })).body).toMatchObject({ review: { toChangeByHand: [said] } });
    db.seed("article_reviews", "ar_plan_123", { ...stored, state: "dismissed", byHand: [said] });
    expect((await agentReadReview(ctx, "plan_123", { db })).body).not.toHaveProperty("review.toChangeByHand");
  });

  it("says what a withdrawn figure leaves behind, and every place a change makes", async () => {
    const db = new FakeFirestore();
    seed(db);
    await agentReviewArticle(ctx, { articleId: "plan_123" }, deps(db));
    const stored = db.raw("article_reviews", "ar_plan_123")!;
    const out = { id: "p1", kind: "own_withdrawn", old: "1,437 clinics did. Most came back.", new: "", reads: "Few called.", also: [{ old: "| Clinics | 1,437 |", new: "" }], after: null, evidenceIds: [], why: "Your team withdrew this figure", real: true, ticked: true, fingerprint: "f1", source: null };
    db.seed("article_reviews", "ar_plan_123", { ...stored, state: "ready", proposals: [out] });
    const { review } = (await agentReadReview(ctx, "plan_123", { db })).body as { review: { changes: unknown[] } };
    expect(review.changes).toMatchObject([{ replaces: out.old, with: "Taken out. What stays there reads: “Few called.”", also: [{ replaces: "| Clinics | 1,437 |", with: "Taken out." }] }]);
  });

  it("says when the brand has no reviews left this month, or the feature isn't included", async () => {
    const db = new FakeFirestore();
    seed(db);
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "article_refresh=0");
    expect(await agentReviewArticle(ctx, { articleId: "plan_123" }, deps(db))).toEqual({ status: 429, body: { error: "monthly_limit" } });
  });
});

describe("review_article and newer sources (PUBLISHER_REFRESH_ENABLED)", () => {
  it("says a press_source's evidence in words, and the note says how to use it only while it is on", async () => {
    const db = new FakeFirestore();
    seed(db);
    const read = async () => (await agentReadReview(ctx, "plan_123", { db })).body as { note: string };
    expect((await read()).note).toBe(NOTE);
    for (const s of ["COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED", "PUBLISHER_REFRESH_ENABLED"]) vi.stubEnv(s, "true");
    expect((await read()).note).toBe(NOTE + NEWER_SOURCE_NOTE);
    // A brand without both grants is told nothing of them.
    vi.stubEnv("GRANTED_ONLY_FEATURES", "article_refresh,publisher_articles");
    const ungranted = (await agentReadReview(ctx, "plan_123", { db, loadTenant: async (id) => ({ id, grantedFeatures: ["article_refresh"] }) as never })).body as { note: string };
    expect(ungranted.note).toBe(NOTE);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    // A ready review whose change stands on a newer source the press led to.
    db.seed("article_reviews", "ar_plan_123", {
      tenantId: "ten_A",
      planId: "plan_123",
      workspaceId: "ws1",
      nodeId: "hub",
      reviewId: "rv_press",
      by: "vizzy",
      byUid: null,
      step: null,
      state: "ready",
      active: false,
      nextAt: NOW.toISOString(),
      leaseId: null,
      leaseUntil: null,
      attempts: 0,
      startedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      month: "2026-11",
      why: { state: "due", clockDays: 30, arm: "test", reasons: [], dueAt: null, waitedDays: null },
      reading: null,
      evidence: [{ id: "e1", kind: "press_source", text: "Of them, 62% reported no pain.", url: "https://research.example.org/knees-2026", year: 2026, detail: "Example Research, via Runners' Weekly, figure found on the page", cite: { title: "Knee sounds study", publisher: "Example Research", via: "Runners' Weekly", own: false } }],
      notes: [],
      proposals: [{ id: "p1", kind: "newer_figure", old: "Old.", new: "New.", after: null, evidenceIds: ["e1"], why: "Newer study", real: true, ticked: true, fingerprint: "f1", source: null }],
      dismissed: [],
      spent: { searches: 0, tokens: 0 },
      error: null,
    });
    const body = (await agentReadReview(ctx, "plan_123", { db })).body as { review: { changes: Array<{ evidence: string[] }> } };
    expect(body.review.changes[0]!.evidence).toEqual([`Example Research, via Runners' Weekly, 2026: "Of them, 62% reported no pain."`]);
  });
});

