import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What's new's admin routes: the switch, then the product routes' gate (lifecycle on, same origin,
// signed in, admin to change anything), then the admin API with the ids from the path.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const api = vi.hoisted(() => ({
  getWhatsNew: vi.fn(async () => ({ status: 200, body: { latest: null } })),
  postDraft: vi.fn(async () => ({ status: 201, body: { draft: { id: "wnd_1" } } })),
  getRepos: vi.fn(async () => ({ status: 200, body: { repos: [] } })),
  patchDraft: vi.fn(async () => ({ status: 200, body: { draft: { id: "wnd_1" } } })),
  approve: vi.fn(async () => ({ status: 200, body: { draft: { id: "wnd_1", status: "approved" } } })),
  decline: vi.fn(async () => ({ status: 200, body: { draft: { id: "wnd_1", status: "declined" } } })),
  addToNewsletter: vi.fn(async () => ({ status: 200, body: { added: true } })),
}));
vi.mock("@/lib/whatsNew/adminApi", async (orig) => ({ ...(await orig<typeof import("@/lib/whatsNew/adminApi")>()), ...api }));

const main = await import("./route");
const repos = await import("./repos/route");
const one = await import("./[draftId]/route");
const approveRoute = await import("./[draftId]/approve/route");
const declineRoute = await import("./[draftId]/decline/route");
const add = await import("./[draftId]/add-to-newsletter/route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const URL_BASE = "http://localhost/api/admin/connections/pcn_1/whats-new";
const req = (method: string, path = "", body?: unknown) =>
  new Request(`${URL_BASE}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const conn = { params: Promise.resolve({ connectionId: "pcn_1" }) };
const draft = { params: Promise.resolve({ connectionId: "pcn_1", draftId: "wnd_1" }) };

const changes = [
  () => main.POST(req("POST", "", {}), conn),
  () => one.PATCH(req("PATCH", "/wnd_1", { heading: "New" }), draft),
  () => approveRoute.POST(req("POST", "/wnd_1/approve"), draft),
  () => declineRoute.POST(req("POST", "/wnd_1/decline"), draft),
  () => add.POST(req("POST", "/wnd_1/add-to-newsletter", { workspaceId: "ws_1", planId: "plan_1" }), draft),
];
const reads = [() => main.GET(req("GET"), conn), () => repos.GET(req("GET", "/repos"), conn)];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("What's new admin routes", () => {
  it("answer 503 with the switch off, before signing in", async () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    for (const call of [...reads, ...changes]) {
      const res = await call();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "whats_new_disabled" });
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("answer 503 while product journeys are off, as the product routes do", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "false");
    for (const call of [...reads, ...changes]) expect((await call()).status).toBe(503);
  });

  it("answer 401 signed out", async () => {
    session.getAdminContext.mockResolvedValue(null);
    for (const call of [...reads, ...changes]) expect((await call()).status).toBe(401);
  });

  it("let a member read, and only an admin draft, change, approve, decline or add", async () => {
    session.getAdminContext.mockResolvedValue(member);
    for (const call of reads) expect((await call()).status).toBe(200);
    for (const call of changes) expect((await call()).status).toBe(403);
    for (const fn of [api.postDraft, api.patchDraft, api.approve, api.decline, api.addToNewsletter]) expect(fn).not.toHaveBeenCalled();
  });

  it("refuse another site's request to change anything", async () => {
    const res = await main.POST(new Request(URL_BASE, { method: "POST", headers: { origin: "https://evil.example.com", "content-type": "application/json" }, body: "{}" }), conn);
    expect(res.status).toBe(403);
    expect(api.postDraft).not.toHaveBeenCalled();
  });

  it("pass the ids from the path, the body and the preview flag to the admin API", async () => {
    expect((await main.GET(req("GET", "?preview=1"), conn)).status).toBe(200);
    expect(api.getWhatsNew).toHaveBeenCalledWith(admin, "pcn_1", { preview: true });
    await main.GET(req("GET"), conn);
    expect(api.getWhatsNew).toHaveBeenLastCalledWith(admin, "pcn_1", { preview: false });
    const posted = await main.POST(req("POST", "", { from: "wnd_0" }), conn);
    expect(posted.status).toBe(201);
    expect(api.postDraft).toHaveBeenCalledWith(admin, "pcn_1", { from: "wnd_0" });
    await one.PATCH(req("PATCH", "/wnd_1", { heading: "New" }), draft);
    expect(api.patchDraft).toHaveBeenCalledWith(admin, "pcn_1", "wnd_1", { heading: "New" });
    await approveRoute.POST(req("POST", "/wnd_1/approve"), draft);
    expect(api.approve).toHaveBeenCalledWith(admin, "pcn_1", "wnd_1");
    await declineRoute.POST(req("POST", "/wnd_1/decline"), draft);
    expect(api.decline).toHaveBeenCalledWith(admin, "pcn_1", "wnd_1");
    await add.POST(req("POST", "/wnd_1/add-to-newsletter", { workspaceId: "ws_1", planId: "plan_1" }), draft);
    expect(api.addToNewsletter).toHaveBeenCalledWith(admin, "pcn_1", "wnd_1", { workspaceId: "ws_1", planId: "plan_1" });
    await repos.GET(req("GET", "/repos"), conn);
    expect(api.getRepos).toHaveBeenCalledWith(admin, "pcn_1");
  });
});
