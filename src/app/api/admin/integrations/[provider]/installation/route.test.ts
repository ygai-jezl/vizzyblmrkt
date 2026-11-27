import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Learn from repo's view of the GitHub App connection: the repositories the install reads, and
// where to change them. That link is the install's own settings page when its account is known
// (stored by a link save, or asked of GitHub with linking on), else GitHub's page for the app.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenant = vi.hoisted(() => ({ getTenantById: vi.fn() }));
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
const fetchMock = vi.fn(async (url: string) => {
  const u = String(url);
  if (u.endsWith("/access_tokens")) return new Response(JSON.stringify({ token: "ghs_x" }), { status: 201 });
  if (u.includes("/installation/repositories")) {
    return new Response(JSON.stringify({ total_count: 1, repositories: [{ full_name: "fernhill-web/shop", html_url: "https://github.com/fernhill-web/shop", default_branch: "main", private: true }] }), { status: reposStatus });
  }
  if (u.endsWith("/app/installations/48213075")) return new Response(JSON.stringify({ account: { login: "fernhill-web", type: "Organization" } }), { status: 200 });
  return new Response("{}", { status: 404 });
});

beforeEach(() => {
  vi.clearAllMocks();
  reposStatus = 200;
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
  it("is the install's own settings page when its account type is stored, switch on or off", async () => {
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization" }));
    const off = await get();
    expect(off).toMatchObject({ connected: true, manageUrl: ORG_PAGE, repos: [{ fullName: "fernhill-web/shop" }] });
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    expect((await get()).manageUrl).toBe(ORG_PAGE);
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/app/installations/48213075"))).toBe(false);
  });

  it("stays GitHub's page for the app with the switch off and no stored type", async () => {
    tenant.getTenantById.mockResolvedValue(app());
    expect((await get()).manageUrl).toBe(PICKER);
  });

  it("asks GitHub which account the install is on with the switch on", async () => {
    vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
    tenant.getTenantById.mockResolvedValue(app());
    expect((await get()).manageUrl).toBe(ORG_PAGE);
  });

  it("is GitHub's page for the app when the install can't be reached", async () => {
    reposStatus = 404;
    tenant.getTenantById.mockResolvedValue(app({ accountType: "Organization" }));
    expect(await get()).toMatchObject({ manageUrl: PICKER, repos: [], error: "installation_unavailable" });
  });
});
