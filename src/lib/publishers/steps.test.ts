import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { pendingEntries, ringHashes, type Publisher } from "@/lib/types/publisher";
import type { UrlReadResult } from "@/lib/agents/gemini";
import { countPosts, countsFromCounters, readCounters, readDayPosts } from "./days";
import { TITLE_MATCH, WAVE, type MapSubject, type SubjectSet } from "./match";
import { dayDocId, lastDays, postHash } from "./posts";
import { advancePublisher, advancePublisherSteps, learningUntil, nextStep, type StepDeps } from "./steps";
import { updatePublisher, watchPublisher } from "./store";
import { refreshBrandDue } from "./brandState";
import { NO_FEED_MESSAGE, PROBLEM_TEXT, unsortableText } from "./words";

/** The time limit a test asks for; the real one when it asks for none. Each file it stops still moves the clock on by the real one. */
const limit = vi.hoisted(() => ({ ms: undefined as number | undefined, stopped: 0 }));
vi.mock("@/lib/security/timeLimit", async (original) => {
  const real = await original<typeof import("@/lib/security/timeLimit")>();
  return {
    ...real,
    withinTime: <T>(work: () => T, ms?: number) => {
      try {
        return real.withinTime(work, limit.ms ?? ms);
      } catch (err) {
        limit.stopped += 1;
        t += real.HOLD_LIMIT_MS;
        throw err;
      }
    },
  };
});

/**
 * A publisher's life against a made-up site, The Health Desk: its feed found from the site, a
 * section or the feed itself, or a news sitemap; its history from its posts API; then daily checks
 * against the ring, each new title matched to the brand map's subjects by meaning, under a deadline,
 * with what can't be matched in time left pending and matched later.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const W = "https://www.health-desk.example";
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-02T12:00:00Z");

type Page = { status?: number; body: string; type?: string };
let web: Map<string, Page>;
let fetched: string[];
let t: number;

const rss = (...items: Array<[string, string, string?]>) =>
  `<?xml version="1.0"?><rss version="2.0"><channel>${items
    .map(([path, title, date]) => `<item><title>${title}</title><link>${W}${path}</link>${date ? `<pubDate>${new Date(date).toUTCString()}</pubDate>` : ""}</item>`)
    .join("")}</channel></rss>`;
const html = (head: string) => `<!doctype html><html><head>${head}</head><body>The Health Desk</body></html>`;
const alt = (href: string) => `<link rel="alternate" type="application/rss+xml" href="${href}">`;
const wp = (...posts: Array<[string, string, string]>) => JSON.stringify(posts.map(([path, title, date]) => ({ link: `${W}${path}`, date: `${date}T08:00:00`, title: { rendered: title } })));

function site() {
  web = new Map<string, Page>([
    [`${W}/robots.txt`, { body: "User-agent: *\nDisallow: /private\n", type: "text/plain" }],
    [`${W}/`, { body: html(alt("/feed/") + alt("/comments/feed/")), type: "text/html" }],
    [`${W}/running/`, { body: html(alt("/feed/") + alt("/running/feed/")), type: "text/html" }],
    [
      `${W}/feed/`,
      {
        body: rss(["/running/knees", "Running after 50: what the research says", "2026-12-01"], ["/food/oats", "Oats before a long run", "2026-11-30"], ["/sleep/naps", "Short naps and recovery", "2026-11-29"]),
        type: "application/rss+xml",
      },
    ],
    [`${W}/running/feed/`, { body: rss(["/running/knees", "Running after 50: what the research says", "2026-12-01"], ["/running/hills", "Hill sprints for knee strength", "2026-11-28"]), type: "application/rss+xml" }],
  ]);
}

/** Like safeFetch: the posts API answers whatever its query, by page. */
const fakeFetch = (async (raw: string) => {
  fetched.push(raw);
  const u = new URL(raw);
  const key = u.pathname === "/wp-json/wp/v2/posts" ? `${u.origin}${u.pathname}?page=${u.searchParams.get("page") ?? "1"}` : raw;
  const page = web.get(key);
  const res = page ? new Response(page.body, { status: page.status ?? 200, headers: { "content-type": page.type ?? "application/xml" } }) : new Response("not here", { status: 404 });
  Object.defineProperty(res, "url", { value: raw });
  return res;
}) as unknown as StepDeps["fetch"];

/** Made-up meaning in three directions: running, knees and food; a title points where its words do. */
const SUBJECTS: MapSubject[] = [
  { id: "sub_runs01", name: "Running", questions: ["How do I start running?"] },
  { id: "sub_knee01", name: "Knee pain", questions: ["Why do my knees hurt?"] },
  { id: "sub_food01", name: "Food for sport", questions: ["What should I eat before a race?"] },
  { id: "sub_runknee", name: "Runner's knee", questions: [] },
];
const SUBJECT_VECTORS: Record<string, number[]> = {
  Running: [1, 0, 0],
  "Knee pain": [0, 1, 0],
  "Food for sport": [0, 0, 1],
  "Runner's knee": [0.7, 0.7, 0],
};
function titleVector(text: string): number[] {
  const v = [/run|sprint|hill/i.test(text) ? 1 : 0, /knee/i.test(text) ? 1 : 0, /oat|food|eat/i.test(text) ? 1 : 0];
  return v.some(Boolean) ? v : [0.1, 0.1, 0.1].map((x, i) => (i === 0 ? -x : x));
}
/** Like brand search's model on Vertex: one text a request, WAVE at once, so each call of up to WAVE texts takes WAVE_TOOK on the clock. */
const WAVE_TOOK = 400;
const meaning = async (items: Array<{ content: string; title?: string }>, _region: string, task: string) => {
  t += Math.ceil(items.length / WAVE) * WAVE_TOOK;
  return items.map((it) => (task === "RETRIEVAL_DOCUMENT" ? (SUBJECT_VECTORS[it.title ?? ""] ?? null) : titleVector(it.content)));
};
const embed = vi.fn(meaning);

let db: FakeFirestore;
let deps: StepDeps;
const loadSubjects = vi.fn(async (): Promise<SubjectSet> => ({ subjects: SUBJECTS, stored: new Map() }));

beforeEach(() => {
  site();
  fetched = [];
  t = T0;
  db = new FakeFirestore();
  embed.mockReset();
  embed.mockImplementation(meaning);
  loadSubjects.mockClear();
  deps = { db, fetch: fakeFetch, clock: () => t, now: () => new Date(t), embed, loadSubjects };
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  limit.ms = undefined;
});

async function watched(address: string, until = 60_000): Promise<Publisher> {
  const r = await watchPublisher(ctx, { address }, deps);
  if (!r.ok) throw new Error(r.error);
  return (await advancePublisher(ctx, r.value.id, t + until, deps))!;
}

async function postsOn(day: string) {
  return Object.assign({}, ...(await readDayPosts(ctx, [day], { db })).map((d) => d.posts)) as Record<string, { t: string; ps: string[]; s: string[] | null; u: string }>;
}

describe("finding a publisher's feed", () => {
  it("from its site: the feed its page links to, never the comments feed, then the first check counts the posts", async () => {
    const p = await watched(`${W}/`);
    expect(p).toMatchObject({ status: "watching", feedUrl: `${W}/feed/`, feedKind: "feed", reader: "direct", problem: null, lastCheckAt: new Date(T0).toISOString() });
    expect(fetched).not.toContain(`${W}/comments/feed/`);
    expect(p.nextCheckAt).toBe(new Date(T0 + DAY).toISOString());
    // The ring is one string of hashes, newest first.
    expect(typeof p.ring).toBe("string");
    expect(ringHashes(p.ring)).toEqual([postHash(`${W}/running/knees`), postHash(`${W}/food/oats`), postHash(`${W}/sleep/naps`)]);
    expect(db.raw("publishers", p.id)!.ring).toBe(p.ring);
    expect(Object.values(await postsOn("2026-12-01")).map((x) => x.t)).toEqual(["Running after 50: what the research says"]);
    expect(Object.keys(await postsOn("2026-11-30"))).toEqual([postHash(`${W}/food/oats`)]);
  });

  it("from a section: the section's own feed, ahead of the site's", async () => {
    const p = await watched(`${W}/running/`);
    expect(p.feedUrl).toBe(`${W}/running/feed/`);
    expect(ringHashes(p.ring).sort()).toEqual([postHash(`${W}/running/knees`), postHash(`${W}/running/hills`)].sort());
  });

  it("from a feed's own address", async () => {
    const p = await watched(`${W}/running/feed/`);
    expect(p).toMatchObject({ status: "watching", feedUrl: `${W}/running/feed/`, feedKind: "feed" });
    expect(fetched.filter((u) => u.endsWith("/running/")).length).toBe(0);
  });

  it("reads a feed link on another host by that host's robots.txt, and an http link as https", async () => {
    const F = "https://feeds.health-desk.example";
    web.set(`${W}/`, { body: html(alt("http://feeds.health-desk.example/main.xml")), type: "text/html" });
    web.set(`${F}/robots.txt`, { body: "User-agent: *\nDisallow: /\n", type: "text/plain" });
    web.set(`${F}/main.xml`, web.get(`${W}/feed/`)!);
    web.delete(`${W}/feed/`);
    // The feed's own host keeps us out, so it isn't read, whatever the site's robots.txt says.
    let p = await watched(`${W}/`);
    expect(fetched).toContain(`${F}/robots.txt`);
    expect(fetched).not.toContain(`${F}/main.xml`);
    expect(fetched.some((u) => u.startsWith("http://"))).toBe(false);
    expect(p.status).toBe("needs_you");
    web.set(`${F}/robots.txt`, { body: "User-agent: *\nAllow: /\n", type: "text/plain" });
    db = new FakeFirestore();
    deps = { ...deps, db };
    p = await watched(`${W}/`);
    expect(p).toMatchObject({ status: "watching", feedUrl: `${F}/main.xml` });
  });

  it("from the usual feed addresses when the page links to none", async () => {
    web.set(`${W}/`, { body: html(""), type: "text/html" });
    web.set(`${W}/rss.xml`, web.get(`${W}/feed/`)!);
    web.delete(`${W}/feed/`);
    const p = await watched(`${W}/`);
    expect(p.feedUrl).toBe(`${W}/rss.xml`);
  });

  it("from a news sitemap with each post's title, named in robots.txt", async () => {
    web.set(`${W}/`, { body: html(""), type: "text/html" });
    web.delete(`${W}/feed/`);
    web.set(`${W}/robots.txt`, { body: `User-agent: *\nSitemap: ${W}/sitemap_index.xml\n`, type: "text/plain" });
    web.set(`${W}/sitemap_index.xml`, { body: `<sitemapindex><sitemap><loc>${W}/page-sitemap.xml</loc></sitemap><sitemap><loc>${W}/news-sitemap.xml</loc></sitemap></sitemapindex>` });
    web.set(`${W}/page-sitemap.xml`, { body: `<urlset><url><loc>${W}/about</loc></url></urlset>` });
    web.set(`${W}/news-sitemap.xml`, {
      body: `<urlset xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"><url><loc>${W}/running/knees</loc><news:news><news:publication_date>2026-12-01T08:00:00Z</news:publication_date><news:title>Running with sore knees</news:title></news:news></url></urlset>`,
    });
    const p = await watched(`${W}/`);
    expect(p).toMatchObject({ status: "watching", feedUrl: `${W}/news-sitemap.xml`, feedKind: "news_sitemap" });
    expect(Object.values(await postsOn("2026-12-01"))).toEqual([{ t: "Running with sore knees", ps: [p.id], s: ["sub_runknee", "sub_knee01", "sub_runs01"], u: `${W}/running/knees` }]);
  });

  it("needs a person when no feed is found, with words the help page quotes", async () => {
    web.set(`${W}/`, { body: html(""), type: "text/html" });
    web.delete(`${W}/feed/`);
    const p = await watched(`${W}/`);
    expect(p).toMatchObject({ status: "needs_you", problem: "no_feed", nextCheckAt: null });
    expect(PROBLEM_TEXT[p.problem!]).toBe(NO_FEED_MESSAGE);
    expect(nextStep(p, t)).toBeNull();
  });

  it("asks robots.txt about 50 news files of an index at most, however many it lists", async () => {
    const child = (i: number) => `${W}/${i < 50 ? "private" : "open"}/news-${i}.xml`;
    web.set(`${W}/robots.txt`, { body: `User-agent: *\nDisallow: /private\nSitemap: ${W}/sitemap_index.xml\n`, type: "text/plain" });
    web.set(`${W}/`, { body: html(""), type: "text/html" });
    web.delete(`${W}/feed/`);
    web.set(`${W}/sitemap_index.xml`, { body: `<sitemapindex>${Array.from({ length: 2_000 }, (_, i) => `<sitemap><loc>${child(i)}</loc></sitemap>`).join("")}</sitemapindex>` });
    expect(await watched(`${W}/`)).toMatchObject({ status: "needs_you", problem: "no_feed" });
    expect(fetched.filter((u) => /news-\d/.test(u))).toEqual([]);
    // One place sooner, and it is found.
    web.set(`${W}/sitemap_index.xml`, { body: `<sitemapindex>${Array.from({ length: 2_000 }, (_, i) => `<sitemap><loc>${child(i + 1)}</loc></sitemap>`).join("")}</sitemapindex>` });
    db = new FakeFirestore();
    deps = { ...deps, db };
    await watched(`${W}/`);
    expect(fetched.filter((u) => /news-\d/.test(u))).toEqual([child(50)]);
  });

  describe("a file made so badly that reading it would hold the server for minutes", () => {
    const USUAL = ["/feed", "/feed/", "/rss", "/rss.xml", "/feed.xml", "/atom.xml", "/index.xml"];
    const RUN_MS = 20_000;
    /** No two numbers give the same file. */
    const bad = (n: number) => ({ body: `<rss>${"<item>".repeat(40_000 + n)}`, type: "application/rss+xml" });
    let good: Page;
    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      good = web.get(`${W}/feed/`)!;
      web.delete(`${W}/feed/`);
      limit.ms = 100;
      limit.stopped = 0;
    });
    afterEach(() => vi.restoreAllMocks());

    it("is stopped once at however many addresses it answers, and the good feed after it is found", async () => {
      for (const path of ["/feed", "/feed/", "/rss"]) web.set(`${W}${path}`, bad(0));
      web.set(`${W}/rss.xml`, good);
      expect(await watched(`${W}/`, RUN_MS)).toMatchObject({ status: "watching", feedUrl: `${W}/rss.xml` });
      expect(limit.stopped).toBe(1);
      // The page links to it, and it is one of the usual addresses: asked for once.
      expect(fetched.filter((u) => u === `${W}/feed/`)).toHaveLength(1);
    });

    it("doesn't hide the good feed or news sitemap after two different ones", async () => {
      web.set(`${W}/feed/`, bad(0));
      web.set(`${W}/feed`, bad(1));
      web.set(`${W}/atom.xml`, good);
      expect(await watched(`${W}/`, RUN_MS)).toMatchObject({ status: "watching", feedUrl: `${W}/atom.xml` });

      for (const path of USUAL) web.delete(`${W}${path}`);
      web.set(`${W}/robots.txt`, { body: ["news-1", "news-2", "news-3"].map((n) => `Sitemap: ${W}/${n}.xml`).join("\n"), type: "text/plain" });
      web.set(`${W}/news-1.xml`, bad(2));
      web.set(`${W}/news-2.xml`, bad(3));
      web.set(`${W}/news-3.xml`, {
        body: `<urlset xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"><url><loc>${W}/running/knees</loc><news:news><news:publication_date>2026-12-01T08:00:00Z</news:publication_date><news:title>Running with sore knees</news:title></news:news></url></urlset>`,
      });
      db = new FakeFirestore();
      deps = { ...deps, db };
      t = T0;
      expect(await watched(`${W}/`, RUN_MS)).toMatchObject({ status: "watching", feedUrl: `${W}/news-3.xml` });
    });

    it("may be the very feed, so a site with nothing else is tried again and counted, never told it has no feed", async () => {
      web.set(`${W}/feed/`, bad(0));
      let p = await watched(`${W}/`, RUN_MS);
      for (const failures of [1, 2]) {
        expect(p).toMatchObject({ status: "finding", failures, problem: null });
        expect(Date.parse(p.nextCheckAt!)).toBeGreaterThan(t + 3_000_000);
        t = Date.parse(p.nextCheckAt!);
        p = (await advancePublisher(ctx, p.id, t + RUN_MS, deps))!;
      }
      expect(p).toMatchObject({ status: "needs_you", failures: 3, problem: "feed_unreachable" });
    });

    it("ends the find when a site has one at every address, and counts it, so it isn't asked again for ever", async () => {
      USUAL.forEach((path, i) => web.set(`${W}${path}`, bad(i)));
      const p = await watched(`${W}/`, RUN_MS);
      expect(p).toMatchObject({ status: "finding", failures: 1, problem: null });
      // The run's own time: 20 seconds, less what is kept back for saving.
      expect(t - T0).toBeLessThanOrEqual(RUN_MS);
      expect(limit.stopped).toBe(6);
    });
  });

  it("needs a person when robots.txt keeps us from the page and every feed", async () => {
    web.set(`${W}/robots.txt`, { body: "User-agent: *\nDisallow: /\n", type: "text/plain" });
    const p = await watched(`${W}/`);
    expect(p).toMatchObject({ status: "needs_you", problem: "blocked" });
    expect(fetched.filter((u) => !u.endsWith("/robots.txt"))).toEqual([]);
  });

  it("carries on later, uncounted, when finding runs out of time; counts a robots.txt it can't read", async () => {
    // The page is slow: after it, no time is left for the feed it links to.
    const slow = (async (raw: string, ...rest: unknown[]) => {
      if (raw === `${W}/`) t += 2_000;
      return (fakeFetch as unknown as (...a: unknown[]) => Promise<Response>)(raw, ...rest);
    }) as unknown as StepDeps["fetch"];
    deps = { ...deps, fetch: slow };
    const r = await watchPublisher(ctx, { address: `${W}/` }, deps);
    if (!r.ok) throw new Error(r.error);
    let p = (await advancePublisher(ctx, r.value.id, t + 12_000, deps))!;
    for (let i = 0; i < 4; i += 1) {
      t = Date.parse(p.nextCheckAt!);
      p = (await advancePublisher(ctx, r.value.id, t + 12_000, deps))!;
    }
    expect(p).toMatchObject({ status: "finding", failures: 0 });
    expect(fetched).not.toContain(`${W}/feed/`);
    web.set(`${W}/robots.txt`, { status: 500, body: "down", type: "text/plain" });
    for (let i = 1; i <= 3; i += 1) {
      t = Date.parse(p.nextCheckAt ?? new Date(t).toISOString());
      p = (await advancePublisher(ctx, r.value.id, t + 60_000, deps))!;
      expect(p.failures).toBe(i);
    }
    expect(p).toMatchObject({ status: "needs_you", problem: "feed_unreachable" });
  });

  it("needs a person when their site turns automated readers away and the Google reader is off", async () => {
    web.set(`${W}/robots.txt`, { status: 403, body: "<html>Forbidden</html>", type: "text/html" });
    expect((await watched(`${W}/`)).problem).toBe("turned_away");
  });

  it("reads a site that turns readers away through Google, its news sitemap, titles from each address", async () => {
    vi.stubEnv("COMPETITORS_GOOGLE_READER_ENABLED", "true");
    web.set(`${W}/robots.txt`, { status: 403, body: "<html>Forbidden</html>", type: "text/html" });
    const read = vi.fn(async (prompt: string): Promise<UrlReadResult> => {
      const ok = (url: string, text: string) => ({ text, retrieved: [{ url, status: "URL_RETRIEVAL_STATUS_SUCCESS" }] }) as unknown as UrlReadResult;
      if (prompt.includes("robots.txt")) return ok(`${W}/robots.txt`, `User-agent: *\nSitemap: ${W}/news-sitemap.xml`);
      return ok(`${W}/news-sitemap.xml`, `KIND: urlset\n${W}/running/knee-pain-after-a-run 2026-12-01\n${W}/food/what-to-eat 2026-11-30\n${W}/sleep/naps 2026-11-29`);
    });
    const usage = { check: vi.fn(async () => ({ ok: true })), recordModel: vi.fn(async () => undefined), recordSearches: vi.fn(async () => undefined), recordImages: vi.fn(async () => undefined) };
    deps = { ...deps, readWithGoogle: read, usage: usage as unknown as StepDeps["usage"] };
    const r = await watchPublisher(ctx, { address: `${W}/` }, deps);
    if (!r.ok) throw new Error(r.error);
    // Turned away, then robots.txt and the news sitemap through Google, one call a step, then the first check.
    const p = (await advancePublisher(ctx, r.value.id, t + 30_000, deps))!;
    expect(p).toMatchObject({ status: "watching", reader: "google", feedKind: "news_sitemap", feedUrl: `${W}/news-sitemap.xml`, learningUntil: new Date(T0 + 30 * DAY).toISOString() });
    expect(read).toHaveBeenCalledTimes(3);
    expect(Object.values(await postsOn("2026-12-01"))).toMatchObject([{ t: "Knee pain after a run", ps: [p.id], s: ["sub_runknee", "sub_knee01", "sub_runs01"], u: `${W}/running/knee-pain-after-a-run` }]);
    // Nothing read directly past robots.txt, which turned us away.
    expect(fetched.filter((u) => !u.endsWith("/robots.txt"))).toEqual([]);
  });
});

describe("a publisher's history", () => {
  it("counts a WordPress site's posts of the last 90 days into their days, and isn't learning when they all came back", async () => {
    web.set(`${W}/wp-json/wp/v2/posts?page=1`, { body: wp(["/running/old-knees", "Knee braces for runners", "2026-10-01"], ["/food/oats", "Oats before a long run", "2026-11-30"]), type: "application/json" });
    const p = await watched(`${W}/`);
    expect(p.learningUntil).toBeNull();
    expect(Object.values(await postsOn("2026-10-01"))).toMatchObject([{ t: "Knee braces for runners", ps: [p.id], s: ["sub_runknee", "sub_knee01", "sub_runs01"], u: `${W}/running/old-knees` }]);
    // The same post in the feed and the history is counted once.
    expect(Object.keys(await postsOn("2026-11-30"))).toHaveLength(1);
    expect(ringHashes(p.ring)).toHaveLength(4);
  });

  it("keeps only the section's posts for a section, matches the newest first as time allows, and leaves the rest pending", async () => {
    const full = Array.from({ length: 100 }, (_, i): [string, string, string] => [`/running/p${i}`, `Running post ${i}`, new Date(T0 - (1 + (i % 10)) * DAY).toISOString().slice(0, 10)]);
    web.set(`${W}/wp-json/wp/v2/posts?page=1`, { body: wp(...full, ["/food/x", "Food", "2026-11-20"]), type: "application/json" });
    web.set(`${W}/wp-json/wp/v2/posts?page=2`, { body: wp(...full.map(([path, title]): [string, string, string] => [`${path}b`, `${title}b`, "2026-11-20"])), type: "application/json" });
    // 22 seconds: time for about 36 waves of titles, not all 51.
    const p = await watched(`${W}/running/`, 22_000);
    expect(fetched.some((u) => u.includes("page=2"))).toBe(true);
    expect(p.learningUntil).toBe(new Date(Date.parse("2026-11-20") + 30 * DAY).toISOString());
    // 200 of the section's posts from history and the 2 in its feed, every one written and in the ring.
    const days = await readDayPosts(ctx, lastDays(T0, 30), { db });
    const c = countPosts(days, [p.id]).byPublisher[p.id]!;
    expect(c.posts + c.pending).toBe(202);
    expect(ringHashes(p.ring)).toHaveLength(202);
    // Time ran out part way: the newest were matched, the oldest (20 Nov) wait, and nothing matched by a guess.
    expect(c.pending).toBeGreaterThan(0);
    expect(c.posts).toBeGreaterThan(0);
    expect(p.waiting).toBe(c.pending);
    const waiting = pendingEntries(p.pending);
    expect(waiting).toHaveLength(c.pending);
    expect(waiting.every((e) => e.startsWith("2026-11-20:"))).toBe(true);
    expect(Object.values(await postsOn("2026-12-01")).every((x) => x.s !== null)).toBe(true);
  });

  it("is learning for 30 days when the site has no posts API, or robots.txt keeps us from it", async () => {
    let p = await watched(`${W}/`);
    expect(p.learningUntil).toBe(new Date(T0 + 30 * DAY).toISOString());
    web.set(`${W}/robots.txt`, { body: "User-agent: *\nDisallow: /wp-json/\n", type: "text/plain" });
    web.set(`${W}/wp-json/wp/v2/posts?page=1`, { body: wp(["/food/oats", "Oats", "2026-11-30"]), type: "application/json" });
    fetched = [];
    p = await watched(`${W}/running/`);
    expect(fetched.some((u) => u.includes("/wp-json/"))).toBe(false);
    expect(Date.parse(p.learningUntil!)).toBeGreaterThanOrEqual(T0 + 30 * DAY);
    expect(learningUntil({ coveredFrom: "2026-10-01" }, T0)).toBeNull();
  });
});

describe("the daily check", () => {
  it("counts only posts not in the ring, and looks again tomorrow", async () => {
    let p = await watched(`${W}/`);
    t = T0 + DAY;
    web.set(`${W}/feed/`, { body: rss(["/running/new", "Easy runs for beginners", "2026-12-03"], ["/running/knees", "Running after 50: what the research says", "2026-12-01"]), type: "application/rss+xml" });
    p = (await advancePublisher(ctx, p.id, t + 60_000, deps))!;
    expect(ringHashes(p.ring)[0]).toBe(postHash(`${W}/running/new`));
    expect(ringHashes(p.ring)).toHaveLength(4);
    expect(Object.keys(await postsOn("2026-12-03"))).toEqual([postHash(`${W}/running/new`)]);
    expect(nextStep(p, t + 60_000)).toBeNull();
  });

  it("looks again in 6 hours when every item in the feed is new, as posts may have been missed", async () => {
    let p = await watched(`${W}/`);
    t = T0 + DAY;
    const at = t;
    web.set(`${W}/feed/`, { body: rss(["/a", "One", "2026-12-03"], ["/b", "Two", "2026-12-03"]), type: "application/rss+xml" });
    p = (await advancePublisher(ctx, p.id, t + 60_000, deps))!;
    expect(p.nextCheckAt).toBe(new Date(at + 6 * 3_600_000).toISOString());
  });

  it("writes a post again harmlessly when a step is retried, so it never counts twice", async () => {
    const p = await watched(`${W}/`);
    const days = ["2026-11-29", "2026-11-30", "2026-12-01"];
    const before = await readDayPosts(ctx, days, { db });
    // A crash after writing the days but before saving the ring: the check runs again.
    Object.assign(db.raw("publishers", p.id)!, { ring: "", lastCheckAt: new Date(T0).toISOString(), nextCheckAt: new Date(T0).toISOString() });
    await advancePublisher(ctx, p.id, t + 60_000, deps);
    expect((await readDayPosts(ctx, days, { db })).map((d) => d.posts)).toEqual(before.map((d) => d.posts));
    expect(countPosts(before, [p.id]).posts).toBe(3);
  });

  it("matches each title to up to 3 subjects at the cut off, nearest first", async () => {
    const p = await watched(`${W}/`);
    const all = Object.values({ ...(await postsOn("2026-12-01")), ...(await postsOn("2026-11-30")), ...(await postsOn("2026-11-29")) });
    const by = Object.fromEntries(all.map((x) => [x.t, x.s]));
    expect(by["Running after 50: what the research says"]).toEqual(["sub_runs01", "sub_runknee"]);
    // As close to both: each kept, by id.
    expect(by["Oats before a long run"]).toEqual(["sub_food01", "sub_runs01"]);
    // Matched, and on none of the brand's subjects: [], not pending.
    expect(by["Short naps and recovery"]).toEqual([]);
    expect(TITLE_MATCH).toBeGreaterThan(0.5);
    // In waves of WAVE inside one batch: the 4 subjects, then the 3 titles.
    expect(embed.mock.calls.map(([items]) => items.length)).toEqual([4, 3]);
    expect(loadSubjects).toHaveBeenCalledTimes(1);
    expect(p.pending).toBe("");
  });

  it("keeps posts pending, not matched to none, when embedding fails, and counts them only once matched", async () => {
    embed.mockImplementation(async () => {
      throw new Error("down");
    });
    let p = await watched(`${W}/`);
    const days = ["2026-11-29", "2026-11-30", "2026-12-01"];
    let read = await readDayPosts(ctx, days, { db });
    expect(read.flatMap((d) => Object.values(d.posts)).every((x) => x.s === null)).toBe(true);
    expect(countPosts(read, [p.id]).byPublisher[p.id]).toEqual({ posts: 0, onSubjects: 0, pending: 3, bySubject: {} });
    expect(countsFromCounters(await readCounters(ctx, ["2026-11", "2026-12"], { db }), [p.id])[p.id]).toMatchObject({ posts: 0, onSubjects: 0, pending: 3 });
    expect(pendingEntries(p.pending)).toHaveLength(3);
    expect(p.waiting).toBe(3);
    // Meaning is back: spare time matches what waits, newest first, through the same merge.
    embed.mockImplementation(meaning);
    const ran = await advancePublisherSteps(ctx, p.id, t + 60_000, { ...deps, drain: true });
    expect(ran.steps).toEqual(["drain"]);
    p = ran.publisher!;
    expect(p.pending).toBe("");
    expect(p.waiting).toBe(0);
    read = await readDayPosts(ctx, days, { db });
    expect(countPosts(read, [p.id]).byPublisher[p.id]).toMatchObject({ posts: 3, onSubjects: 2, pending: 0 });
    expect(countsFromCounters(await readCounters(ctx, ["2026-11", "2026-12"], { db }), [p.id])[p.id]).toMatchObject({ posts: 3, onSubjects: 2, pending: 0 });
  });

  it("keeps every wave that finished before the deadline, and leaves the rest pending", async () => {
    const items = Array.from({ length: 20 }, (_, i): [string, string, string] => [`/running/r${i}`, `Running tip ${i}`, `2026-11-${String(10 + i).padStart(2, "0")}`]);
    web.set(`${W}/feed/`, { body: rss(...items), type: "application/rss+xml" });
    // A slow model: each wave takes 3 seconds, so before the deadline there is room for the
    // subjects' wave and 2 waves of titles, then no more.
    embed.mockImplementation(async (list, region, task) => {
      const got = await meaning(list, region, task);
      t += 3_000 - WAVE_TOOK;
      return got;
    });
    const r = await watchPublisher(ctx, { address: `${W}/` }, deps);
    if (!r.ok) throw new Error(r.error);
    const p = (await advancePublisher(ctx, r.value.id, t + 15_000, deps))!;
    expect(p.lastCheckAt).toBe(new Date(T0).toISOString());
    const days = await readDayPosts(ctx, lastDays(T0, 30), { db });
    const c = countPosts(days, [p.id]).byPublisher[p.id]!;
    expect(c.posts + c.pending).toBe(20);
    expect(c.posts).toBe(2 * WAVE);
    // The newest were matched.
    expect(Object.values(await postsOn("2026-11-29"))[0]!.s).not.toBeNull();
    expect(Object.values(await postsOn("2026-11-10"))[0]!.s).toBeNull();
    expect(pendingEntries(p.pending)[0]!.startsWith("2026-11-10:")).toBe(true);
  });

  it("keeps posts pending while the brand has no map, and reads no day for them meanwhile", async () => {
    deps = { ...deps, loadSubjects: async () => ({ subjects: [], stored: new Map() }) };
    const p = await watched(`${W}/`);
    expect(pendingEntries(p.pending)).toHaveLength(3);
    expect(embed).not.toHaveBeenCalled();
    // What keeping the brand's due record costs (it sits in the same list as the days).
    let before = db.collectionCalls("publisher_days");
    await refreshBrandDue(ctx, { db });
    const record = db.collectionCalls("publisher_days") - before;
    before = db.collectionCalls("publisher_days");
    const saved = db.raw("publishers", p.id)!.updatedAt;
    const ran = await advancePublisherSteps(ctx, p.id, t + 60_000, { ...deps, drain: true });
    // Nothing to match against: no day read (only the brand's state, read once for subjects set
    // aside, and its due record kept), and the publisher not saved.
    expect(ran.steps).toEqual([]);
    expect(db.collectionCalls("publisher_days") - before).toBe(record + 1);
    expect(db.raw("publishers", p.id)!.updatedAt).toBe(saved);
    expect(ran.publisher!.waiting).toBe(3);
  });

  it("tries again tomorrow when the feed can't be read, and after 3 in a row needs a person", async () => {
    let p = await watched(`${W}/`);
    web.delete(`${W}/feed/`);
    for (let i = 1; i <= 3; i += 1) {
      t = Date.parse(p.nextCheckAt!);
      p = (await advancePublisher(ctx, p.id, t + 60_000, deps))!;
      expect(p.failures).toBe(i);
    }
    expect(p).toMatchObject({ status: "needs_you", problem: "feed_unreachable" });
  });

  it("takes a feed made so badly that reading it would hold the server for minutes as one it can't read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let p = await watched(`${W}/`);
    web.set(`${W}/feed/`, { body: `<rss>${"<item>".repeat(150_000)}`, type: "application/rss+xml" });
    t = Date.parse(p.nextCheckAt!);
    limit.ms = 100;
    p = (await advancePublisher(ctx, p.id, t + 60_000, deps))!;
    limit.ms = undefined;
    expect(p).toMatchObject({ status: "watching", failures: 1 });
    expect(warn.mock.calls.flat().join("\n")).toContain("a file that takes too long to read");
    warn.mockRestore();
  });

  it("backs off a check that throws, so it doesn't run again on every scheduled run", async () => {
    let p = await watched(`${W}/`);
    t = Date.parse(p.nextCheckAt!);
    web.set(`${W}/feed/`, { body: rss(["/running/new", "Easy runs", "2026-12-03"]), type: "application/rss+xml" });
    // Writing the day throws (the database is down for that list).
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = db.collection.bind(db);
    db.collection = ((name: string) => {
      if (name === "publisher_days") throw new Error("write failed");
      return real(name);
    }) as typeof db.collection;
    p = (await advancePublisher(ctx, p.id, t + 60_000, deps))!;
    db.collection = real;
    warn.mockRestore();
    const stored = db.raw("publishers", p.id)!;
    // Our own side failed, not their feed: honest words, never counted toward needing a person, and a wait that grows.
    expect(stored).toMatchObject({ problem: "check_failed", errors: 1, failures: 0, status: "watching" });
    expect(PROBLEM_TEXT.check_failed).toBe("Something went wrong on our side while checking this publisher. We'll try again.");
    expect(stored.nextCheckAt).toBe(new Date(t + 3_600_000).toISOString());
    expect(nextStep({ ...p, nextCheckAt: stored.nextCheckAt as string }, t + 60_000)).toBeNull();
    // Again and again: 2 hours, 4 hours, and so on up to a day, and still not needing a person.
    for (const wait of [2, 4, 8, 16, 24, 24]) {
      t = Date.parse(db.raw("publishers", p.id)!.nextCheckAt as string);
      db.collection = ((name: string) => {
        if (name === "publisher_days") throw new Error("write failed");
        return real(name);
      }) as typeof db.collection;
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await advancePublisher(ctx, p.id, t + 60_000, deps);
      db.collection = real;
      expect(db.raw("publishers", p.id)!.nextCheckAt).toBe(new Date(t + wait * 3_600_000).toISOString());
    }
    expect(db.raw("publishers", p.id)).toMatchObject({ status: "watching", failures: 0, errors: 7 });
    // Once a check works, the note goes.
    t = Date.parse(db.raw("publishers", p.id)!.nextCheckAt as string);
    await advancePublisher(ctx, p.id, t + 60_000, deps);
    expect(db.raw("publishers", p.id)).toMatchObject({ problem: null, errors: 0 });
  });

  it("counts the posts that waited past the pending list's size, so they are never lost silently", async () => {
    deps = { ...deps, loadSubjects: async () => ({ subjects: [], stored: new Map() }) };
    let p = await watched(`${W}/`);
    const old = Array.from({ length: 999 }, (_, i) => `2026-11-${String(1 + (i % 28)).padStart(2, "0")}:${i.toString(16).padStart(16, "0")}`);
    Object.assign(db.raw("publishers", p.id)!, { pending: old.join(","), waiting: 999, nextCheckAt: new Date(t).toISOString() });
    web.set(`${W}/feed/`, { body: rss(["/a", "One", "2026-12-02"], ["/b", "Two", "2026-12-02"], ["/c", "Three", "2026-12-02"]), type: "application/rss+xml" });
    p = (await advancePublisher(ctx, p.id, t + 60_000, deps))!;
    expect(p.waiting).toBe(1_000);
    expect(p.dropped).toBe(2);
    expect(unsortableText(p.dropped)).toBe("2 older posts came in too many at once to sort, so they don't count toward your subjects.");
  });

  it("saves only while it holds its lease, and a person's change meanwhile wins over the step's schedule", async () => {
    const p = await watched(`${W}/`);
    t = Date.parse(p.nextCheckAt!);
    // A person pauses it while the check is reading the feed.
    embed.mockImplementation(async (items, region, task) => {
      await updatePublisher(ctx, p.id, { paused: true }, deps);
      return meaning(items, region, task);
    });
    web.set(`${W}/feed/`, { body: rss(["/running/new", "Easy runs", "2026-12-03"]), type: "application/rss+xml" });
    await advancePublisher(ctx, p.id, t + 60_000, deps);
    const stored = db.raw("publishers", p.id)!;
    expect(stored.status).toBe("paused");
    // The posts it wrote are still counted (they joined the ring), and the lease is let go.
    expect(ringHashes(stored.ring)[0]).toBe(postHash(`${W}/running/new`));
    expect(stored.leaseId).toBeNull();
    // A lease another caller holds: nothing runs and nothing is saved.
    Object.assign(db.raw("publishers", p.id)!, { status: "watching", nextCheckAt: new Date(t).toISOString(), leaseUntil: new Date(t + 600_000).toISOString(), leaseId: "someone" });
    const ran = await advancePublisherSteps(ctx, p.id, t + 60_000, deps);
    expect(ran.steps).toEqual([]);
    expect(db.raw("publishers", p.id)!.leaseId).toBe("someone");
  });

  it("never puts a publisher on the brand map, and never touches another brand", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    const map = { tenantId: "ten_A", rev: 1, identity: { name: "Acme Physio" }, subjects: [{ id: "sub_runs01", name: "Running", questions: [{ id: "q_runs01", text: "How do I start running?" }] }], names: [] };
    db.seed("brand_maps", "bm_ten_A", structuredClone(map));
    db.seed("publishers", "pub_bbbbbbbbbbbb", { tenantId: "ten_B", name: "Theirs", address: `${W}/`, status: "finding", ring: "" });
    deps = { ...deps, loadSubjects: undefined };
    const p = await watched(`${W}/`);
    expect(db.raw("brand_maps", "bm_ten_A")).toEqual(map);
    // The map's subjects were read for matching, from the map itself.
    expect(Object.values(await postsOn("2026-12-01"))[0]!.s).toEqual(["sub_runs01"]);
    expect(db.raw("publishers", "pub_bbbbbbbbbbbb")).toMatchObject({ tenantId: "ten_B", status: "finding" });
    expect(db.raw("publisher_days", dayDocId("ten_B", "2026-12-01"))).toBeUndefined();
    expect(p.status).toBe("watching");
  });
});
