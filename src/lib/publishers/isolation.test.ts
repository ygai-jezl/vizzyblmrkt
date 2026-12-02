import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand search: a store whose every write is a spy, so a publisher's run can be shown to write none.
const search = vi.hoisted(() => {
  const writes = { putSource: vi.fn(), putManifest: vi.fn(), removeSource: vi.fn(), setStatus: vi.fn(), clear: vi.fn() };
  const store = { ...writes, getManifest: vi.fn(async () => null), listManifests: vi.fn(async () => []), vectorOf: vi.fn(async () => null), words: vi.fn(async () => []), meaning: vi.fn(async () => []), nearest: vi.fn(async () => []) };
  return { writes, store, searchStoreFor: vi.fn(() => store) };
});
vi.mock("@/lib/tenant/searchIndex", async (original) => ({ ...(await original<object>()), searchStoreFor: search.searchStoreFor }));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { UrlReadResult } from "@/lib/agents/gemini";
import { advanceCompetitor, type StepDeps as CompetitorStepDeps } from "@/lib/competitors/steps";
import { listCompetitors, monitorCompetitor } from "@/lib/competitors/store";
import { agentReadPublishers } from "./agentApi";
import { readDayPosts } from "./days";
import { dayDocId, daysBefore } from "./posts";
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
