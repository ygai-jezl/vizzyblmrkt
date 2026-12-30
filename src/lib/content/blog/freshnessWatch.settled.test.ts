import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan, updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import { BlogArticleFreshnessSchema, BlogArticleMetaSchema, BlogBriefSchema, BlogSourceSchema } from "@/lib/types/contentPlan";
import type { Tenant } from "@/lib/types/tenant";
import { clearSearchConsoleReasons } from "./freshnessErase";
import { sweepBrand, type FreshnessDeps } from "./freshnessWatch";
import { markChecked } from "./refreshAdmin";
import { sampleHub, samplePlan } from "./testing/samplePlan";

// "Checked, nothing to change" settles the reasons a person looked at (Work task 53): the next day's
// look raises one again only for something it hasn't been checked for.
const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const ADMIN: TenantContext = { ...A, source: "idtoken", role: "admin", userId: "u_1" };
const tenant = { id: "ten_A", region: "us", status: "active" } as unknown as Tenant;
const PLANS = "workspaces/ws1/content_plans";
const KEY = "acme.example/blog/bread";
const BODY = "# How long does sourdough take?\n\nIn 2023, 38% of home bakers gave up. See [the survey](https://research.example.org/bakers) and [an old guide](https://gone.example.net/guide).";
const day = (n: number) => new Date(Date.parse("2026-11-24T12:00:00.000Z") + n * 86_400_000);

let db: FakeFirestore;
let losing: Map<string, string>;
let reach: Map<string, string>;
let dead: Set<string>;
const deps = (n: number, over: FreshnessDeps = {}): FreshnessDeps => ({
  db,
  now: () => day(n),
  rand: () => 0.99,
  losingPages: async () => losing,
  reachPages: async () => reach,
  openQuestions: async () => new Map(),
  checkLink: async (url) => (dead.has(url) ? "dead" : "ok"),
  ...over,
});
const look = (n: number, over: FreshnessDeps = {}) => sweepBrand(A, tenant, deps(n, over));
const hub = async () => (await getContentPlan(A, "ws1", "plan_1", db))!.graph.nodes[0]!;
const kinds = async () => (await hub()).blog!.freshness!.reasons.map((r) => r.kind);
const check = (n: number) => markChecked(ADMIN, { workspaceId: "ws1", planId: "plan_1", nodeId: "hub" }, { db, now: () => day(n) });
const write = (body: string) => updateContentPlanNode(A, "ws1", "plan_1", "hub", { body, made: { unstamped: "person_wrote" } }, db);

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(s, "true");
  db = new FakeFirestore();
  losing = new Map();
  reach = new Map();
  dead = new Set();
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Blog", createdAt: "2026-01-01T00:00:00.000Z" });
  const brief = BlogBriefSchema.parse({ sources: [BlogSourceSchema.parse({ url: "https://research.example.org/bakers", year: 2023 })] });
  const blog = {
    ...BlogArticleMetaSchema.parse({}),
    live: { url: `https://${KEY}`, at: "2026-11-01T08:00:00.000Z", by: "check" as const, titleMatched: true },
    // 23 days before the first look: past the new article grace, and inside its 45 day clock.
    dates: { published: { at: "2026-11-01", source: "page" as const }, page: { published: null, modified: null, readAt: "2026-11-01T08:00:00.000Z" } },
  };
  db.seed(PLANS, "plan_1", samplePlan({ blog: brief, strategy: { objective: "brand_visibility", hubUrl: `https://${KEY}` } }, sampleHub({ body: BODY, status: "approved", blog })));
});
afterEach(() => vi.unstubAllEnvs());

describe("Checked settles what a reason stood on", () => {
  it("an old figure marked checked doesn't make the article due the next day", async () => {
    await look(0);
    expect((await hub()).blog!.freshness).toMatchObject({ state: "due" });
    expect(await kinds()).toContain("old_figure");
    await check(0);
    const doc = await look(1);
    expect(await kinds()).toEqual([]);
    expect((await hub()).blog!.freshness!.state).toBe("fresh");
    expect(doc).toMatchObject({ counts: { fresh: 1, soon: 0, due: 0 }, due: [] });
    // And not the week after either.
    await look(8);
    expect(await kinds()).toEqual([]);
  });

  it("another old figure makes it due again, for that one only", async () => {
    await look(0);
    await check(0);
    // Its own words changed round the same figure: nothing new.
    await write(BODY.replace("of home bakers gave up", "of the home bakers asked gave up"));
    await look(1);
    expect(await kinds()).toEqual([]);
    await write(`${BODY}\n\nIn 2022, 61% bought a starter instead.`);
    await look(2);
    expect((await hub()).blog!.freshness!.reasons).toEqual([{ kind: "old_figure", detail: "A figure from 2022", hard: true }]);
    // Two figures from one year are two figures.
    await check(2);
    await write(`${BODY}\n\nIn 2022, 61% bought a starter instead. In 2022, 9% sold bread.`);
    await look(3);
    expect(await kinds()).toEqual(["old_figure"]);
  });

  it("a dead link, an old source and a page with no date stay settled until there is another", async () => {
    dead = new Set(["https://gone.example.net/guide"]);
    await look(0);
    expect(await kinds()).toEqual(["dead_link", "old_figure", "old_source", "no_page_date"]);
    await check(0);
    await look(8); // Its links are looked at again a week on, and it is still dead.
    expect(await kinds()).toEqual([]);
    dead.add("https://research.example.org/bakers");
    await look(16);
    expect((await hub()).blog!.freshness!.reasons).toEqual([{ kind: "dead_link", detail: "1 link no longer opens", hard: true }]);
  });

  it("losing clicks and within reach are settled for 28 days of new numbers, each only if it was there to check", async () => {
    losing.set(KEY, "Search Console: 120 clicks, down from 260.");
    await look(0);
    await check(0);
    reach.set(KEY, "Search Console: position 12 on average.");
    await look(1);
    // Within reach turned up after the check, so nobody has looked at it.
    expect(await kinds()).toEqual(["within_reach"]);
    await look(27);
    expect(await kinds()).toEqual(["within_reach"]);
    await look(28);
    expect(await kinds()).toContain("losing_clicks");
  });

  it("only what the person was shown is settled: a dead link found later still counts", async () => {
    await look(0);
    await check(0);
    dead = new Set(["https://gone.example.net/guide"]);
    await look(8);
    expect(await kinds()).toEqual(["dead_link"]);
  });

  it("a check made while a look is running wins: the look doesn't make it due again", async () => {
    await look(0);
    const doc = await look(1, { checkLink: async () => "ok", openQuestions: async () => new Map(), pageDates: async () => null, reachPages: async () => reach, losingPages: async () => {
      await check(1);
      return losing;
    } });
    expect((await hub()).blog!.freshness).toMatchObject({ state: "fresh", reasons: [] });
    expect(doc.due).toEqual([]);
  });

  it("the clock still runs: a checked article is due again when its time is up", async () => {
    await look(0);
    await check(0);
    await look(46);
    expect((await hub()).blog!.freshness).toMatchObject({ state: "due", clockDays: 45 });
    expect(await kinds()).toEqual(["age"]);
  });

  it("erasing Search Console's numbers forgets that a drop in clicks was settled, and nothing else", async () => {
    losing.set(KEY, "Search Console: 120 clicks, down from 260.");
    await look(0);
    await check(0);
    expect((await hub()).blog!.freshness!.settled).toMatchObject({ losingAt: day(0).toISOString() });
    expect(await clearSearchConsoleReasons(A, { db, now: day(1) })).toMatchObject({ failed: false, finished: true, articles: 1 });
    expect((await hub()).blog!.freshness!.settled).toMatchObject({ losingAt: null, reachAt: null });
    expect((await hub()).blog!.freshness!.settled!.figures).toHaveLength(1);
    losing.clear();
    await look(2);
    expect(await kinds()).toEqual([]);
  });

  it("an erase while a look is running still forgets it: the look doesn't write its own copy back", async () => {
    losing.set(KEY, "Search Console: 120 clicks, down from 260.");
    await look(0);
    await check(0);
    await look(1, {
      openQuestions: async () => {
        await clearSearchConsoleReasons(A, { db, now: day(1) });
        return new Map();
      },
    });
    expect((await hub()).blog!.freshness!.settled).toMatchObject({ losingAt: null });
    expect((await hub()).blog!.freshness!.settled!.figures).toHaveLength(1);
  });

  it("an article full of old figures is settled whole", async () => {
    await write(["# How long does sourdough take?", "", ...Array.from({ length: 90 }, (_, i) => `In 2023, ${i + 5}% of bakers in town ${i} gave up.`)].join("\n\n"));
    await look(0);
    expect(await kinds()).toContain("old_figure");
    await check(0);
    await look(1);
    expect(await kinds()).toEqual([]);
  });

  it("a record this build can't read as settled is left as it was: nothing settled, and the plan still opens", () => {
    const f = { clockDays: 20, arm: "test", assignedAt: "x", state: "fresh", dueAt: "x", sweptAt: "x", settled: { figures: "none" } };
    expect(BlogArticleFreshnessSchema.parse(f).settled).toBeUndefined();
  });
});
