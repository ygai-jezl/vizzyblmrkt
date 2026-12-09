import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { BlogArticleFreshnessSchema, BlogArticleMetaSchema, BlogBriefSchema, type BlogArticleFreshness, type FreshnessNewerSource } from "@/lib/types/contentPlan";
import { publisherArticleId } from "@/lib/types/publisher";
import { indexPublisherArticle } from "@/lib/publishers/articleIndex";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import type { Tenant } from "@/lib/types/tenant";
import { dueArticleLines } from "@/lib/brandContext/pack";
import { refreshCandidates, refreshLinesFor } from "@/lib/nextUp/pick";
import { refreshItems } from "@/lib/review/summary";
import { agentArticlesDue } from "./freshnessAgentApi";
import { freshnessWatchId, runFreshness, sweepBrand } from "./freshnessWatch";
import { liveArticles } from "./freshnessPages";
import { lookAtPress, NEWER_SOURCES } from "./newerSources";
import { markChecked } from "./refreshAdmin";
import { sampleHub, samplePlan } from "./testing/samplePlan";

/**
 * Newer sources in the freshness watch (PUBLISHER_REFRESH_ENABLED): a made-up physio clinic's live
 * article on clicking knees, citing a 2025 study, and a made-up publication that reports newer
 * figures on it.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = new Date("2026-11-30T09:00:00.000Z");
const URL_ = "https://acmephysio.example/blog/knee-click";
const OLD = "https://old-study.example.org/knees-2025";
const QUESTION = "Why does my knee click when I squat?";
const BODY = [
  `# ${QUESTION}`,
  "",
  "*Last updated: 2026-11-01*",
  "",
  `In 2025, 40% of adults said their knees click [Old Study, 2025](${OLD}).`,
  "",
  "## Build strength first",
  "",
  "Strengthen the quads and glutes before you squat deeper.",
].join("\n");

const RW = { id: "pub_aaaaaaaaaaaa", name: "Runners' Weekly", site: "runners-weekly.example" };
const KC = { id: "pub_cccccccccccc", name: "Knee Co Journal", site: "kneeco.example" };
const RIVALS = [
  { site: "heelclinic.example", name: "Heel Clinic" },
  { site: "kneeco.example", name: "Knee Co" },
];

const RESEARCH = "https://research.example.org/knees-2026";
const html = (text: string, published: string | null = "2026-06-01T00:00:00Z") =>
  `<html><head><title>Knee sounds study</title><meta property="og:site_name" content="Example Research">${published ? `<meta property="article:published_time" content="${published}">` : ""}</head><body><p>We followed 400 adults for a year.</p><p>${text}</p></body></html>`;
const FACT = "Of them, 62% of people with clicking knees reported no pain at all.";

/** Each site's answers: robots.txt and pages. Anything not listed answers 404. */
function sites(extra: Record<string, { status: number; body: string; type?: string }> = {}) {
  const answers: Record<string, { status: number; body: string; type?: string }> = {
    [RESEARCH]: { status: 200, body: html(FACT), type: "text/html" },
    ...extra,
  };
  const fetched: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    fetched.push(url);
    const a = answers[url];
    return new Response(a?.body ?? "", { status: a?.status ?? 404, headers: { "content-type": a?.type ?? "text/plain" } });
  });
  return { fetch, fetched, pages: () => fetched.filter((u) => !u.endsWith("/robots.txt")) };
}

const stat = (figure: string, over: Record<string, unknown> = {}) => ({ figure, about: "people with clicking knees who reported no pain", quote: "", theirOwn: false, source: null, ...over });
const named = (figure: string, url: string, over: Record<string, unknown> = {}) => stat(figure, { source: { url, domain: new URL(url).hostname }, ...over });

const seedLive = (db: FakeFirestore, ctx: TenantContext, planId: string, opts: { freshness?: Partial<BlogArticleFreshness>; ws?: string; question?: string; sources?: Array<{ url: string; year: number | null }>; body?: string } = {}) => {
  const ws = opts.ws ?? "ws1";
  db.seed("workspaces", ws, { tenantId: ctx.tenantId, name: "Blog", createdAt: "2026-01-01T00:00:00.000Z" });
  const hub = sampleHub({
    body: opts.body ?? BODY,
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
        ...opts.freshness,
      }),
    },
  });
  const sources = (opts.sources ?? [{ url: OLD, year: 2025 }]).map((s) => ({ ...s, title: "Old Study", publisher: "Old Study", fact: "In 2025, 40% of adults said their knees click.", status: "verified" }));
  db.seed(
    `workspaces/${ws}/content_plans`,
    planId,
    samplePlan(
      { id: planId, tenantId: ctx.tenantId, workspaceId: ws, name: "Knees", blog: BlogBriefSchema.parse({ primaryQuestion: opts.question ?? QUESTION, subjectId: "sub_knees", sources }), strategy: { objective: "brand_visibility", hubUrl: `${URL_}/${planId}` } },
      hub,
    ),
  );
};

/** A publisher article read for the brand, on the knees subject, published 28 Nov. */
const seedTheirs = (db: FakeFirestore, ctx: TenantContext, pub: { id: string; site: string }, hash: string, over: Record<string, unknown> = {}) => {
  const id = publisherArticleId(pub.id, hash);
  db.seed("publisher_articles", id, {
    tenantId: ctx.tenantId,
    publisherId: pub.id,
    hash,
    day: "2026-11-28",
    url: `https://www.${pub.site}/knees/${hash.slice(0, 4)}`,
    title: "Why knees click",
    status: "read",
    readAt: "2026-11-28T11:00:00.000Z",
    readMonth: "2026-11",
    publishedAt: "2026-11-28",
    question: QUESTION,
    subjectIds: ["sub_knees"],
    stats: [named("62%", RESEARCH)],
    ...over,
  });
  return id;
};

async function world(look: { from: string; lookedAt: string } | null = { from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" }) {
  const db = new FakeFirestore();
  seedLive(db, A, "plan_click");
  for (const p of [RW, KC]) db.seed("publishers", p.id, { tenantId: "ten_A", name: p.name, address: `https://www.${p.site}/`, site: p.site, status: "watching", reader: "direct", createdAt: "2026-11-01T00:00:00Z" });
  if (look) {
    await forTenant(A, db).freshnessWatch.create(freshnessWatchId("ten_A"), {
      nextAt: "2026-11-30T08:00:00.000Z",
      counts: { fresh: 1, soon: 0, due: 0 },
      byClock: { "20": 0, "30": 0, "45": 1 },
      pages: [],
      due: [],
      linksDay: "2026-11-29",
      linksToday: 0,
      updatedAt: "2026-11-29T09:00:00.000Z",
      press: look,
    } as never);
  }
  return db;
}

const tenant = { id: "ten_A", region: "us", status: "active" } as unknown as Tenant;
/** Which publisher articles answer each question (the press in the article's rule, stubbed): those given answer the knee click question, nearest first; none any other. */
const answer = (ids: () => string[]) => vi.fn(async (_c: unknown, qs: string[]) => qs.map((q) => (q.includes("click when I squat") ? ids() : [])));
const quiet = { losingPages: async () => new Map(), reachPages: async () => new Map(), openQuestions: async () => new Map(), checkLink: async () => "ok" as const };
const sweep = (db: FakeFirestore, over: Record<string, unknown> = {}, at = NOW) =>
  sweepBrand(A, tenant, { db, now: () => at, rand: () => 0, ...quiet, newerSourcesOn: true, ...over });
const freshnessOf = async (db: FakeFirestore, planId = "plan_click", ctx = A, ws = "ws1") => (await getContentPlan(ctx, ws, planId, db))!.graph.nodes[0]!.blog!.freshness!;
const watchOf = async (db: FakeFirestore, ctx = A) => (await forTenant(ctx, db).freshnessWatch.getById(freshnessWatchId(ctx.tenantId)))!;
const pressDeps = (fetch: unknown, competitors: unknown = async () => RIVALS) => ({ fetch, competitors }) as never;

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("newer sources in the freshness watch", () => {
  it("keeps a checked source newer than the article's own on its record, and what was compared on the watch doc", async () => {
    const db = await world();
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    const { fetch, pages } = sites();
    const doc = await sweep(db, { pressAnswering: answer(() => [id]), press: pressDeps(fetch) });
    const f = await freshnessOf(db);
    expect(f.newerSource).toEqual({
      raised: {
        articleId: id,
        source: {
          url: RESEARCH,
          title: "Knee sounds study",
          publisher: "Example Research",
          year: 2026,
          fact: FACT,
          figure: "62%",
          kind: "named",
          via: { publisher: "Runners' Weekly", title: "Why knees click", url: "https://www.runners-weekly.example/knees/0123" },
        },
        figureYear: 2026,
        than: "sources",
        at: NOW.toISOString(),
      },
    });
    expect(pages()).toEqual([RESEARCH]);
    // What was compared is kept on the brand's watch doc, apart from keeping up with them.
    const watch = await watchOf(db);
    expect(watch.press).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: NOW.toISOString(), compared: [`plan_click/${id}`] });
    expect(watch).not.toHaveProperty("theirPoints");
    expect(doc.press).toEqual(watch.press);
  });

  it("raises once: a second look with the same pair compares nothing again", async () => {
    const db = await world();
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    const { fetch } = sites();
    await sweep(db, { pressAnswering: answer(() => [id]), press: pressDeps(fetch) });
    const asked = answer(() => [id]);
    const again = sites();
    await sweep(db, { pressAnswering: asked, press: pressDeps(again.fetch) }, new Date(NOW.getTime() + 86_400_000));
    expect(asked).not.toHaveBeenCalled();
    expect(again.fetch).not.toHaveBeenCalled();
    expect((await watchOf(db)).press?.compared).toEqual([`plan_click/${id}`]);
    expect((await freshnessOf(db)).newerSource?.raised?.articleId).toBe(id);
  });

  it("only notes the time on the first look, and starts again after a long gap, keeping what was compared", async () => {
    const first = await world(null);
    const id = seedTheirs(first, A, RW, "0123456789abcdef");
    const asked = answer(() => [id]);
    const { fetch } = sites();
    const doc = await sweep(first, { pressAnswering: asked, press: pressDeps(fetch) });
    expect(asked).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(doc.press).toEqual({ from: NOW.toISOString(), lookedAt: NOW.toISOString(), compared: [] });
    expect(await freshnessOf(first)).not.toHaveProperty("newerSource");

    const stale = await world(null);
    seedTheirs(stale, A, RW, "0123456789abcdef");
    await forTenant(A, stale).freshnessWatch.create(freshnessWatchId("ten_A"), {
      nextAt: "2026-11-30T08:00:00.000Z",
      counts: { fresh: 1, soon: 0, due: 0 },
      byClock: { "20": 0, "30": 0, "45": 1 },
      pages: [],
      due: [],
      linksDay: "2026-11-20",
      linksToday: 0,
      updatedAt: "2026-11-20T09:00:00.000Z",
      press: { from: "2026-10-01T09:00:00.000Z", lookedAt: "2026-11-20T09:00:00.000Z", compared: ["plan_old/pa_x"] },
    } as never);
    await sweep(stale, { pressAnswering: asked, press: pressDeps(fetch) });
    expect(asked).not.toHaveBeenCalled();
    expect((await watchOf(stale)).press).toEqual({ from: NOW.toISOString(), lookedAt: NOW.toISOString(), compared: ["plan_old/pa_x"] });
  });

  it("counts only checked originals: never a figure not on its page, a competitor's page, a platform, or a source with no year", async () => {
    const db = await world();
    const UNDATED = "https://undated.example.org/knees";
    const OTHER = "https://research.example.org/other";
    const id = seedTheirs(db, A, RW, "0123456789abcdef", {
      stats: [named("45%", OTHER), named("20%", "https://www.heelclinic.example/blog/knees"), named("30%", "https://www.youtube.com/watch?v=knee"), named("62%", UNDATED)],
    });
    const { fetch, pages } = sites({
      [OTHER]: { status: 200, body: html("Nothing about figures here at all."), type: "text/html" },
      [UNDATED]: { status: 200, body: html(FACT, null), type: "text/html" },
    });
    await sweep(db, { pressAnswering: answer(() => [id]), press: pressDeps(fetch) });
    // Compared, and nothing raised.
    expect((await freshnessOf(db)).newerSource).toEqual({ raised: null });
    expect((await watchOf(db)).press?.compared).toEqual([`plan_click/${id}`]);
    // A competitor's or a platform's page is never read.
    expect(pages().sort()).toEqual([OTHER, UNDATED].sort());
    // Nor anything from a publisher whose site is a competitor's.
    const rival = await world();
    const theirs = seedTheirs(rival, A, KC, "1123456789abcdef", { stats: [stat("50%", { theirOwn: true, quote: "Our 2026 survey found 50% of knees click." })] });
    await sweep(rival, { pressAnswering: answer(() => [theirs]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(rival)).newerSource).toEqual({ raised: null });
  });

  it("never raises a source the article already cites, or one no newer than its own", async () => {
    const cited = await world();
    seedLive(cited, A, "plan_click", { sources: [{ url: OLD, year: 2025 }, { url: RESEARCH, year: null }] });
    const id = seedTheirs(cited, A, RW, "0123456789abcdef");
    await sweep(cited, { pressAnswering: answer(() => [id]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(cited)).newerSource).toEqual({ raised: null });

    const same = await world();
    seedLive(same, A, "plan_click", { sources: [{ url: OLD, year: 2026 }] });
    const sid = seedTheirs(same, A, RW, "0123456789abcdef");
    await sweep(same, { pressAnswering: answer(() => [sid]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(same)).newerSource).toEqual({ raised: null });

    // No dated source of its own: newer than the year it was last updated, else published (2026 here).
    const undated = await world();
    seedLive(undated, A, "plan_click", { sources: [] });
    const uid = seedTheirs(undated, A, RW, "0123456789abcdef");
    await sweep(undated, { pressAnswering: answer(() => [uid]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(undated)).newerSource).toEqual({ raised: null });
  });

  it("raises the newest, then the one from the nearest publisher article; their own research counts by its article's year", async () => {
    const db = await world();
    seedLive(db, A, "plan_click", { sources: [{ url: OLD, year: 2024 }] });
    const R25 = "https://research.example.org/knees-2025";
    const R26B = "https://research.example.org/knees-2026-b";
    const far = seedTheirs(db, A, RW, "0000000000000001", { stats: [named("62%", RESEARCH)] });
    const older = seedTheirs(db, A, RW, "0000000000000003", { stats: [named("62%", R25)] });
    const { fetch } = sites({
      [R26B]: { status: 200, body: html(FACT), type: "text/html" },
      [R25]: { status: 200, body: html(FACT, "2025-06-01T00:00:00Z"), type: "text/html" },
    });
    // The 2025 study is nearer, but the 2026 one is newer: the newest wins.
    await sweep(db, { pressAnswering: answer(() => [older, far]), press: pressDeps(fetch) });
    expect((await freshnessOf(db)).newerSource?.raised).toMatchObject({ articleId: far, source: { url: RESEARCH, year: 2026 } });

    const tie = await world();
    seedLive(tie, A, "plan_click", { sources: [{ url: OLD, year: 2024 }] });
    const a1 = seedTheirs(tie, A, RW, "0000000000000001", { stats: [named("62%", RESEARCH)] });
    const a2 = seedTheirs(tie, A, RW, "0000000000000002", { stats: [named("62%", R26B)] });
    await sweep(tie, { pressAnswering: answer(() => [a2, a1]), press: pressDeps(fetch) });
    expect((await freshnessOf(tie)).newerSource?.raised).toMatchObject({ articleId: a2, source: { url: R26B } });

    const own = await world();
    seedLive(own, A, "plan_click", { sources: [{ url: OLD, year: 2025 }] });
    const o = seedTheirs(own, A, RW, "0000000000000004", { stats: [stat("38%", { theirOwn: true, quote: "In our reader survey, 38% of runners said their knees click." })] });
    await sweep(own, { pressAnswering: answer(() => [o]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(own)).newerSource?.raised).toMatchObject({ articleId: o, source: { kind: "their_own", year: 2026, url: "https://www.runners-weekly.example/knees/0000", publisher: "Runners' Weekly" } });
  });

  it("never trusts a year it can't read: their own research dated only by the day we found it, or a fact naming only older years", async () => {
    // Their own research in an article with no date of its own: the day we found it is no year.
    const undated = await world();
    const u = seedTheirs(undated, A, RW, "0000000000000001", { publishedAt: null, day: "2026-11-28", stats: [stat("38%", { theirOwn: true, quote: "In our reader survey, 38% of runners said their knees click." })] });
    await sweep(undated, { pressAnswering: answer(() => [u]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(undated)).newerSource).toEqual({ raised: null });
    expect((await watchOf(undated)).press?.compared).toEqual([`plan_click/${u}`]);

    // "Our 2025 survey" in a 2026 article is a 2025 figure: not newer than the article's 2025 source.
    const older = await world();
    const o = seedTheirs(older, A, RW, "0000000000000002", { stats: [stat("38%", { theirOwn: true, quote: "In our 2025 reader survey, 38% of runners said their knees click." })] });
    await sweep(older, { pressAnswering: answer(() => [o]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(older)).newerSource).toEqual({ raised: null });

    // Against a 2024 source it is newer, and said as the 2025 figure it is.
    const newer = await world();
    seedLive(newer, A, "plan_click", { sources: [{ url: OLD, year: 2024 }] });
    const n = seedTheirs(newer, A, RW, "0000000000000003", { stats: [stat("38%", { theirOwn: true, quote: "In our 2025 reader survey, 38% of runners said their knees click." })] });
    const doc = await sweep(newer, { pressAnswering: answer(() => [n]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(newer)).newerSource?.raised).toMatchObject({ articleId: n, figureYear: 2025, source: { year: 2026, kind: "their_own" } });
    expect(doc.due[0]!.reasons.find((r) => r.kind === "newer_source")?.detail).toMatch(/^Runners' Weekly reported a 2025 figure from its own research/);
  });

  it("finds a new publisher article on the question behind 6 older, nearer ones", async () => {
    for (const k of ["SEARCH_INDEX_ENABLED", "SEARCH_FAMILY_INDEX_ENABLED"]) vi.stubEnv(k, "true");
    const db = await world();
    const index = new MemorySearchIndex();
    // The question and the older articles sit at [1, 0]; the new one a little further off, still within PRESS_SIM.
    const embedSearch = vi.fn(async (items: Array<{ content: string }>) => items.map((i) => (/fresh take/i.test(i.content) ? [0.8, 0.6] : /knee/i.test(i.content) ? [1, 0] : [0, 1])));
    const put = async (hash: string, over: Record<string, unknown>) => {
      const id = seedTheirs(db, A, RW, hash, over);
      const title = String(over.title ?? "Why knees click");
      await indexPublisherArticle(A, RW, { id, title, summary: "Knee clicking explained.", question: QUESTION, angle: "Clicking knees are mostly harmless." }, { search: index.storeFor(A), embedSearch: embedSearch as never });
      return id;
    };
    // Six read in October, before the window: nearer the question than the new one.
    for (let i = 1; i <= 6; i++) await put(`00000000000000a${i}`, { publishedAt: "2026-10-0" + i, day: "2026-10-0" + i, readMonth: "2026-10" });
    const fresh = await put("00000000000000b1", { title: "A fresh take on knees" });
    const { fetch } = sites();
    await sweep(db, { press: { fetch, competitors: async () => RIVALS, search: index.storeFor(A), embedSearch } as never });
    expect((await watchOf(db)).press?.compared).toEqual([`plan_click/${fresh}`]);
    expect((await freshnessOf(db)).newerSource?.raised?.articleId).toBe(fresh);
  });

  it("looks at a live article past the 6th on a subject when those before it have all been compared", async () => {
    const db = await world();
    for (let i = 1; i <= 7; i++) seedLive(db, A, `plan_k${i}`);
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    const order = (await liveArticles(A, db)).map((a) => a.plan.id);
    expect(order).toHaveLength(8);
    const last = order.at(-1)!;
    // Every live article but the last in the watch's order has seen it.
    db.seed("freshness_watch", freshnessWatchId("ten_A"), { ...(db.raw("freshness_watch", freshnessWatchId("ten_A")) as object), press: { from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z", compared: order.slice(0, -1).map((p) => `${p}/${id}`) } });
    const asked = answer(() => [id]);
    await sweep(db, { pressAnswering: asked, press: pressDeps(sites().fetch) });
    expect(asked).toHaveBeenCalledTimes(1);
    expect((asked.mock.calls[0] as unknown[])[1]).toHaveLength(1);
    expect((await watchOf(db)).press?.compared?.[0]).toBe(`${last}/${id}`);
  });

  it("never lets one stuck publisher article hold up the next, and tries it again at later looks", async () => {
    const db = await world();
    const STUCK = "https://stuck.example.org/knees";
    const stuck = seedTheirs(db, A, RW, "0000000000000001", { day: "2026-11-27", publishedAt: "2026-11-27", stats: [named("62%", STUCK)] });
    const next = seedTheirs(db, A, RW, "0000000000000002", { stats: [stat("38%", { theirOwn: true, quote: "In our reader survey, 38% of runners said their knees click." })] });
    // The stuck page never answers.
    const fetch = vi.fn((url: string) => (url === STUCK ? new Promise<Response>(() => undefined) : Promise.resolve(new Response("", { status: 404 }))));
    const prior = { from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" };
    const look = (record: typeof prior & { compared?: string[]; tries?: Array<{ id: string; n: number }> }, at: Date) =>
      lookAtPress(A, articles, record, at, {}, { db, answering: answer(() => [stuck, next]), press: { fetch, competitors: async () => RIVALS } as never, checkMs: 150 });
    const articles = await liveArticles(A, db);
    // A try kept for an article no longer in the window goes.
    const first = await look({ ...prior, tries: [{ id: "pa_pub_gone00000000_0000000000000000", n: 1 }] }, NOW);
    expect(first.found.get("plan_click")?.raised).toMatchObject({ articleId: next, source: { kind: "their_own" } });
    expect(first.look).toEqual({ ...prior, lookedAt: NOW.toISOString(), compared: [`plan_click/${next}`], tries: [{ id: stuck, n: 1 }] });
    // Tried again, and at its third try it is compared with what it could read: nothing.
    const second = await look(first.look, new Date(NOW.getTime() + 86_400_000));
    expect(second.look.tries).toEqual([{ id: stuck, n: 2 }]);
    const third = await look(second.look, new Date(NOW.getTime() + 2 * 86_400_000));
    expect(third.look).not.toHaveProperty("tries");
    expect(third.look.compared).toEqual([`plan_click/${stuck}`, `plan_click/${next}`]);
    expect(third.found.get("plan_click")).toEqual({ raised: null });
  });

  it("tries a page that couldn't be read again, 3 looks at most, and raises it once it reads", async () => {
    const DOWN = "https://down.example.org/knees-2026";
    const failing = await world();
    const id = seedTheirs(failing, A, RW, "0123456789abcdef", { stats: [named("62%", DOWN)] });
    const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
    const down = sites({ [DOWN]: { status: 500, body: "" } });
    for (const n of [0, 1]) {
      await sweep(failing, { pressAnswering: answer(() => [id]), press: pressDeps(down.fetch) }, day(n));
      expect((await watchOf(failing)).press).toMatchObject({ compared: [], tries: [{ id, n: n + 1 }] });
      expect(await freshnessOf(failing)).not.toHaveProperty("newerSource");
    }
    await sweep(failing, { pressAnswering: answer(() => [id]), press: pressDeps(down.fetch) }, day(2));
    expect((await watchOf(failing)).press?.compared).toEqual([`plan_click/${id}`]);
    expect((await watchOf(failing)).press).not.toHaveProperty("tries");
    expect((await freshnessOf(failing)).newerSource).toEqual({ raised: null });
    expect(down.pages()).toEqual([DOWN, DOWN, DOWN]);
    await sweep(failing, { pressAnswering: answer(() => [id]), press: pressDeps(down.fetch) }, day(3));
    expect(down.pages()).toHaveLength(3);

    const recovers = await world();
    const rid = seedTheirs(recovers, A, RW, "0123456789abcdef", { stats: [named("62%", DOWN)] });
    await sweep(recovers, { pressAnswering: answer(() => [rid]), press: pressDeps(sites({ [DOWN]: { status: 500, body: "" } }).fetch) }, day(0));
    await sweep(recovers, { pressAnswering: answer(() => [rid]), press: pressDeps(sites({ [DOWN]: { status: 200, body: html(FACT), type: "text/html" } }).fetch) }, day(1));
    expect((await freshnessOf(recovers)).newerSource?.raised).toMatchObject({ articleId: rid, source: { url: DOWN, year: 2026 } });
    expect((await watchOf(recovers)).press).not.toHaveProperty("tries");
  });

  it("says nothing, and looks again next time, when what answers, the competitors or the time can't be told", async () => {
    const unknown = await world();
    const id = seedTheirs(unknown, A, RW, "0123456789abcdef");
    const { fetch } = sites();
    const doc = await sweep(unknown, { pressAnswering: async () => null, press: pressDeps(fetch) });
    expect(fetch).not.toHaveBeenCalled();
    expect(await freshnessOf(unknown)).not.toHaveProperty("newerSource");
    expect(doc.press).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" });

    const noRivals = await world();
    seedTheirs(noRivals, A, RW, "0123456789abcdef");
    const d2 = await sweep(noRivals, { pressAnswering: answer(() => [id]), press: pressDeps(fetch, async () => null) });
    expect(fetch).not.toHaveBeenCalled();
    expect(d2.press).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" });

    const late = await world();
    seedTheirs(late, A, RW, "0123456789abcdef");
    const asked = answer(() => [id]);
    const d3 = await sweep(late, { pressAnswering: asked, press: pressDeps(fetch), deadlineMs: Date.now() + NEWER_SOURCES.SPARE_MS + 300 });
    expect(asked).not.toHaveBeenCalled();
    expect(d3.press).toEqual({ from: "2026-11-20T09:00:00.000Z", lookedAt: "2026-11-29T09:00:00.000Z" });
  });

  it("reads 6 pages a look at most: a publisher article it can't finish waits for the next look", async () => {
    const db = await world();
    const page = (i: number) => `https://study${i}.example.org/knees`;
    const extra = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [page(i), { status: 200, body: html(`In the study, ${40 + i}% of knees clicked with no pain at all.`), type: "text/html" }]));
    const first = seedTheirs(db, A, RW, "0000000000000001", { day: "2026-11-27", publishedAt: "2026-11-27", stats: [0, 1, 2, 3].map((i) => named(`${40 + i}%`, page(i), { about: "knees clicked with no pain" })) });
    const second = seedTheirs(db, A, RW, "0000000000000002", { stats: [4, 5, 6, 7].map((i) => named(`${40 + i}%`, page(i), { about: "knees clicked with no pain" })) });
    const s1 = sites(extra);
    await sweep(db, { pressAnswering: answer(() => [first, second]), press: pressDeps(s1.fetch) });
    expect(NEWER_SOURCES.FETCHES).toBe(6);
    expect(s1.pages().length).toBeLessThanOrEqual(6);
    expect((await watchOf(db)).press?.compared).toEqual([`plan_click/${first}`]);
    const s2 = sites(extra);
    await sweep(db, { pressAnswering: answer(() => [first, second]), press: pressDeps(s2.fetch) }, new Date(NOW.getTime() + 86_400_000));
    expect(s2.pages().sort()).toEqual([4, 5, 6, 7].map(page).sort());
    expect([...((await watchOf(db)).press?.compared ?? [])].sort()).toEqual([`plan_click/${first}`, `plan_click/${second}`].sort());
  });

  it("changes nothing with the switch off, or for a brand without both grants", async () => {
    const db = await world();
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    const asked = answer(() => [id]);
    const { fetch } = sites();
    const doc = await sweep(db, { newerSourcesOn: false, pressAnswering: asked, press: pressDeps(fetch) });
    expect(asked).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(doc).not.toHaveProperty("press");
    expect(await freshnessOf(db)).not.toHaveProperty("newerSource");
    // The tick works it out: the switch and both grants.
    for (const s of ["BLOG_REFRESH_ENABLED", "COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED", "PUBLISHER_REFRESH_ENABLED", "PLANS_ENABLED"]) vi.stubEnv(s, "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "article_refresh,publisher_articles");
    // Each grant alone, on a brand of its own that the tick looks at: no look.
    for (const granted of [["article_refresh"], ["publisher_articles"]]) {
      const one = await world();
      const oid = seedTheirs(one, A, RW, "0123456789abcdef");
      const none = answer(() => [oid]);
      const listTenants = async () => [{ ...tenant, grantedFeatures: granted } as unknown as Tenant];
      const res = await runFreshness({ deadlineMs: Date.now() + 60_000 }, { db: one, now: () => NOW, ...quiet, listTenants, pressAnswering: none, press: pressDeps(fetch) });
      expect(res.brands, granted.join(",")).toBe(1);
      expect(none, granted.join(",")).not.toHaveBeenCalled();
      expect(await freshnessOf(one), granted.join(",")).not.toHaveProperty("newerSource");
    }
    expect(fetch).not.toHaveBeenCalled();
    // Both grants: it looks.
    const both = await world();
    const bid = seedTheirs(both, A, RW, "0123456789abcdef");
    const listBoth = async () => [{ ...tenant, grantedFeatures: ["article_refresh", "publisher_articles"] } as unknown as Tenant];
    const yes = answer(() => [bid]);
    const res = await runFreshness({ deadlineMs: Date.now() + 60_000 }, { db: both, now: () => NOW, ...quiet, listTenants: listBoth, pressAnswering: yes, press: pressDeps(sites().fetch) });
    expect(res.brands).toBe(1);
    expect(yes).toHaveBeenCalled();
    expect((await freshnessOf(both)).newerSource?.raised?.articleId).toBe(bid);
  });

  it("leaves another brand alone", async () => {
    const db = await world();
    seedLive(db, B, "plan_b", { ws: "ws_b" });
    seedTheirs(db, B, RW, "1123456789abcdef");
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    await sweep(db, { pressAnswering: answer(() => [id, publisherArticleId(RW.id, "1123456789abcdef")]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(db)).newerSource?.raised?.articleId).toBe(id);
    expect(await freshnessOf(db, "plan_b", B, "ws_b")).not.toHaveProperty("newerSource");
    expect((await watchOf(db)).press?.compared).toEqual([`plan_click/${id}`]);
  });
});

describe("the newer_source reason in the watch", () => {
  const DETAIL = `Runners' Weekly reported a 2026 figure from Example Research, newer than your sources: "${FACT}"`;
  const raised = (at = "2026-11-29T09:00:00.000Z"): FreshnessNewerSource["raised"] => ({
    articleId: publisherArticleId(RW.id, "0123456789abcdef"),
    source: { url: RESEARCH, title: "Knee sounds study", publisher: "Example Research", year: 2026, fact: FACT, figure: "62%", kind: "named", via: { publisher: "Runners' Weekly", title: "Why knees click", url: "https://www.runners-weekly.example/knees/0123" } },
    figureYear: 2026,
    than: "sources",
    at,
  });

  it("makes the article due, and the due list, Review, Next up, Vizzy and the brand pack say why; it is never stored on the article", async () => {
    const db = await world();
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    const doc = await sweep(db, { pressAnswering: answer(() => [id]), press: pressDeps(sites().fetch) });
    const f = await freshnessOf(db);
    expect(f.state).toBe("due");
    expect(f.reasons.map((r) => r.kind)).not.toContain("newer_source");
    expect(f.events.at(-1)).toMatchObject({ kind: "due", clockDays: 45 });
    // The due list carries the reason's words, as it does keeping up with them's.
    expect(doc.due[0]!.reasons).toEqual([{ kind: "newer_source", detail: DETAIL, hard: true }]);
    expect(refreshItems(doc.due)[0]).toMatchObject({ title: `Due a refresh: ${QUESTION}`, detail: DETAIL });
    const [pick] = await refreshCandidates(A, { db });
    expect(refreshLinesFor(1, pick!)[0]).toMatchObject({ text: `Freshness: ${DETAIL}`, chip: { kind: "you", label: "Your article" } });
    expect(dueArticleLines("sub_knees", doc.due)[0]!.text).toContain("Runners' Weekly reported a 2026 figure");
    const vizzy = (await agentArticlesDue(A, { db })).body as { articles: Array<{ reasons: string[] }> };
    expect(vizzy.articles[0]!.reasons).toEqual([DETAIL]);
  });

  it("shows only while the switch and both grants are on: off, a raise left on the record is let go, and nothing shows", async () => {
    const db = await world();
    seedLive(db, A, "plan_click", { freshness: { state: "due", newerSource: { raised: raised() } } });
    const off = await sweep(db, { newerSourcesOn: false });
    const f = await freshnessOf(db);
    expect(f.state).toBe("fresh");
    expect(f.newerSource).toEqual({ raised: null });
    expect(off.due).toEqual([]);
    // An article this pass doesn't reach keeps its row, with the reason only while it is on.
    const cut = await world();
    seedLive(cut, A, "plan_click", { freshness: { state: "due", newerSource: { raised: raised() } } });
    expect((await sweep(cut, { deadlineMs: Date.now() - 1 })).due[0]!.reasons).toEqual([{ kind: "newer_source", detail: DETAIL, hard: true }]);
    const cutOff = await world();
    seedLive(cutOff, A, "plan_click", { freshness: { state: "due", newerSource: { raised: raised() } } });
    expect((await sweep(cutOff, { deadlineMs: Date.now() - 1, newerSourcesOn: false })).due[0]!.reasons).toEqual([]);
  });

  it("lets the reason go once the article is updated after it was raised", async () => {
    const db = await world();
    seedLive(db, A, "plan_click", { freshness: { newerSource: { raised: raised("2026-11-12T09:00:00.000Z") } } });
    const plan = (await getContentPlan(A, "ws1", "plan_click", db))!;
    plan.graph.nodes[0]!.blog!.dates = { published: { at: "2026-11-01", source: "page" }, updated: { at: "2026-11-20", source: "change" } };
    db.seed("workspaces/ws1/content_plans", "plan_click", plan as never);
    await sweep(db);
    const f = await freshnessOf(db);
    expect(f.newerSource).toEqual({ raised: null });
    expect(f.state).toBe("fresh");
  });

  it("lets the reason go on a check, and raises the same pair never again", async () => {
    vi.stubEnv("BLOG_REFRESH_ENABLED", "true");
    const db = await world();
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    await sweep(db, { pressAnswering: answer(() => [id]), press: pressDeps(sites().fetch) });
    expect((await freshnessOf(db)).state).toBe("due");
    const later = new Date(NOW.getTime() + 86_400_000);
    const admin = { ...A, source: "idtoken", role: "admin" } as TenantContext;
    expect((await markChecked(admin, { workspaceId: "ws1", planId: "plan_click", nodeId: "hub" }, { db, now: () => later })).ok).toBe(true);
    expect((await freshnessOf(db)).newerSource).toEqual({ raised: null });
    const again = sites();
    await sweep(db, { pressAnswering: answer(() => [id]), press: pressDeps(again.fetch) }, new Date(later.getTime() + 86_400_000));
    const f = await freshnessOf(db);
    expect(f.state).toBe("fresh");
    expect(f.newerSource).toEqual({ raised: null });
    expect(again.fetch).not.toHaveBeenCalled();
  });

  it("an applied refresh during the look wins: what was raised and the due it made stay gone", async () => {
    const db = await world();
    seedLive(db, A, "plan_click", { freshness: { state: "due", newerSource: { raised: raised() }, events: [{ at: "2026-11-29T09:00:00.000Z", kind: "due", clockDays: 45 }] } });
    const applyMeanwhile = async () => {
      const plan = (await getContentPlan(A, "ws1", "plan_click", db))!;
      const hub = plan.graph.nodes[0]!;
      hub.blog!.dates = { published: { at: "2026-11-01", source: "page" }, updated: { at: NOW.toISOString(), source: "change" } };
      hub.blog!.freshness = { ...hub.blog!.freshness!, newerSource: { raised: null }, events: [...hub.blog!.freshness!.events, { at: NOW.toISOString(), kind: "updated", clockDays: 45 }] };
      db.seed("workspaces/ws1/content_plans", "plan_click", plan as never);
      return new Map<string, number>();
    };
    const doc = await sweep(db, { openQuestions: applyMeanwhile });
    const f = await freshnessOf(db);
    expect(f.newerSource).toEqual({ raised: null });
    expect(f.state).toBe("fresh");
    expect(doc.due).toEqual([]);
  });

  it("a rollback build reads the due list with the new reason in it, and the record without its field", async () => {
    const db = await world();
    const id = seedTheirs(db, A, RW, "0123456789abcdef");
    await sweep(db, { pressAnswering: answer(() => [id]), press: pressDeps(sites().fetch) });
    // What a build without this does with the record: its schema strips the field, and the reasons stored hold no derived one.
    const f = await freshnessOf(db);
    const older = BlogArticleFreshnessSchema.omit({ newerSource: true }).parse(f);
    expect(older).not.toHaveProperty("newerSource");
    expect(older.reasons.map((r) => r.kind)).not.toContain("newer_source");
    // The watch doc is read as stored (no schema): readers that are on dev today use each reason's words alone.
    const watch = await watchOf(db);
    expect(watch.due[0]!.reasons.map((r) => r.kind)).toEqual(["newer_source"]);
    expect(refreshItems(watch.due)[0]!.detail).toContain("Runners' Weekly");
    // A later sweep with it off (or a build without it) leaves the watch doc's `press` as it was.
    await sweep(db, { newerSourcesOn: false }, new Date(NOW.getTime() + 86_400_000));
    expect((await watchOf(db)).press).toEqual(watch.press);
  });
});
