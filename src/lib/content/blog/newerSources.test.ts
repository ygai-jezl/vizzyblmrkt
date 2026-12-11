import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BlogArticleFreshnessSchema, BlogArticleMetaSchema, BlogBriefSchema, FreshnessNewerSourceSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { publisherArticleId } from "@/lib/types/publisher";
import type { LiveArticle } from "./freshnessPages";
import { citedBy, citedKey, figureYear, isNewerSource, newPublisherArticles, ownYear, yearsNamed } from "./newerSources";
import { newerSourceNow, settledNewerSource, withNewer } from "./newerSourceReason";
import { sampleHub, samplePlan } from "./testing/samplePlan";

/** Newer sources' rules (PUBLISHER_REFRESH_ENABLED), on a made-up physio clinic and made-up publications. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = new Date("2026-12-03T09:00:00.000Z");
const RW = { id: "pub_aaaaaaaaaaaa", name: "Runners' Weekly", site: "runners-weekly.example" };
const GONE = { id: "pub_dddddddddddd", name: "Old Desk", site: "old-desk.example" };

const live = (sources: Array<{ url: string; year: number | null }>, dates: { published: string; updated?: string }, body = "Most clicks are harmless."): LiveArticle => {
  const hub = sampleHub({
    body,
    blog: {
      ...BlogArticleMetaSchema.parse({}),
      dates: { published: { at: dates.published, source: "page" }, ...(dates.updated ? { updated: { at: dates.updated, source: "change" as const } } : {}) },
    },
  });
  const plan = samplePlan({ blog: BlogBriefSchema.parse({ primaryQuestion: "Why does my knee click?", sources: sources.map((s) => ({ ...s, title: "A study", publisher: "A study", fact: "A fact." })) }) }, hub) as ContentPlan;
  return { plan, hub: plan.graph.nodes[0]!, url: "https://acmephysio.example/blog/knee", key: null };
};

describe("what a newer source is", () => {
  it("is later than the newest year the article's own sources give", () => {
    const a = live(
      [
        { url: "https://old.example.org/a", year: 2023 },
        { url: "https://old.example.org/b", year: 2025 },
        { url: "https://old.example.org/c", year: null },
      ],
      { published: "2026-11-01" },
    );
    expect(ownYear(a)).toEqual({ year: 2025, than: "sources" });
    const cited = citedBy(a);
    expect(isNewerSource({ url: "https://new.example.org/2026", year: 2026 }, ownYear(a), cited, 2027)).toBe(true);
    // The same year, an older one, or no year at all: never.
    expect(isNewerSource({ url: "https://new.example.org/2025", year: 2025 }, ownYear(a), cited, 2027)).toBe(false);
    expect(isNewerSource({ url: "https://new.example.org/2024", year: 2024 }, ownYear(a), cited, 2027)).toBe(false);
    expect(isNewerSource({ url: "https://new.example.org/undated", year: null }, ownYear(a), cited, 2027)).toBe(false);
  });

  it("with no dated source, is later than the year the article was last updated, else published", () => {
    expect(ownYear(live([{ url: "https://old.example.org/a", year: null }], { published: "2025-03-01" }))).toEqual({ year: 2025, than: "article" });
    expect(ownYear(live([], { published: "2025-03-01", updated: "2026-02-01T10:00:00.000Z" }))).toEqual({ year: 2026, than: "article" });
    expect(isNewerSource({ url: "https://new.example.org/2026", year: 2026 }, ownYear(live([], { published: "2025-03-01", updated: "2026-02-01" })), new Set(), 2027)).toBe(false);
    expect(isNewerSource({ url: "https://new.example.org/2026", year: 2026 }, null, new Set(), 2027)).toBe(false);
  });

  it("goes by the latest year its fact names, when it names one", () => {
    expect(yearsNamed("From 2024 to 2026, 58% of 2000 runners, up 2023% on 1989, by 2031.", 2027)).toEqual([2000, 2024, 2026]);
    expect(figureYear({ year: 2026, fact: "In our 2025 reader survey, 38% said so." }, 2027)).toBe(2025);
    expect(figureYear({ year: 2026, fact: "38% said so." }, 2027)).toBe(2026);
    expect(figureYear({ year: null, fact: "In 2026, 38% said so." }, 2027)).toBeNull();
    const own = { year: 2025 };
    expect(isNewerSource({ url: "https://a.example.org", year: 2026, fact: "In our 2025 survey, 38% said so." }, own, new Set(), 2027)).toBe(false);
    expect(isNewerSource({ url: "https://a.example.org", year: 2026, fact: "From 2024 to 2026, it rose to 58%." }, own, new Set(), 2027)).toBe(true);
    expect(isNewerSource({ url: "https://a.example.org", year: 2026, fact: "In 2023 and 2024, 58% said so." }, own, new Set(), 2027)).toBe(false);
  });

  it("never reads a forecast's year as when the figure is from", () => {
    expect(figureYear({ year: 2024, fact: "Clinic visits rose 12% and are expected to double by 2027." }, 2027)).toBe(2024);
    expect(figureYear({ year: 2026, fact: "In our 2025 survey, 38% planned to switch by 2027." }, 2027)).toBe(2025);
    expect(isNewerSource({ url: "https://a.example.org", year: 2024, fact: "Visits rose 12% and should double by 2027." }, { year: 2025 }, new Set(), 2027)).toBe(false);
  });

  it("is never one the article already cites, on its brief or in its copy, however the address is written", () => {
    const a = live([{ url: "https://www.study.example.org/knees/", year: 2024 }], { published: "2026-11-01" }, "See [the report](https://report.example.org/2026#top).");
    const cited = citedBy(a);
    expect(isNewerSource({ url: "https://study.example.org/knees", year: 2026 }, ownYear(a), cited, 2027)).toBe(false);
    expect(isNewerSource({ url: "https://report.example.org/2026", year: 2026 }, ownYear(a), cited, 2027)).toBe(false);
    expect(isNewerSource({ url: "https://study.example.org/knees?page=2", year: 2026 }, ownYear(a), cited, 2027)).toBe(true);
    expect(citedKey("https://WWW.Study.example.org/knees/#x")).toBe("study.example.org/knees");
  });
});

describe("a newer source on an article's record", () => {
  const raised = {
    articleId: "pa_pub_aaaaaaaaaaaa_0123456789abcdef",
    source: { url: "https://research.example.org/knees-2026", title: "Knee sounds study", publisher: "Example Research", year: 2026, fact: "Of them, 62% reported no pain.", figure: "62%", kind: "named" as const, via: { publisher: "Runners' Weekly", title: "Why knees click", url: "https://www.runners-weekly.example/knees/0123" } },
    figureYear: null,
    than: "sources" as const,
    at: "2026-12-01T09:00:00.000Z",
  };

  it("is replaced by a new raise, kept by a look that found none, and let go by an update after it or a check", () => {
    expect(withNewer(undefined, { raised: null })).toEqual({ raised: null });
    expect(withNewer({ raised }, { raised: null })).toEqual({ raised });
    const next = { ...raised, articleId: "pa_pub_aaaaaaaaaaaa_1123456789abcdef", at: "2026-12-02T09:00:00.000Z" };
    expect(withNewer({ raised }, { raised: next })).toEqual({ raised: next });
    expect(newerSourceNow({ raised }, "2026-11-30")).toEqual({ raised });
    expect(newerSourceNow({ raised }, "2026-12-02T08:00:00.000Z")).toEqual({ raised: null });
    expect(newerSourceNow(undefined, "2026-12-02")).toBeUndefined();
    expect(settledNewerSource({ raised })).toEqual({ raised: null });
    expect(settledNewerSource(undefined)).toBeUndefined();
  });

  it("parses leniently, and a record with it reads as before in a build without it", () => {
    expect(FreshnessNewerSourceSchema.parse({ raised })).toEqual({ raised });
    const record = {
      clockDays: 30,
      arm: "test",
      assignedAt: "2026-11-02T08:00:00.000Z",
      state: "due",
      reasons: [{ kind: "age", detail: "31 days", hard: true }],
      dueAt: "2026-12-02T00:00:00.000Z",
      sweptAt: "2026-12-03T09:00:00.000Z",
      newerSource: { raised },
    };
    expect(BlogArticleFreshnessSchema.parse(record).newerSource).toEqual({ raised });
    // A field that doesn't parse reads as none, never failing the article.
    const bad = BlogArticleFreshnessSchema.parse({ ...record, newerSource: { raised: { articleId: 3 } } });
    expect(bad.newerSource).toBeUndefined();
    expect(bad.state).toBe("due");
    // A build without the field (today's schema without it) strips it and reads the rest as it always did.
    const before = BlogArticleFreshnessSchema.omit({ newerSource: true }).parse(record);
    expect(before).not.toHaveProperty("newerSource");
    expect(before).toMatchObject({ state: "due", reasons: [{ kind: "age" }] });
  });
});

describe("publisher articles read since the last look", () => {
  const seedArticle = (db: FakeFirestore, ctx: TenantContext, pub: { id: string }, hash: string, over: Record<string, unknown> = {}) =>
    db.seed("publisher_articles", publisherArticleId(pub.id, hash), {
      tenantId: ctx.tenantId,
      publisherId: pub.id,
      hash,
      day: "2026-12-01",
      url: `https://www.runners-weekly.example/knees/${hash.slice(0, 4)}`,
      title: "Why knees click",
      status: "read",
      readAt: "2026-12-01T11:00:00.000Z",
      readMonth: "2026-12",
      publishedAt: "2026-12-01",
      subjectIds: ["sub_knees"],
      stats: [{ figure: "62%", about: "no pain", quote: "", theirOwn: false, source: { url: "https://research.example.org/knees-2026", domain: "research.example.org" } }],
      ...over,
    });

  it("counts read ones with a figure to check, published (else found) since, of publishers still watched, and only the brand's own", async () => {
    const db = new FakeFirestore();
    db.seed("publishers", RW.id, { tenantId: "ten_A", name: RW.name, address: `https://www.${RW.site}/`, site: RW.site, status: "watching", reader: "direct", createdAt: "2026-11-01T00:00:00Z" });
    seedArticle(db, A, RW, "0000000000000001");
    seedArticle(db, A, RW, "0000000000000002", { publishedAt: null, day: "2026-12-02" });
    seedArticle(db, A, RW, "0000000000000003", { publishedAt: "2026-11-29", readMonth: "2026-11" });
    // Dated, with no time, the day the window starts on: counted, though the window starts at 09:00.
    seedArticle(db, A, RW, "0000000000000009", { publishedAt: "2026-11-25", readMonth: "2026-11" });
    // Not counted: the day before, not read, no figure that leads anywhere, published before the window
    // though read since, a publisher no longer watched, another brand's.
    seedArticle(db, A, RW, "000000000000000a", { publishedAt: "2026-11-24", readMonth: "2026-11" });
    seedArticle(db, A, RW, "0000000000000004", { status: "failed" });
    seedArticle(db, A, RW, "0000000000000005", { stats: [{ figure: "15%", about: "", quote: "", theirOwn: false, source: null }] });
    seedArticle(db, A, RW, "0000000000000006", { publishedAt: "2026-11-20", readAt: "2026-12-02T08:00:00.000Z" });
    seedArticle(db, A, GONE, "0000000000000007");
    seedArticle(db, B, RW, "0000000000000008");
    const got = await newPublisherArticles(A, "2026-11-25T09:00:00.000Z", NOW, { db });
    expect(got.map((t) => [t.found.article.id.slice(-2), t.day, t.found.publisher.name])).toEqual([
      ["09", "2026-11-25", "Runners' Weekly"],
      ["03", "2026-11-29", "Runners' Weekly"],
      ["01", "2026-12-01", "Runners' Weekly"],
      ["02", "2026-12-02", "Runners' Weekly"],
    ]);
  });
});
