import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Learn from repo's view of the GitHub App connection: the repositories the install reads, and
// where to change them. That link is the install's own settings page when its account is known
// (stored by a link save, or asked of GitHub with linking on), else GitHub's page for the app.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenant = vi.hoisted(() => ({
  getTenantById: vi.fn(),
  refreshTenantGitAppAccount: vi.fn(async () => true),
  pruneTenantGitSeenRepos: vi.fn(async () => true),
}));
vi.mock("@/lib/tenant", () => tenant);

const { GET } = await import("./route");

const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const APP_ENV = {
  GITHUB_APP_ID: "12345",
  GITHUB_APP_SLUG: "yougrow-test",
  GITHUB_APP_CLIENT_ID: "Iv1.test",
  GITHUB_APP_CLIENT_SECRET: "test-only-secret",
  GITHUB_APP_PRIVATE_KEY: KEY,
};
const member = { tenantId: "ten_fern", region: "eu", source: "idtoken", userId: "usr_sam", role: "member" };
const PICKER = "https://github.com/apps/yougrow-test/installations/new";
const ORG_PAGE = "https://github.com/organizations/fernhill-web/settings/installations/48213075";
const app = (over: Record<string, unknown> = {}) => ({
  gitConnections: { github: { provider: "github", kind: "app", installationId: 48213075, accountLogin: "fernhill-web", connectedAt: "2026-11-01T00:00:00.000Z", ...over } },
});
const get = async () => (await GET(new Request("http://localhost/api/admin/integrations/github/installation"), { params: Promise.resolve({ provider: "github" }) })).json();

let reposStatus = 200;
/** The account GitHub says the install is on now. */
let account: Record<string, unknown> = { login: "fernhill-web", type: "Organization" };
const gh = (id: number, name: string) => ({ id, full_name: `fernhill-web/${name}`, html_url: `https://github.com/fernhill-web/${name}`, default_branch: "main", private: true });
/** The repositories on the install now. */
let onGitHub = [gh(101, "shop")];
const fetchMock = vi.fn(async (url: string) => {
  const u = String(url);
  if (u.endsWith("/access_tokens")) return new Response(JSON.stringify({ token: "ghs_x" }), { status: 201 });
  if (u.includes("/installation/repositories")) {
    return new Response(JSON.stringify({ total_count: onGitHub.length, repositories: onGitHub }), { status: reposStatus });
  }
  if (u.endsWith("/app/installations/48213075")) return new Response(JSON.stringify({ account }), { status: 200 });
  return new Response("{}", { status: 404 });
});

beforeEach(() => {
  vi.clearAllMocks();
  reposStatus = 200;
  account = { login: "fernhill-web", type: "Organization" };
  onGitHub = [gh(101, "shop")];
  for (const [k, v] of Object.entries(APP_ENV)) vi.stubEnv(k, v);
  vi.stubEnv("GITHUB_APP_LINK_ENABLED", "");
  session.getAdminContext.mockResolvedValue(member);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/admin/integrations/github/installation: the manage link", () => {
  const askedAccount = () => fetchMock.mock.calls.some(([u]) => String(u).endsWith("/app/installations/48213075"));

  it("is the install's own settings page when its account type is stored, switch on or off", async () => {
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization" }));
    const off = await get();
    expect(off).toMatchObject({ connected: true, manageUrl: ORG_PAGE, repos: [{ fullName: "fernhill-web/shop" }] });
    // With the switch off, nothing is asked of GitHub beyond the repositories, and nothing written.
    expect(askedAccount()).toBe(false);
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    expect((await get()).manageUrl).toBe(ORG_PAGE);
    expect(tenant.refreshTenantGitAppAccount).not.toHaveBeenCalled();
  });

  it("with the switch on, follows an organisation renamed on GitHub and keeps the new name", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    account = { login: "fernhill-studio", type: "Organization" };
    tenant.getTenantById.mockResolvedValue(
      app({ accountType: "Organization", seenRepos: { repos: [{ id: 101, fullPath: "fernhill-web/shop" }], takenAt: "2026-11-30T09:00:00.000Z" } }),
    );
    expect(await get()).toMatchObject({
      accountLogin: "fernhill-studio",
      manageUrl: "https://github.com/organizations/fernhill-studio/settings/installations/48213075",
      repos: [{ fullName: "fernhill-web/shop" }],
    });
    expect(tenant.refreshTenantGitAppAccount).toHaveBeenCalledWith("ten_fern", 48213075, { accountLogin: "fernhill-studio", accountType: "Organization" });
  });

  it("with the switch on, keeps the stored page when GitHub won't say which account", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    account = {};
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization" }));
    expect((await get()).manageUrl).toBe(ORG_PAGE);
    expect(tenant.refreshTenantGitAppAccount).not.toHaveBeenCalled();
  });

  it("stays GitHub's page for the app with the switch off and no stored type", async () => {
    tenant.getTenantById.mockResolvedValue(app());
    expect((await get()).manageUrl).toBe(PICKER);
  });

  it("asks GitHub which account the install is on with the switch on, and keeps it", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app());
    expect((await get()).manageUrl).toBe(ORG_PAGE);
    expect(tenant.refreshTenantGitAppAccount).toHaveBeenCalledWith("ten_fern", 48213075, { accountLogin: "fernhill-web", accountType: "Organization" });
  });

  it("is GitHub's page for the app when the install can't be reached", async () => {
    reposStatus = 404;
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization" }));
    expect(await get()).toMatchObject({ manageUrl: PICKER, repos: [], error: "installation_unavailable" });
  });
});

describe("GET /api/admin/integrations/github/installation: only the repositories the brand may read", () => {
  // ADR-0030, addendum of 2026-11-30: a link keeps the repositories the install had; any added since are
  // held back, counted and never named. Made-up Fernhill: shop and site were linked, private came later.
  const kept = (over: Record<string, unknown> = {}) => ({
    repos: [
      { id: 101, fullPath: "fernhill-web/shop" },
      { id: 102, fullPath: "fernhill-web/site" },
    ],
    takenAt: "2026-11-30T09:00:00.000Z",
    takenBy: "usr_nina",
    ...over,
  });
  const mintBody = () => {
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/access_tokens")) as unknown as [string, RequestInit] | undefined;
    return JSON.parse(String(call?.[1].body));
  };

  beforeEach(() => {
    onGitHub = [gh(101, "shop"), gh(102, "site"), gh(103, "private")];
  });

  it("switch off: lists the whole install as before, with no count and the usual token", async () => {
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization", seenRepos: kept() }));
    const body = await get();
    expect(body.repos.map((r: { fullName: string }) => r.fullName)).toEqual(["fernhill-web/private", "fernhill-web/shop", "fernhill-web/site"]);
    expect(body).not.toHaveProperty("heldBack");
    expect(body).not.toHaveProperty("relink");
    expect(mintBody()).toEqual({ permissions: { contents: "read", metadata: "read" } });
  });

  it("switch on: lists only the kept repositories, counts the rest as held back, and never names them", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization", seenRepos: kept() }));
    const res = await GET(new Request("http://localhost/api/admin/integrations/github/installation"), { params: Promise.resolve({ provider: "github" }) });
    const text = await res.text();
    const body = JSON.parse(text);
    expect(body.repos).toEqual([
      { fullName: "fernhill-web/shop", url: "https://github.com/fernhill-web/shop", defaultBranch: "main", private: true },
      { fullName: "fernhill-web/site", url: "https://github.com/fernhill-web/site", defaultBranch: "main", private: true },
    ]);
    expect(body.heldBack).toBe(1);
    expect(body).not.toHaveProperty("capped");
    expect(text).not.toContain("fernhill-web/private");
    // The listing token reads names only, since it sees the whole install.
    expect(mintBody()).toEqual({ permissions: { metadata: "read" } });
  });

  it("switch on: a repository removed on GitHub simply drops out, and a renamed one keeps its place", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    onGitHub = [gh(101, "storefront")];
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization", seenRepos: kept() }));
    const body = await get();
    expect(body.repos.map((r: { fullName: string }) => r.fullName)).toEqual(["fernhill-web/storefront"]);
    expect(body.heldBack).toBe(0);
  });

  it("switch on: says when the list was capped at 500", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization", seenRepos: kept({ capped: true }) }));
    expect(await get()).toMatchObject({ heldBack: 1, capped: true });
  });

  it("switch on: a connection linked before lists were kept shows none and asks for a relink, without listing", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization" }));
    const body = await get();
    expect(body).toMatchObject({ connected: true, relink: true, repos: [], manageUrl: ORG_PAGE });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/installation/repositories"))).toBe(false);
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/access_tokens"))).toBe(false);
  });

  it("switch on: a list the brand can't read is treated as none, so nothing is listed", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    // What the tenant read gives for a stored value it couldn't parse: no list at all.
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization", seenRepos: undefined }));
    expect(await get()).toMatchObject({ relink: true, repos: [] });
  });

  it("reads the brand in the session, never one named by the request", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization", seenRepos: kept() }));
    await GET(new Request("http://localhost/api/admin/integrations/github/installation?tenantId=ten_trade", { headers: { "x-tenant-id": "ten_trade" } }), {
      params: Promise.resolve({ provider: "github" }),
    });
    expect(tenant.getTenantById).toHaveBeenCalledWith("ten_fern");
    expect(tenant.getTenantById).not.toHaveBeenCalledWith("ten_trade");
  });
});

describe("GET /api/admin/integrations/github/installation: repositories removed on GitHub drop off the list", () => {
  // ADR-0030, addendum of 2026-11-30: a kept repository that a complete listing no longer has is dropped,
  // best effort, so one added back later needs a fresh check. Never on a failed or partial listing.
  const kept = { repos: [{ id: 101, fullPath: "fernhill-web/shop" }, { id: 102, fullPath: "fernhill-web/site" }], takenAt: "2026-11-30T09:00:00.000Z" };

  beforeEach(() => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization", seenRepos: kept }));
  });

  it("drops the ones the install no longer has, for this brand's install and list", async () => {
    onGitHub = [gh(101, "shop"), gh(103, "private")];
    expect((await get()).repos.map((r: { fullName: string }) => r.fullName)).toEqual(["fernhill-web/shop"]);
    const [tenantId, installationId, takenAt, onInstall] = tenant.pruneTenantGitSeenRepos.mock.calls[0] as unknown as [string, number, string, number[]];
    expect([tenantId, installationId, takenAt]).toEqual(["ten_fern", 48213075, "2026-11-30T09:00:00.000Z"]);
    expect([...onInstall].sort((a, b) => a - b)).toEqual([101, 103]);
  });

  it("writes nothing when nothing was removed, with the switch off, or for a connection with no list", async () => {
    onGitHub = [gh(101, "shop"), gh(102, "site"), gh(103, "private")];
    await get();
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "");
    onGitHub = [gh(101, "shop")];
    await get();
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization" }));
    await get();
    expect(tenant.pruneTenantGitSeenRepos).not.toHaveBeenCalled();
  });

  it("writes nothing on a failed or partial listing", async () => {
    reposStatus = 404;
    await get();
    reposStatus = 200;
    // GitHub says the install has more than it listed.
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes("/installation/repositories") ? new Response(JSON.stringify({ total_count: 3, repositories: [gh(101, "shop")] }), { status: 200 }) : usual(url),
    );
    try {
      await get();
    } finally {
      fetchMock.mockImplementation(usual);
    }
    expect(tenant.pruneTenantGitSeenRepos).not.toHaveBeenCalled();
  });

  it("still answers when dropping them fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    tenant.pruneTenantGitSeenRepos.mockRejectedValueOnce(new Error("unavailable"));
    onGitHub = [gh(101, "shop")];
    expect(await get()).toMatchObject({ repos: [{ fullName: "fernhill-web/shop" }], heldBack: 0 });
    warn.mockRestore();
  });
});
