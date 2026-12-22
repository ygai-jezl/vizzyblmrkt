import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Natural language to an email layout: handed back to the editor, and with drafts kept
// (AI_DRAFTS_KEPT_ENABLED, Work task 56) the AI's blocks are kept until the email is approved.
let fake: FakeFirestore;
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    forTenant: (ctx: Parameters<typeof actual.forTenant>[0], db?: Parameters<typeof actual.forTenant>[1]) => actual.forTenant(ctx, db ?? fake),
    getTenantById: vi.fn(async () => null),
  };
});
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const content = vi.hoisted(() => ({ getContentPlan: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
const layoutGen = vi.hoisted(() => ({ generateEmailLayout: vi.fn() }));
vi.mock("@/lib/content/create/generateEmailLayout", () => layoutGen);

import { readDraft } from "@/lib/aiDrafts/keep";
import { layoutDraftId } from "@/lib/types/aiDraft";

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as const;
const params = (nodeId = "em") => ({ params: Promise.resolve({ workspaceId: "ws1", planId: "p1", nodeId }) });
const ask = (body: unknown = { brief: "A short welcome with one button" }) =>
  new Request("http://localhost/api/admin/workspace/ws1/content-plans/p1/nodes/em/layout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const LAYOUT = {
  blocks: [
    { id: "b1", kind: "heading", role: null, html: "<p>Welcome to Hearth Bakery</p>", level: 2, align: "left" },
    { id: "b2", kind: "text", role: "copy", html: "<p>Fresh bread from seven.</p>" },
  ],
};

beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed("workspaces", "ws1", { tenantId: "ten_A", name: "Hearth Bakery" });
  session.getAdminContext.mockResolvedValue(admin);
  content.getContentPlan.mockResolvedValue({ id: "p1", workspaceId: "ws1", graph: { nodes: [{ id: "em", type: "email", subject: "Hello", body: "Hi" }, { id: "li", type: "spoke", body: "" }], edges: [] } });
  layoutGen.generateEmailLayout.mockResolvedValue(LAYOUT);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST an email layout", () => {
  it("hands the layout back, and with drafts kept keeps the AI's blocks for the email", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
    const res = await POST(ask(), params());
    expect(res.status).toBe(200);
    expect((await res.json()).layout).toEqual(LAYOUT);
    const kept = await readDraft(admin, layoutDraftId("p1", "em"));
    expect(kept).toMatchObject({ kind: "email_layout", workspaceId: "ws1", planId: "p1", nodeId: "em", original: { by: "person", made: { unstamped: "loops_off" } } });
    expect(kept!.original.parts.map((p) => p.key)).toEqual(["block:b1", "block:b2"]);
  });

  it("keeps nothing with the switch off, and nothing when the layout can't be made", async () => {
    expect((await POST(ask(), params())).status).toBe(200);
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
    layoutGen.generateEmailLayout.mockResolvedValueOnce(null);
    expect((await POST(ask(), params())).status).toBe(502);
    expect(fake.dump("ai_drafts")).toEqual([]);
  });

  it("refuses a piece that isn't an email, a bad brief, and no session", async () => {
    expect((await POST(ask(), params("li"))).status).toBe(400);
    expect((await POST(ask({ brief: "" }), params())).status).toBe(400);
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await POST(ask(), params())).status).toBe(401);
  });
});
