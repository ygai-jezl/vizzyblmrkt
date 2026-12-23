import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Write this week's issue: origin, the switch, sign-in; anyone on the team may, as with any draft.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const issue = vi.hoisted(() => ({
  startWeeklyIssue: vi.fn(async () => ({ ok: true, workspaceId: "ws_nl", planId: "issue_2026-12-21", created: true, href: "/admin/workspace/ws_nl/create/issue_2026-12-21" })),
}));
vi.mock("@/lib/newsletter/issue", () => issue);

const { POST } = await import("./route");

const member = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_member", role: "member" };
const req = (headers: Record<string, string> = {}) => new Request("http://localhost/api/admin/newsletter/issue", { method: "POST", headers });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(member);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/newsletter/issue", () => {
  it("answers 503 with the switch off, 401 signed out, 403 from another site", async () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    expect((await POST(req())).status).toBe(503);
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    expect((await POST(req())).status).toBe(401);
    expect((await POST(req({ origin: "https://evil.example.com" }))).status).toBe(403);
    expect(issue.startWeeklyIssue).not.toHaveBeenCalled();
  });

  it("lets a member start the week's issue with the session's brand, and says where it opens", async () => {
    const res = await POST(req());
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ planId: "issue_2026-12-21", href: "/admin/workspace/ws_nl/create/issue_2026-12-21" });
    expect(issue.startWeeklyIssue).toHaveBeenCalledWith(member);
  });

  it("passes on why it couldn't", async () => {
    issue.startWeeklyIssue.mockResolvedValueOnce({ ok: false, status: 404, error: "no_newsletter" } as never);
    const res = await POST(req());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "no_newsletter" });
  });
});
