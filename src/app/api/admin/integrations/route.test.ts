import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";

// The connections status: what's connected for this brand, and canEdit so the panel can
// hide what a member can't use. Never a token, sealed or not.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenant = vi.hoisted(() => ({ getTenantById: vi.fn(), refreshTenantGitAppAccount: vi.fn(async () => true), readDeliveryCopy: vi.fn(async (): Promise<unknown> => null) }));
vi.mock("@/lib/tenant", () => tenant);

const { GET } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const SEALED = { v: 1, iv: "c2VhbGVkLWl2", tag: "c2VhbGVkLXRhZw", ct: "c2VhbGVkLWNpcGhlcnRleHQ" };
const req = () => new Request("http://localhost/api/admin/integrations");

/** Every key anywhere in a JSON value. */
function keysOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysOf(x, out);
    }
  }
  return out;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GIT_TOKEN_ENC_KEY", "unit-test-root-key-please-rotate");
  vi.stubEnv("GITLAB_OAUTH_CLIENT_ID", "gitlab-test-client");
  vi.stubEnv("GITLAB_OAUTH_CLIENT_SECRET", "gitlab-test-secret");
  session.getAdminContext.mockResolvedValue(admin);
  tenant.getTenantById.mockResolvedValue({
    id: "ten_A",
    gitConnections: {
      gitlab: { provider: "gitlab", kind: "oauth", enc: SEALED, accountLogin: "acme-dev", connectedAt: "2026-11-01T00:00:00.000Z" },
    },
    socialConnections: {
      x: { platform: "x", enc: SEALED, refreshEnc: SEALED, handle: "acme", userId: "123", connectedAt: "2026-11-01T00:00:00.000Z" },
      linkedin: { platform: "linkedin", enc: SEALED, refreshEnc: null, handle: "Ada Example", userId: "sub-1", connectedAt: "2026-11-01T00:00:00.000Z" },
    },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/admin/integrations", () => {
  it("says an admin can edit", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.canEdit).toBe(true);
    expect(body.providers.gitlab).toMatchObject({ connected: true, accountLogin: "acme-dev" });
    expect(tenant.getTenantById).toHaveBeenCalledWith("ten_A");
  });

  it("says a member can't, and still shows what's connected", async () => {
    session.getAdminContext.mockResolvedValue(member);
    const body = await (await GET(req())).json();
    expect(body.canEdit).toBe(false);
    expect(body.providers.x).toMatchObject({ connected: true, accountLogin: "acme" });
  });

  it("never returns a token or a sealed blob", async () => {
    const res = await GET(req());
    const text = await res.text();
    const keys = keysOf(JSON.parse(text));
    expect(keys).not.toContain("enc");
    expect(keys).not.toContain("refreshEnc");
    for (const part of Object.values(SEALED)) {
      if (typeof part === "string") expect(text).not.toContain(part);
    }
  });

  it("says whether each connection needs reconnecting", async () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    tenant.getTenantById.mockResolvedValue({
      id: "ten_A",
      gitConnections: {
        // An older GitLab connection: no refresh token, connected over 2 hours ago.
        gitlab: { provider: "gitlab", kind: "oauth", enc: SEALED, connectedAt: hoursAgo(3) },
        github: {
          provider: "github",
          kind: "oauth",
          enc: SEALED,
          connectedAt: hoursAgo(1),
          reconnect: { at: hoursAgo(0), reason: "provider_rejected" },
        },
      },
      socialConnections: {
        x: { platform: "x", enc: SEALED, refreshEnc: SEALED, connectedAt: hoursAgo(3), expiresAt: hoursAgo(1) },
        linkedin: { platform: "linkedin", enc: SEALED, refreshEnc: null, connectedAt: hoursAgo(1500), expiresAt: hoursAgo(1) },
        linkedin_org: { platform: "linkedin_org", enc: SEALED, refreshEnc: null, connectedAt: hoursAgo(1), expiresAt: hoursAgo(-1000) },
      },
    });
    const { providers } = await (await GET(req())).json();
    expect(providers.gitlab.needsReconnect).toBe(true);
    expect(providers.github.needsReconnect).toBe(true);
    expect(providers.x.needsReconnect).toBe(false);
    expect(providers.linkedin.needsReconnect).toBe(true);
    expect(providers.linkedin_org.needsReconnect).toBe(false);
  });

  it("a fresh GitLab connection with a refresh token doesn't need reconnecting", async () => {
    tenant.getTenantById.mockResolvedValue({
      id: "ten_A",
      gitConnections: {
        gitlab: {
          provider: "gitlab",
          kind: "oauth",
          enc: SEALED,
          refreshEnc: SEALED,
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
          connectedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    });
    const { providers } = await (await GET(req())).json();
    expect(providers.gitlab.needsReconnect).toBe(false);
    expect(providers.github.needsReconnect).toBe(false);
    expect(providers.x.needsReconnect).toBe(false);
  });

  it("never returns a token, a sealed refresh token or the expiry with the reconnect status", async () => {
    tenant.getTenantById.mockResolvedValue({
      id: "ten_A",
      gitConnections: {
        gitlab: {
          provider: "gitlab",
          kind: "oauth",
          enc: SEALED,
          refreshEnc: SEALED,
          expiresAt: "2026-01-01T02:00:00.000Z",
          connectedAt: "2026-01-01T00:00:00.000Z",
          reconnect: { at: "2026-01-01T03:00:00.000Z", reason: "refresh_failed" },
        },
      },
    });
    const text = await (await GET(req())).text();
    const keys = keysOf(JSON.parse(text));
    for (const k of ["enc", "refreshEnc", "token", "expiresAt", "reconnect"]) expect(keys).not.toContain(k);
    for (const part of Object.values(SEALED)) {
      if (typeof part === "string") expect(text).not.toContain(part);
    }
    expect(JSON.parse(text).providers.gitlab.needsReconnect).toBe(true);
  });

  it("401s when signed out", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await GET(req())).status).toBe(401);
  });
});

describe("GET /api/admin/integrations: GitHub's manage link", () => {
  const appConn = (over: Record<string, unknown> = {}) => ({
    id: "ten_A",
    gitConnections: { github: { provider: "github", kind: "app", installationId: 9, accountLogin: "sam-example", connectedAt: "2026-11-01T00:00:00.000Z", ...over } },
  });
  // A real key, made for this block, so the one lookup can sign as the app.
  const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  let githubCalls: string[] = [];
  let answer: () => Promise<Response> = async () => new Response(JSON.stringify({ account: { login: "sam-example", type: "User" } }), { status: 200 });
  beforeEach(() => {
    vi.stubEnv("GITHUB_APP_ID", "12345");
    vi.stubEnv("GITHUB_APP_SLUG", "yougrow-test");
    vi.stubEnv("GITHUB_APP_CLIENT_ID", "Iv1.test");
    vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "test-only-secret");
    vi.stubEnv("GITHUB_APP_PRIVATE_KEY", KEY);
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "");
    githubCalls = [];
    answer = async () => new Response(JSON.stringify({ account: { login: "sam-example", type: "User" } }), { status: 200 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        githubCalls.push(String(url));
        if (init?.signal) return Promise.race([answer(), new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))]);
        return answer();
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());
  const github = async () => ((await (await GET(req())).json()) as { providers: Record<string, { manageUrl: string | null }> }).providers.github!;

  it("is the install's own settings page when its account type is stored", async () => {
    tenant.getTenantById.mockResolvedValue(appConn({ accountType: "User" }));
    expect((await github()).manageUrl).toBe("https://github.com/settings/installations/9");
  });

  it("stays GitHub's page for the app without a stored type and the switch off", async () => {
    tenant.getTenantById.mockResolvedValue(appConn());
    expect((await github()).manageUrl).toBe("https://github.com/apps/yougrow-test/installations/new");
  });

  it("asks GitHub nothing when the account is stored, switch on or off", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(appConn({ accountType: "User" }));
    expect((await github()).manageUrl).toBe("https://github.com/settings/installations/9");
    expect(githubCalls).toEqual([]);
    expect(tenant.refreshTenantGitAppAccount).not.toHaveBeenCalled();
  });

  it("with the switch on and no stored account, asks GitHub once and keeps the answer on the connection", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(appConn());
    expect((await github()).manageUrl).toBe("https://github.com/settings/installations/9");
    expect(githubCalls).toEqual(["https://api.github.com/app/installations/9"]);
    expect(tenant.refreshTenantGitAppAccount).toHaveBeenCalledWith("ten_A", 9, { accountLogin: "sam-example", accountType: "User" });
  });

  it("doesn't hold every row for long when GitHub is slow: the app's page after 2 seconds", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(appConn());
    answer = () => new Promise<Response>(() => undefined);
    const t0 = Date.now();
    const body = (await (await GET(req())).json()) as { providers: Record<string, { manageUrl: string | null; connected: boolean }> };
    expect(Date.now() - t0).toBeLessThan(4_000);
    expect(body.providers.github!.manageUrl).toBe("https://github.com/apps/yougrow-test/installations/new");
    expect(body.providers.gitlab).toBeDefined();
    expect(tenant.refreshTenantGitAppAccount).not.toHaveBeenCalled();
  }, 10_000);

  it("asks for a relink only with the switch on, for an app connection linked before its list was kept", async () => {
    const row = async () => ((await (await GET(req())).json()) as { providers: Record<string, { relink?: boolean; linkAgain?: boolean }> }).providers.github!;
    const kept = { repos: [{ id: 701, fullPath: "sam-example/notes" }], takenAt: "2026-11-30T09:00:00.000Z" };
    tenant.getTenantById.mockResolvedValue(appConn({ accountType: "User", seenRepos: kept }));
    expect(await row()).not.toHaveProperty("relink");
    expect(await row()).not.toHaveProperty("linkAgain");
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    expect(await row()).toMatchObject({ linkAgain: true });
    expect(await row()).not.toHaveProperty("relink");
    tenant.getTenantById.mockResolvedValue(appConn({ accountType: "User" }));
    expect(await row()).toMatchObject({ relink: true });
    expect(await row()).not.toHaveProperty("linkAgain");
    tenant.getTenantById.mockResolvedValue({ id: "ten_A", gitConnections: { github: { provider: "github", kind: "oauth", connectedAt: "2026-11-01T00:00:00.000Z" } } });
    expect(await row()).not.toHaveProperty("relink");
    expect(await row()).not.toHaveProperty("linkAgain");
    // Asked of stored data only: nothing goes to GitHub for it.
    expect(githubCalls).toEqual([]);
  });

  it("is none for a classic connection or no connection", async () => {
    tenant.getTenantById.mockResolvedValue({ id: "ten_A", gitConnections: { github: { provider: "github", kind: "oauth", connectedAt: "2026-11-01T00:00:00.000Z" } } });
    expect((await github()).manageUrl).toBeNull();
    tenant.getTenantById.mockResolvedValue({ id: "ten_A", gitConnections: {} });
    expect((await github()).manageUrl).toBeNull();
  });
});

describe("GET /api/admin/integrations: Work's delivery line on the GitHub row (ADR-0038)", () => {
  const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const appConn = (over: Record<string, unknown> = {}) => ({
    id: "ten_A",
    gitConnections: { github: { provider: "github", kind: "app", installationId: 9, accountLogin: "lumen-example", accountType: "Organization", connectedAt: "2026-11-01T00:00:00.000Z", ...over } },
  });
  const copyWith = (appReads: { ok: boolean; at: string } | null) => ({ commit: null, repo: null, provider: "github", branch: null, from: "none", since: null, seenAt: null, pending: null, knownToGitHub: null, appReads, switches: {}, seed: {}, laneRanAt: null, updatedAt: null });
  const github = async () => ((await (await GET(req())).json()) as { providers: Record<string, Record<string, unknown>> }).providers.github!;
  const fetchSpy = vi.fn();
  beforeEach(() => {
    vi.stubEnv("GITHUB_APP_ID", "12345");
    vi.stubEnv("GITHUB_APP_SLUG", "yougrow-test");
    vi.stubEnv("GITHUB_APP_CLIENT_ID", "Iv1.test");
    vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "test-only-secret");
    vi.stubEnv("GITHUB_APP_PRIVATE_KEY", KEY);
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    tenant.readDeliveryCopy.mockResolvedValue(null);
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("says when this copy's GitHub App doesn't ask for the pull request reads", async () => {
    tenant.readDeliveryCopy.mockResolvedValue(copyWith({ ok: false, at: "2026-12-01T10:00:00.000Z" }));
    tenant.getTenantById.mockResolvedValue(appConn({ delivery: { accepted: true, at: "2026-12-01T10:00:00.000Z" } }));
    expect((await github()).delivery).toEqual({ app: false });
  });

  it("says whether this installation accepted the reads, from the lane's note", async () => {
    tenant.readDeliveryCopy.mockResolvedValue(copyWith({ ok: true, at: "2026-12-01T10:00:00.000Z" }));
    tenant.getTenantById.mockResolvedValue(appConn({ delivery: { accepted: false, at: "2026-12-01T10:00:00.000Z" } }));
    expect((await github()).delivery).toEqual({ accepted: false });
    tenant.getTenantById.mockResolvedValue(appConn({ delivery: { accepted: true, at: "2026-12-01T10:00:00.000Z" } }));
    expect((await github()).delivery).toEqual({ accepted: true });
  });

  it("adds nothing before the lane knows, for a classic connection, or with the switch off", async () => {
    tenant.getTenantById.mockResolvedValue(appConn());
    expect(await github()).not.toHaveProperty("delivery");
    tenant.getTenantById.mockResolvedValue({ id: "ten_A", gitConnections: { github: { provider: "github", kind: "oauth", connectedAt: "2026-11-01T00:00:00.000Z", delivery: { accepted: true, at: "2026-12-01T10:00:00.000Z" } } } });
    expect(await github()).not.toHaveProperty("delivery");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    tenant.readDeliveryCopy.mockClear();
    tenant.readDeliveryCopy.mockResolvedValue(copyWith({ ok: false, at: "2026-12-01T10:00:00.000Z" }));
    tenant.getTenantById.mockResolvedValue(appConn({ delivery: { accepted: false, at: "2026-12-01T10:00:00.000Z" } }));
    expect(await github()).not.toHaveProperty("delivery");
    expect(tenant.readDeliveryCopy).not.toHaveBeenCalled();
  });

  it("still answers when this copy's note can't be read, and asks GitHub nothing for it", async () => {
    tenant.readDeliveryCopy.mockRejectedValue(new Error("unavailable"));
    tenant.getTenantById.mockResolvedValue(appConn({ delivery: { accepted: true, at: "2026-12-01T10:00:00.000Z" } }));
    expect((await github()).delivery).toEqual({ accepted: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
