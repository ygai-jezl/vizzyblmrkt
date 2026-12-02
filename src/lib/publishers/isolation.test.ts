import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { advanceCompetitor, type StepDeps as CompetitorStepDeps } from "@/lib/competitors/steps";
import { listCompetitors, monitorCompetitor } from "@/lib/competitors/store";
import { agentReadPublishers } from "./agentApi";
import { publisherDetail, publisherSummaries } from "./read";
import { advancePublisher, type StepDeps } from "./steps";
import { removePublisher, watchPublisher } from "./store";
import { runPublisherChecks } from "./tick";

/**
 * Publishers and competitors stay apart: a publisher's whole life (watch, setup, first check, a
 * daily check, the screens' reads, Vizzy's read, the job, stop watching) never reads or writes a
 * competitor list, and a competitor's never touches a publisher list. ESLint keeps the imports
 * apart too (eslint.config.mjs): publishers use only the competitors' pure helpers.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const W = "https://www.health-desk.example";
const C = "https://www.acme-physio.example";
const COMPETITOR_LISTS = ["competitors", "competitor_pages", "competitor_posts", "competitor_changes", "competitor_articles"];
const PUBLISHER_LISTS = ["publishers", "publisher_days"];

const feed = `<rss><channel><item><title>Running after 50</title><link>${W}/running/knees</link><pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate></item></channel></rss>`;
const pages: Record<string, { body: string; type: string }> = {
  [`${W}/robots.txt`]: { body: "User-agent: *\n", type: "text/plain" },
  [`${W}/`]: { body: `<html><head><link rel="alternate" type="application/rss+xml" href="/feed/"></head></html>`, type: "text/html" },
  [`${W}/feed/`]: { body: feed, type: "application/rss+xml" },
  [`${C}/robots.txt`]: { body: `User-agent: *\nSitemap: ${C}/sitemap.xml\n`, type: "text/plain" },
  [`${C}/sitemap.xml`]: { body: `<urlset><url><loc>${C}/</loc></url><url><loc>${C}/news/a</loc></url></urlset>`, type: "application/xml" },
};
const fakeFetch = (async (raw: string) => {
  const page = pages[raw.replace("https://acme-physio.example/", `${C}/`)];
  const res = page ? new Response(page.body, { status: 200, headers: { "content-type": page.type } }) : new Response("no", { status: 404 });
  Object.defineProperty(res, "url", { value: raw });
  return res;
}) as unknown as StepDeps["fetch"];

let t: number;
beforeEach(() => {
  t = Date.parse("2026-12-02T12:00:00Z");
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

const calls = (db: FakeFirestore, lists: string[]) => Object.fromEntries(lists.map((l) => [l, db.collectionCalls(l)]));

describe("publishers and competitors stay apart", () => {
  it("a publisher's whole life never touches a competitor list", async () => {
    const db = new FakeFirestore();
    const deps: StepDeps = { db, fetch: fakeFetch, clock: () => t, now: () => new Date(t), loadSubjects: async () => ({ subjects: [], stored: new Map() }) };
    const r = await watchPublisher(ctx, { address: `${W}/` }, deps);
    if (!r.ok) throw new Error(r.error);
    expect((await advancePublisher(ctx, r.value.id, t + 60_000, deps))!.status).toBe("watching");
    t += 86_400_000;
    await advancePublisher(ctx, r.value.id, t + 60_000, deps);
    await publisherSummaries(ctx, { ...deps, nowMs: t });
    await publisherDetail(ctx, r.value.id, { ...deps, nowMs: t });
    await agentReadPublishers(ctx, { db, nowMs: t });
    await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants: async () => [{ id: "ten_A", region: "us" } as never] });
    await removePublisher(ctx, r.value.id, deps);
    expect(db.collectionCalls("publishers")).toBeGreaterThan(0);
    expect(db.collectionCalls("publisher_days")).toBeGreaterThan(0);
    expect(calls(db, COMPETITOR_LISTS)).toEqual(Object.fromEntries(COMPETITOR_LISTS.map((l) => [l, 0])));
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
