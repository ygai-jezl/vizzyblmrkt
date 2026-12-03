import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Brand search: an in-memory index stands in (publisher articles are indexed under their own kind).
vi.mock("@/lib/tenant/searchIndex", async (original) => (await import("@/lib/search/testing/memorySearch")).withMemorySearch(await original<object>()));
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandMap } from "@/lib/types/brandMap";
import type { Tenant } from "@/lib/types/tenant";
import type { UrlReadResult } from "@/lib/agents/gemini";
import { meterMonth, usageMeterId, usageThisMonth } from "@/lib/plans/meter";
import { parsePublisher, parsePublisherArticle, publisherArticleId, type Publisher, type PublisherArticle, type PublisherDayPost } from "@/lib/types/publisher";
import { readBrandState } from "./brandState";
import { writeDay } from "./days";
import { daysBefore, postHash } from "./posts";
import { queuedPosts, READS_PER_TICK, runPublisherReads, type PublisherReadDeps } from "./reads";
import { runPublisherChecks } from "./tick";

/**
 * Publisher reads against made-up publishers: the posts matched to the brand's subjects are read
 * newest first, two a run, each once, within the brand's monthly reads, and kept apart.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = Date.parse("2026-12-02T12:00:00Z");
const TODAY = "2026-12-02";
const W = "https://www.health-desk.example";
const G = "https://www.stride-notes.example";
const PUB = "pub_aaaaaaaaaaaa";
const PAUSED = "pub_pppppppppppp";
const GOOGLE = "pub_gggggggggggg";

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i % 7}`).join(" ");
const page = (title: string, extra = "") =>
  `<html><head><title>${title}</title></head><body><article><h2>Why</h2><p>1 in 3 runners over 50 reported knee pain in our reader survey. ${extra} ${words(200)}</p><p>Heel Clinic says rest days help, and so does Acme Physio.</p></article></body></html>`;

const ANSWER = {
  summary: "Older runners can keep running with care.",
  question: "Is running bad for my knees after 50?",
  angle: "Running is fine with rest days.",
  newTopic: "",
  format: "research",
  stage: "awareness",
  subjectIds: ["sub_runs01", "sub_made_up"],
  reader: { roles: ["Runners"], companies: "Club runners", pains: ["Knee pain"] },
  stats: [{ figure: "1 in 3", about: "Runners over 50 with knee pain", quote: "1 in 3 runners over 50 reported knee pain in our reader survey.", kind: "result", theirOwn: true, sourceLink: 0 }],
  links: [],
  ctas: [],
  productsPushed: [],
  points: ["Start slowly on soft ground", "Rest days help knees", "1 in 3 runners hurt"],
};

const MAP = {
  rev: 1,
  identity: { name: "Acme Physio", category: "", statement: "", isNot: [], avoid: [], site: "", profiles: [], categorySameAs: [] },
  subjects: [{ id: "sub_runs01", name: "Running", home: null, questions: [] }],
  names: [],
} as unknown as BrandMap;

const tenant = (id: string, extra: Partial<Tenant> = {}) => ({ id, tenantName: "Acme Physio", region: "us", grantedFeatures: [], ...extra }) as unknown as Tenant;

type Page = { status?: number; body: string; type?: string };
let web: Map<string, Page>;
let db: FakeFirestore;
let t: number;
let generate: ReturnType<typeof vi.fn>;
let deps: PublisherReadDeps;

const fetch = (async (url: string) => {
  const p = web.get(url);
  const res = p ? new Response(p.body, { status: p.status ?? 200, headers: { "content-type": p.type ?? "text/html" } }) : new Response("no", { status: 404 });
  Object.defineProperty(res, "url", { value: url });
  return res;
}) as unknown as PublisherReadDeps["fetch"];

function seedPublisher(ctx: TenantContext, id: string, extra: Record<string, unknown> = {}) {
  db.seed("publishers", id, {
    tenantId: ctx.tenantId,
    name: "The Health Desk",
    address: `${W}/`,
    site: "health-desk.example",
    feedUrl: `${W}/feed/`,
    feedKind: "feed",
    reader: "direct",
    status: "watching",
    nextCheckAt: new Date(NOW + 86_400_000).toISOString(),
    lastCheckAt: new Date(NOW - 3_600_000).toISOString(),
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    ...extra,
  });
}

/** A post on a day, carried by a publisher, matched to `s` (null: waiting to be matched). */
async function post(ctx: TenantContext, day: string, slug: string, s: string[] | null, publisher = PUB, site = W) {
  const url = `${site}/running/${slug}`;
  const p: PublisherDayPost = { t: `About ${slug}`, ps: [publisher], s, u: url };
  await writeDay(ctx, day, { [postHash(url)]: p }, new Date(t).toISOString(), { db });
  web.set(url, { body: page(`About ${slug}`) });
  return publisherArticleId(publisher, postHash(url));
}

const article = async (id: string, ctx: TenantContext = A): Promise<PublisherArticle | null> => parsePublisherArticle(await forTenant(ctx, db).publisherArticles.getById(id));
const run = (tenants: Tenant[] = [tenant("ten_A")], extra: Partial<PublisherReadDeps> = {}) => runPublisherReads(tenants, { deadlineMs: t + 40_000 }, { ...deps, ...extra });

beforeEach(() => {
  t = NOW;
  db = new FakeFirestore();
  web = new Map([
    [`${W}/robots.txt`, { body: "User-agent: *\nDisallow: /private\n", type: "text/plain" }],
    [`${G}/robots.txt`, { body: "User-agent: *\n", type: "text/plain" }],
  ]);
  generate = vi.fn(async () => JSON.stringify(ANSWER));
  deps = {
    db,
    fetch,
    clock: () => t,
    now: () => new Date(t),
    generate,
    loadMap: async () => MAP,
    competitorNames: async () => ["Heel Clinic"],
    embed: vi.fn(async (items: Array<{ content: string }>) => items.map(() => [1, 0])),
  };
  seedPublisher(A, PUB);
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
  vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("publisher reads", () => {
  it("does nothing with the switch off, and the publishers job reads as before", async () => {
    await post(A, TODAY, "knees", ["sub_runs01"]);
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "");
    expect(await run()).toEqual({ brands: 0, idle: 0, queued: 0, started: 0, read: 0, again: 0, skipped: 0, failed: 0 });
    const job = await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants: async () => [tenant("ten_A")], memory: () => ({ heapUsed: 0 }) });
    expect(job).not.toHaveProperty("articles");
    expect(db.collectionCalls("publisher_articles")).toBe(0);
    expect(generate).not.toHaveBeenCalled();
    // Needs Publishers too.
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    vi.stubEnv("PUBLISHERS_ENABLED", "");
    expect((await run()).started).toBe(0);
  });

  it("reads the newest matched posts first, two a run, and keeps what they say", async () => {
    const older = await post(A, daysBefore(NOW, 3), "older", ["sub_runs01"]);
    const knees = await post(A, TODAY, "knees", ["sub_runs01"]);
    const hips = await post(A, daysBefore(NOW, 1), "hips", ["sub_runs01"]);
    expect(await run()).toMatchObject({ brands: 1, started: READS_PER_TICK, read: 2 });
    expect((await article(older))).toBeNull();
    const a = (await article(knees))!;
    expect(a).toMatchObject({
      status: "read",
      publisherId: PUB,
      day: TODAY,
      title: "About knees",
      readBy: "direct",
      readMonth: "2026-12",
      version: 1,
      attempts: 1,
      question: "Is running bad for my knees after 50?",
      subjectIds: ["sub_runs01"],
      // Our words only: never a figure.
      points: ["Start slowly on soft ground", "Rest days help knees"],
      stats: [{ figure: "1 in 3", about: "Runners over 50 with knee pain", quote: "1 in 3 runners over 50 reported knee pain in our reader survey.", theirOwn: true, source: null }],
      mentions: { you: ["Acme Physio"], others: ["Heel Clinic"], products: [] },
      leaseId: null,
    });
    expect(a.words).toBeGreaterThan(150);
    expect((await article(hips))?.status).toBe("read");
    // The publishers' own prompt, with its points, whatever COMPETITOR_COVERAGE_ENABLED says.
    const prompt = String((generate.mock.calls[0] as unknown[])[0]);
    expect(prompt).toContain("Publication: The Health Desk");
    expect(prompt).toContain("- points: up to 8 of the main points");
    // The next run takes the older one, and then there is nothing left.
    expect(await run()).toMatchObject({ started: 1, read: 1 });
    expect((await article(older))?.status).toBe("read");
    expect(await run()).toMatchObject({ queued: 0, started: 0 });
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it("reads only posts matched to a subject, of publishers still watching, and lets a post older than 30 days age out", async () => {
    seedPublisher(A, PAUSED, { status: "paused" });
    const none = await post(A, TODAY, "none", []);
    const waiting = await post(A, TODAY, "waiting", null);
    const paused = await post(A, TODAY, "paused", ["sub_runs01"], PAUSED);
    const old = await post(A, daysBefore(NOW, 30), "old", ["sub_runs01"]);
    const kept = await post(A, daysBefore(NOW, 29), "kept", ["sub_runs01"]);
    const r = await run();
    expect(r).toMatchObject({ queued: 1, started: 1, read: 1 });
    expect((await article(kept))?.status).toBe("read");
    for (const id of [none, waiting, paused, old]) expect(await article(id), id).toBeNull();
    // A post matched later is read then.
    await writeDay(A, TODAY, { [waiting.slice(-16)]: { t: "About waiting", ps: [PUB], s: ["sub_runs01"], u: `${W}/running/waiting` } }, new Date(t).toISOString(), { db });
    expect(await run()).toMatchObject({ started: 1, read: 1 });
    expect((await article(waiting))?.status).toBe("read");
  });

  it("never reads a post twice, and marks a day done so its posts aren't read again until a new one is matched", async () => {
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await run();
    expect(await run()).toMatchObject({ queued: 0, started: 0 });
    expect((await readBrandState(A, { db }))?.readDone).toEqual({ [TODAY]: `${PUB}:1` });
    // A done day isn't read again: its posts stay unread by the queue.
    const reads = db.collectionCalls("publisher_days");
    expect(await queuedPosts(A, [{ id: PUB } as never], t, 5, deps)).toEqual([]);
    // The counters of the two months the 30 days span, and the state record: no day's posts.
    expect(db.collectionCalls("publisher_days") - reads).toBe(3);
    // Days later, its lease long gone: still never read again.
    t += 5 * 86_400_000;
    expect((await run()).started).toBe(0);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("passes over an idle brand for one small read a run until its publishers move, and looks anyway on its own tick", async () => {
    const { refreshBrandDue } = await import("./brandState");
    const { isReadLookTick, IDLE_LOOK_EVERY } = await import("./reads");
    // A tick that isn't the brand's own look.
    while (isReadLookTick("ten_A", t)) t += 120_000;
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await refreshBrandDue(A, { db });
    await run();
    // The next look finds nothing left: the brand is idle at its publishers' mark.
    expect(await run()).toMatchObject({ brands: 1, started: 0 });
    const state = (await readBrandState(A, { db }))!;
    expect(state.readIdle).toBe(state.postsMark);
    const calls = () => ["publisher_days", "publisher_articles", "publishers"].map((c) => db.collectionCalls(c));
    const [days, articles, publishers] = calls();
    expect(await run()).toMatchObject({ brands: 0, idle: 1, started: 0 });
    // One small read: its state record, and nothing else.
    expect(calls()).toEqual([days! + 1, articles, publishers]);
    // A check moves its publisher (its next check, a new post): looked at, and read.
    await post(A, TODAY, "hips", ["sub_runs01"]);
    await forTenant(A, db).publishers.update(PUB, { nextCheckAt: new Date(t + 2 * 86_400_000).toISOString() });
    await refreshBrandDue(A, { db });
    expect(await run()).toMatchObject({ brands: 1, idle: 0, started: 1 });
    // Idle again, it is looked at anyway on its own tick, once in IDLE_LOOK_EVERY.
    await run();
    expect(await run()).toMatchObject({ idle: 1 });
    while (!isReadLookTick("ten_A", t)) t += 120_000;
    expect(await run()).toMatchObject({ brands: 1, idle: 0 });
    expect(IDLE_LOOK_EVERY).toBe(15);
  });

  it("never starts more than two reads a run, with brands looked at side by side", async () => {
    for (const id of ["ten_B", "ten_C", "ten_D"]) {
      const ctx = { tenantId: id, region: "us", source: "system" } as TenantContext;
      const pub = `pub_${id.slice(-1).toLowerCase().repeat(12)}`;
      seedPublisher(ctx, pub);
      await post(ctx, TODAY, `${id}-a`, ["sub_runs01"], pub);
      await post(ctx, TODAY, `${id}-b`, ["sub_runs01"], pub);
    }
    const r = await run([tenant("ten_B"), tenant("ten_C"), tenant("ten_D")]);
    expect(r.started).toBe(READS_PER_TICK);
    expect(generate).toHaveBeenCalledTimes(READS_PER_TICK);
  });

  it("reads a day again when one publisher's posts on your subjects move, even if the day's total doesn't", async () => {
    seedPublisher(A, "pub_bbbbbbbbbbbb", { name: "Health Desk Running" });
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await run();
    // The next look finds nothing left that day, and marks it done.
    await run();
    expect((await readBrandState(A, { db }))?.readDone[TODAY]).toBe(`${PUB}:1`);
    // The first publisher is paused, and the other has a new post on your subjects that day: one each way.
    await forTenant(A, db).publishers.update(PUB, { status: "paused" });
    const hips = await post(A, TODAY, "hips", ["sub_runs01"], "pub_bbbbbbbbbbbb");
    expect(await run()).toMatchObject({ started: 1, read: 1 });
    expect((await article(hips))?.status).toBe("read");
    await run();
    expect((await readBrandState(A, { db }))?.readDone[TODAY]).toBe("pub_bbbbbbbbbbbb:1");
  });

  it("reads a post carried by two publishers once, under the first that is watched", async () => {
    seedPublisher(A, "pub_bbbbbbbbbbbb", { name: "Health Desk Running" });
    const url = `${W}/running/shared`;
    web.set(url, { body: page("Shared") });
    await writeDay(A, TODAY, { [postHash(url)]: { t: "Shared", ps: [PUB, "pub_bbbbbbbbbbbb"], s: ["sub_runs01"], u: url } }, new Date(t).toISOString(), { db });
    expect(await run()).toMatchObject({ started: 1, read: 1 });
    expect(await run()).toMatchObject({ started: 0 });
    expect(db.dump("publisher_articles").map((d) => d.publisherId)).toEqual([PUB]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("never reads a post again under another publisher once the one it was read under is paused, or gone", async () => {
    seedPublisher(A, "pub_bbbbbbbbbbbb", { name: "Health Desk Running" });
    const url = `${W}/running/shared`;
    web.set(url, { body: page("Shared") });
    await writeDay(A, TODAY, { [postHash(url)]: { t: "Shared", ps: [PUB, "pub_bbbbbbbbbbbb"], s: ["sub_runs01"], u: url } }, new Date(t).toISOString(), { db });
    await run();
    await forTenant(A, db).publishers.update(PUB, { status: "paused" });
    expect(await run()).toMatchObject({ started: 0 });
    await forTenant(A, db).publishers.update(PUB, { status: "needs_you" });
    expect(await run()).toMatchObject({ started: 0 });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(db.dump("publisher_articles")).toHaveLength(1);
  });

  it("reads a post with no date once, though two publishers counted it on two days", async () => {
    seedPublisher(A, "pub_bbbbbbbbbbbb", { name: "Health Desk Running" });
    const url = `${W}/running/undated`;
    web.set(url, { body: page("Undated") });
    await writeDay(A, daysBefore(NOW, 2), { [postHash(url)]: { t: "Undated", ps: ["pub_bbbbbbbbbbbb"], s: ["sub_runs01"], u: url } }, new Date(t).toISOString(), { db });
    await writeDay(A, TODAY, { [postHash(url)]: { t: "Undated", ps: [PUB], s: ["sub_runs01"], u: url } }, new Date(t).toISOString(), { db });
    // One run: the same post on two days is one post.
    expect(await run()).toMatchObject({ started: 1 });
    // Later runs: its record, made under the other publisher on the other day, holds it.
    t += 3_600_000;
    expect(await run()).toMatchObject({ started: 0 });
    expect(generate).toHaveBeenCalledTimes(1);
    // And when the first run saw only the older day, the newer copy finds its record by id.
    const other = `${W}/running/undated-2`;
    web.set(other, { body: page("Undated 2") });
    await writeDay(A, daysBefore(NOW, 2), { [postHash(other)]: { t: "Undated 2", ps: ["pub_bbbbbbbbbbbb"], s: ["sub_runs01"], u: other } }, new Date(t).toISOString(), { db });
    expect(await run()).toMatchObject({ started: 1 });
    await writeDay(A, TODAY, { [postHash(other)]: { t: "Undated 2", ps: [PUB], s: ["sub_runs01"], u: other } }, new Date(t).toISOString(), { db });
    expect(await run()).toMatchObject({ started: 0 });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("stops at the brand's monthly cap: the plan's publisher reads with the watch limits on, else 80", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    const seedRead = (n: number) => {
      for (let i = 0; i < n; i += 1) {
        const hash = i.toString(16).padStart(16, "0");
        db.seed("publisher_articles", publisherArticleId(PUB, hash), { tenantId: "ten_A", publisherId: PUB, hash, status: "read", readMonth: "2026-12", day: daysBefore(NOW, 40) });
      }
    };
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await post(A, TODAY, "hips", ["sub_runs01"]);
    seedRead(79);
    // No watch limits: the default 80, so one read is left.
    expect(await run([tenant("ten_A", { orgPlan: "ultra" })])).toMatchObject({ started: 1 });
    expect(await run([tenant("ten_A", { orgPlan: "ultra" })])).toMatchObject({ started: 0 });
    // With the watch limits, Ultra reads 80 too; a brand's own cap comes first.
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(await run([tenant("ten_A", { orgPlan: "ultra" })])).toMatchObject({ started: 0 });
    expect(await run([tenant("ten_A", { orgPlan: "ultra", featureLimits: { publisher_articles: 81 } })])).toMatchObject({ started: 1 });
    // Free reads 10 a month: far past it, nothing.
    await post(A, TODAY, "ankles", ["sub_runs01"]);
    expect(await run([tenant("ten_A", { orgPlan: "free" })])).toMatchObject({ started: 0 });
  });

  it("reads 10 a month on Free and 20 on Pro with the watch limits on", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    for (let i = 0; i < 9; i += 1) {
      const hash = (i + 100).toString(16).padStart(16, "0");
      db.seed("publisher_articles", publisherArticleId(PUB, hash), { tenantId: "ten_A", publisherId: PUB, hash, status: "read", readMonth: "2026-12", day: daysBefore(NOW, 40) });
    }
    for (const slug of ["a", "b", "c", "d"]) await post(A, TODAY, slug, ["sub_runs01"]);
    expect(await run([tenant("ten_A", { orgPlan: "free" })])).toMatchObject({ started: 1 });
    expect(await run([tenant("ten_A", { orgPlan: "free" })])).toMatchObject({ started: 0 });
    expect(await run([tenant("ten_A", { orgPlan: "pro" })])).toMatchObject({ started: 2 });
  });

  it("never gives the month's reads back when a publisher is stopped and watched again", async () => {
    const { removePublisher } = await import("./store");
    const { publisherReadsUsed } = await import("./articleStore");
    const capped = [tenant("ten_A", { featureLimits: { publisher_articles: 2 } })];
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await post(A, TODAY, "hips", ["sub_runs01"]);
    expect(await run(capped)).toMatchObject({ started: 2 });
    expect(await publisherReadsUsed(A, { db, clock: () => t })).toBe(2);
    // Stop watching: its articles go, but the month's two reads stay counted.
    expect((await removePublisher(A, PUB, { db })).ok).toBe(true);
    expect(db.dump("publisher_articles")).toEqual([]);
    expect(await publisherReadsUsed(A, { db, clock: () => t })).toBe(2);
    expect((await readBrandState(A, { db }))?.readsByMonth).toEqual({ "2026-12": 2 });
    // Watched again (a new publisher, the same posts): nothing more is read this month.
    seedPublisher(A, "pub_dddddddddddd");
    await post(A, TODAY, "ankles", ["sub_runs01"], "pub_dddddddddddd");
    expect(await run(capped)).toMatchObject({ started: 0 });
    expect(generate).toHaveBeenCalledTimes(2);
    // Next month the count starts again.
    t = Date.parse("2027-01-02T12:00:00Z");
    await post(A, "2027-01-02", "january", ["sub_runs01"], "pub_dddddddddddd");
    expect(await run(capped)).toMatchObject({ started: 1 });
  });

  it("keeps nothing, and puts nothing in brand search, for a read whose publisher was stopped meanwhile", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    const { testSearchIndex } = await import("@/lib/search/testing/memorySearch");
    const { removePublisher } = await import("./store");
    const entries = async () => (await testSearchIndex.storeFor({ tenantId: "ten_A" }).listManifests()).map((m) => m.ref);
    // Stopped while the model read the page.
    const knees = await post(A, TODAY, "knees", ["sub_runs01"]);
    generate.mockImplementationOnce(async () => {
      await removePublisher(A, PUB, { db });
      return JSON.stringify(ANSWER);
    });
    expect(await run()).toMatchObject({ started: 1, skipped: 1, read: 0 });
    expect(await article(knees)).toBeNull();
    expect(await entries()).toEqual([]);
    // Stopped while its meaning went into brand search: its record and entry go at the end.
    seedPublisher(A, "pub_eeeeeeeeeeee");
    const hips = await post(A, TODAY, "hips", ["sub_runs01"], "pub_eeeeeeeeeeee");
    const embed = deps.embed as ReturnType<typeof vi.fn>;
    embed.mockImplementationOnce(async (items: Array<{ content: string }>) => {
      await forTenant(A, db).publishers.delete("pub_eeeeeeeeeeee");
      return items.map(() => [1, 0]);
    });
    expect(await run()).toMatchObject({ started: 1, skipped: 1 });
    expect(await article(hips)).toBeNull();
    expect(await entries()).toEqual([]);
    expect(db.dump("publisher_articles")).toEqual([]);
  });

  it("stops watching even when its articles can't be removed for a moment, and the daily clean up removes them", async () => {
    const { removePublisher } = await import("./store");
    const { cleanArticlesLeft } = await import("./articleIndex");
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await run();
    expect(db.dump("publisher_articles")).toHaveLength(1);
    const open = db.collection.bind(db);
    let down = true;
    db.collection = ((name: string) => {
      if (down && name === "publisher_articles") throw new Error("unavailable");
      return open(name);
    }) as typeof db.collection;
    expect(await removePublisher(A, PUB, { db })).toEqual({ ok: true, value: null });
    expect(db.raw("publishers", PUB)).toBeUndefined();
    expect((await readBrandState(A, { db }))?.articlesLeft).toEqual([PUB]);
    expect(db.dump("publisher_articles")).toHaveLength(1);
    // Still down at the first clean up: kept for the next.
    expect(await cleanArticlesLeft(A, { db })).toBe(0);
    expect((await readBrandState(A, { db }))?.articlesLeft).toEqual([PUB]);
    down = false;
    expect(await cleanArticlesLeft(A, { db })).toBe(1);
    expect(db.dump("publisher_articles")).toEqual([]);
    expect((await readBrandState(A, { db }))?.articlesLeft).toEqual([]);
  });

  it("leaves a publisher that still exists, and its articles, out of the clean up, and takes it off the list", async () => {
    const { addArticlesLeft } = await import("./brandState");
    const { cleanArticlesLeft } = await import("./articleIndex");
    const knees = await post(A, TODAY, "knees", ["sub_runs01"]);
    await run();
    // Stop watching listed it, then failed before the publisher went: it is still watched.
    await addArticlesLeft(A, PUB, { db });
    expect(await cleanArticlesLeft(A, { db })).toBe(0);
    expect((await article(knees))?.status).toBe("read");
    expect((await readBrandState(A, { db }))?.articlesLeft).toEqual([]);
  });

  it("stops watching by removing the publisher first, then its articles", async () => {
    const { removePublisher } = await import("./store");
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await run();
    const open = db.collection.bind(db);
    const seen: Array<boolean> = [];
    db.collection = ((name: string) => {
      if (name === "publisher_articles") seen.push(db.raw("publishers", PUB) !== undefined);
      return open(name);
    }) as typeof db.collection;
    expect((await removePublisher(A, PUB, { db })).ok).toBe(true);
    db.collection = open as typeof db.collection;
    // Every look at its articles came after the publisher had gone.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((there) => !there)).toBe(true);
    expect(db.dump("publisher_articles")).toEqual([]);
  });

  it("never lets a record left under a publisher since stopped keep a watched publisher from reading the post", async () => {
    seedPublisher(A, "pub_bbbbbbbbbbbb", { name: "Health Desk Running" });
    const url = `${W}/running/shared`;
    web.set(url, { body: page("Shared") });
    await writeDay(A, TODAY, { [postHash(url)]: { t: "Shared", ps: [PUB, "pub_bbbbbbbbbbbb"], s: ["sub_runs01"], u: url } }, new Date(t).toISOString(), { db });
    expect(await run()).toMatchObject({ started: 1 });
    // Its publisher went, and its articles' clean up hasn't run yet: the record is left behind.
    await forTenant(A, db).publishers.delete(PUB);
    expect(await run()).toMatchObject({ started: 1, read: 1 });
    expect(db.dump("publisher_articles").map((d) => d.publisherId).sort()).toEqual([PUB, "pub_bbbbbbbbbbbb"]);
    expect(await run()).toMatchObject({ started: 0 });
  });

  it("marks an older day done once a post it shares with a newer day is settled", async () => {
    const url = `${W}/running/twice`;
    web.set(url, { body: page("Twice") });
    const older = daysBefore(NOW, 3);
    await writeDay(A, TODAY, { [postHash(url)]: { t: "Twice", ps: [PUB], s: ["sub_runs01"], u: url } }, new Date(t).toISOString(), { db });
    await writeDay(A, older, { [postHash(url)]: { t: "Twice", ps: [PUB], s: ["sub_runs01"], u: url } }, new Date(t).toISOString(), { db });
    expect(await run()).toMatchObject({ started: 1 });
    expect(await run()).toMatchObject({ started: 0 });
    expect((await readBrandState(A, { db }))?.readDone).toEqual({ [TODAY]: `${PUB}:1`, [older]: `${PUB}:1` });
  });

  it("tries a page it couldn't reach once more, then fails it, with no model call; a model that answers nothing counts against the month", async () => {
    const down = await post(A, TODAY, "down", ["sub_runs01"]);
    web.set(`${W}/running/down`, { status: 503, body: "busy" });
    expect(await run()).toMatchObject({ again: 1 });
    expect(await article(down)).toMatchObject({ status: "reading", problem: "unreachable", attempts: 1, leaseId: null, readMonth: null });
    expect(await run()).toMatchObject({ failed: 1 });
    expect(await article(down)).toMatchObject({ status: "failed", problem: "unreachable", attempts: 2 });
    expect(await run()).toMatchObject({ started: 0 });
    expect(generate).not.toHaveBeenCalled();
    const quiet = await post(A, TODAY, "quiet", ["sub_runs01"]);
    generate.mockImplementation(async () => null);
    await run();
    expect(await article(quiet)).toMatchObject({ status: "reading", problem: "no_answer", readMonth: "2026-12" });
    await run();
    expect(await article(quiet)).toMatchObject({ status: "failed", problem: "no_answer", attempts: 2 });
  });

  it("follows robots.txt, and skips a page that is gone or too short to be an article, never asking the model", async () => {
    const blocked = await post(A, TODAY, "x", ["sub_runs01"]);
    web.set(`${W}/robots.txt`, { body: "User-agent: *\nDisallow: /running/x\n", type: "text/plain" });
    const gone = await post(A, TODAY, "gone", ["sub_runs01"]);
    web.delete(`${W}/running/gone`);
    const short = await post(A, daysBefore(NOW, 1), "short", ["sub_runs01"]);
    web.set(`${W}/running/short`, { body: "<html><body><article><p>Just a few words here.</p></article></body></html>" });
    await run();
    await run();
    expect(await article(blocked)).toMatchObject({ status: "skipped", problem: "blocked" });
    expect(await article(gone)).toMatchObject({ status: "skipped", problem: "removed" });
    expect(await article(short)).toMatchObject({ status: "skipped", problem: "not_an_article" });
    expect(generate).not.toHaveBeenCalled();
    expect(await (await import("./articleStore")).publisherReadsThisMonth(A, { db, clock: () => t })).toBe(0);
  });

  it("reads through Google only for a publisher read that way, and only with the Google reader on", async () => {
    seedPublisher(A, GOOGLE, { reader: "google", site: "stride-notes.example", address: `${G}/`, name: "Stride Notes" });
    const id = await post(A, TODAY, "knee-pain", ["sub_runs01"], GOOGLE, G);
    const readWithGoogle = vi.fn(
      async (_prompt: string): Promise<UrlReadResult> => ({ text: JSON.stringify(ANSWER), retrieved: [{ url: `${G}/running/knee-pain`, status: "URL_RETRIEVAL_STATUS_SUCCESS" }], model: "m" }) as unknown as UrlReadResult,
    );
    // The Google reader off: its posts wait, never failed and never claimed.
    expect(await run([tenant("ten_A")], { readWithGoogle })).toMatchObject({ queued: 0, started: 0 });
    expect(await run([tenant("ten_A")], { readWithGoogle })).toMatchObject({ queued: 0, started: 0 });
    expect(await article(id)).toBeNull();
    expect(readWithGoogle).not.toHaveBeenCalled();
    const again = await post(A, TODAY, "hip-pain", ["sub_runs01"], GOOGLE, G);
    vi.stubEnv("COMPETITORS_GOOGLE_READER_ENABLED", "true");
    readWithGoogle.mockImplementation(async (prompt: string) => {
      const url = prompt.includes("hip-pain") ? `${G}/running/hip-pain` : `${G}/running/knee-pain`;
      return { text: JSON.stringify(ANSWER), retrieved: [{ url, status: "URL_RETRIEVAL_STATUS_SUCCESS" }], model: "m" } as unknown as UrlReadResult;
    });
    expect(await run([tenant("ten_A")], { readWithGoogle })).toMatchObject({ read: 2 });
    expect((await article(id))?.status).toBe("read");
    expect(String(readWithGoogle.mock.calls[0]![0])).toContain("an independent publication (Stride Notes) published");
    // Turned off while a read was claimed: the post goes back, that try not counted.
    const late = await post(A, TODAY, "ankle-pain", ["sub_runs01"], GOOGLE, G);
    const { claimPublisherArticle } = await import("./articleStore");
    const { readOnePublisherArticle } = await import("./reads");
    const claimed = (await claimPublisherArticle(A, { publisherId: GOOGLE, hash: late.slice(-16), day: TODAY, url: `${G}/running/ankle-pain`, title: "About ankle-pain" }, "l", { db, clock: () => t }))!;
    vi.stubEnv("COMPETITORS_GOOGLE_READER_ENABLED", "");
    const google = parsePublisher({ id: GOOGLE, ...db.raw("publishers", GOOGLE) }) as Publisher;
    expect(await readOnePublisherArticle(A, google, claimed, "l", "Acme Physio", t + 30_000, { ...deps, readWithGoogle: undefined })).toBe("again");
    expect(await article(late)).toMatchObject({ status: "reading", attempts: 0, leaseId: null });
    vi.stubEnv("COMPETITORS_GOOGLE_READER_ENABLED", "true");
    // Topic and reader only: nothing of ours to check a figure, a link or a point against.
    expect(await article(again)).toMatchObject({ status: "read", readBy: "google", stats: [], links: [], points: [], question: ANSWER.question });
    expect(generate).not.toHaveBeenCalled();
  });

  it("reads each post once when two runs claim at once", async () => {
    await post(A, TODAY, "knees", ["sub_runs01"]);
    const [x, y] = await Promise.all([run(), run()]);
    expect(x.started + y.started).toBe(1);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("meters each model call as a publisher read, apart from competitor reads", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    await post(A, TODAY, "knees", ["sub_runs01"]);
    await post(A, TODAY, "hips", ["sub_runs01"]);
    await run();
    const meters = await usageThisMonth(A, { db, now: () => new Date(t) });
    expect(meters.publisher_reads).toMatchObject({ total: 2, byPurpose: { publisher_articles: 2 } });
    expect(meters.competitor_reads).toBeUndefined();
  });

  it("counts adding a publisher once, at its first read, only with AI credits on", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    const actions = async () => (await forTenant(A, db).usageMeters.getById(usageMeterId("ten_A", meterMonth(new Date(t)))))?.actions;
    for (const slug of ["a", "b", "c"]) await post(A, TODAY, slug, ["sub_runs01"]);
    await run();
    await run();
    expect(await actions()).toEqual({ add_publisher: 1 });
    expect((await forTenant(A, db).publishers.getById(PUB))?.firstArticleReadAt).toBeTruthy();
    // A publisher first read while credits were off is stamped, and never counted later.
    vi.stubEnv("AI_CREDITS_ENABLED", "");
    seedPublisher(A, "pub_cccccccccccc", { name: "Run Weekly" });
    await post(A, TODAY, "d", ["sub_runs01"], "pub_cccccccccccc");
    await run();
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    await post(A, TODAY, "e", ["sub_runs01"], "pub_cccccccccccc");
    await run();
    expect(await actions()).toEqual({ add_publisher: 1 });
  });

  it("leaves another brand's posts and articles alone, and reads each brand's own", async () => {
    seedPublisher(B, "pub_bbbbbbbbbbbb");
    const theirs = await post(B, TODAY, "theirs", ["sub_runs01"], "pub_bbbbbbbbbbbb");
    const mine = await post(A, TODAY, "mine", ["sub_runs01"]);
    await run([tenant("ten_A")]);
    expect((await article(mine))?.status).toBe("read");
    expect(await article(theirs, B)).toBeNull();
    expect(db.dump("publisher_articles").map((d) => d.tenantId)).toEqual(["ten_A"]);
    await run([tenant("ten_B")]);
    expect((await article(theirs, B))?.status).toBe("read");
  });

  it("runs in the publishers job for brands that may use Publisher articles, beside the checks", async () => {
    await post(A, TODAY, "knees", ["sub_runs01"]);
    seedPublisher(B, "pub_bbbbbbbbbbbb");
    await post(B, TODAY, "theirs", ["sub_runs01"], "pub_bbbbbbbbbbbb");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers,publisher_articles");
    const listTenants = async () => [tenant("ten_A", { grantedFeatures: ["publishers", "publisher_articles"] }), tenant("ten_B", { grantedFeatures: ["publishers"] })];
    const job = await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants, memory: () => ({ heapUsed: 0 }), loadSubjects: async () => ({ subjects: [], stored: new Map() }) });
    expect(job.articles).toMatchObject({ brands: 1, started: 1, read: 1 });
    expect(db.dump("publisher_articles").map((d) => d.tenantId)).toEqual(["ten_A"]);
  });
});
