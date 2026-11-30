import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getTenantById } from "@/lib/tenant/registry";
import { encryptToken } from "@/lib/integrations/crypto";
import { chooseToken, type InstallChoice } from "@/lib/integrations/githubAppLink";

// "Which GitHub account?": 404 unless linking is on for GitHub with the app set up; admins only.
// GET lists the installs in the signed choice cookie with the brand's name. POST saves only an
// install from that cookie, from the card the person was shown, clears the cookie whatever the
// answer, and with the revoke switch on revokes a classic token it replaces. Made-up Fernhill.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  })),
}));
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const { GET, POST } = await import("./route");

const ORIGIN = "https://yougrow.test";
const admin = { tenantId: "ten_fern", region: "eu", source: "idtoken", userId: "usr_nina", role: "admin" };
const member = { ...admin, userId: "usr_sam", role: "member" };
const APP_ENV = {
  GITHUB_APP_ID: "12345",
  GITHUB_APP_SLUG: "yougrow-test",
  GITHUB_APP_CLIENT_ID: "Iv1.test",
  GITHUB_APP_CLIENT_SECRET: "test-only-secret",
  GITHUB_APP_PRIVATE_KEY: "test-only-key",
};
const fernhillWeb: InstallChoice = { installationId: 48213075, accountLogin: "fernhill-web", accountType: "Organization", repositorySelection: "all" };
const sam: InstallChoice = { installationId: 9, accountLogin: "sam-example", accountType: "User", repositorySelection: "selected" };

const tenantDoc = (name: string, gitConnections: Record<string, unknown> = {}) => ({
  tenantName: name,
  rootDomain: "example.com",
  status: "active",
  region: "eu",
  allowedOrigins: ["https://example.com"],
  billingTier: "mvp_free",
  ownerId: "usr_owner",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  gitConnections,
});
const trade = { provider: "github", kind: "app", installationId: 48213075, accountLogin: "fernhill-web", connectedAt: "2026-11-01T00:00:00.000Z" };

const route = (provider = "github") => ({ params: Promise.resolve({ provider }) });
const get = (provider = "github", headers: Record<string, string> = {}) =>
  GET(new Request(`${ORIGIN}/api/admin/integrations/${provider}/link`, { headers }), route(provider));
const post = (body: unknown, provider = "github", headers: Record<string, string> = {}) =>
  POST(
    new Request(`${ORIGIN}/api/admin/integrations/${provider}/link`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    route(provider),
  );
/** The response removes the choice cookie on the link route's path. */
const clears = (res: Response) => {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith("git_link_choice=")) ?? "";
  expect(raw).toMatch(/^git_link_choice=;/);
  expect(raw).toContain("Path=/api/admin/integrations/github/link");
};

let db: FakeFirestore;
const read = async (id: string) => (await getTenantById(id, db))?.gitConnections?.github;
const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  vi.stubEnv("GIT_TOKEN_ENC_KEY", "unit-test-root-key-please-rotate");
  vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
  vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "");
  vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "github-test-client");
  vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "github-test-secret");
  for (const [k, v] of Object.entries(APP_ENV)) vi.stubEnv(k, v);
  session.getAdminContext.mockResolvedValue(admin);
  db = new FakeFirestore();
  store.db = db;
  db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants"));
  db.seed("tenants", "ten_trade", tenantDoc("Fernhill Trade", { github: trade }));
  jar.set("git_link_choice", chooseToken("ten_fern", "card-1", [fernhillWeb, sam]));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the link route is off", () => {
  it.each([
    ["with the switch off", () => vi.stubEnv("GITHUB_APP_LINK_ENABLED", ""), "github"],
    ["without the GitHub App set up", () => vi.stubEnv("GITHUB_APP_ID", ""), "github"],
    ["for GitLab", () => undefined, "gitlab"],
  ])("404s %s, GET and POST, before the session is read", async (_why, setUp, provider) => {
    setUp();
    expect((await get(provider)).status).toBe(404);
    const res = await post({ installationId: 9, nonce: "card-1" }, provider);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(await read("ten_fern")).toBeUndefined();
  });
});

describe("who may use it", () => {
  it("401s when signed out", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post({ installationId: 9, nonce: "card-1" })).status).toBe(401);
  });

  it("403s a member, with nothing saved", async () => {
    session.getAdminContext.mockResolvedValue(member);
    expect((await get()).status).toBe(403);
    const res = await post({ installationId: 9, nonce: "card-1" });
    expect(res.status).toBe(403);
    expect(await read("ten_fern")).toBeUndefined();
  });

  it("403s a cross-site POST, with nothing saved", async () => {
    const res = await post({ installationId: 9, nonce: "card-1" }, "github", { "sec-fetch-site": "cross-site" });
    expect(res.status).toBe(403);
    expect(await read("ten_fern")).toBeUndefined();
  });
});

describe("GET", () => {
  it("lists the choices with the brand's name and the card's nonce, keeping the cookie", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ brand: "Fernhill Plants", nonce: "card-1", choices: [fernhillWeb, sam], partial: 0 });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("says how many installs were left out because the person sees only part of them", async () => {
    jar.set("git_link_choice", chooseToken("ten_fern", "card-2", [sam], 1));
    expect(await (await get()).json()).toEqual({ brand: "Fernhill Plants", nonce: "card-2", choices: [sam], partial: 1 });
  });

  it("gives an empty card when every install was one the person sees only part of, and POST then saves nothing", async () => {
    jar.set("git_link_choice", chooseToken("ten_fern", "card-3", [], 2));
    expect(await (await get()).json()).toEqual({ brand: "Fernhill Plants", nonce: "card-3", choices: [], partial: 2 });
    const res = await post({ installationId: 48213075, nonce: "card-3" });
    expect(await res.json()).toEqual({ error: "not_a_choice" });
    expect(await read("ten_fern")).toBeUndefined();
  });

  it("says the choice expired with no cookie, or another brand's", async () => {
    jar.clear();
    const none = await get();
    expect(none.status).toBe(400);
    expect(await none.json()).toEqual({ error: "choice_expired" });
    jar.set("git_link_choice", chooseToken("ten_trade", "card-1", [fernhillWeb]));
    const other = await get();
    expect(await other.json()).toEqual({ error: "choice_expired" });
    clears(other);
  });
});

describe("POST", () => {
  it("saves the pick to this brand, clears the cookie, and leaves the other brand on the install alone", async () => {
    const res = await post({ installationId: 48213075, nonce: "card-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, accountLogin: "fernhill-web" });
    clears(res);
    expect(await read("ten_fern")).toMatchObject({
      provider: "github",
      kind: "app",
      installationId: 48213075,
      accountLogin: "fernhill-web",
      accountType: "Organization",
      connectedBy: "usr_nina",
    });
    expect(await read("ten_trade")).toEqual(trade);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an install it didn't offer, and clears the cookie", async () => {
    const res = await post({ installationId: 777, nonce: "card-1" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "not_a_choice" });
    clears(res);
    expect(await read("ten_fern")).toBeUndefined();
  });

  it("refuses a pick from another card, or with no cookie, as expired", async () => {
    const stale = await post({ installationId: 9, nonce: "card-0" });
    expect(await stale.json()).toEqual({ error: "choice_expired" });
    clears(stale);
    jar.clear();
    const none = await post({ installationId: 9, nonce: "card-1" });
    expect(await none.json()).toEqual({ error: "choice_expired" });
    expect(await read("ten_fern")).toBeUndefined();
  });

  it("refuses a body that isn't a pick", async () => {
    for (const body of [{ installationId: "9", nonce: "card-1" }, { installationId: 9 }, { installationId: 9, nonce: "card-1", tenantId: "ten_trade" }]) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_input" });
    }
    expect(await read("ten_fern")).toBeUndefined();
    expect(await read("ten_trade")).toEqual(trade);
  });

  it("revokes a classic token it replaces only with the revoke switch on", async () => {
    const classic = { provider: "github", kind: "oauth", enc: encryptToken("gho_old_classic"), connectedAt: "2026-11-01T00:00:00.000Z" };
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: classic }));
    await post({ installationId: 9, nonce: "card-1" });
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: classic }));
    jar.set("git_link_choice", chooseToken("ten_fern", "card-2", [sam]));
    const res = await post({ installationId: 9, nonce: "card-2" });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("https://api.github.com/applications/github-test-client/token");
    expect(await read("ten_fern")).toMatchObject({ kind: "app", installationId: 9, accountType: "User" });
  });
});
