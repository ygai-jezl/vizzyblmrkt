import { describe, expect, it } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { CompetitorArticle } from "@/lib/types/competitor";
import { BlogArticleFreshnessSchema, BlogArticleMetaSchema, BlogBriefSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { monitorCompetitor } from "@/lib/competitors/store";
import type { LiveArticle } from "./freshnessPages";
import { candidateArticles, inLookWindow, KEEP_UP, lookSince, monthsSince, newCompetitorArticles, questionOf } from "./keepUp";
import { sampleHub, samplePlan } from "./testing/samplePlan";

/** Finding what competitors published since the last look, and the live articles it is about. A made-up physio clinic. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = new Date("2026-12-03T09:00:00.000Z");

const theirs = (competitorId: string, over: Partial<CompetitorArticle> = {}) =>
  ({
    competitorId,
    url: `https://heelclinic.example/${over.title ?? "post"}`,
    title: "Knee clicking explained",
    publishedAt: "2026-12-01",
    queuedAt: "2026-12-01T10:00:00.000Z",
    readAt: "2026-12-01T11:00:00.000Z",
    readMonth: "2026-12",
    status: "read",
    readBy: "direct",
    version: 4,
    question: "Why does my knee click when I squat?",
    subjectIds: ["sub_knees"],
    points: ["Warm up before deep squats", "Clicking without pain is usually harmless"],
    ...over,
  }) as never;

describe("where a look counts from", () => {
  it("only notes the time on the first look, then counts from the last look less a lag, never before the first", () => {
    expect(lookSince(undefined, NOW)).toBeNull();
    expect(lookSince({ from: "2026-11-01T09:00:00.000Z", lookedAt: "2026-12-02T09:00:00.000Z" }, NOW)).toBe(new Date(Date.parse("2026-12-02T09:00:00.000Z") - KEEP_UP.LAG_DAYS * 86_400_000).toISOString());
    expect(lookSince({ from: "2026-12-01T09:00:00.000Z", lookedAt: "2026-12-02T09:00:00.000Z" }, NOW)).toBe("2026-12-01T09:00:00.000Z");
  });

  it("counts a day with no time from the start of the day the window starts on, so the first day's articles are never lost", () => {
    const since = "2026-12-10T00:06:10.000Z";
    const now = new Date("2026-12-12T00:08:00.000Z");
    expect(inLookWindow("2026-12-10", since, now)).toBe(true);
    expect(inLookWindow("2026-12-09", since, now)).toBe(false);
    // A time is placed exactly.
    expect(inLookWindow("2026-12-10T00:05:00.000Z", since, now)).toBe(false);
    expect(inLookWindow("2026-12-10T00:07:00.000Z", since, now)).toBe(true);
    // Never more than a day ahead, and never one that can't be read.
    expect(inLookWindow("2026-12-14", since, now)).toBe(false);
    expect(inLookWindow(null, since, now)).toBe(false);
    expect(inLookWindow("soon", since, now)).toBe(false);
  });

  it("reads last month too while the window starts in it", () => {
    expect(monthsSince("2026-11-25T09:00:00.000Z", NOW)).toEqual(["2026-12", "2026-11"]);
    expect(monthsSince("2026-12-01T09:00:00.000Z", NOW)).toEqual(["2026-12"]);
    expect(monthsSince("2026-01-01T09:00:00.000Z", NOW)).toHaveLength(KEEP_UP.MAX_MONTHS);
  });
});

describe("competitor articles published since the last look", () => {
  it("counts only page reads with points, published (else found) since, of competitors still listed, and only the brand's own", async () => {
    const db = new FakeFirestore();
    const r = await monitorCompetitor(A, { website: "heelclinic.example", name: "Heel Clinic" }, { db });
    if (!r.ok) throw new Error(r.error);
    const heel = r.value.competitor.id;
    const repo = forTenant(A, db).competitorArticles;
    await repo.create("new", theirs(heel));
    await repo.create("undated", theirs(heel, { publishedAt: null, queuedAt: "2026-12-02T08:00:00.000Z" }));
    await repo.create("last_month", theirs(heel, { publishedAt: "2026-11-29", readMonth: "2026-11" }));
    // Dated, with no time, the day the window starts on: counted, though the window starts at 09:00.
    await repo.create("start_day", theirs(heel, { publishedAt: "2026-11-25", readMonth: "2026-11" }));
    await repo.create("day_before", theirs(heel, { publishedAt: "2026-11-24", readMonth: "2026-11" }));
    // Not counted: read before points, read with none, through Google, published before the window,
    // re-read today but published long ago (never by when it was read), and a competitor no longer listed.
    await repo.create("v3", theirs(heel, { version: 3, points: undefined }));
    await repo.create("no_points", theirs(heel, { points: [] }));
    await repo.create("google", theirs(heel, { readBy: "google", version: 1 }));
    await repo.create("old", theirs(heel, { publishedAt: "2026-11-10" }));
    await repo.create("reread", theirs(heel, { publishedAt: "2026-09-02", readAt: "2026-12-03T08:00:00.000Z" }));
    await repo.create("gone", theirs("cmp_gone0001"));
    await forTenant(B, db).competitorArticles.create("other_brand", theirs(heel) as never);
    const got = await newCompetitorArticles(A, "2026-11-25T09:00:00.000Z", NOW, { db });
    expect(got.map((a) => a.id)).toEqual(["start_day", "last_month", "new", "undated"]);
    expect(got[2]).toMatchObject({ competitor: "Heel Clinic", day: "2026-12-01", publishedAt: "2026-12-01", points: ["Warm up before deep squats", "Clicking without pain is usually harmless"] });
    expect(got[3]).toMatchObject({ day: "2026-12-02T08:00:00.000Z", publishedAt: null });
  });
});

describe("the live articles it is about", () => {
  const live = (planId: string, subjectId: string | null, question: string, withClock = true): LiveArticle => {
    const hub = sampleHub({
      body: `# ${question}\n\nAn answer.`,
      blog: {
        ...BlogArticleMetaSchema.parse({}),
        ...(withClock ? { freshness: BlogArticleFreshnessSchema.parse({ clockDays: 30, arm: "test", assignedAt: "x", state: "fresh", dueAt: "x", sweptAt: "x" }) } : {}),
      },
    });
    const plan = { ...samplePlan({ id: planId }, hub), blog: BlogBriefSchema.parse({ primaryQuestion: question, ...(subjectId ? { subjectId } : {}) }) } as ContentPlan;
    return { plan, hub, url: `https://physio.example/${planId}`, key: null };
  };

  it("are, as a first cut, those with a clock on a subject one of their new articles is on, 6 at most", () => {
    const ours = [
      live("p_stairs", "sub_knees", "Why do my knees hurt on stairs?"),
      live("p_click", "sub_knees", "Why does my knee click when I squat?"),
      live("p_back", "sub_back", "Why does my back click?"),
      live("p_new", "sub_knees", "Why does my knee click?", false),
      ...Array.from({ length: 6 }, (_, i) => live(`p_more${i}`, "sub_knees", `Knee question ${i}?`)),
    ];
    const got = candidateArticles([{ subjectIds: ["sub_knees"] }], ours);
    expect(got.map((a) => a.plan.id)).toEqual(["p_stairs", "p_click", "p_more0", "p_more1", "p_more2", "p_more3"]);
    expect(got).toHaveLength(KEEP_UP.MAX_OURS);
    expect(candidateArticles([{ subjectIds: [] }], ours)).toEqual([]);
    // Those already compared with every new article on their subject are left out before the cut, so a 7th still gets its turn.
    const seen = new Set(["p_stairs", "p_click", "p_more0"]);
    const later = candidateArticles([{ subjectIds: ["sub_knees"] }], ours, (a) => seen.has(a.plan.id));
    expect(later.map((a) => a.plan.id)).toEqual(["p_more1", "p_more2", "p_more3", "p_more4", "p_more5"]);
    // One compared with one new article but not another on its subject is still asked about.
    const two = [{ id: "t1", subjectIds: ["sub_knees"] }, { id: "t2", subjectIds: ["sub_knees"] }];
    expect(candidateArticles(two, ours, (a, t) => t.id === "t1").map((a) => a.plan.id)).toEqual(got.map((a) => a.plan.id));
    // Which of them a competitor article is about is asked by question, not by these words.
    expect(questionOf(ours[1]!)).toBe("Why does my knee click when I squat?");
  });
});
