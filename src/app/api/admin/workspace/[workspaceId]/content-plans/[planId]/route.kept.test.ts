import { beforeEach, describe, expect, it, vi } from "vitest";

// A save from a page behind a refresh Apply: the route saves the graph the guard hands back, and names the article it kept.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenant = vi.hoisted(() => ({ forTenant: vi.fn(() => ({ workspaces: { getById: vi.fn(async () => ({ id: "ws1" })) } })) }));
vi.mock("@/lib/tenant", () => tenant);
const content = vi.hoisted(() => ({ getContentPlan: vi.fn(), updateContentPlan: vi.fn(), deleteContentPlan: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
vi.mock("@/lib/agentRecord/drafts", () => ({ closePlanDraft: vi.fn(async () => 0) }));
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: vi.fn(), removePlanPageSoftly: vi.fn() }));
vi.mock("@/lib/content/blog/seen", () => ({ syncSeenHolds: vi.fn() }));
const keep = vi.hoisted(() => ({ keepAppliedCopy: vi.fn() }));
vi.mock("@/lib/content/blog/refreshKeep", () => keep);

const { PUT } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const params = { params: Promise.resolve({ workspaceId: "ws1", planId: "p1" }) };
const SENT = { nodes: [], edges: [] };
const KEPT = { nodes: [], edges: [{ id: "e1", source: "hub", target: "post", label: null }] };
const req = (body: unknown) =>
  new Request("http://localhost/api/admin/workspace/ws1/content-plans/p1", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue(admin);
  content.getContentPlan.mockResolvedValue({ id: "p1", name: "Share of voice", workspaceId: "ws1" });
});

describe("a save behind a refresh Apply", () => {
  it("saves the graph with the applied copy kept, and names the article so the page takes it", async () => {
    keep.keepAppliedCopy.mockResolvedValue({ graph: KEPT, kept: ["hub"] });
    const res = await PUT(req({ graph: SENT }), params);
    expect(res.status).toBe(200);
    expect(keep.keepAppliedCopy).toHaveBeenCalledWith(admin, expect.objectContaining({ id: "p1" }), SENT);
    expect(content.updateContentPlan.mock.calls[0]![3].graph).toEqual(KEPT);
    expect(await res.json()).toMatchObject({ kept: ["hub"] });
  });

  it("saves what was sent and names nothing when nothing was kept", async () => {
    keep.keepAppliedCopy.mockResolvedValue({ graph: SENT, kept: [] });
    const res = await PUT(req({ graph: SENT }), params);
    expect(content.updateContentPlan.mock.calls[0]![3].graph).toEqual(SENT);
    expect(await res.json()).not.toHaveProperty("kept");
  });

  it("a save without the graph never asks", async () => {
    expect((await PUT(req({ name: "Renamed" }), params)).status).toBe(200);
    expect(keep.keepAppliedCopy).not.toHaveBeenCalled();
  });
});
