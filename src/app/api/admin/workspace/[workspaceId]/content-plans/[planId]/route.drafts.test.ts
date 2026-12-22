import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Approving an email in a plan save pairs the layout the AI made for it (AI_DRAFTS_KEPT_ENABLED, Work task 56).
let fake: FakeFirestore;
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, forTenant: (ctx: Parameters<typeof actual.forTenant>[0], db?: Parameters<typeof actual.forTenant>[1]) => actual.forTenant(ctx, db ?? fake) };
});
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const content = vi.hoisted(() => ({ getContentPlan: vi.fn(), updateContentPlan: vi.fn(), deleteContentPlan: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
vi.mock("@/lib/agentRecord/drafts", () => ({ closePlanDraft: vi.fn(async () => 0) }));
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: vi.fn(), removePlanPageSoftly: vi.fn() }));
vi.mock("@/lib/content/blog/seen", () => ({ syncSeenHolds: vi.fn() }));
vi.mock("@/lib/content/blog/hubActions", () => ({ keepApprovedSeen: vi.fn() }));
vi.mock("@/lib/autopilot/answers", () => ({ closeDraftRows: vi.fn(), draftDoneWith: () => false }));

import { keepDraft, readDraft } from "@/lib/aiDrafts/keep";
import { layoutParts } from "@/lib/aiDrafts/places/layout";
import { layoutDraftId } from "@/lib/types/aiDraft";
import type { EmailLayout } from "@/lib/types/emailLayout";

const { PUT } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as const;
const params = { params: Promise.resolve({ workspaceId: "ws1", planId: "p1" }) };
const save = (body: unknown) =>
  new Request("http://localhost/api/admin/workspace/ws1/content-plans/p1", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const LAYOUT = {
  blocks: [
    { id: "b0", kind: "heading", role: null, html: "<p>Fresh bread from seven</p>", level: 2, align: "left" },
    { id: "b1", kind: "text", role: "copy", html: "<p>Come early for the sourdough.</p>" },
  ],
} as EmailLayout;
/** Saved a minute from now, after the layout below is kept, unless a test says otherwise. */
const soon = () => new Date(Date.now() + 60_000).toISOString();
const plan = (status: string, heading = "<p>Fresh bread from seven</p>", updatedAt = soon()) => ({
  id: "p1",
  workspaceId: "ws1",
  name: "Week",
  status: "ready",
  updatedAt,
  graph: { nodes: [{ id: "em", type: "email", channel: "newsletter", status, subject: "Bread", body: "Fresh bread.", layout: { blocks: [{ ...LAYOUT.blocks[0]!, html: heading }, LAYOUT.blocks[1]!] } }], edges: [] },
});

beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Hearth Bakery" });
  session.getAdminContext.mockResolvedValue(admin);
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a plan save that approves an email", () => {
  it("pairs the AI's layout with the approved one, once", async () => {
    await keepDraft(admin, { id: layoutDraftId("p1", "em"), kind: "email_layout", parts: layoutParts(LAYOUT), made: null, workspaceId: "ws1", planId: "p1", nodeId: "em" });
    content.getContentPlan.mockResolvedValueOnce(plan("generated")).mockResolvedValueOnce(plan("approved", "<p>Fresh bread from six</p>"));
    expect((await PUT(save({ name: "Week" }), params)).status).toBe(200);
    const pairs = (await readDraft(admin, layoutDraftId("p1", "em")))!.pairs;
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ trigger: "approve", final: { userId: "usr_admin" }, measures: { changed: 1, keptAsMade: false } });
  });

  it("pairs nothing when the layout was made again after the approval was saved", async () => {
    await keepDraft(admin, { id: layoutDraftId("p1", "em"), kind: "email_layout", parts: layoutParts(LAYOUT), made: null, workspaceId: "ws1", planId: "p1", nodeId: "em" });
    const earlier = "2026-01-01T00:00:00.000Z";
    content.getContentPlan.mockResolvedValueOnce(plan("generated", undefined, earlier)).mockResolvedValueOnce(plan("approved", undefined, earlier));
    expect((await PUT(save({ name: "Week" }), params)).status).toBe(200);
    expect((await readDraft(admin, layoutDraftId("p1", "em")))!.pairs).toEqual([]);
  });

  it("pairs nothing for an email already approved, or with no kept layout", async () => {
    content.getContentPlan.mockResolvedValueOnce(plan("generated")).mockResolvedValueOnce(plan("approved"));
    expect((await PUT(save({ name: "Week" }), params)).status).toBe(200);
    expect(fake.dump("ai_drafts")).toEqual([]);
    await keepDraft(admin, { id: layoutDraftId("p1", "em"), kind: "email_layout", parts: layoutParts(LAYOUT), made: null, workspaceId: "ws1", planId: "p1", nodeId: "em" });
    content.getContentPlan.mockResolvedValueOnce(plan("approved")).mockResolvedValueOnce(plan("approved"));
    expect((await PUT(save({ name: "Week" }), params)).status).toBe(200);
    expect((await readDraft(admin, layoutDraftId("p1", "em")))!.pairs).toEqual([]);
  });
});
