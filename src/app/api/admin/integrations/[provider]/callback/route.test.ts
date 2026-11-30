import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";

// The GitHub and GitLab callback only finishes a connection in the browser that started
// it: the signed state's nonce must match the git_oauth_state cookie, checked before any
// code is exchanged. Every redirect back to Connections clears the cookie.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenant = vi.hoisted(() => ({ getTenantById: vi.fn(), setTenantGitConnection: vi.fn(), setTenantGitSeenRepos: vi.fn(async () => true) }));
vi.mock("@/lib/tenant", () => tenant);
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  })),
}));

const { GET } = await import("./route");
const { signState, verifyState, decryptToken, encryptToken, gitRefreshAad } = await import("@/lib/integrations/crypto");
const { chooseToken, connectState, readChooseToken, readRefreshCard } = await import("@/lib/integrations/githubAppLink");
const { repoSetDigest } = await import("@/lib/integrations/seenRepos");

const ORIGIN = "https://yougrow.test";
const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const member = { ...admin, userId: "u2", role: "member" };
// A real key, made for this file, so the whole-install check can sign as the app.
const TEST_KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const APP_ENV = {
  GITHUB_APP_ID: "12345",
  GITHUB_APP_SLUG: "yougrow-test",
  GITHUB_APP_CLIENT_ID: "Iv1.test",
  GITHUB_APP_CLIENT_SECRET: "test-only-secret",
  GITHUB_APP_PRIVATE_KEY: TEST_KEY,
};
const call = (provider: "github" | "gitlab", query: Record<string, string>) =>
  GET(new Request(`${ORIGIN}/api/admin/integrations/${provider}/callback?${new URLSearchParams(query)}`), {
    params: Promise.resolve({ provider }),
  });
const location = (res: Response) => new URL(res.headers.get("location") ?? "");
const stateFor = (provider: "github" | "gitlab", n = "nonce-1", t = "ten_A") =>
  signState({ t, p: provider, n, ts: Date.now() });
/** The redirect clears the provider's cookie (an expired Set-Cookie on its callback path). */
const clearsCookie = (res: Response, provider: "github" | "gitlab") => {
  const raw = res.headers.get("set-cookie") ?? "";
  expect(raw).toContain("git_oauth_state=;");
  expect(raw).toContain(`Path=/api/admin/integrations/${provider}/callback`);
};

type Install = { id: number; account: { login: string; type: string }; permissions: Record<string, string>; repository_selection: string };
let installs: Install[] = [];
/** How many repositories the person sees in an install; unset means all of them (onInstall). */
let mine: Record<number, number> = {};
const ALL = 9;
type Repo = { id: number; full_name: string; html_url: string; private: boolean };
const repo = (id: number): Repo => ({ id, full_name: `acme-org/r${id}`, html_url: `https://github.com/acme-org/r${id}`, private: true });
/** The repositories every install covers (its count is ALL unless a test changes them). */
let onInstall: Repo[] = [];
/** Repositories added on GitHub after the count was taken and before the list was read. */
let addedMeanwhile: Repo[] = [];
/** The repositories the person's own token reaches in an install; unset means every one on it. */
let theirs: Repo[] | null = null;
const digestOf = (repos: Repo[]) => repoSetDigest({ repos: repos.map((r) => ({ id: r.id })) as never, total: repos.length });
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const u = String(url);
  if (u.includes("login/oauth/access_token")) return new Response(JSON.stringify({ access_token: "ghu_user" }), { status: 200 });
  const userRepos = u.match(/\/user\/installations\/(\d+)\/repositories/);
  if (userRepos) {
    const reached = theirs ?? onInstall;
    if (u.endsWith("per_page=1")) return new Response(JSON.stringify({ total_count: mine[Number(userRepos[1])] ?? reached.length, repositories: [] }), { status: 200 });
    return new Response(JSON.stringify({ total_count: reached.length, repositories: reached }), { status: 200 });
  }
  if (u.includes("/user/installations")) return new Response(JSON.stringify({ installations: installs }), { status: 200 });
  const mint = u.match(/\/app\/installations\/(\d+)\/access_tokens$/);
  if (mint) return new Response(JSON.stringify({ token: `ghs_${mint[1]}` }), { status: 201 });
  if (u.includes("/installation/repositories")) {
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^Bearer ghs_\d+$/);
    // The count (per_page=1) is what the check sees; the full list comes later.
    if (u.includes("per_page=1&") || u.endsWith("per_page=1")) return new Response(JSON.stringify({ total_count: onInstall.length, repositories: [] }), { status: 200 });
    const all = [...onInstall, ...addedMeanwhile];
    return new Response(JSON.stringify({ total_count: all.length, repositories: all }), { status: 200 });
  }
  if (u.includes("gitlab.com/oauth/token")) {
    return new Response(
      JSON.stringify({
        access_token: "gl-test-token",
        refresh_token: "gl-test-refresh",
        expires_in: 7200,
        scope: "read_repository read_user",
      }),
      { status: 200 },
    );
  }
  if (u.includes("gitlab.com/api/v4/user")) return new Response(JSON.stringify({ username: "acme-dev" }), { status: 200 });
  if (u === "https://gitlab.com/oauth/revoke") return new Response("{}", { status: 200 });
  if (u.startsWith("https://api.github.com/applications/")) return new Response(null, { status: 204 });
  return new Response("{}", { status: 404 });
});
const org = (id: number): Install => ({
  id,
  account: { login: "acme-org", type: "Organization" },
  permissions: { contents: "read", metadata: "read" },
  repository_selection: "selected",
});

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  vi.stubEnv("GIT_TOKEN_ENC_KEY", "unit-test-root-key-please-rotate");
  vi.stubEnv("GIT_OAUTH_ORIGIN", ORIGIN);
  vi.stubEnv("GITLAB_OAUTH_CLIENT_ID", "gitlab-test-client");
  vi.stubEnv("GITLAB_OAUTH_CLIENT_SECRET", "gitlab-test-secret");
  vi.stubEnv("GIT_REPO_SELECTION_ENABLED", "");
  vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "");
  vi.stubEnv("CONNECTOR_REVOKE_X_ENABLED", "");
  for (const [k, v] of Object.entries(APP_ENV)) vi.stubEnv(k, v);
  vi.stubEnv("GITHUB_APP_LINK_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
  tenant.getTenantById.mockResolvedValue({ gitConnections: {} });
  installs = [org(222)];
  mine = {};
  onInstall = Array.from({ length: ALL }, (_, k) => repo(501 + k));
  addedMeanwhile = [];
  theirs = null;
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GitLab callback: the nonce cookie", () => {
  it("a missing cookie is bad_state, with no exchange and nothing saved", async () => {
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "bad_state", provider: "gitlab" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    clearsCookie(res, "gitlab");
  });

  it("a cookie from another flow is bad_state", async () => {
    jar.set("git_oauth_state", "nonce-other");
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab", "nonce-1") });
    expect(location(res).searchParams.get("reason")).toBe("bad_state");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("another brand's state is bad_state, even with its matching cookie", async () => {
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab", "nonce-1", "ten_B") });
    expect(location(res).searchParams.get("reason")).toBe("bad_state");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("the browser that started connects, and the cookie is cleared", async () => {
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab", "nonce-1") });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "gitlab" });
    expect(tenant.setTenantGitConnection).toHaveBeenCalledWith(
      "ten_A",
      "gitlab",
      expect.objectContaining({ kind: "oauth", accountLogin: "acme-dev" }),
    );
    clearsCookie(res, "gitlab");
  });
});

describe("GitLab callback: the refresh token", () => {
  const saved = () => tenant.setTenantGitConnection.mock.calls[0]?.[2] as Record<string, unknown>;

  it("stores the refresh token sealed to this brand, and the expiry 2 hours ahead", async () => {
    jar.set("git_oauth_state", "nonce-1");
    const before = Date.now();
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab") });
    const after = Date.now();
    expect(location(res).searchParams.get("status")).toBe("ok");
    const conn = saved();
    const refreshEnc = conn.refreshEnc as { ct: string; iv: string; tag: string };
    expect(refreshEnc.ct).not.toContain("gl-test-refresh");
    expect(decryptToken(refreshEnc, gitRefreshAad("ten_A", "gitlab"))).toBe("gl-test-refresh");
    expect(() => decryptToken(refreshEnc, gitRefreshAad("ten_B", "gitlab"))).toThrow();
    expect(() => decryptToken(refreshEnc)).toThrow();
    // The access token keeps no AAD: the worker opens it.
    expect(decryptToken(conn.enc as { ct: string; iv: string; tag: string })).toBe("gl-test-token");
    const expires = Date.parse(conn.expiresAt as string);
    expect(expires).toBeGreaterThanOrEqual(before + 7200 * 1000);
    expect(expires).toBeLessThanOrEqual(after + 7200 * 1000);
    expect(conn).not.toHaveProperty("reconnect");
  });

  it("stores null when GitLab sends no refresh token or expiry", async () => {
    fetchMock.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ access_token: "gl-test-token", scope: "read_repository read_user" }), { status: 200 }),
    );
    jar.set("git_oauth_state", "nonce-1");
    await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(saved()).toMatchObject({ refreshEnc: null, expiresAt: null });
  });

  it("a reconnect keeps the chosen repos", async () => {
    vi.stubEnv("GIT_REPO_SELECTION_ENABLED", "true");
    const repos = [{ fullPath: "acme/app", owner: "acme", private: true, defaultBranch: "main", webUrl: "https://gitlab.com/acme/app" }];
    tenant.getTenantById.mockResolvedValue({
      gitConnections: { gitlab: { provider: "gitlab", kind: "oauth", connectedAt: "2026-01-01T00:00:00.000Z", repos, reconnect: { at: "x", reason: "refresh_failed" } } },
    });
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "gitlab" });
    expect(saved()).toMatchObject({ repos });
    expect(saved()).not.toHaveProperty("reconnect");
  });
});

describe("classic GitHub callback (no GitHub App)", () => {
  it("stores the token as before, with no refresh token or expiry", async () => {
    for (const k of Object.keys(APP_ENV)) vi.stubEnv(k, "");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "github-test-client");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "github-test-secret");
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("github", { code: "c", state: stateFor("github") });
    expect(location(res).searchParams.get("status")).toBe("ok");
    const conn = tenant.setTenantGitConnection.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(conn).toMatchObject({ provider: "github", kind: "oauth" });
    expect(conn).not.toHaveProperty("refreshEnc");
    expect(conn).not.toHaveProperty("expiresAt");
  });
});

describe("GitHub App callback: the nonce cookie", () => {
  it("a missing cookie is bad_state before the installation is checked", async () => {
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: stateFor("github") });
    expect(location(res).searchParams.get("reason")).toBe("bad_state");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    clearsCookie(res, "github");
  });

  it("a GitLab cookie value doesn't work for GitHub", async () => {
    jar.set("git_oauth_state", "nonce-other");
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: stateFor("github") });
    expect(location(res).searchParams.get("reason")).toBe("bad_state");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a fresh install from this browser is saved", async () => {
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: stateFor("github") });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "github" });
    expect(tenant.setTenantGitConnection).toHaveBeenCalledWith(
      "ten_A",
      "github",
      expect.objectContaining({ kind: "app", installationId: 222, accountLogin: "acme-org" }),
    );
    clearsCookie(res, "github");
  });
});

const holding = (installationId: number) => ({
  gitConnections: { github: { provider: "github", kind: "app", installationId, accountLogin: "acme-org", connectedAt: "2026-11-01T00:00:00.000Z" } },
});

describe("GitHub App callback: arriving without our state", () => {
  it.each([
    ["an admin", admin],
    ["a member", member],
  ])("repositories changed on GitHub, for %s whose brand holds that install, linking off: confirms and saves nothing", async (_who, ctx) => {
    session.getAdminContext.mockResolvedValue(ctx);
    tenant.getTenantById.mockResolvedValue(holding(111));
    const res = await call("github", { installation_id: "111", setup_action: "update" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "github", updated: "1" });
    expect(tenant.getTenantById).toHaveBeenCalledWith(ctx.tenantId);
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    expect(tenant.setTenantGitSeenRepos).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    clearsCookie(res, "github");
  });

  it("repositories changed on GitHub, for a member whose brand holds that install, linking on: confirms, and says anything added waits", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(member);
    tenant.getTenantById.mockResolvedValue(holding(111));
    const res = await call("github", { installation_id: "111", setup_action: "update" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "github", updated: "1", held: "1" });
    expect(tenant.setTenantGitSeenRepos).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    clearsCookie(res, "github");
  });

  it.each([
    ["a member, linking off", member, "", { gitConnections: {} }],
    ["a member, linking on", member, "true", { gitConnections: {} }],
    ["an admin, linking off", admin, "", { gitConnections: {} }],
    ["a member whose brand holds another install", member, "true", holding(222)],
    ["an admin whose brand holds another install, linking off", admin, "", holding(222)],
    [
      "a member whose brand has an older classic connection",
      member,
      "true",
      { gitConnections: { github: { provider: "github", kind: "oauth", connectedAt: "2026-11-01T00:00:00.000Z" } } },
    ],
  ])("repositories changed on GitHub, for %s: not_connected, never a false success", async (_who, ctx, linking, brand) => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", linking);
    session.getAdminContext.mockResolvedValue(ctx);
    tenant.getTenantById.mockResolvedValue(brand);
    const res = await call("github", { installation_id: "111", setup_action: "update" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "not_connected", provider: "github" });
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    clearsCookie(res, "github");
  });

  it("a change on GitHub with no install named is not_connected", async () => {
    session.getAdminContext.mockResolvedValue(member);
    tenant.getTenantById.mockResolvedValue(holding(111));
    const res = await call("github", { setup_action: "update" });
    expect(location(res).searchParams.get("reason")).toBe("not_connected");
  });

  it("a brand that can't be read is an exception, not a success", async () => {
    tenant.getTenantById.mockRejectedValue(new Error("unavailable"));
    const res = await call("github", { installation_id: "111", setup_action: "update" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "exception", provider: "github" });
  });

  it.each([
    ["an admin", admin],
    ["a member", member],
  ])("install requested from an org's owners, for %s: says so and saves nothing", async (_who, ctx) => {
    session.getAdminContext.mockResolvedValue(ctx);
    const res = await call("github", { code: "c", setup_action: "request" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "requested", provider: "github" });
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    clearsCookie(res, "github");
  });

  it("an install with a code but no state is still refused", async () => {
    const res = await call("github", { code: "unbound", installation_id: "222", setup_action: "install" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "missing_code", provider: "github" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });
});

/** The git_oauth_state the response sets (not the one it clears), and the state it sent to GitHub. */
function hopTo(res: Response) {
  const to = new URL(res.headers.get("location") ?? "");
  const set = res.headers.getSetCookie().find((c) => /^git_oauth_state=[^;]+;/.test(c)) ?? "";
  return { to, state: verifyState(to.searchParams.get("state") ?? ""), nonce: set.split(";")[0]!.split("=")[1], cookie: set };
}

describe("GitHub App callback with linking on: back without our state", () => {
  beforeEach(() => vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true"));

  it("an admin whose brand doesn't hold the changed install goes through authorize, with a fresh state and nonce", async () => {
    const res = await call("github", { installation_id: "111", setup_action: "update" });
    const hop = hopTo(res);
    expect(hop.to.origin + hop.to.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(hop.to.searchParams.get("client_id")).toBe("Iv1.test");
    expect(hop.to.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/admin/integrations/github/callback`);
    expect(hop.state).toMatchObject({ t: "ten_A", p: "github", m: "link", i: 111 });
    expect(hop.nonce).toBeTruthy();
    expect(hop.state?.n).toBe(hop.nonce);
    expect(hop.cookie).toContain("Path=/api/admin/integrations/github/callback");
    expect(hop.cookie).toContain("HttpOnly");
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an install made on GitHub sends an admin through authorize, and its code is never exchanged", async () => {
    const res = await call("github", { code: "unbound", installation_id: "222", setup_action: "install" });
    const hop = hopTo(res);
    expect(hop.to.origin + hop.to.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(hop.state).toMatchObject({ t: "ten_A", m: "link", i: 222 });
    expect(hop.state?.n).toBe(hop.nonce);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("an install made on GitHub is refused for a member, with nothing exchanged", async () => {
    session.getAdminContext.mockResolvedValue(member);
    const res = await call("github", { code: "unbound", installation_id: "222", setup_action: "install" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "forbidden", provider: "github" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a request sent to an organisation's owners still just says so", async () => {
    const res = await call("github", { code: "c", setup_action: "request" });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "requested", provider: "github" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GitHub App callback with linking on: back from the authorize page", () => {
  const user = (id: number): Install => ({ id, account: { login: "sam-example", type: "User" }, permissions: { contents: "read", metadata: "read" }, repository_selection: "all" });
  const linkState = (hint?: number) => connectState("ten_A", "link", "nonce-1", hint);
  /** The choice cookie the response sets. */
  const choiceCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("git_link_choice=")) ?? "";

  beforeEach(() => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    jar.set("git_oauth_state", "nonce-1");
  });

  it("puts the installs this person may link in an httpOnly cookie for the link route, never in the address", async () => {
    installs = [org(222), user(333)];
    const res = await call("github", { code: "c", state: linkState() });
    const to = location(res);
    expect(to.pathname).toBe("/admin/account/connections");
    expect(Object.fromEntries(to.searchParams)).toEqual({ choose: "github", provider: "github" });
    const cookie = choiceCookie(res);
    expect(cookie).toContain("Path=/api/admin/integrations/github/link");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
    expect(cookie).toContain("Max-Age=600");
    const token = decodeURIComponent(cookie.split(";")[0]!.slice("git_link_choice=".length));
    expect(res.headers.get("location")).not.toContain(token);
    // Each with a digest of the repositories it covered when the check passed, for the link to compare.
    expect(readChooseToken(token, "ten_A")?.choices).toEqual([
      { installationId: 222, accountLogin: "acme-org", accountType: "Organization", repositorySelection: "selected", repoDigest: digestOf(onInstall) },
      { installationId: 333, accountLogin: "sam-example", accountType: "User", repositorySelection: "all", repoDigest: digestOf(onInstall) },
    ]);
    expect(readChooseToken(token, "ten_A")?.partial).toBe(0);
    // Nothing linked without a click, and the hop's own cookie is cleared.
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    clearsCookie(res, "github");
  });

  it("lists the install GitHub named first", async () => {
    installs = [org(222), user(333)];
    const res = await call("github", { code: "c", state: linkState(333) });
    const token = decodeURIComponent(choiceCookie(res).split(";")[0]!.slice("git_link_choice=".length));
    expect(readChooseToken(token, "ten_A")?.choices.map((c) => c.installationId)).toEqual([333, 222]);
  });

  it("leaves out an install the person sees only part of, and one that can write", async () => {
    installs = [org(222), user(333), { ...org(444), permissions: { contents: "write" } }];
    mine = { 222: 2 };
    const res = await call("github", { code: "c", state: linkState() });
    const token = decodeURIComponent(choiceCookie(res).split(";")[0]!.slice("git_link_choice=".length));
    expect(readChooseToken(token, "ten_A")?.choices.map((c) => c.installationId)).toEqual([333]);
    // The card says one install was left out because the person sees only part of it.
    expect(readChooseToken(token, "ten_A")?.partial).toBe(1);
    // The write install is never even counted.
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/user/installations/444/"))).toBe(false);
  });

  it("still opens the card when every install is one the person sees only part of, so they can install on another account", async () => {
    installs = [org(222), { ...org(223), account: { login: "acme-labs", type: "Organization" } }];
    mine = { 222: 2, 223: 1 };
    const res = await call("github", { code: "c", state: linkState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ choose: "github", provider: "github" });
    const token = decodeURIComponent(choiceCookie(res).split(";")[0]!.slice("git_link_choice=".length));
    // Nothing to pick, and the card says why.
    expect(readChooseToken(token, "ten_A")).toMatchObject({ choices: [], partial: 2 });
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("is an exception, not the card or installation_partial, when GitHub didn't answer the check for any install", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).includes("/user/installations/222/repositories") ? new Response("{}", { status: 502 }) : usual(url, init),
    );
    try {
      installs = [org(222)];
      const res = await call("github", { code: "c", state: linkState() });
      expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "exception", provider: "github" });
      expect(choiceCookie(res)).toBe("");
    } finally {
      fetchMock.mockImplementation(usual);
      warn.mockRestore();
    }
  });

  it("goes on to GitHub's install page, with a new state and nonce, when nothing is installed yet", async () => {
    installs = [];
    const res = await call("github", { code: "c", state: linkState() });
    const hop = hopTo(res);
    expect(hop.to.origin + hop.to.pathname).toBe("https://github.com/apps/yougrow-test/installations/new");
    expect(hop.state).toMatchObject({ t: "ten_A", p: "github", m: "install" });
    expect(hop.state?.n).toBe(hop.nonce);
    expect(hop.nonce).not.toBe("nonce-1");
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("needs this browser's nonce before the code is exchanged", async () => {
    jar.clear();
    const res = await call("github", { code: "c", state: linkState() });
    expect(location(res).searchParams.get("reason")).toBe("bad_state");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never accepts a choose token as state", async () => {
    const res = await call("github", { code: "c", state: chooseToken("ten_A", "nonce-1", [{ installationId: 222, accountLogin: "acme-org", accountType: "Organization", repositorySelection: "all" }]) });
    expect(location(res).searchParams.get("reason")).toBe("bad_state");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a GitHub that won't list installs is said plainly", async () => {
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).endsWith("/user/installations?per_page=100") ? new Response("{}", { status: 500 }) : usual(url, init),
    );
    try {
      const res = await call("github", { code: "c", state: linkState() });
      expect(location(res).searchParams.get("reason")).toBe("installations_lookup_failed");
    } finally {
      fetchMock.mockImplementation(usual);
    }
  });

  it("with linking off, a link state with no install is no_installation, with nothing exchanged", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "");
    const res = await call("github", { code: "c", state: linkState() });
    expect(location(res).searchParams.get("reason")).toBe("no_installation");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GitHub App callback with linking on: an install with our state", () => {
  beforeEach(() => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    jar.set("git_oauth_state", "nonce-1");
  });
  const installState = () => connectState("ten_A", "install", "nonce-1");

  it("is saved with its account type when the person sees all of it", async () => {
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: installState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "github" });
    expect(tenant.setTenantGitConnection).toHaveBeenCalledWith(
      "ten_A",
      "github",
      expect.objectContaining({ kind: "app", installationId: 222, accountLogin: "acme-org", accountType: "Organization", connectedBy: "u1" }),
    );
  });

  it("keeps the repositories the install has as the ones the brand may read, by id, and who checked", async () => {
    await call("github", { code: "c", installation_id: "222", setup_action: "install", state: installState() });
    const conn = tenant.setTenantGitConnection.mock.calls[0]?.[2] as { seenRepos?: { repos: unknown[]; takenBy?: string; capped?: boolean } };
    expect(conn.seenRepos?.repos).toEqual(onInstall.map((r) => ({ id: r.id, fullPath: r.full_name })));
    expect(conn.seenRepos?.takenBy).toBe("u1");
    expect(conn.seenRepos).not.toHaveProperty("capped");
  });

  it("links nothing when a repository the person can't reach was added between the count and the list", async () => {
    addedMeanwhile = [repo(999)];
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: installState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "installation_partial", provider: "github" });
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("links nothing when the person reaches as many repositories as the install has, but not the same ones", async () => {
    theirs = [...onInstall.slice(0, ALL - 1), repo(998)];
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: installState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "installation_partial", provider: "github" });
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("is refused when the person sees only part of it", async () => {
    mine = { 222: 2 };
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: installState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "installation_partial", provider: "github" });
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("is an exception, not installation_partial, when GitHub won't give the app a token for it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).endsWith("/app/installations/222/access_tokens") ? new Response("{}", { status: 502 }) : usual(url, init),
    );
    try {
      const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: installState() });
      expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "exception", provider: "github" });
      expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
    } finally {
      fetchMock.mockImplementation(usual);
      warn.mockRestore();
    }
  });

  it("is refused when it isn't the person's", async () => {
    const res = await call("github", { code: "c", installation_id: "999", setup_action: "install", state: installState() });
    expect(location(res).searchParams.get("reason")).toBe("installation_not_yours");
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });
});

describe("GitHub App callback with linking off: an install with our state", () => {
  it("is saved as before, with no account type", async () => {
    jar.set("git_oauth_state", "nonce-1");
    await call("github", { code: "c", installation_id: "222", setup_action: "install", state: stateFor("github") });
    const conn = tenant.setTenantGitConnection.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(conn).toMatchObject({ kind: "app", installationId: 222, accountLogin: "acme-org" });
    expect(conn).not.toHaveProperty("accountType");
    // Nor any list of repositories: with the switch off a connection reads as before.
    expect(conn).not.toHaveProperty("seenRepos");
    // No whole-install check with linking off.
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/repositories"))).toBe(false);
  });
});

describe("every redirect back clears the cookie", () => {
  // Built inside each test: signing needs the key stubbed in beforeEach.
  it.each([
    ["the provider's error", () => ({ error: "access_denied" })],
    ["an expired state", () => ({ code: "c", state: signState({ t: "ten_A", p: "gitlab", n: "nonce-1", ts: Date.now() - 11 * 60 * 1000 }) })],
    ["a missing code", () => ({ state: "x" })],
  ])("%s", async (_label, query: () => Record<string, string>) => {
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("gitlab", query());
    expect(location(res).searchParams.get("status")).toBe("error");
    clearsCookie(res, "gitlab");
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });

  it("a member's refusal", async () => {
    session.getAdminContext.mockResolvedValue(member);
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(location(res).searchParams.get("reason")).toBe("forbidden");
    clearsCookie(res, "gitlab");
  });

  it.each(["gitlab", "github"] as const)("signed out on %s: to sign-in, still clearing it", async (provider) => {
    session.getAdminContext.mockResolvedValue(null);
    jar.set("git_oauth_state", "nonce-1");
    const res = await call(provider, { code: "c", state: stateFor(provider) });
    expect(location(res).pathname).toBe("/login");
    clearsCookie(res, provider);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  });
});

describe("a reconnect replaces a stored token: revoke the old one after the save", () => {
  const revokeCalls = () =>
    (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>).filter(([u]) =>
      /oauth\/revoke|api\.github\.com\/applications\//.test(String(u)),
    );
  /** The callback's revoke came after its save. */
  const revokedAfterSave = () => {
    const revokeIndex = fetchMock.mock.calls.findIndex(([u]) => /oauth\/revoke|applications\//.test(String(u)));
    expect(revokeIndex).toBeGreaterThanOrEqual(0);
    expect(tenant.setTenantGitConnection.mock.invocationCallOrder[0]).toBeLessThan(
      fetchMock.mock.invocationCallOrder[revokeIndex]!,
    );
  };
  const storedGitlab = (access: string, refresh: string) => ({
    gitConnections: {
      gitlab: {
        provider: "gitlab",
        kind: "oauth",
        enc: encryptToken(access),
        refreshEnc: encryptToken(refresh, gitRefreshAad("ten_A", "gitlab")),
        connectedAt: "2026-11-20T08:00:00.000Z",
      },
    },
  });
  const classicGithub = () => ({
    gitConnections: {
      github: { provider: "github", kind: "oauth", enc: encryptToken("gho_old_classic"), connectedAt: "2026-11-01T00:00:00.000Z" },
    },
  });

  it("switch off: no revoke, as before", async () => {
    tenant.getTenantById.mockResolvedValue(storedGitlab("gl-old-token", "gl-old-refresh"));
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(location(res).searchParams.get("status")).toBe("ok");
    expect(revokeCalls()).toHaveLength(0);
    expect(tenant.getTenantById).not.toHaveBeenCalled();
  });

  it("switch on: a different GitLab token is revoked after the new one is saved", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(storedGitlab("gl-old-token", "gl-old-refresh"));
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "gitlab" });
    expect(revokeCalls()).toHaveLength(1);
    const body = new URLSearchParams(String(revokeCalls()[0]![1].body));
    expect(body.get("token")).toBe("gl-old-refresh");
    revokedAfterSave();
  });

  it("switch on: the same token handed back is never revoked", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(storedGitlab("gl-test-token", "gl-old-refresh"));
    jar.set("git_oauth_state", "nonce-1");
    await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(tenant.setTenantGitConnection).toHaveBeenCalled();
    expect(revokeCalls()).toHaveLength(0);
  });

  it("switch on: the same refresh token handed back is never revoked", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(storedGitlab("gl-old-token", "gl-test-refresh"));
    jar.set("git_oauth_state", "nonce-1");
    await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(revokeCalls()).toHaveLength(0);
  });

  it("switch on: a first connect has nothing to revoke", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    jar.set("git_oauth_state", "nonce-1");
    await call("gitlab", { code: "c", state: stateFor("gitlab") });
    expect(tenant.setTenantGitConnection).toHaveBeenCalled();
    expect(revokeCalls()).toHaveLength(0);
  });

  it("switch on: a failed revoke still connects", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    tenant.getTenantById.mockResolvedValue(storedGitlab("gl-old-token", "gl-old-refresh"));
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("oauth/revoke")) throw new TypeError("fetch failed");
      return usual(url);
    });
    try {
      jar.set("git_oauth_state", "nonce-1");
      const res = await call("gitlab", { code: "c", state: stateFor("gitlab") });
      expect(location(res).searchParams.get("status")).toBe("ok");
      expect(tenant.setTenantGitConnection).toHaveBeenCalled();
      expect(revokeCalls()).toHaveLength(1);
      expect(warn.mock.calls.join(" ")).toContain("[revoke] gitlab revoke failed for ten_A: network:TypeError");
      expect(warn.mock.calls.join(" ")).not.toMatch(/gl-old|gl-test/);
    } finally {
      fetchMock.mockImplementation(usual);
      warn.mockRestore();
    }
  });

  it("switch on: Switch now to the GitHub App revokes the older GitHub token after the save", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "github-test-client");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "github-test-secret");
    tenant.getTenantById.mockResolvedValue(classicGithub());
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("github", { code: "c", installation_id: "222", setup_action: "install", state: stateFor("github") });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "github" });
    expect(revokeCalls()).toHaveLength(1);
    expect(revokeCalls()[0]![0]).toBe("https://api.github.com/applications/github-test-client/token");
    expect(JSON.parse(String(revokeCalls()[0]![1].body))).toEqual({ access_token: "gho_old_classic" });
    revokedAfterSave();
  });

  it("switch on: reinstalling the GitHub App never uninstalls or revokes anything", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue({
      gitConnections: { github: { provider: "github", kind: "app", installationId: 111, connectedAt: "2026-11-01T00:00:00.000Z" } },
    });
    jar.set("git_oauth_state", "nonce-1");
    await call("github", { code: "c", installation_id: "222", setup_action: "install", state: stateFor("github") });
    expect(tenant.setTenantGitConnection).toHaveBeenCalled();
    expect(revokeCalls()).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/app/installations"))).toBe(false);
  });

  it("switch off: Switch now to the GitHub App revokes nothing", async () => {
    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "github-test-client");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "github-test-secret");
    tenant.getTenantById.mockResolvedValue(classicGithub());
    jar.set("git_oauth_state", "nonce-1");
    await call("github", { code: "c", installation_id: "222", setup_action: "install", state: stateFor("github") });
    expect(tenant.setTenantGitConnection).toHaveBeenCalled();
    expect(revokeCalls()).toHaveLength(0);
  });
});

describe("GitHub App callback with linking on: after a change on GitHub, a card to confirm, never a write", () => {
  // ADR-0030, addendum of 2026-11-30 (story step 6): an admin back from changing the install on GitHub goes
  // through the authorize page with a refresh state. Their code, bound to this browser, only ever opens a
  // card naming the brand and what it would add; the card's own POST writes (the refresh route).
  beforeEach(() => vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true"));
  const refreshState = (installationId = 222, n = "nonce-1", t = "ten_A") => connectState(t, "refresh", n, installationId);
  /** The brand holds install 222 with a list of these repositories (none: linked before lists were kept). */
  const holdingWithList = (repos: Repo[] | null) => ({
    gitConnections: {
      github: {
        ...holding(222).gitConnections.github,
        ...(repos ? { seenRepos: { repos: repos.map((r) => ({ id: r.id, fullPath: r.full_name })), takenAt: "2026-11-01T00:00:00.000Z" } } : {}),
      },
    },
  });
  const cardCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("git_refresh_card=")) ?? "";
  const cardOf = (res: Response) => readRefreshCard(decodeURIComponent(cardCookie(res).split(";")[0]!.slice("git_refresh_card=".length)), "ten_A", "u1");
  const wroteNothing = () => {
    expect(tenant.setTenantGitSeenRepos).not.toHaveBeenCalled();
    expect(tenant.setTenantGitConnection).not.toHaveBeenCalled();
  };

  it("sends an admin whose brand holds the install through authorize with a refresh state, exchanging nothing yet", async () => {
    tenant.getTenantById.mockResolvedValue(holding(222));
    const res = await call("github", { code: "unbound", installation_id: "222", setup_action: "update" });
    const hop = hopTo(res);
    expect(hop.to.origin + hop.to.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(hop.state).toMatchObject({ t: "ten_A", p: "github", m: "refresh", i: 222 });
    expect(hop.state?.n).toBe(hop.nonce);
    expect(hop.cookie).toContain("Path=/api/admin/integrations/github/callback");
    expect(fetchMock).not.toHaveBeenCalled();
    wroteNothing();
  });

  it("opens a card naming what the brand would add when the admin sees the whole install, and writes nothing", async () => {
    jar.set("git_oauth_state", "nonce-1");
    tenant.getTenantById.mockResolvedValue(holdingWithList(onInstall));
    onInstall = [...onInstall, repo(777)];
    const res = await call("github", { code: "c", state: refreshState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "github", updated: "1", confirm: "github" });
    const cookie = cardCookie(res);
    expect(cookie).toContain("Path=/api/admin/integrations/github/refresh");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Max-Age=600");
    // The card is this brand's, this admin's, this install's, and signs the set the check passed.
    expect(cardOf(res)).toMatchObject({ installationId: 222, digest: digestOf(onInstall) });
    expect(readRefreshCard(decodeURIComponent(cookie.split(";")[0]!.slice("git_refresh_card=".length)), "ten_A", "u2")).toBeNull();
    wroteNothing();
    clearsCookie(res, "github");
  });

  it("opens the card for every repository on a connection linked before lists were kept", async () => {
    jar.set("git_oauth_state", "nonce-1");
    tenant.getTenantById.mockResolvedValue(holdingWithList(null));
    const res = await call("github", { code: "c", state: refreshState() });
    expect(location(res).searchParams.get("confirm")).toBe("github");
    wroteNothing();
  });

  it("says updated, with no card and no write, when nothing was added", async () => {
    jar.set("git_oauth_state", "nonce-1");
    tenant.getTenantById.mockResolvedValue(holdingWithList(onInstall));
    onInstall = onInstall.slice(1);
    const res = await call("github", { code: "c", state: refreshState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "ok", provider: "github", updated: "1" });
    expect(cardCookie(res)).toBe("");
    wroteNothing();
  });

  it("opens no card for an admin who sees only part of the install, or isn't on it, and says what was added waits", async () => {
    jar.set("git_oauth_state", "nonce-1");
    tenant.getTenantById.mockResolvedValue(holdingWithList(onInstall));
    mine = { 222: 2 };
    const partial = await call("github", { code: "c", state: refreshState() });
    expect(Object.fromEntries(location(partial).searchParams)).toEqual({ status: "ok", provider: "github", updated: "1", held: "1" });
    mine = {};
    theirs = [...onInstall.slice(1), repo(998)];
    const sameCount = await call("github", { code: "c", state: refreshState() });
    expect(location(sameCount).searchParams.get("held")).toBe("1");
    theirs = null;
    installs = [org(333)];
    const notOn = await call("github", { code: "c", state: refreshState() });
    expect(location(notOn).searchParams.get("held")).toBe("1");
    for (const res of [partial, sameCount, notOn]) expect(cardCookie(res)).toBe("");
    wroteNothing();
  });

  it("says not connected when the brand stopped holding the install meanwhile", async () => {
    jar.set("git_oauth_state", "nonce-1");
    tenant.getTenantById.mockResolvedValue(holding(111));
    const res = await call("github", { code: "c", state: refreshState() });
    expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "not_connected", provider: "github" });
    expect(cardCookie(res)).toBe("");
    wroteNothing();
  });

  it("is an exception, with no card, when GitHub didn't answer the check", async () => {
    jar.set("git_oauth_state", "nonce-1");
    tenant.getTenantById.mockResolvedValue(holdingWithList(onInstall));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).endsWith("/app/installations/222/access_tokens") ? new Response("{}", { status: 502 }) : usual(url, init),
    );
    try {
      const res = await call("github", { code: "c", state: refreshState() });
      expect(Object.fromEntries(location(res).searchParams)).toEqual({ status: "error", reason: "exception", provider: "github" });
      wroteNothing();
    } finally {
      fetchMock.mockImplementation(usual);
      warn.mockRestore();
    }
  });

  it("needs this browser's nonce, this brand and the switch before any code is exchanged", async () => {
    const none = await call("github", { code: "c", state: refreshState() });
    expect(location(none).searchParams.get("reason")).toBe("bad_state");
    jar.set("git_oauth_state", "nonce-1");
    const other = await call("github", { code: "c", state: refreshState(222, "nonce-1", "ten_B") });
    expect(location(other).searchParams.get("reason")).toBe("bad_state");
    const nameless = await call("github", { code: "c", state: connectState("ten_A", "refresh", "nonce-1") });
    expect(location(nameless).searchParams.get("reason")).toBe("bad_state");
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "");
    const off = await call("github", { code: "c", state: refreshState() });
    expect(location(off).searchParams.get("reason")).toBe("bad_state");
    expect(fetchMock).not.toHaveBeenCalled();
    wroteNothing();
  });

  it("is refused for a member, with nothing exchanged", async () => {
    session.getAdminContext.mockResolvedValue(member);
    jar.set("git_oauth_state", "nonce-1");
    const res = await call("github", { code: "c", state: refreshState() });
    expect(location(res).searchParams.get("reason")).toBe("forbidden");
    expect(fetchMock).not.toHaveBeenCalled();
    wroteNothing();
  });

  it("never finishes a connection, even with an install named", async () => {
    jar.set("git_oauth_state", "nonce-1");
    tenant.getTenantById.mockResolvedValue(holdingWithList(onInstall));
    await call("github", { code: "c", installation_id: "222", setup_action: "install", state: refreshState() });
    wroteNothing();
  });
});
