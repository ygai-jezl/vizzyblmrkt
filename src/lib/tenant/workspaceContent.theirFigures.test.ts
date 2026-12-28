import { describe, it, expect } from "vitest";
import { updateContentPlan, updateContentPlanNode } from "./workspaceContent";
import { FakeFirestore } from "./testing/fakeFirestore";
import { BlogArticleMetaSchema, ContentPlanSchema, ContentGraphSchema } from "@/lib/types/contentPlan";
import type { TenantContext } from "./types";

/** The competitors' numbers an article's checks read (`blog.theirFigures`) are the writer's: only
 *  a node write (the writer, the fact check) changes them, and a canvas Save keeps the stored list. */

const TENANT = "ten_test";
const WS = "ws_1";
const PLAN = "plan_1";
const PATH = `workspaces/${WS}/content_plans`;
const T = "2020-01-01T00:00:00.000Z";
const ctx: TenantContext = { tenantId: TENANT, region: "us", source: "system" };

const hub = (blog: Record<string, unknown> | undefined) => ({
  id: "hub",
  type: "hub" as const,
  channel: "blog",
  role: "Hub",
  position: { x: 0, y: 0 },
  body: "# Why do clinics lose patients?",
  status: "generated" as const,
  ...(blog ? { blog: BlogArticleMetaSchema.parse(blog) } : {}),
});

function seed(db: FakeFirestore, nodes: Record<string, unknown>[]): void {
  db.seed(
    PATH,
    PLAN,
    ContentPlanSchema.parse({ id: PLAN, tenantId: TENANT, workspaceId: WS, name: "P", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "blog" }, graph: { nodes, edges: [] }, createdAt: T, updatedAt: T }),
  );
}

function stored(db: FakeFirestore): Record<string, unknown> {
  const raw = db.raw(PATH, PLAN) as Record<string, unknown>;
  return (((raw["graph.nodes"] as unknown[]) ?? (raw.graph as { nodes: unknown[] }).nodes) as Array<Record<string, unknown>>)[0]!;
}

describe("an article's competitor numbers through saves", () => {
  it("a canvas Save keeps the stored list, whatever it sends", async () => {
    const db = new FakeFirestore();
    seed(db, [hub({ slug: "why", theirFigures: ["40", "73"] })]);
    for (const sent of [{ slug: "why-now" }, { slug: "why-now", theirFigures: ["11"] }]) {
      await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub(sent)], edges: [] }) }, db);
      expect(stored(db)).toMatchObject({ blog: { slug: "why-now", theirFigures: ["40", "73"] } });
    }
  });

  it("a canvas Save can't add a list the article never had", async () => {
    const db = new FakeFirestore();
    seed(db, [hub({ slug: "why" })]);
    await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub({ slug: "why", theirFigures: ["11"] })], edges: [] }) }, db);
    expect((stored(db).blog as Record<string, unknown>)).not.toHaveProperty("theirFigures");
  });

  it("a canvas Save keeps which of their points the article covers, as the writer last checked it", async () => {
    const db = new FakeFirestore();
    const theirPoints = { covered: ["Strengthen the quads first"], missing: ["Warm up before deep squats"], at: "2026-11-30T10:00:00.000Z" };
    seed(db, [hub({ slug: "why", theirPoints })]);
    await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub({ slug: "why-now", theirPoints: { covered: ["Warm up before deep squats"], missing: [], at: T } })], edges: [] }) }, db);
    expect(stored(db)).toMatchObject({ blog: { slug: "why-now", theirPoints } });
    // None stored: a Save can't add one.
    const fresh = new FakeFirestore();
    seed(fresh, [hub({ slug: "why" })]);
    await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub({ slug: "why", theirPoints })], edges: [] }) }, fresh);
    expect(stored(fresh).blog as Record<string, unknown>).not.toHaveProperty("theirPoints");
    // The writer's node write replaces it.
    const updated = await updateContentPlanNode(ctx, WS, PLAN, "hub", { body: "# New", blog: BlogArticleMetaSchema.parse({ slug: "why", theirPoints: { covered: [], missing: ["Rest is not always the answer"], at: T } }), made: { unstamped: "nothing_made" } }, db);
    expect(updated?.blog?.theirPoints).toEqual({ covered: [], missing: ["Rest is not always the answer"], at: T });
  });

  it("a canvas Save keeps which of the press's points the article covers, and can't add one", async () => {
    const db = new FakeFirestore();
    const pressPoints = { covered: ["Clicking without pain is usually harmless"], missing: [], at: "2026-12-04T10:00:00.000Z" };
    seed(db, [hub({ slug: "why", pressPoints })]);
    await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub({ slug: "why-now", pressPoints: { covered: [], missing: ["Rest is not always the answer"], at: T } })], edges: [] }) }, db);
    expect(stored(db)).toMatchObject({ blog: { slug: "why-now", pressPoints } });
    const fresh = new FakeFirestore();
    seed(fresh, [hub({ slug: "why" })]);
    await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub({ slug: "why", pressPoints })], edges: [] }) }, fresh);
    expect(stored(fresh).blog as Record<string, unknown>).not.toHaveProperty("pressPoints");
  });

  it("a canvas Save keeps the outline the article was written from, and can't add one", async () => {
    const db = new FakeFirestore();
    const fromOutline = { format: "comparison", by: "person", at: "2026-12-24T10:00:00.000Z" };
    seed(db, [hub({ slug: "why", fromOutline })]);
    for (const sent of [{ slug: "why-now" }, { slug: "why-now", fromOutline: { format: "guide", by: "model", at: T } }]) {
      await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub(sent)], edges: [] }) }, db);
      expect(stored(db)).toMatchObject({ blog: { slug: "why-now", fromOutline } });
    }
    const fresh = new FakeFirestore();
    seed(fresh, [hub({ slug: "why" })]);
    await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub({ slug: "why", fromOutline })], edges: [] }) }, fresh);
    expect(stored(fresh).blog as Record<string, unknown>).not.toHaveProperty("fromOutline");
    // An article written again with no outline loses it: the writer's meta is the whole truth.
    const updated = await updateContentPlanNode(ctx, WS, PLAN, "hub", { body: "# New", blog: BlogArticleMetaSchema.parse({ slug: "why" }), made: { unstamped: "nothing_made" } }, db);
    expect(updated?.blog).not.toHaveProperty("fromOutline");
  });

  it("a canvas Save keeps the brand's own figures the article states, and can't add or change one", async () => {
    const db = new FakeFirestore();
    const ownFigures = {
      figures: [{ id: "bfg_clinics_nov", said: "1,437", dates: "November 2026", ref: "F1" }],
      lines: [{ text: "1,437 clinics did.", source: "{{F1}} clinics did." }],
    };
    seed(db, [hub({ slug: "why", ownFigures })]);
    for (const sent of [{ slug: "why-now" }, { slug: "why-now", ownFigures: { figures: [{ ...ownFigures.figures[0], id: "bfg_other", said: "9" }], lines: [] } }]) {
      await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub(sent)], edges: [] }) }, db);
      expect(stored(db)).toMatchObject({ blog: { slug: "why-now", ownFigures } });
    }
    const fresh = new FakeFirestore();
    seed(fresh, [hub({ slug: "why" })]);
    await updateContentPlan(ctx, WS, PLAN, { graph: ContentGraphSchema.parse({ nodes: [hub({ slug: "why", ownFigures })], edges: [] }) }, fresh);
    expect(stored(fresh).blog as Record<string, unknown>).not.toHaveProperty("ownFigures");
  });

  it("the writer's node write stores its list", async () => {
    const db = new FakeFirestore();
    seed(db, [hub({ slug: "why", theirFigures: ["40"] })]);
    const updated = await updateContentPlanNode(ctx, WS, PLAN, "hub", { body: "# New", blog: BlogArticleMetaSchema.parse({ slug: "why", theirFigures: ["95", "40"] }), made: { unstamped: "nothing_made" } }, db);
    expect(updated?.blog?.theirFigures).toEqual(["95", "40"]);
  });
});
