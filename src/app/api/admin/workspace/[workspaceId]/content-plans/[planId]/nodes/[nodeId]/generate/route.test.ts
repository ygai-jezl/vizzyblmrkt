import { beforeEach, describe, expect, it, vi } from "vitest";

// What Generate hands back: the piece, and the outline when one was made on the way.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/tenant", () => ({ forTenant: vi.fn(() => ({ workspaces: { getById: vi.fn(async () => ({ id: "ws1" })) } })) }));
const content = vi.hoisted(() => ({ getContentPlan: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
const fill = vi.hoisted(() => ({ fillPlanNode: vi.fn() }));
vi.mock("@/lib/content/create/fillPlan", () => fill);
vi.mock("@/lib/content/blog/refreshHold", () => ({ REVIEW_RUNNING: { error: "review_running" }, reviewHolds: vi.fn(async () => false) }));

const { POST } = await import("./route");

const params = { params: Promise.resolve({ workspaceId: "ws1", planId: "p1", nodeId: "hub" }) };
const generate = () => POST(new Request("http://localhost/api/admin/workspace/ws1/content-plans/p1/nodes/hub/generate", { method: "POST" }), params);
const node = { id: "hub", body: "The copy." };

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "member" });
  content.getContentPlan.mockResolvedValue({ id: "p1" });
});

describe("generating one piece", () => {
  it("hands back the outline made on the way, and nothing about one otherwise", async () => {
    const outline = { answer: "Weekly is enough." };
    fill.fillPlanNode.mockResolvedValueOnce({ ok: true, node, outline });
    expect(await (await generate()).json()).toEqual({ node, outline });
    fill.fillPlanNode.mockResolvedValueOnce({ ok: true, node });
    expect(await (await generate()).json()).toEqual({ node });
  });

  it("signed out, or while the autopilot writes the plan, writes nothing", async () => {
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await generate()).status).toBe(401);
    content.getContentPlan.mockResolvedValueOnce({ id: "p1", autopilot: { runId: "run_x", state: "working", at: "" } });
    expect((await generate()).status).toBe(409);
    expect(fill.fillPlanNode).not.toHaveBeenCalled();
  });
});
