import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// A plan's first piece scheduled pairs the workflow the AI laid out (AI_DRAFTS_KEPT_ENABLED, Work task 56).
let fake: FakeFirestore;
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, forTenant: (ctx: Parameters<typeof actual.forTenant>[0], db?: Parameters<typeof actual.forTenant>[1]) => actual.forTenant(ctx, db ?? fake), getTenantById: vi.fn(async () => null) };
});
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const content = vi.hoisted(() => ({ verifyWorkspace: vi.fn(async () => true), getContentPlan: vi.fn(), updateContentPlanNode: vi.fn(async () => {}) }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
const scheduler = vi.hoisted(() => ({
  schedulePost: vi.fn(async () => ({ post: { id: "post_1" } })),
  setPostSpintax: vi.fn(),
  cancelScheduledPost: vi.fn(),
  listScheduledPosts: vi.fn(),
  SchedulePostConflictError: class extends Error {},
}));
vi.mock("@/lib/distribute/scheduler", () => scheduler);

import { readDraft } from "@/lib/aiDrafts/keep";
import { keepWorkflow } from "@/lib/aiDrafts/places/workflow";
import { workflowDraftId } from "@/lib/types/aiDraft";
import { ContentGraphSchema } from "@/lib/types/contentPlan";

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as const;
const params = { params: Promise.resolve({ workspaceId: "ws_1" }) };
const later = new Date(Date.now() + 3600_000).toISOString();
const schedule = (nodeId: string) =>
  new Request("http://localhost/api/admin/workspace/ws_1/distribute/schedule", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contentPlanId: "plan_1", nodeId, scheduledAt: later }),
  });
const piece = (id: string, channel: string) => ({ id, type: "spoke", channel, role: `Spoke (${channel})`, position: { x: 0, y: 0 }, status: "generated", body: "Fresh bread at seven." });
const LAID_OUT = ContentGraphSchema.parse({ nodes: [piece("li", "linkedin"), piece("x", "x")], edges: [] });

beforeEach(() => {
  fake = new FakeFirestore();
  vi.clearAllMocks();
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  content.getContentPlan.mockResolvedValue({ id: "plan_1", graph: ContentGraphSchema.parse({ nodes: [piece("li", "linkedin")], edges: [] }) });
});
afterEach(() => vi.unstubAllEnvs());

describe("scheduling a plan's pieces", () => {
  it("pairs the AI's workflow at the first piece, with what the team took out, and nothing at the second", async () => {
    await keepWorkflow(admin, { workspaceId: "ws_1", planId: "plan_1", graph: LAID_OUT, made: { unstamped: "loops_off" } });
    expect((await POST(schedule("li"), params)).status).toBe(200);
    const doc = (await readDraft(admin, workflowDraftId("plan_1")))!;
    expect(doc.pairs).toHaveLength(1);
    expect(doc.pairs[0]).toMatchObject({ trigger: "schedule", final: { userId: "usr_admin" }, measures: { removed: 1, added: 0 } });
    expect((await POST(schedule("li"), params)).status).toBe(200);
    expect((await readDraft(admin, workflowDraftId("plan_1")))!.pairs).toHaveLength(1);
  });

  it("schedules as before with the switch off, or with no workflow kept", async () => {
    expect((await POST(schedule("li"), params)).status).toBe(200);
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect((await POST(schedule("li"), params)).status).toBe(200);
    expect(fake.dump("ai_drafts")).toEqual([]);
  });
});
