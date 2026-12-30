import { beforeEach, describe, expect, it, vi } from "vitest";

// The door's answers map to status codes and bodies; sign out everywhere revokes, then clears.
const session = vi.hoisted(() => ({
  ensureAdminAccess: vi.fn(),
  createSession: vi.fn(async () => ({ startedOver: false })),
  destroySession: vi.fn(async () => {}),
  getHomeAdminContext: vi.fn(),
  revokeAllSessions: vi.fn(async (_uid: string) => {}),
  switchedBrandClosed: vi.fn(async () => false),
}));
vi.mock("@/lib/auth/session", () => session);

const { POST, DELETE } = await import("./route");
const { WORKSPACE_NOT_SET_UP_MESSAGE } = await import("@/lib/auth/accessDenied");

const URL_ = "http://localhost/api/auth/session";
const post = (body: unknown) =>
  new Request(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const del = (query = "", headers: Record<string, string> = {}) =>
  new Request(`${URL_}${query}`, { method: "DELETE", headers: { host: "localhost", ...headers } });
const home = { tenantId: "ten_demo", region: "us", userId: "u1", role: "admin", source: "idtoken" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/auth/session", () => {
  it("400s without an ID token, before checking anything", async () => {
    for (const body of [{}, { idToken: "" }, { idToken: 42 }, "not json"]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "missing_id_token" });
    }
    expect(session.ensureAdminAccess).not.toHaveBeenCalled();
  });

  it("401s when the token can't be verified", async () => {
    session.ensureAdminAccess.mockRejectedValue(new Error("auth/id-token-revoked"));
    const res = await POST(post({ idToken: "t" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_id_token" });
  });

  it.each([
    ["forbidden", 403, { error: "access_denied" }],
    ["not_set_up", 403, { error: "workspace_not_set_up", message: WORKSPACE_NOT_SET_UP_MESSAGE }],
    ["email_not_verified", 403, { error: "email_not_verified" }],
    ["google_only", 403, { error: "google_only" }],
    ["sign_in_again", 409, { error: "sign_in_again" }],
    ["address_updated", 409, { error: "address_updated" }],
    ["brand_unreadable", 503, { error: "brand_unreadable" }],
    ["link_unreadable", 503, { error: "link_unreadable" }],
    ["link_closed", 403, { error: "link_closed" }],
    ["needs_refresh", 200, { needsRefresh: true }],
  ])("answers %s with %i and no cookie", async (access, status, body) => {
    session.ensureAdminAccess.mockResolvedValue(access);
    const res = await POST(post({ idToken: "t" }));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
    expect(session.createSession).not.toHaveBeenCalled();
  });

  it("names a stopped brand, and leaves this browser with no session", async () => {
    session.ensureAdminAccess.mockResolvedValue({ stoppedBrand: "Tidewell Bike Repairs" });
    const res = await POST(post({ idToken: "t" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "brand_stopped", brand: "Tidewell Bike Repairs" });
    expect(session.createSession).not.toHaveBeenCalled();
    expect(session.destroySession).toHaveBeenCalledTimes(1);
    expect(session.destroySession).toHaveBeenCalledWith();
  });

  it("makes the session once the account is ready", async () => {
    session.ensureAdminAccess.mockResolvedValue("ready");
    const res = await POST(post({ idToken: "t" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(session.ensureAdminAccess).toHaveBeenCalledWith("t", expect.any(Number), undefined);
    expect(session.createSession).toHaveBeenCalledWith("t");
  });

  it("says when the brand they had switched to is closed: signed in, but the page left open must go", async () => {
    session.ensureAdminAccess.mockResolvedValue("ready");
    session.switchedBrandClosed.mockResolvedValueOnce(true);
    expect(await (await POST(post({ idToken: "t" }))).json()).toEqual({ ok: true, brandClosed: true });
    expect(session.createSession).toHaveBeenCalledWith("t");
    // Not being able to tell doesn't keep them out.
    session.switchedBrandClosed.mockRejectedValueOnce(new Error("registry down"));
    const res = await POST(post({ idToken: "t" }));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
  });

  it("says when there was nothing here to renew, for a page left open in another brand than their own", async () => {
    session.ensureAdminAccess.mockResolvedValue("ready");
    session.createSession.mockResolvedValueOnce({ startedOver: true });
    expect(await (await POST(post({ idToken: "t" }))).json()).toEqual({ ok: true, startedOver: true });
  });

  it("asks a newcomer with a sign-up link for their brand's name, with no session yet", async () => {
    session.ensureAdminAccess.mockResolvedValue("name_your_brand");
    const res = await POST(post({ idToken: "t", signupLink: "their-link" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ nameYourBrand: true });
    expect(session.ensureAdminAccess).toHaveBeenCalledWith("t", expect.any(Number), "their-link");
    expect(session.createSession).not.toHaveBeenCalled();
  });

  it.each([
    ["another site", { origin: "https://elsewhere.example" }],
    ["a page on a subdomain", { origin: "https://brand.app.example.com", "sec-fetch-site": "same-site" }],
    ["a page that hides where it is", { origin: "null" }],
    ["another site that sends no origin", { "sec-fetch-site": "cross-site" }],
  ])("refuses a sign in sent from %s, before looking at the token", async (_from, headers) => {
    session.ensureAdminAccess.mockResolvedValue("ready");
    const res = await POST(new Request("https://app.example.com/api/auth/session", {
      method: "POST", headers: { host: "app.example.com", "content-type": "text/plain", ...(headers as Record<string, string>) }, body: JSON.stringify({ idToken: "t" }),
    }));
    expect(res.status).toBe(403);
    expect(session.ensureAdminAccess).not.toHaveBeenCalled();
    expect(session.createSession).not.toHaveBeenCalled();
  });

  it("takes one from the app's own pages, behind the hosting's proxy", async () => {
    session.ensureAdminAccess.mockResolvedValue("ready");
    const res = await POST(new Request("http://10.0.0.1:8080/api/auth/session", {
      method: "POST",
      headers: { host: "app-xyz.run.example", "x-forwarded-host": "app.example.com", origin: "https://app.example.com", "sec-fetch-site": "same-origin", "content-type": "application/json" },
      body: JSON.stringify({ idToken: "t" }),
    }));
    expect(res.status).toBe(200);
    expect(session.createSession).toHaveBeenCalledWith("t");
  });

  it("401s when the session cookie can't be made", async () => {
    session.ensureAdminAccess.mockResolvedValue("ready");
    session.createSession.mockRejectedValueOnce(new Error("too old"));
    expect((await POST(post({ idToken: "t" }))).status).toBe(401);
  });
});

describe("DELETE /api/auth/session", () => {
  it("signs this browser out with no query, as before", async () => {
    const res = await DELETE(del());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(session.destroySession).toHaveBeenCalledTimes(1);
    // A plain sign out resets the brand chosen: no keepBrand.
    expect(session.destroySession).toHaveBeenCalledWith();
    expect(session.revokeAllSessions).not.toHaveBeenCalled();
  });

  it("keeps the brand chosen for Sign in again, for the account signing out", async () => {
    session.getHomeAdminContext.mockResolvedValue(home);
    const res = await DELETE(del("?keep=brand"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(session.destroySession).toHaveBeenCalledTimes(1);
    expect(session.destroySession).toHaveBeenCalledWith({ keepBrandFor: "u1" });
    expect(session.revokeAllSessions).not.toHaveBeenCalled();
  });

  it("with no valid session, keep=brand is a plain sign out", async () => {
    session.getHomeAdminContext.mockResolvedValue(null);
    const res = await DELETE(del("?keep=brand"));
    expect(res.status).toBe(200);
    expect(session.destroySession).toHaveBeenCalledWith({});
  });

  it("400s any other keep, a repeated keep, or keep with a scope, and signs nothing out", async () => {
    for (const query of ["?keep=everything", "?keep=", "?keep=brand&keep=brand", "?keep=brand&keep=x", "?keep=brand&scope=everywhere"]) {
      const res = await DELETE(del(query, { origin: "http://localhost", "sec-fetch-site": "same-origin" }));
      expect(res.status, query).toBe(400);
      expect(await res.json(), query).toEqual({ error: "invalid_keep" });
    }
    expect(session.destroySession).not.toHaveBeenCalled();
    expect(session.revokeAllSessions).not.toHaveBeenCalled();
    expect(session.getHomeAdminContext).not.toHaveBeenCalled();
  });

  it("signs out everywhere: revokes the account's tokens, then clears the cookies", async () => {
    session.getHomeAdminContext.mockResolvedValue(home);
    const res = await DELETE(del("?scope=everywhere", { origin: "http://localhost", "sec-fetch-site": "same-origin" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(session.revokeAllSessions).toHaveBeenCalledWith("u1");
    expect(session.destroySession).toHaveBeenCalledTimes(1);
    expect(session.revokeAllSessions.mock.invocationCallOrder[0]).toBeLessThan(session.destroySession.mock.invocationCallOrder[0]!);
  });

  it("refuses a cross-site sign out everywhere", async () => {
    session.getHomeAdminContext.mockResolvedValue(home);
    const crossSite = await DELETE(del("?scope=everywhere", { "sec-fetch-site": "cross-site" }));
    expect(crossSite.status).toBe(403);
    const badOrigin = await DELETE(del("?scope=everywhere", { origin: "https://elsewhere.test" }));
    expect(badOrigin.status).toBe(403);
    expect(session.revokeAllSessions).not.toHaveBeenCalled();
    expect(session.destroySession).not.toHaveBeenCalled();
  });

  it("401s sign out everywhere without a valid session", async () => {
    for (const ctx of [null, { ...home, userId: undefined }]) {
      session.getHomeAdminContext.mockResolvedValue(ctx);
      const res = await DELETE(del("?scope=everywhere"));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(session.revokeAllSessions).not.toHaveBeenCalled();
    expect(session.destroySession).not.toHaveBeenCalled();
  });

  it("500s and keeps this browser signed in when revoking fails", async () => {
    session.getHomeAdminContext.mockResolvedValue(home);
    session.revokeAllSessions.mockRejectedValueOnce(new Error("unavailable"));
    const res = await DELETE(del("?scope=everywhere"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "sign_out_failed" });
    expect(session.destroySession).not.toHaveBeenCalled();
  });

  it("400s an unknown scope and signs nothing out", async () => {
    const res = await DELETE(del("?scope=elsewhere"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_scope" });
    expect(session.destroySession).not.toHaveBeenCalled();
    expect(session.revokeAllSessions).not.toHaveBeenCalled();
  });
});
