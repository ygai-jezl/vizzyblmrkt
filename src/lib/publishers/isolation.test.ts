import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand search: a store whose every write is a spy, so a publisher's run can be shown to write none.
const search = vi.hoisted(() => {
  const writes = { putSource: vi.fn(), putManifest: vi.fn(), removeSource: vi.fn(), setStatus: vi.fn(), clear: vi.fn() };
  const store = { ...writes, getManifest: vi.fn(async () => null), listManifests: vi.fn(async () => []), vectorOf: vi.fn(async () => null), words: vi.fn(async () => []), meaning: vi.fn(async () => []), nearest: vi.fn(async () => []) };
  return { writes, store, searchStoreFor: vi.fn(() => store) };
});
vi.mock("@/lib/tenant/searchIndex", async (original) => ({ ...(await original<object>()), searchStoreFor: search.searchStoreFor }));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { UrlReadResult } from "@/lib/agents/gemini";
import { competitorArticlesNear, questionsNobodyCovers, readsThisMonth } from "@/lib/competitors/articles";
import { runArticleReads } from "@/lib/competitors/articleTick";
import { advanceCompetitor, type StepDeps as CompetitorStepDeps } from "@/lib/competitors/steps";
import { listCompetitors, monitorCompetitor, savePosts } from "@/lib/competitors/store";
import { usageThisMonth } from "@/lib/plans/meter";
import { monthlyLimit } from "@/lib/plans/limits";
import { competitorArticleSource } from "@/lib/search/family";
import { indexFamily } from "@/lib/search/familyIndex";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { parsePublisherArticle, publisherArticleId } from "@/lib/types/publisher";
import { agentReadPublishers } from "./agentApi";
import { publisherReadsThisMonth } from "./articleStore";
import { readDayPosts, writeDay } from "./days";
import { dayDocId, daysBefore, postHash } from "./posts";
import { runPublisherReads, type PublisherReadDeps } from "./reads";
import { publisherDetail, publisherSummaries } from "./read";
import { advancePublisher, type StepDeps } from "./steps";
import { removePublisher, watchPublisher } from "./store";
import { cleanSlotOf, runPublisherChecks } from "./tick";

/**
 * Publishers and competitors stay apart: a publisher's whole life (watch, setup read directly and
 * through Google, its subjects read from the brand map and matched by meaning, the first and a
 * daily check, matching what waits, the screens' reads, Vizzy's read, the job with its clean up,
 * stop watching) never reads or writes a competitor list or writes to brand search, and a
 * competitor's setup never touches a publisher list. ESLint keeps the imports apart too
 * (eslint.config.mjs): publishers use only the competitors' pure helpers.
 *
 * Publisher reads (PUBLISHER_ARTICLES_ENABLED) read the competitors' names and nothing else of
 * theirs, write no competitor list and no competitor entry in brand search, leave what the
 * competitor readers by meaning answer exactly as it was, and keep their meter and cap apart.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const W = "https://www.health-desk.example";
const G = "https://www.stride-notes.example";
const C = "https://www.acme-physio.example";
const COMPETITOR_LISTS = ["competitors", "competitor_pages", "competitor_posts", "competitor_changes", "competitor_articles"];
const PUBLISHER_LISTS = ["publishers", "publisher_days"];
const TICK = 120_000;

const feed = `<rss><channel><item><title>Running after 50</title><link>${W}/running/knees</link><pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate></item><item><title>Oats before a run</title><link>${W}/food/oats</link><pubDate>Mon, 30 Nov 2026 09:00:00 GMT</pubDate></item></channel></rss>`;
const pages: Record<string, { status?: number; body: string; type: string }> = {
  [`${W}/robots.txt`]: { body: "User-agent: *\n", type: "text/plain" },
  [`${W}/`]: { body: `<html><head><link rel="alternate" type="application/rss+xml" href="/feed/"></head></html>`, type: "text/html" },
  [`${W}/feed/`]: { body: feed, type: "application/rss+xml" },
  [`${G}/robots.txt`]: { status: 403, body: "<html>Forbidden</html>", type: "text/html" },
  [`${C}/robots.txt`]: { body: `User-agent: *\nSitemap: ${C}/sitemap.xml\n`, type: "text/plain" },
  [`${C}/sitemap.xml`]: { body: `<urlset><url><loc>${C}/</loc></url><url><loc>${C}/news/a</loc></url></urlset>`, type: "application/xml" },
};
const fakeFetch = (async (raw: string) => {
  const page = pages[raw.replace("https://acme-physio.example/", `${C}/`)];
  const res = page ? new Response(page.body, { status: page.status ?? 200, headers: { "content-type": page.type } }) : new Response("no", { status: 404 });
  Object.defineProperty(res, "url", { value: raw });
  return res;
}) as unknown as StepDeps["fetch"];

/** Through Google, for the site that turns readers away: its robots.txt, then its news sitemap. */
const readWithGoogle = vi.fn(async (prompt: string): Promise<UrlReadResult> => {
  const ok = (url: string, text: string) => ({ text, retrieved: [{ url, status: "URL_RETRIEVAL_STATUS_SUCCESS" }] }) as unknown as UrlReadResult;
  if (prompt.includes("robots.txt")) return ok(`${G}/robots.txt`, `User-agent: *\nSitemap: ${G}/news-sitemap.xml`);
  return ok(`${G}/news-sitemap.xml`, `KIND: urlset\n${G}/running/knee-pain 2026-12-01\n${G}/food/what-to-eat 2026-11-30\n${G}/sleep/naps 2026-11-29`);
});
const usage = { check: vi.fn(async () => ({ ok: true })), recordModel: vi.fn(async () => undefined), recordSearches: vi.fn(async () => undefined), recordImages: vi.fn(async () => undefined) };

let t: number;
/** Made-up meaning: a title about running points at Running. */
const embed = vi.fn(async (items: Array<{ content: string; title?: string }>, _region: string, task: string) =>
  items.map((it) => (task === "RETRIEVAL_DOCUMENT" ? [1, 0] : /run|knee/i.test(it.content) ? [1, 0] : [0, 1])),
);
/** It fails first, so some posts wait and are matched later. */
let embedDown = true;
const flaky = vi.fn(async (...args: Parameters<typeof embed>) => {
  if (embedDown) throw new Error("down");
  return embed(...args);
});

beforeEach(() => {
  t = Date.parse("2026-12-02T12:00:00Z");
  embedDown = true;
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
  vi.stubEnv("COMPETITORS_GOOGLE_READER_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
  vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
  vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

const calls = (db: FakeFirestore, lists: string[]) => Object.fromEntries(lists.map((l) => [l, db.collectionCalls(l)]));

describe("publishers and competitors stay apart", () => {
  it("a publisher's whole life never touches a competitor list, and writes nothing to brand search", async () => {
    const db = new FakeFirestore();
    db.seed("brand_maps", "bm_ten_A", { tenantId: "ten_A", rev: 1, identity: { name: "Acme Physio" }, subjects: [{ id: "sub_runs01", name: "Running", questions: [{ id: "q_runs01", text: "How do I start running?" }] }], names: [] });
    const deps: StepDeps = { db, fetch: fakeFetch, clock: () => t, now: () => new Date(t), embed: flaky, readWithGoogle, usage: usage as unknown as StepDeps["usage"] };
    const direct = await watchPublisher(ctx, { address: `${W}/` }, deps);
    const google = await watchPublisher(ctx, { address: `${G}/` }, deps);
    if (!direct.ok || !google.ok) throw new Error("watch failed");
    expect((await advancePublisher(ctx, direct.value.id, t + 60_000, deps))!.status).toBe("watching");
    expect((await advancePublisher(ctx, google.value.id, t + 60_000, deps))!).toMatchObject({ status: "watching", reader: "google" });
    // Meaning was down: everything waits. Then it's back, and the job's spare time matches them.
    expect((await readDayPosts(ctx, ["2026-12-01"], { db })).flatMap((d) => Object.values(d.posts)).every((p) => p.s === null)).toBe(true);
    embedDown = false;
    t = Math.floor(t / (15 * TICK)) * 15 * TICK + 15 * TICK;
    const listTenants = async () => [{ id: "ten_A", region: "us" } as never];
    await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants });
    expect((await readDayPosts(ctx, ["2026-12-01"], { db })).flatMap((d) => Object.values(d.posts)).every((p) => p.s !== null)).toBe(true);
    // A daily check, the screens and Vizzy.
    t += 86_400_000;
    await advancePublisher(ctx, direct.value.id, t + 60_000, deps);
    await publisherSummaries(ctx, { ...deps, nowMs: t });
    await publisherDetail(ctx, direct.value.id, { ...deps, nowMs: t });
    await agentReadPublishers(ctx, { db, nowMs: t });
    // The job in the brand's clean up slot, with an old day to delete.
    t = t + ((cleanSlotOf("ten_A") - (Math.floor(t / TICK) % 720) + 720) % 720) * TICK;
    db.seed("publisher_days", dayDocId("ten_A", daysBefore(t, 120)), { tenantId: "ten_A", day: daysBefore(t, 120), posts: {}, c: {} });
    expect((await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants })).cleaned).toBe(1);
    await removePublisher(ctx, direct.value.id, deps);
    await removePublisher(ctx, google.value.id, deps);

    expect(db.collectionCalls("publishers")).toBeGreaterThan(0);
    expect(db.collectionCalls("publisher_days")).toBeGreaterThan(0);
    expect(readWithGoogle).toHaveBeenCalled();
    expect(flaky).toHaveBeenCalled();
    expect(calls(db, COMPETITOR_LISTS)).toEqual(Object.fromEntries(COMPETITOR_LISTS.map((l) => [l, 0])));
    for (const [name, write] of Object.entries(search.writes)) expect(write, name).not.toHaveBeenCalled();
    expect(db.collectionCalls("brand_map_vectors")).toBe(0);
  });

  it("a competitor's setup never touches a publisher list", async () => {
    const db = new FakeFirestore();
    const deps: CompetitorStepDeps = { db, fetch: fakeFetch, generate: vi.fn(async () => null), grounded: vi.fn(async () => null) };
    const r = await monitorCompetitor(ctx, { website: "acme-physio.example", name: "Acme Physio" }, deps);
    if (!r.ok) throw new Error(r.error);
    await advanceCompetitor(ctx, r.value.competitor.id, Date.now() + 60_000, deps);
    await listCompetitors(ctx, deps);
    expect(db.collectionCalls("competitors")).toBeGreaterThan(0);
    expect(calls(db, PUBLISHER_LISTS)).toEqual({ publishers: 0, publisher_days: 0 });
  });
});

// ---------------------------------------------------------------------------------------------
// Publisher reads (PUBLISHER_ARTICLES_ENABLED): reading the press never touches what competitors are.
// ---------------------------------------------------------------------------------------------

describe("publisher reads and competitors stay apart", () => {
  const T = Date.parse("2026-12-02T12:00:00Z");
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i % 7}`).join(" ");
  const html = (title: string, body: string) => `<html><head><title>${title}</title></head><body><article><h2>Why</h2><p>${body} ${words(200)}</p></article></body></html>`;
  const ANSWER = {
    summary: "Older runners can keep running with care.",
    question: "Is running bad for my knees after 50?",
    angle: "Rest days help.",
    format: "research",
    stage: "awareness",
    subjectIds: ["sub_runs01"],
    reader: { roles: ["Runners"], companies: "", pains: [] },
    stats: [{ figure: "1 in 3", about: "runners with knee pain", quote: "1 in 3 runners over 50 reported knee pain in our reader survey.", kind: "result", theirOwn: true, sourceLink: 0 }],
    links: [],
    ctas: [],
    productsPushed: [],
    points: ["Start slowly on soft ground", "Rest days help knees"],
  };
  const MAP = { rev: 1, identity: { name: "Acme Physio" }, subjects: [{ id: "sub_runs01", name: "Running", questions: [] }], names: [] };
  const tenantA = { id: "ten_A", tenantName: "Acme Physio", region: "us", grantedFeatures: [] } as never;
  /** Made-up meaning: about knees or running points one way, about sleep the other. */
  const embedSearch = vi.fn(async (items: Array<{ content: string }>) => items.map((it) => (/sleep|nap/i.test(it.content) ? [0, 1] : [1, 0])));
  let web: Map<string, { body: string; type?: string; status?: number }>;
  const fetchWeb = (async (raw: string) => {
    const page = web.get(raw);
    const res = page ? new Response(page.body, { status: page.status ?? 200, headers: { "content-type": page.type ?? "text/html" } }) : new Response("no", { status: 404 });
    Object.defineProperty(res, "url", { value: raw });
    return res;
  }) as unknown as StepDeps["fetch"];

  beforeEach(() => {
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    vi.stubEnv("COMPETITOR_ARTICLES_ENABLED", "true");
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    web = new Map([
      [`${W}/robots.txt`, { body: "User-agent: *\n", type: "text/plain" }],
      [`${C}/robots.txt`, { body: "User-agent: *\n", type: "text/plain" }],
      [`${W}/running/knees`, { body: html("Running after 50", "1 in 3 runners over 50 reported knee pain in our reader survey. Heel Clinic and Acme Physio agree.") }],
      [`${C}/news/sleep`, { body: html("Sleep and recovery", "Sleep helps recovery, our clients say.") }],
    ]);
  });
  afterEach(() => vi.restoreAllMocks());

  /** A brand with one competitor (Heel Clinic, which has read one article) and one publisher with one post on a subject. */
  async function brand() {
    const db = new FakeFirestore();
    const index = new MemorySearchIndex();
    db.seed("brand_maps", "bm_ten_A", { tenantId: "ten_A", ...MAP });
    db.seed("competitors", "cmp_heelclinic01", { tenantId: "ten_A", name: "Heel Clinic", site: "heel-clinic.example", status: "watching", createdAt: "2026-11-01T00:00:00Z" });
    db.seed("publishers", "pub_aaaaaaaaaaaa", { tenantId: "ten_A", name: "The Health Desk", address: `${W}/`, site: "health-desk.example", feedUrl: `${W}/feed/`, status: "watching", reader: "direct", createdAt: "2026-11-01T00:00:00Z" });
    const url = `${W}/running/knees`;
    await writeDay(ctx, "2026-12-01", { [postHash(url)]: { t: "Running after 50", ps: ["pub_aaaaaaaaaaaa"], s: ["sub_runs01"], u: url } }, new Date(T).toISOString(), { db });
    const deps: PublisherReadDeps = { db, fetch: fetchWeb, clock: () => T, now: () => new Date(T), generate: vi.fn(async () => JSON.stringify(ANSWER)), search: index.storeFor(ctx), embed: embedSearch as never };
    return { db, index, deps, id: publisherArticleId("pub_aaaaaaaaaaaa", postHash(url)) };
  }

  it("a full publisher read writes no competitor list and no competitor entry in brand search, reading only the competitors' names", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    const { db, index, deps, id } = await brand();
    const before = JSON.stringify(db.dump("competitors"));
    const r = await runPublisherReads([tenantA], { deadlineMs: T + 40_000 }, deps);
    expect(r).toMatchObject({ started: 1, read: 1 });
    // The competitors' names were read, never written; no other competitor list was opened.
    expect(JSON.stringify(db.dump("competitors"))).toBe(before);
    expect(db.writeCountFor("competitors", "cmp_heelclinic01")).toBe(0);
    for (const list of COMPETITOR_LISTS.filter((l) => l !== "competitors")) expect(db.collectionCalls(list), list).toBe(0);
    expect(db.collectionCalls("brand_map_vectors")).toBe(0);
    // Brand search holds it under its own kind only.
    expect((await index.storeFor(ctx).listManifests()).map((m) => m.kind)).toEqual(["publisher"]);
    // The press naming a watched competitor is found by code, from its name.
    const kept = parsePublisherArticle({ id, ...db.raw("publisher_articles", id) })!;
    expect(kept.mentions).toEqual({ you: ["Acme Physio"], others: ["Heel Clinic"], products: [] });
  });

  it("produces points for publishers with COMPETITOR_COVERAGE_ENABLED off", async () => {
    vi.stubEnv("COMPETITOR_COVERAGE_ENABLED", "");
    const { db, deps, id } = await brand();
    await runPublisherReads([tenantA], { deadlineMs: T + 40_000 }, deps);
    expect(parsePublisherArticle({ id, ...db.raw("publisher_articles", id) })?.points).toEqual(["Start slowly on soft ground", "Rest days help knees"]);
  });

  it("leaves questionsNobodyCovers and competitorArticlesNear exactly as they are, with publisher articles indexed", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_COMPETITOR_READS_ENABLED", "true");
    const { db, index, deps } = await brand();
    // One competitor article, about sleep, read and in brand search under competitor.
    db.seed("competitor_articles", "art_sleep01", { tenantId: "ten_A", competitorId: "cmp_heelclinic01", status: "read", title: "Sleep and recovery", summary: "Sleep helps recovery.", question: "Does sleep help recovery?", angle: "Rest more.", readMonth: "2026-12" });
    await indexFamily(ctx, [competitorArticleSource({ id: "cmp_heelclinic01", name: "Heel Clinic" }, { id: "art_sleep01", title: "Sleep and recovery", summary: "Sleep helps recovery.", question: "Does sleep help recovery?", angle: "Rest more." }, { family: true })!], { search: index.storeFor(ctx), embedSearch: embedSearch as never });
    const family = { db, search: index.storeFor(ctx), embedSearch: embedSearch as never };
    const questions = [
      { id: "q_knees", text: "Is running bad for my knees?" },
      { id: "q_sleep", text: "Does a nap help recovery?" },
    ];
    const ask = async () => ({
      uncovered: await questionsNobodyCovers(ctx, questions, 0.8, family),
      nearKnees: (await competitorArticlesNear(ctx, "running knees", { limit: 5, minSim: 0.8 }, family))?.map((x) => [x.article.id, x.sim]),
      nearAll: (await competitorArticlesNear(ctx, "running knees", { limit: 5 }, family))?.map((x) => [x.article.id, x.sim]),
    });
    const without = await ask();
    expect(without.uncovered).toEqual(["q_knees"]);
    // A publisher article on knees is read and indexed: nearest a knees question, but under its own kind.
    expect(await runPublisherReads([tenantA], { deadlineMs: T + 40_000 }, deps)).toMatchObject({ read: 1 });
    expect((await index.storeFor(ctx).listManifests()).map((m) => m.kind).sort()).toEqual(["competitor", "publisher"]);
    expect(await ask()).toEqual(without);
  });

  it("keeps the two meters and caps apart: a competitor read never counts as a publisher read, and the reverse", async () => {
    const { db, deps } = await brand();
    const r = await monitorCompetitor(ctx, { website: "acme-physio.example", name: "Rival Physio" }, { db });
    if (!r.ok) throw new Error(r.error);
    await forTenant(ctx, db).competitors.update(r.value.competitor.id, {
      status: "watching",
      stage: null,
      reader: "direct",
      news: { url: `${C}/news`, feedUrl: null, chosenBy: "manual", baselineAt: "2026-11-10T00:00:00.000Z", checkedAt: null },
      lastPostsCheckAt: "2026-11-10T00:00:00.000Z",
    } as never);
    await savePosts(ctx, r.value.competitor.id, [{ url: `${C}/news/sleep`, title: "Sleep and recovery", description: "", publishedAt: "2026-11-30", firstSeenAt: "2026-11-10T00:00:00.000Z", baseline: true }], { db });
    const meters = async () => usageThisMonth(ctx, { db, now: () => new Date(T) });
    const competitorTick = { db, fetch: fetchWeb, clock: () => T, now: () => new Date(T), generate: vi.fn(async () => JSON.stringify(ANSWER)), embed: vi.fn(async (items: unknown[]) => items.map(() => [0.1, 0.2])), listTenants: async () => [{ id: "ten_A", tenantName: "Acme Physio", region: "us", grantedFeatures: [] } as never] };
    expect(await runArticleReads({ deadlineMs: T + 40_000 }, competitorTick)).toMatchObject({ read: 1 });
    expect(await readsThisMonth(ctx, { db, now: () => new Date(T) })).toBe(1);
    expect(await publisherReadsThisMonth(ctx, { db, clock: () => T })).toBe(0);
    expect((await meters()).competitor_reads?.total).toBe(1);
    expect((await meters()).publisher_reads).toBeUndefined();
    expect(await runPublisherReads([tenantA], { deadlineMs: T + 40_000 }, deps)).toMatchObject({ read: 1 });
    expect(await readsThisMonth(ctx, { db, now: () => new Date(T) })).toBe(1);
    expect(await publisherReadsThisMonth(ctx, { db, clock: () => T })).toBe(1);
    expect((await meters()).competitor_reads?.total).toBe(1);
    expect((await meters()).publisher_reads?.total).toBe(1);
    // The caps are their own: a brand's publisher cap never moves its competitor cap.
    expect(monthlyLimit({ featureLimits: { publisher_articles: 1 } } as never, "competitor_articles")).toBe(200);
    expect(monthlyLimit({ featureLimits: { competitor_articles: 1 } } as never, "publisher_articles")).toBe(80);
  });
});
