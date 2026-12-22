import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The newsletter's admin routes: origin, the switch, sign-in, then the role (members read, only
// admins make the newsletter or save its Settings), then the admin API with the ctx from the session.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const api = vi.hoisted(() => ({
  getNewsletter: vi.fn(async () => ({ status: 200, body: { newsletter: null } })),
  postNewsletter: vi.fn(async () => ({ status: 201, body: { newsletter: { id: "ws_1" } } })),
  putNewsletterSettings: vi.fn(async () => ({ status: 200, body: { newsletter: { id: "ws_1" } } })),
}));
vi.mock("@/lib/newsletter/adminApi", async (orig) => ({ ...(await orig<typeof import("@/lib/newsletter/adminApi")>()), ...api }));

const main = await import("./route");
const settings = await import("./settings/route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const URL_BASE = "http://localhost/api/admin/newsletter";
const req = (method: string, path = "", body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${URL_BASE}${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

const SETTINGS = { workspaceId: "ws_1", lists: [], sections: [], whatsNew: { productIds: [] } };
const changes = [() => main.POST(req("POST", "", { kind: "new" })), () => settings.PUT(req("PUT", "/settings", SETTINGS))];
const reads = [() => main.GET(req("GET"))];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("newsletter admin routes", () => {
  it("answer 503 with the switch off, before signing in", async () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    for (const call of [...reads, ...changes]) {
      const res = await call();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "newsletter_disabled" });
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("answer 401 signed out", async () => {
    session.getAdminContext.mockResolvedValue(null);
    for (const call of [...reads, ...changes]) expect((await call()).status).toBe(401);
  });

  it("let a member read, and only an admin make the newsletter or save its Settings", async () => {
    session.getAdminContext.mockResolvedValue(member);
    for (const call of reads) expect((await call()).status).toBe(200);
    for (const call of changes) expect((await call()).status).toBe(403);
    expect(api.postNewsletter).not.toHaveBeenCalled();
    expect(api.putNewsletterSettings).not.toHaveBeenCalled();
  });

  it("refuse another site's request", async () => {
    const res = await main.POST(req("POST", "", { kind: "new" }, { origin: "https://evil.example.com" }));
    expect(res.status).toBe(403);
    expect(api.postNewsletter).not.toHaveBeenCalled();
  });

  it("pass the session's brand and the body to the admin API, and its answer back", async () => {
    expect((await main.GET(req("GET"))).status).toBe(200);
    expect(api.getNewsletter).toHaveBeenCalledWith(admin);
    const posted = await main.POST(req("POST", "", { kind: "pick", workspaceId: "ws_1" }));
    expect(posted.status).toBe(201);
    expect(api.postNewsletter).toHaveBeenCalledWith(admin, { kind: "pick", workspaceId: "ws_1" });
    const saved = await settings.PUT(req("PUT", "/settings", SETTINGS));
    expect(saved.status).toBe(200);
    expect(api.putNewsletterSettings).toHaveBeenCalledWith(admin, SETTINGS);
  });

  it("send a body that isn't JSON on as nothing, so the admin API answers 400", async () => {
    api.postNewsletter.mockResolvedValueOnce({ status: 400, body: { error: "invalid_input" } } as never);
    const res = await main.POST(new Request(URL_BASE, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" }));
    expect(res.status).toBe(400);
    expect(api.postNewsletter).toHaveBeenCalledWith(admin, undefined);
  });
});
