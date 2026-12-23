import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { runArchitect } from "@/lib/content/create/architectRun";
import { issueName, issueWeek, startWeeklyIssue } from "./issue";
import { seedBrand, seedNewsletter, seedProgramme } from "./testing/seed";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "member" } as TenantContext;
const ctxB: TenantContext = { ...ctxA, tenantId: "ten_B" };
const NOW = () => new Date("2026-12-23T10:00:00.000Z");
const GRAPH = { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 } }], edges: [] };
const architect = () => vi.fn(async () => ({ ok: true as const, graph: GRAPH })) as unknown as typeof runArchitect;
const keep = vi.fn(async () => true);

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

  it("is made once a week in the newsletter, with a Newsletter hub and no spokes, and opens on its canvas", async () => {
    const db = seeded();
    const first = architect();
    const r = await startWeeklyIssue(ctxA, { db, now: NOW, architect: first, keep });
    expect(r).toEqual({ ok: true, workspaceId: "ws_nl", planId: "issue_2026-12-21", created: true, href: "/admin/workspace/ws_nl/create/issue_2026-12-21" });
    const plan = db.raw("workspaces/ws_nl/content_plans", "issue_2026-12-21") as { graph: { nodes: unknown[] } };
    expect(plan).toMatchObject({ name: "Acme weekly, week of 21 Dec 2026", status: "generating", topology: { hubChannel: "newsletter", spokeChannels: [] } });
    expect(plan.graph.nodes).toHaveLength(1);

    const again = architect();
    const second = await startWeeklyIssue(ctxA, { db, now: NOW, architect: again, keep });
    expect(second).toMatchObject({ ok: true, planId: "issue_2026-12-21", created: false });
    expect(again).not.toHaveBeenCalled();
  });

  it("says when there is no newsletter, or the architect couldn't lay it out", async () => {
    const db = seeded();
    expect(await startWeeklyIssue(ctxB, { db, now: NOW, architect: architect(), keep })).toEqual({ ok: false, status: 404, error: "no_newsletter" });
    const failing = vi.fn(async () => ({ ok: false as const, status: 502, error: "architect_failed" })) as unknown as typeof runArchitect;
    expect(await startWeeklyIssue(ctxA, { db, now: NOW, architect: failing, keep })).toEqual({ ok: false, status: 502, error: "architect_failed" });
    const throwing = vi.fn(async () => {
      throw new Error("model down");
    }) as unknown as typeof runArchitect;
    expect(await startWeeklyIssue(ctxA, { db, now: NOW, architect: throwing, keep })).toEqual({ ok: false, status: 502, error: "architect_failed" });
    // A later press tries again on the same week's plan.
    expect(await startWeeklyIssue(ctxA, { db, now: NOW, architect: architect(), keep })).toMatchObject({ ok: true, created: true });
  });
});
