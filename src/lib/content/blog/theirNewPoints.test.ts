import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan, updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import { BlogArticleFreshnessSchema, ContentNodeSchema, type BlogArticleFreshness } from "@/lib/types/contentPlan";
import { markChecked } from "./refreshAdmin";
import { FRESH, seedLiveArticle } from "./testing/freshness";
import { freshnessReasons, settledTheirPoints, storedReasons, theirNewPointsDetail, theirNewPointsReason } from "./theirNewPoints";

/**
 * Keep up with them's record on a live article (REFRESH_THEIR_POINTS_ENABLED), and what a build
 * without it does with an article it wrote. A made-up physio clinic and its competitors.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", role: "admin" };
const NOW = new Date("2026-11-30T09:00:00.000Z");

/**
 * Today's freshness record schema, as dev and prod read it before this change (src/lib/types/contentPlan.ts at
 * 24450638), copied so this test keeps saying what an older build does after a rollback.
 */
const TODAY_REASONS = ["age", "losing_clicks", "within_reach", "old_figure", "old_source", "dead_link", "new_questions", "no_page_date", "page_behind"] as const;
const TodaysFreshnessSchema = z.object({
  clockDays: z.union([z.literal(20), z.literal(30), z.literal(45)]),
  arm: z.enum(["test", "fixed"]),
  assignedAt: z.string().max(40),
  checkedAt: z.string().max(40).nullable().default(null),
  state: z.enum(["fresh", "soon", "due"]),
  reasons: z
    .array(z.object({ kind: z.enum(TODAY_REASONS), detail: z.string().max(200), hard: z.boolean() }))
    .max(12)
    .default([]),
  dueAt: z.string().max(40),
  sweptAt: z.string().max(40),
  deadLinks: z.array(z.string().max(2000)).max(10).default([]),
  linksCheckedAt: z.string().max(40).nullable().default(null),
  openAtStart: z.number().int().min(0).nullable().default(null),
  events: z
    .array(z.object({ at: z.string().max(40), kind: z.enum(["due", "checked", "updated"]), clockDays: z.number().int().min(1).max(365) }))
    .max(20)
    .default([]),
});

const raised = {
  articleId: "cmp_heel_p7",
  competitor: "Heel Clinic",
  title: "Clicking knees, explained",
  url: "https://heelclinic.example/knees",
  publishedAt: "2026-11-26",
  missing: ["Warm up before deep squats", "When a click comes with swelling, get it checked"],
  at: "2026-11-29T08:00:00.000Z",
};

const record = (over: Partial<BlogArticleFreshness> = {}): BlogArticleFreshness =>
  BlogArticleFreshnessSchema.parse({
    clockDays: 30,
    arm: "test",
    assignedAt: "2026-10-21T08:00:00.000Z",
    state: "due",
    reasons: [{ kind: "dead_link", detail: "1 link no longer opens", hard: true }],
    dueAt: "2026-11-20T08:00:00.000Z",
    sweptAt: "2026-11-29T08:00:00.000Z",
    events: [
      { at: "2026-11-20T08:00:00.000Z", kind: "due", clockDays: 30 },
      { at: "2026-11-21T08:00:00.000Z", kind: "checked", clockDays: 30 },
    ],
    theirPoints: { raised },
    ...over,
  });

describe("the their_new_points reason, worked out when read", () => {
  it("says who published, when, and the points yours doesn't cover, in 200 characters at most", () => {
    expect(theirNewPointsDetail(raised)).toBe(
      "Heel Clinic published on this on 26 Nov and covers 2 points yours doesn't: warm up before deep squats; when a click comes with swelling, get it checked",
    );
    const many = { ...raised, missing: Array.from({ length: 8 }, (_, i) => `A long point about knees and squats number ${"x".repeat(i)}`) };
    const long = theirNewPointsDetail(many);
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long).toContain("covers 8 points");
    expect(long.endsWith(";")).toBe(false);
  });

  it("is a hard reason only with 2 or more points, and joins the stored reasons only when read", () => {
    const f = record();
    expect(freshnessReasons(f, { theirs: true }).map((r) => r.kind)).toEqual(["dead_link", "their_new_points"]);
    // Off for the brand (the switch or a grant): a raise left on the record never shows.
    expect(freshnessReasons(f, { theirs: false }).map((r) => r.kind)).toEqual(["dead_link"]);
    expect(theirNewPointsReason(f.theirPoints)).toMatchObject({ kind: "their_new_points", hard: true });
    expect(theirNewPointsReason({ raised: { ...raised, missing: ["Warm up before deep squats"] } })).toBeNull();
    expect(freshnessReasons(record({ theirPoints: undefined }), { theirs: true }).map((r) => r.kind)).toEqual(["dead_link"]);
    expect(storedReasons(freshnessReasons(f, { theirs: true })).map((r) => r.kind)).toEqual(["dead_link"]);
  });

  it("is let go by a check or an update", () => {
    expect(settledTheirPoints(record().theirPoints)).toEqual({ raised: null });
    expect(settledTheirPoints(undefined)).toBeUndefined();
  });
});

describe("rollback safety: a build without this reads what it writes", () => {
  it("today's schema reads a record it wrote and keeps its clock, arm and events", () => {
    const written = record();
    const old = TodaysFreshnessSchema.safeParse(JSON.parse(JSON.stringify(written)));
    expect(old.success).toBe(true);
    expect(old.data).toMatchObject({ clockDays: 30, arm: "test", state: "due", events: written.events, reasons: [{ kind: "dead_link" }] });
    // It only strips the field it doesn't know.
    expect(old.data).not.toHaveProperty("theirPoints");
  });

  it("never stores the reason worked out when read: today's schema would refuse the whole record", () => {
    const withIt = { ...record(), reasons: freshnessReasons(record(), { theirs: true }) };
    expect(TodaysFreshnessSchema.safeParse(withIt).success).toBe(false);
    // So reading drops it, and every node write (which parses the node) can never store it.
    expect(BlogArticleFreshnessSchema.parse(withIt).reasons.map((r) => r.kind)).toEqual(["dead_link"]);
  });

  it("reads reasons leniently: a kind it doesn't know is dropped, never the article", () => {
    const f = BlogArticleFreshnessSchema.parse({ ...record(), reasons: [{ kind: "from_the_future", detail: "x", hard: true }, { kind: "age", detail: "45 days", hard: true }, "nonsense"] });
    expect(f.reasons).toEqual([{ kind: "age", detail: "45 days", hard: true }]);
    expect(BlogArticleFreshnessSchema.parse({ ...record(), reasons: "nonsense" }).reasons).toEqual([]);
    expect(BlogArticleFreshnessSchema.parse({ ...record(), theirPoints: { raised: "nonsense" } }).theirPoints).toBeUndefined();
  });
});

describe("cleared when the article is checked", () => {
  beforeEach(() => {
    for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(s, "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lets go of what was raised", async () => {
    const db = new FakeFirestore();
    seedLiveArticle(ctx, db, { freshness: record() });
    const r = await markChecked(ctx, { workspaceId: FRESH.workspaceId, planId: FRESH.planId, nodeId: "hub" }, { db, now: () => NOW });
    expect(r.ok).toBe(true);
    const f = (await getContentPlan(ctx, FRESH.workspaceId, FRESH.planId, db))!.graph.nodes.find((n) => n.id === "hub")!.blog!.freshness!;
    expect(f.theirPoints).toEqual({ raised: null });
    expect(freshnessReasons(f, { theirs: true }).map((r) => r.kind)).not.toContain("their_new_points");
  });

  it("a node write can't store a reason worked out when read", async () => {
    const db = new FakeFirestore();
    seedLiveArticle(ctx, db, { freshness: record() });
    await updateContentPlanNode(ctx, FRESH.workspaceId, FRESH.planId, "hub", { made: { unstamped: "dates_only" } }, db, {
      setFreshness: (current) => (current ? { ...current, reasons: freshnessReasons(current, { theirs: true }) } : current),
    });
    const raw = db.raw(`workspaces/${FRESH.workspaceId}/content_plans`, FRESH.planId) as Record<string, unknown>;
    const nodes = ((raw["graph.nodes"] as unknown[]) ?? (raw.graph as { nodes: unknown[] }).nodes) as unknown[];
    const hub = ContentNodeSchema.parse(nodes.find((n) => (n as { id: string }).id === "hub"));
    expect(TodaysFreshnessSchema.safeParse(JSON.parse(JSON.stringify(hub.blog!.freshness))).success).toBe(true);
  });
});
