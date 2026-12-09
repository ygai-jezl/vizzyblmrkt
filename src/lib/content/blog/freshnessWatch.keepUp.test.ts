import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { BlogArticleFreshnessSchema, BlogArticleMetaSchema, BlogBriefSchema, type BlogArticleFreshness, type FreshnessTheirPoints } from "@/lib/types/contentPlan";
import type { CompetitorArticle } from "@/lib/types/competitor";
import type { Tenant } from "@/lib/types/tenant";
import { monitorCompetitor } from "@/lib/competitors/store";
import { refreshCandidates, refreshLinesFor } from "@/lib/nextUp/pick";
import { refreshItems } from "@/lib/review/summary";
import { liveArticles } from "./freshnessPages";
import { freshnessWatchId, runFreshness, sweepBrand } from "./freshnessWatch";
import { KEEP_UP } from "./keepUp";
import { markChecked } from "./refreshAdmin";
import { reviewsThisMonth } from "./refreshRecords";
import { sampleHub, samplePlan } from "./testing/samplePlan";

/**
 * Keep up with them in the freshness watch (REFRESH_THEIR_POINTS_ENABLED): a made-up physio clinic's
 * live article on clicking knees, and a made-up competitor that publishes on it.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = new Date("2026-11-30T09:00:00.000Z");
const URL_ = "https://acmephysio.example/blog/knee-click";
const BODY = [
  "# Why does my knee click when I squat?",
  "",
  "*Last updated: 2026-11-01*",
  "",
  "Most clicks are gas moving in the joint.",
  "",
  "## Build strength first",
  "",
  "Strengthen the quads and glutes before you squat deeper.",
].join("\n");

const WARM = "Warm up before deep squats";
const SWELL = "When a click comes with swelling, get it checked";
const STRONG = "Strengthen the quads and glutes first";
/** A point points one way; a part that makes it the same way; any other part a way no point does. */
const POINT_WAY: Record<string, number[]> = { [WARM]: [0, 1, 0], [SWELL]: [0, 0, 1], [STRONG]: [1, 0, 0] };
const embedder = (opts: { lose?: string; slowMs?: number } = {}) =>
  vi.fn(async (items: Array<{ content: string; title?: string }>, _region: string, task: string) => {
    if (opts.slowMs) await new Promise((r) => setTimeout(r, opts.slowMs));
    return items.map((i) => {
      if (opts.lose && i.content.includes(opts.lose)) return null;
      if (task === "RETRIEVAL_QUERY") return POINT_WAY[i.content] ?? [0.6, 0.6, 0.6];
      return i.content.includes("Strengthen") ? [1, 0, 0] : [-1, 0, 0];
    });
  });

const seedLive = (db: FakeFirestore, ctx: TenantContext, planId: string, freshness: Partial<BlogArticleFreshness> = {}, ws = "ws1", question = "Why does my knee click when I squat?") => {
  db.seed("workspaces", ws, { tenantId: ctx.tenantId, name: "Blog", createdAt: "2026-01-01T00:00:00.000Z" });
  const hub = sampleHub({
    body: BODY,
    status: "approved",
    blog: {
      ...BlogArticleMetaSchema.parse({}),
      live: { url: URL_, at: "2026-11-02T08:00:00.000Z", by: "check", titleMatched: true },
      dates: { published: { at: "2026-11-01", source: "page" } },
      freshness: BlogArticleFreshnessSchema.parse({
        clockDays: 45,
        arm: "test",
        assignedAt: "2026-11-02T08:00:00.000Z",
        state: "fresh",
        dueAt: "2026-12-16T00:00:00.000Z",
        sweptAt: "2026-11-29T09:00:00.000Z",
        linksCheckedAt: "2026-11-29T09:00:00.000Z",
        ...freshness,
      }),
    },
  });
  db.seed(
    `workspaces/${ws}/content_plans`,
    planId,
    samplePlan({ id: planId, tenantId: ctx.tenantId, workspaceId: ws, name: "Knees", blog: BlogBriefSchema.parse({ primaryQuestion: question, subjectId: "sub_knees" }), strategy: { objective: "brand_visibility", hubUrl: `${URL_}/${planId}` } }, hub),
  );
};

const theirs = (competitorId: string, over: Partial<CompetitorArticle> = {}) =>
  ({
    competitorId,
    url: "https://heelclinic.example/knees",
    title: "Clicking knees, explained",
    publishedAt: "2026-11-28",
    queuedAt: "2026-11-28T10:00:00.000Z",
    readAt: "2026-11-28T11:00:00.000Z",
    readMonth: "2026-11",
    status: "read",
    readBy: "direct",
    version: 4,
    question: "Why does my knee click when I squat?",
    subjectIds: ["sub_knees"],
    points: [WARM, SWELL, STRONG],
    ...over,
  }) as never;

async function world(lookRecord: { from: string; lookedAt: string } | null = { from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" }) {
  const db = new FakeFirestore();
  seedLive(db, A, "plan_click");
  const r = await monitorCompetitor(A, { website: "heelclinic.example", name: "Heel Clinic" }, { db });
  if (!r.ok) throw new Error(r.error);
  const heel = r.value.competitor.id;
  if (lookRecord) {
    await forTenant(A, db).freshnessWatch.create(freshnessWatchId("ten_A"), {
      nextAt: "2026-11-30T08:00:00.000Z",
      counts: { fresh: 1, soon: 0, due: 0 },
      byClock: { "20": 0, "30": 0, "45": 1 },
      pages: [],
      due: [],
      linksDay: "2026-11-29",
      linksToday: 0,
      updatedAt: "2026-11-29T09:00:00.000Z",
      theirPoints: lookRecord,
    } as never);
  }
  return { db, heel };
}

const tenant = { id: "ten_A", region: "us", status: "active" } as unknown as Tenant;
/** Which of their articles answer each question (PR B's rule, stubbed): every one here answers the knee click question, none any other. */
const EVERY = { has: () => true } as unknown as Set<string>;
const answerClick = async (_c: unknown, qs: string[]) => qs.map((q) => (q.includes("click when I squat") ? EVERY : new Set<string>()));
const quiet = { losingPages: async () => new Map(), reachPages: async () => new Map(), openQuestions: async () => new Map(), checkLink: async () => "ok" as const, answering: answerClick };
const sweep = (db: FakeFirestore, embed: ReturnType<typeof embedder>, over: Record<string, unknown> = {}) =>
  sweepBrand(A, tenant, { db, now: () => NOW, rand: () => 0, ...quiet, theirPointsOn: true, embed, ...over });
const freshnessOf = async (db: FakeFirestore, planId = "plan_click", ctx = A, ws = "ws1") => (await getContentPlan(ctx, ws, planId, db))!.graph.nodes[0]!.blog!.freshness!;
const watchOf = async (db: FakeFirestore, ctx = A) => (await forTenant(ctx, db).freshnessWatch.getById(freshnessWatchId(ctx.tenantId)))!;
const DETAIL = "Heel Clinic published on this on 28 Nov and covers 2 points yours doesn't: warm up before deep squats; when a click comes with swelling, get it checked";

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("keeping up with them in the freshness watch", () => {
  it("makes a live article due when a new competitor article covers 2 points it doesn't, and Review and Next up say why", async () => {
    const { db, heel } = await world();
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    const embed = embedder();
    const doc = await sweep(db, embed);
    const f = await freshnessOf(db);
    expect(f.state).toBe("due");
    // The reason is never stored on the article: a build without it would refuse the plan.
    expect(f.reasons.map((r) => r.kind)).not.toContain("their_new_points");
    expect(f.theirPoints).toEqual({ raised: expect.objectContaining({ articleId: "p_heel", competitor: "Heel Clinic", missing: [WARM, SWELL] }) });
    expect(f.events.at(-1)).toMatchObject({ kind: "due", clockDays: 45 });
    // The due list carries it, so Review and Next up show its words.
    expect(doc.due[0]!.reasons).toEqual([{ kind: "their_new_points", detail: DETAIL, hard: true }]);
    expect(refreshItems(doc.due)[0]).toMatchObject({ title: "Due a refresh: Why does my knee click when I squat?", detail: DETAIL });
    const [pick] = await refreshCandidates(A, { db });
    expect(refreshLinesFor(1, pick!)[0]).toMatchObject({ text: `Freshness: ${DETAIL}`, chip: { kind: "you", label: "Your article" } });
    // What was compared is kept on the brand's watch doc, as stored.
    expect((await watchOf(db)).theirPoints).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: NOW.toISOString(), compared: ["plan_click/p_heel"] });
    expect(doc.theirPoints).toEqual((await watchOf(db)).theirPoints);
    // One batch: their points as questions, our parts as titled documents.
    expect(embed.mock.calls.map((c) => c[2]).sort()).toEqual(["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]);
  });

  it("compares only with a live article whose question their article answers, never another on the same subject", async () => {
    const { db, heel } = await world();
    seedLive(db, A, "plan_stairs", {}, "ws1", "Why do my knees hurt on stairs?");
    // Same subject, another question: answers neither of ours.
    await forTenant(A, db).competitorArticles.create("p_run", theirs(heel, { question: "Is running bad for my knees?", points: ["Run on soft ground", "Build mileage slowly"] }));
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    const asked = vi.fn(async (_c: unknown, qs: string[]) => qs.map((q) => (q.includes("click when I squat") ? new Set(["p_heel"]) : new Set<string>())));
    const embed = embedder();
    await sweep(db, embed, { answering: asked });
    expect(asked).toHaveBeenCalledTimes(1);
    expect([...((asked.mock.calls[0] as unknown[])[1] as string[])].sort()).toEqual(["Why do my knees hurt on stairs?", "Why does my knee click when I squat?"]);
    expect((await freshnessOf(db)).state).toBe("due");
    // The stairs article is on the subject but not the question: nothing compared, nothing raised.
    const stairs = await freshnessOf(db, "plan_stairs");
    expect(stairs.state).toBe("fresh");
    expect(stairs).not.toHaveProperty("theirPoints");
    // The running article's points are never even embedded.
    expect(embed.mock.calls.flatMap((c) => (c[0] as Array<{ content: string }>).map((i) => i.content))).not.toContain("Run on soft ground");
  });

  it("looks at a live article past the 6th on a subject when those before it have all been compared", async () => {
    const { db, heel } = await world();
    for (let i = 1; i <= 7; i++) seedLive(db, A, `plan_k${i}`);
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    const order = (await liveArticles(A, db)).map((a) => a.plan.id);
    expect(order).toHaveLength(8);
    const last = order.at(-1)!;
    // Every live article but the last in the watch's order has been compared with it.
    db.seed("freshness_watch", freshnessWatchId("ten_A"), {
      ...(db.raw("freshness_watch", freshnessWatchId("ten_A")) as object),
      theirPoints: { from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z", compared: order.slice(0, -1).map((p) => `${p}/p_heel`) },
    });
    const asked = vi.fn(async (_c: unknown, qs: string[]) => qs.map(() => new Set(["p_heel"])));
    await sweep(db, embedder(), { answering: asked });
    expect(asked).toHaveBeenCalledTimes(1);
    expect((asked.mock.calls[0] as unknown[])[1]).toHaveLength(1);
    expect((await watchOf(db)).theirPoints?.compared?.[0]).toBe(`${last}/p_heel`);
  });

  it("asks nothing, and compares nothing, when which of their articles answer our questions can't be told in time", async () => {
    const { db, heel } = await world();
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    const embed = embedder();
    const doc = await sweep(db, embed, { answering: async () => null });
    expect(embed).not.toHaveBeenCalled();
    expect(await freshnessOf(db)).not.toHaveProperty("theirPoints");
    expect(doc.theirPoints).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" });
  });

  it("raises only at 2 or more points: one missing point is compared and left at that", async () => {
    const { db, heel } = await world();
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel, { points: [WARM, STRONG] }));
    await sweep(db, embedder());
    const f = await freshnessOf(db);
    expect(f.state).toBe("fresh");
    expect(f.theirPoints).toEqual({ raised: null });
    expect((await watchOf(db)).theirPoints?.compared).toEqual(["plan_click/p_heel"]);
  });

  it("raises once: a competitor article compared is never compared again, and a check lets the reason go", async () => {
    vi.stubEnv("BLOG_REFRESH_ENABLED", "true");
    const { db, heel } = await world();
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    await sweep(db, embedder());
    const next = embedder();
    const later = new Date(NOW.getTime() + 86_400_000);
    await sweepBrand(A, tenant, { db, now: () => later, rand: () => 0, ...quiet, theirPointsOn: true, embed: next });
    expect(next).not.toHaveBeenCalled();
    expect((await freshnessOf(db)).state).toBe("due");
    expect((await markChecked({ ...A, source: "idtoken", role: "admin" }, { workspaceId: "ws1", planId: "plan_click", nodeId: "hub" }, { db, now: () => later })).ok).toBe(true);
    const afterCheck = new Date(later.getTime() + 86_400_000);
    await sweepBrand(A, tenant, { db, now: () => afterCheck, rand: () => 0, ...quiet, theirPointsOn: true, embed: next });
    const f = await freshnessOf(db);
    expect(f.state).toBe("fresh");
    expect(f.theirPoints).toEqual({ raised: null });
    expect(next).not.toHaveBeenCalled();
  });

  it("lets the reason go once the article is updated after it was raised", async () => {
    const { db } = await world();
    const raised: FreshnessTheirPoints["raised"] = { articleId: "p_old", competitor: "Heel Clinic", title: "", url: "", publishedAt: "2026-11-10", missing: [WARM, SWELL], at: "2026-11-12T09:00:00.000Z" };
    seedLive(db, A, "plan_click", { theirPoints: { raised } });
    const plan = (await getContentPlan(A, "ws1", "plan_click", db))!;
    plan.graph.nodes[0]!.blog!.dates = { published: { at: "2026-11-01", source: "page" }, updated: { at: "2026-11-20", source: "change" } };
    db.seed("workspaces/ws1/content_plans", "plan_click", plan as never);
    await sweep(db, embedder());
    expect((await freshnessOf(db)).theirPoints).toEqual({ raised: null });
  });

  it("counts only what was published since the last look, and the first look only notes the time", async () => {
    const first = await world(null);
    await forTenant(A, first.db).competitorArticles.create("p_heel", theirs(first.heel));
    const embed = embedder();
    const doc = await sweep(first.db, embed);
    expect(embed).not.toHaveBeenCalled();
    expect(doc.theirPoints).toEqual({ from: NOW.toISOString(), lookedAt: NOW.toISOString(), compared: [] });
    expect((await freshnessOf(first.db)).state).toBe("fresh");
    // Published before the window (the last look less 8 days, never before the first look).
    const old = await world();
    await forTenant(A, old.db).competitorArticles.create("p_old", theirs(old.heel, { publishedAt: "2026-11-19", readAt: "2026-11-30T08:00:00.000Z" }));
    await sweep(old.db, embed);
    expect(embed).not.toHaveBeenCalled();
    expect((await freshnessOf(old.db)).theirPoints).toBeUndefined();
  });

  it("never raises on what it can't tell: a text without meaning, or a batch out of time", async () => {
    const lost = await world();
    await forTenant(A, lost.db).competitorArticles.create("p_heel", theirs(lost.heel));
    await sweep(lost.db, embedder({ lose: "Build strength" }));
    expect((await freshnessOf(lost.db)).state).toBe("fresh");
    expect((await freshnessOf(lost.db)).theirPoints).toBeUndefined();

    const slow = await world();
    await forTenant(A, slow.db).competitorArticles.create("p_heel", theirs(slow.heel));
    const started = Date.now();
    const lateEmbed = embedder({ slowMs: 3_000 });
    const doc = await sweep(slow.db, lateEmbed, { deadlineMs: Date.now() + KEEP_UP.SPARE_MS + 300 });
    expect(Date.now() - started).toBeLessThan(2_500);
    // Too little of the tick left: the batch is never started.
    expect(lateEmbed).not.toHaveBeenCalled();
    expect((await freshnessOf(slow.db)).theirPoints).toBeUndefined();
    // The next look counts from the last one that worked.
    expect(doc.theirPoints).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" });
  });

  it("compares 5 new competitor articles a day at most, oldest first, and the rest the next day", async () => {
    const { db, heel } = await world();
    // Published 22 to 28 Nov, all in the window (from 21 Nov, 8 days before the last look).
    for (let i = 2; i <= 8; i++) await forTenant(A, db).competitorArticles.create(`p_${i}`, theirs(heel, { publishedAt: `2026-11-2${i}`, points: [STRONG] }));
    await sweep(db, embedder());
    const pairs = async () => [...((await watchOf(db)).theirPoints?.compared ?? [])].sort();
    expect(await pairs()).toEqual(["p_2", "p_3", "p_4", "p_5", "p_6"].map((id) => `plan_click/${id}`));
    expect(KEEP_UP.PER_DAY).toBe(5);
    await sweepBrand(A, tenant, { db, now: () => new Date(NOW.getTime() + 86_400_000), rand: () => 0, ...quiet, theirPointsOn: true, embed: embedder() });
    expect(await pairs()).toEqual(["p_2", "p_3", "p_4", "p_5", "p_6", "p_7", "p_8"].map((id) => `plan_click/${id}`));
  });

  it("changes nothing with the switch off, or for a brand without both grants", async () => {
    const { db, heel } = await world();
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    const embed = embedder();
    const doc = await sweep(db, embed, { theirPointsOn: false });
    expect(embed).not.toHaveBeenCalled();
    expect(doc).not.toHaveProperty("theirPoints");
    expect(await freshnessOf(db)).not.toHaveProperty("theirPoints");
    // The tick works it out: the switch and both grants.
    for (const s of ["BLOG_REFRESH_ENABLED", "COMPETITORS_ENABLED", "COMPETITOR_ARTICLES_ENABLED", "COMPETITOR_ARTICLES_PLANNING_ENABLED", "COMPETITOR_COVERAGE_ENABLED", "REFRESH_THEIR_POINTS_ENABLED", "PLANS_ENABLED"]) vi.stubEnv(s, "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "article_refresh,competitor_articles");
    const listTenants = async () => [{ ...tenant, grantedFeatures: ["article_refresh"] } as unknown as Tenant];
    await runFreshness({ deadlineMs: Date.now() + 60_000 }, { db, now: () => new Date(NOW.getTime() + 86_400_000), ...quiet, listTenants, embed });
    expect(embed).not.toHaveBeenCalled();
    // Both grants: it looks.
    const granted = await world();
    await forTenant(A, granted.db).competitorArticles.create("p_heel", theirs(granted.heel));
    const both = async () => [{ ...tenant, grantedFeatures: ["article_refresh", "competitor_articles"] } as unknown as Tenant];
    await runFreshness({ deadlineMs: Date.now() + 60_000 }, { db: granted.db, now: () => NOW, ...quiet, listTenants: both, embed });
    expect(embed).toHaveBeenCalled();
    expect((await freshnessOf(granted.db)).state).toBe("due");
  });

  it("leaves another brand alone, and starts no review: the monthly gate is untouched", async () => {
    const { db, heel } = await world();
    seedLive(db, B, "plan_b", {}, "ws_b");
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    await sweep(db, embedder());
    expect((await freshnessOf(db)).state).toBe("due");
    expect(await freshnessOf(db, "plan_b", B, "ws_b")).not.toHaveProperty("theirPoints");
    expect(await forTenant(A, db).articleReviews.find({})).toEqual([]);
    expect(await reviewsThisMonth(A, { db, now: () => NOW })).toBe(0);
  });
});

describe("what was compared stays compared, through switch-offs and rollbacks (stored docs)", () => {
  const admin = { ...A, source: "idtoken", role: "admin" } as TenantContext;
  const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
  const at = (db: FakeFirestore, n: number, on: boolean, embed = embedder()) => sweepBrand(A, tenant, { db, now: () => day(n), rand: () => 0, ...quiet, theirPointsOn: on, embed });

  beforeEach(() => vi.stubEnv("BLOG_REFRESH_ENABLED", "true"));

  it("off for 3 days, then on again: nothing old is raised, and the look starts again", async () => {
    const { db, heel } = await world();
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    await at(db, 0, true);
    expect((await freshnessOf(db)).state).toBe("due");
    // A person checks it.
    expect((await markChecked(admin, { workspaceId: "ws1", planId: "plan_click", nodeId: "hub" }, { db, now: () => day(0) })).ok).toBe(true);
    for (const n of [1, 2, 3]) await at(db, n, false);
    // The article keeps its field, with nothing raised; the watch doc keeps what was compared.
    expect((await freshnessOf(db)).theirPoints).toEqual({ raised: null });
    expect((await watchOf(db)).theirPoints).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: NOW.toISOString(), compared: ["plan_click/p_heel"] });
    // Published while it was off.
    await forTenant(A, db).competitorArticles.create("p_new", theirs(heel, { publishedAt: "2026-12-01", readMonth: "2026-12" }));
    const embed = embedder();
    await at(db, 4, true, embed);
    expect(embed).not.toHaveBeenCalled();
    expect((await freshnessOf(db)).state).toBe("fresh");
    expect((await watchOf(db)).theirPoints).toEqual({ from: day(4).toISOString(), lookedAt: day(4).toISOString(), compared: ["plan_click/p_heel"] });
  });

  it("a rollback that strips the article's field never raises again what was compared", async () => {
    const { db, heel } = await world();
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    await at(db, 0, true);
    // What a build without this leaves: the record without its field, and no reason of ours.
    const plan = (await getContentPlan(A, "ws1", "plan_click", db))!;
    const { theirPoints: _gone, ...older } = plan.graph.nodes[0]!.blog!.freshness!;
    void _gone;
    plan.graph.nodes[0]!.blog!.freshness = { ...older, state: "fresh", events: [] };
    db.seed("workspaces/ws1/content_plans", "plan_click", plan as never);
    const embed = embedder();
    await at(db, 1, true, embed);
    expect(embed).not.toHaveBeenCalled();
    expect((await freshnessOf(db)).state).toBe("fresh");
    expect((await freshnessOf(db))).not.toHaveProperty("theirPoints");
  });

  it("a long gap is a first look: it only notes the time, and keeps what was compared", async () => {
    const { db, heel } = await world({ from: "2026-08-01T09:00:00.000Z", lookedAt: "2026-09-02T09:00:00.000Z" });
    await forTenant(A, db).competitorArticles.create("p_sep", theirs(heel, { publishedAt: "2026-09-01", readMonth: "2026-11" }));
    await forTenant(A, db).competitorArticles.create("p_heel", theirs(heel));
    const embed = embedder();
    await at(db, 0, true, embed);
    expect(embed).not.toHaveBeenCalled();
    expect((await freshnessOf(db)).state).toBe("fresh");
    expect((await watchOf(db)).theirPoints).toEqual({ from: NOW.toISOString(), lookedAt: NOW.toISOString(), compared: [] });
  });
});

describe("a sweep never writes back a raise let go meanwhile", () => {
  const raised: FreshnessTheirPoints["raised"] = { articleId: "p_heel", competitor: "Heel Clinic", title: "", url: "", publishedAt: "2026-11-28", missing: [WARM, SWELL], at: "2026-11-29T09:00:00.000Z" };

  it("an applied refresh during the look wins: what was raised and the due it made stay gone", async () => {
    const { db } = await world();
    seedLive(db, A, "plan_click", { state: "due", theirPoints: { raised }, events: [{ at: "2026-11-29T09:00:00.000Z", kind: "due", clockDays: 45 }] });
    // An apply lands after the look read the article and before it writes: the copy changed, Updated is today.
    const applyMeanwhile = async () => {
      const plan = (await getContentPlan(A, "ws1", "plan_click", db))!;
      const hub = plan.graph.nodes[0]!;
      hub.blog!.dates = { published: { at: "2026-11-01", source: "page" }, updated: { at: NOW.toISOString(), source: "change" } };
      hub.blog!.freshness = { ...hub.blog!.freshness!, theirPoints: { raised: null }, events: [...hub.blog!.freshness!.events, { at: NOW.toISOString(), kind: "updated", clockDays: 45 }] };
      db.seed("workspaces/ws1/content_plans", "plan_click", plan as never);
      return new Map<string, number>();
    };
    const doc = await sweep(db, embedder(), { openQuestions: applyMeanwhile });
    const f = await freshnessOf(db);
    expect(f.theirPoints).toEqual({ raised: null });
    expect(f.state).toBe("fresh");
    expect(f.events.at(-1)).toMatchObject({ kind: "updated" });
    expect(doc.due).toEqual([]);
    expect(doc.counts).toMatchObject({ due: 0, fresh: 1 });
  });

  it("an article this pass doesn't reach keeps its row with the reason's words", async () => {
    const { db } = await world();
    seedLive(db, A, "plan_click", { state: "due", theirPoints: { raised } });
    // Out of time at once: the article counts as it last was.
    const doc = await sweep(db, embedder(), { deadlineMs: Date.now() - 1 });
    expect(doc.due[0]!.reasons).toEqual([{ kind: "their_new_points", detail: DETAIL, hard: true }]);
    // Off for the brand: the row doesn't carry it.
    const off = await world();
    seedLive(off.db, A, "plan_click", { state: "due", theirPoints: { raised } });
    expect((await sweep(off.db, embedder(), { deadlineMs: Date.now() - 1, theirPointsOn: false })).due[0]!.reasons).toEqual([]);
  });
});
