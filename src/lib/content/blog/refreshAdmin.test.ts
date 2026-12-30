import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { BlogArticleFreshnessSchema, BlogArticleMetaSchema } from "@/lib/types/contentPlan";
import type { Tenant } from "@/lib/types/tenant";
import { readKept, readPicks } from "@/lib/loops/picks/keep";
import { freshnessWatchId, sweepBrand } from "./freshnessWatch";
import { markChecked, readRefresh, saveRefresh } from "./refreshAdmin";
import { dueReasonsNow } from "./refreshDue";
import { sampleHub, samplePlan } from "./testing/samplePlan";

const ADMIN: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", role: "admin" };
const MEMBER: TenantContext = { ...ADMIN, role: "member" };
const PLANS = "workspaces/ws1/content_plans";
const NOW = new Date("2026-11-24T12:00:00.000Z");

function world() {
  const db = new FakeFirestore();
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Blog", createdAt: "2026-01-01T00:00:00.000Z" });
  const hub = sampleHub({
    status: "approved",
    blog: {
      ...BlogArticleMetaSchema.parse({}),
      live: { url: "https://acme.example/blog/visibility", at: "2026-10-01T08:00:00.000Z", by: "check", titleMatched: true },
      dates: { published: { at: "2026-10-01", source: "page" } },
    },
  });
  db.seed(PLANS, "plan_1", samplePlan({}, hub));
  return db;
}
const none = { losingPages: async () => new Map(), reachPages: async () => new Map(), openQuestions: async () => new Map(), checkLink: async () => "ok" as const };

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the refresh settings", () => {
  it("read the test and one refresh pick until set, and let only admins set them to allowed values", async () => {
    const db = world();
    expect(await readRefresh(MEMBER, { db, loadTenant: async () => ({ id: "ten_A" }) as unknown as Tenant })).toMatchObject({ status: 200, body: { clock: "test", share: 1, counts: null } });
    const save = vi.fn(async () => true);
    expect(await saveRefresh(MEMBER, { clock: 30, share: 1 }, { save })).toEqual({ status: 403, body: { error: "forbidden" } });
    expect(await saveRefresh(ADMIN, { clock: 25, share: 1 }, { save })).toEqual({ status: 400, body: { error: "invalid_clock" } });
    expect(await saveRefresh(ADMIN, { clock: "test", share: 4 }, { save })).toEqual({ status: 400, body: { error: "invalid_share" } });
    expect(save).not.toHaveBeenCalled();
    expect(await saveRefresh(ADMIN, { clock: 45, share: 0 }, { save })).toEqual({ status: 200, body: { clock: 45, share: 0 } });
    expect(save).toHaveBeenCalledWith("ten_A", { refreshClock: 45, refreshShare: 0 });
    vi.stubEnv("BLOG_FRESHNESS_ENABLED", "");
    expect(await readRefresh(MEMBER, { db })).toEqual({ status: 503, body: { error: "unavailable" } });
  });
});

describe("Checked, nothing to change", () => {
  it("starts the clock again, keeps Updated as it is, records the check and takes it off the due list", async () => {
    const db = world();
    await sweepBrand(ADMIN, {}, { db, now: () => NOW, rand: () => 0, ...none });
    expect((await forTenant(ADMIN, db).freshnessWatch.getById(freshnessWatchId("ten_A")))?.counts).toEqual({ fresh: 0, soon: 0, due: 1 });
    const r = await markChecked(ADMIN, { workspaceId: "ws1", planId: "plan_1", nodeId: "hub" }, { db, now: () => NOW });
    expect(r.ok).toBe(true);
    const blog = (await getContentPlan(ADMIN, "ws1", "plan_1", db))!.graph.nodes[0]!.blog!;
    expect(blog.freshness).toMatchObject({ checkedAt: NOW.toISOString(), state: "fresh", reasons: [], dueAt: "2026-12-14T12:00:00.000Z" });
    expect(blog.freshness!.events.map((e) => e.kind)).toEqual(["due", "checked"]);
    expect(blog.dates).toEqual({ published: { at: "2026-10-01", source: "page" } });
    const watch = await forTenant(ADMIN, db).freshnessWatch.getById(freshnessWatchId("ten_A"));
    expect(watch).toMatchObject({ due: [], counts: { fresh: 1, soon: 0, due: 0 } });
  });

  it("is a person's answer to why it was due, one an article, and nobody's when a review checked it", async () => {
    for (const s of ["PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED"]) vi.stubEnv(s, "true");
    const db = world();
    const args = { workspaceId: "ws1", planId: "plan_1", nodeId: "hub" };
    const by: TenantContext = { ...ADMIN, userId: "u_1" };
    const kept = async () => (await readPicks(ADMIN, "refresh_due", ["losing_clicks", "old_figure"], db)).map((p) => p.map((x) => x.picked));
    const raise = async (now: Date) => {
      await sweepBrand(ADMIN, {}, { db, now: () => now, rand: () => 0, ...none, losingPages: async () => new Map([["acme.example/blog/visibility", "41 clicks in the 28 days to 20 Nov, down from 96 in the 28 days before."]]) });
      db.seed("freshness_watch", freshnessWatchId("ten_A"), { ...(db.raw("freshness_watch", freshnessWatchId("ten_A")) as object), nextAt: "" });
    };
    await raise(NOW);
    await markChecked(by, args, { db, now: () => NOW }, "review");
    expect(await kept()).toEqual([[], []]);
    const later = new Date("2026-12-24T12:00:00.000Z");
    await raise(later);
    expect((await markChecked(by, args, { db, now: () => later })).ok).toBe(true);
    expect(await kept()).toEqual([["nothing"], []]);
    const after = new Date("2027-01-24T12:00:00.000Z");
    await raise(after);
    await markChecked(by, args, { db, now: () => after });
    expect(await readKept(ADMIN, "refresh_due", ["losing_clicks"], db)).toEqual([{ picks: [{ picked: "nothing", piece: expect.any(String), on: "2027-01-24" }], saidNo: null, answers: 1, sinceNo: 1, sinceChange: 1 }]);
  });

  it("answers a competitor's new points only for a brand that was shown them, which takes both grants", async () => {
    for (const s of ["PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "COMPETITORS_ENABLED", "COMPETITOR_ARTICLES_ENABLED", "COMPETITOR_ARTICLES_PLANNING_ENABLED", "COMPETITOR_COVERAGE_ENABLED", "BLOG_REFRESH_ENABLED", "REFRESH_THEIR_POINTS_ENABLED"]) vi.stubEnv(s, "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitor_articles,article_refresh");
    const f = BlogArticleFreshnessSchema.parse({
      clockDays: 30, arm: "test", assignedAt: "2026-10-04T00:00:00.000Z", checkedAt: null, state: "due", reasons: [], dueAt: "2026-11-02T00:00:00.000Z", sweptAt: "2026-11-24T00:00:00.000Z", deadLinks: [], linksCheckedAt: null, openAtStart: null, events: [],
      theirPoints: { seen: ["p_1"], raised: { articleId: "p_1", competitor: "Rivalco", title: "", url: "", publishedAt: "2026-11-20", missing: ["What it costs for a small team", "Which prompts buyers ask"], at: "2026-11-21T08:00:00.000Z" } },
    });
    const now = (...grants: string[]) => dueReasonsNow(ADMIN, f, { loadTenant: async () => ({ id: "ten_A", region: "us", status: "active", grantedFeatures: grants }) as unknown as Tenant });
    expect(await now("competitor_articles", "article_refresh")).toEqual(["their_new_points"]);
    expect(await now("competitor_articles")).toEqual([]);
    expect(await now("article_refresh")).toEqual([]);
    // Moved to look soon by the brand, it made nothing due: an answer to the article is no answer to it.
    vi.stubEnv("REFRESH_REASON_LEARNING_ENABLED", "true");
    const moved = { id: "ten_A", region: "us", status: "active", grantedFeatures: ["competitor_articles", "article_refresh"], ruleNumbers: { refreshSoon: ["their_new_points"] } } as unknown as Tenant;
    expect(await dueReasonsNow(ADMIN, f, { loadTenant: async () => moved })).toEqual([]);
  });

  it("needs a live article with a clock, and is off with its switch off", async () => {
    const db = world();
    expect(await markChecked(ADMIN, { workspaceId: "ws1", planId: "plan_1", nodeId: "hub" }, { db, now: () => NOW })).toEqual({ ok: false, status: 409, error: "no_clock" });
    expect(await markChecked(ADMIN, { workspaceId: "ws1", planId: "nope", nodeId: "hub" }, { db })).toEqual({ ok: false, status: 404, error: "node_not_found" });
    vi.stubEnv("BLOG_FRESHNESS_ENABLED", "");
    expect(await markChecked(ADMIN, { workspaceId: "ws1", planId: "plan_1", nodeId: "hub" }, { db })).toEqual({ ok: false, status: 503, error: "unavailable" });
  });
});
