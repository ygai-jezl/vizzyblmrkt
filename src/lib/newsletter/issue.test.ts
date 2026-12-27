import { describe, expect, it, vi } from "vitest";
import type { listTemplates } from "@/lib/tenant/workspaceContent";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { issueName, issueWeek, startWeeklyIssue } from "./issue";
import { seedBrand, seedNewsletter, seedProgramme } from "./testing/seed";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "member" } as TenantContext;
const ctxB: TenantContext = { ...ctxA, tenantId: "ten_B" };
const NOW = () => new Date("2026-12-23T10:00:00.000Z");
const templates = (...rows: Array<Record<string, unknown>>) => vi.fn(async () => rows) as unknown as typeof listTemplates;

function seeded() {
  const db = new FakeFirestore();
  seedNewsletter(db, "ten_A", "ws_nl", {}, { topics: ["product_led_growth"] });
  seedBrand(db, "ten_B");
  seedProgramme(db, "ten_B", "ws_b");
  return db;
}

describe("this week's issue", () => {
  it("is named for the newsletter and the Monday that starts the week", () => {
    expect(issueWeek(new Date("2026-12-23T10:00:00.000Z"))).toBe("2026-12-21");
    expect(issueWeek(new Date("2026-12-21T00:00:00.000Z"))).toBe("2026-12-21");
    expect(issueWeek(new Date("2026-12-27T23:59:00.000Z"))).toBe("2026-12-21");
    expect(issueName("Acme weekly", "2026-12-21")).toBe("Acme weekly, week of 21 Dec 2026");
  });

  it("is made once a week in the newsletter: one Newsletter hub, nothing made up, and it opens on its canvas", async () => {
    const db = seeded();
    const r = await startWeeklyIssue(ctxA, { db, now: NOW, templates: templates() });
    expect(r).toEqual({ ok: true, workspaceId: "ws_nl", planId: "issue_2026-12-21", created: true, href: "/admin/workspace/ws_nl/create/issue_2026-12-21" });
    const plan = db.raw("workspaces/ws_nl/content_plans", "issue_2026-12-21") as { graph: { nodes: Array<Record<string, unknown>>; edges: unknown[] } };
    // No angle and no brief of its own, so nothing reads as asked for by a person.
    expect(plan).toMatchObject({ name: "Acme weekly, week of 21 Dec 2026", status: "generating", scope: { spark: "" }, topology: { hubChannel: "newsletter", spokeChannels: [] } });
    expect(plan.graph.nodes).toHaveLength(1);
    expect(plan.graph.nodes[0]).toMatchObject({ id: "hub_issue_2026-12-21", type: "hub", channel: "newsletter", status: "empty", brief: "", body: "", templateId: null });
    expect(plan.graph.edges).toEqual([]);

    db.seed("workspaces/ws_nl/content_plans", "issue_2026-12-21", { ...plan, name: "Renamed by a person" });
    expect(await startWeeklyIssue(ctxA, { db, now: NOW, templates: templates() })).toMatchObject({ ok: true, planId: "issue_2026-12-21", created: false });
    expect(db.raw("workspaces/ws_nl/content_plans", "issue_2026-12-21")).toMatchObject({ name: "Renamed by a person" });
  });

  it("starts from the newsletter's own template when it has one, and without it when they can't be read", async () => {
    const hubOf = (db: FakeFirestore) => (db.raw("workspaces/ws_nl/content_plans", "issue_2026-12-21") as { graph: { nodes: Array<{ templateId: string | null }> } }).graph.nodes[0]!;
    const db = seeded();
    await startWeeklyIssue(ctxA, { db, now: NOW, templates: templates({ id: "t_post", channel: "linkedin", tier: "hub" }, { id: "t_nl", channel: "newsletter", tier: "hub" }) });
    expect(hubOf(db).templateId).toBe("t_nl");
    const other = seeded();
    const failing = vi.fn(async () => {
      throw new Error("down");
    }) as unknown as typeof listTemplates;
    expect(await startWeeklyIssue(ctxA, { db: other, now: NOW, templates: failing })).toMatchObject({ ok: true, created: true });
    expect(hubOf(other).templateId).toBeNull();
  });

  it("finishes a week's plan left without its piece, and says when there is no newsletter", async () => {
    const db = seeded();
    await startWeeklyIssue(ctxA, { db, now: NOW, templates: templates() });
    const plan = db.raw("workspaces/ws_nl/content_plans", "issue_2026-12-21") as Record<string, unknown>;
    db.seed("workspaces/ws_nl/content_plans", "issue_2026-12-21", { ...plan, graph: { nodes: [], edges: [] } });
    expect(await startWeeklyIssue(ctxA, { db, now: NOW, templates: templates() })).toMatchObject({ ok: true, created: true });
    expect((db.raw("workspaces/ws_nl/content_plans", "issue_2026-12-21") as { graph: { nodes: unknown[] } }).graph.nodes).toHaveLength(1);
    expect(await startWeeklyIssue(ctxB, { db, now: NOW, templates: templates() })).toEqual({ ok: false, status: 404, error: "no_newsletter" });
  });
});
