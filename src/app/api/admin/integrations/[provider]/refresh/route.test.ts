import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getTenantById } from "@/lib/tenant/registry";
import { chooseToken, refreshCardToken } from "@/lib/integrations/githubAppLink";
import { repoSetDigest } from "@/lib/integrations/seenRepos";

// "Add repositories to this brand?" (ADR-0030, addendum of 2026-11-30): 404 unless linking is on for GitHub
// with the app set up; admins only, the card's own admin only. GET shows the brand and what it would add and
// writes nothing. POST, from the card with its nonce, writes exactly the set the card's check passed, only
// while the install still has that set and the brand still holds it, and clears the cookie whatever the
// answer. Made-up Fernhill: two brands share one install.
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
const INSTALL = 48213075;
const admin = { tenantId: "ten_fern", region: "eu", source: "idtoken", userId: "usr_nina", role: "admin" };
const otherAdmin = { ...admin, userId: "usr_omar" };
const member = { ...admin, userId: "usr_sam", role: "member" };
const APP_ENV = {
  GITHUB_APP_ID: "12345",
  GITHUB_APP_SLUG: "yougrow-test",
  GITHUB_APP_CLIENT_ID: "Iv1.test",
  GITHUB_APP_CLIENT_SECRET: "test-only-secret",
  GITHUB_APP_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
};

const gh = (id: number, name: string, priv = true) => ({ id, full_name: `fernhill-web/${name}`, html_url: `https://github.com/fernhill-web/${name}`, private: priv });
const SHOP = gh(701, "shop");
const SITE = gh(702, "site", false);
const PRIVATE = gh(703, "private");
const digestOf = (...repos: Array<{ id: number }>) => repoSetDigest({ repos: repos.map((r) => ({ id: r.id })) as never, total: repos.length });
const kept = (...repos: Array<ReturnType<typeof gh>>) => ({
  repos: repos.map((r) => ({ id: r.id, fullPath: r.full_name })),
  takenAt: "2026-11-01T00:00:00.000Z",
  takenBy: "usr_owner",
});
const conn = (seen: unknown, installationId = INSTALL) => ({
  provider: "github",
  kind: "app",
  installationId,
  accountLogin: "fernhill-web",
  connectedAt: "2026-11-01T00:00:00.000Z",
  ...(seen ? { seenRepos: seen } : {}),
});
const tenantDoc = (name: string, github: unknown) => ({
  tenantName: name,
  rootDomain: "example.com",
  status: "active",
  region: "eu",
  allowedOrigins: ["https://example.com"],
  billingTier: "mvp_free",
  ownerId: "usr_owner",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  gitConnections: { github },
});

/** The repositories on the install now. */
let onGitHub = [SHOP, SITE, PRIVATE];
const fetchMock = vi.fn(async (url: string) => {
  const u = String(url);
  if (u.endsWith("/access_tokens")) return new Response(JSON.stringify({ token: "ghs_x" }), { status: 201 });
  if (u.includes("/installation/repositories")) return new Response(JSON.stringify({ total_count: onGitHub.length, repositories: onGitHub }), { status: 200 });
  return new Response("{}", { status: 404 });
});

let db: FakeFirestore;
const read = async (id: string) => (await getTenantById(id, db))?.gitConnections?.github;
const route = (provider = "github") => ({ params: Promise.resolve({ provider }) });
const get = (provider = "github") => GET(new Request(`${ORIGIN}/api/admin/integrations/${provider}/refresh`), route(provider));
const post = (body: unknown, provider = "github", headers: Record<string, string> = {}) =>
  POST(
    new Request(`${ORIGIN}/api/admin/integrations/${provider}/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    route(provider),
  );
const clears = (res: Response) => {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith("git_refresh_card=")) ?? "";
  expect(raw).toMatch(/^git_refresh_card=;/);
  expect(raw).toContain("Path=/api/admin/integrations/github/refresh");
};
/** The card the callback made when the check passed on shop, site and private. */
const card = (over: { tenant?: string; user?: string; nonce?: string; digest?: string } = {}) =>
  refreshCardToken(over.tenant ?? "ten_fern", over.user ?? "usr_nina", over.nonce ?? "card-1", INSTALL, over.digest ?? digestOf(SHOP, SITE, PRIVATE));

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  vi.stubEnv("GIT_TOKEN_ENC_KEY", "unit-test-root-key-please-rotate");
  vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
  for (const [k, v] of Object.entries(APP_ENV)) vi.stubEnv(k, v);
  session.getAdminContext.mockResolvedValue(admin);
  db = new FakeFirestore();
  store.db = db;
  db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", conn(kept(SHOP, SITE))));
  db.seed("tenants", "ten_trade", tenantDoc("Fernhill Trade", conn(kept(SHOP))));
  onGitHub = [SHOP, SITE, PRIVATE];
  jar.set("git_refresh_card", card());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the refresh route is off", () => {
  it.each([
    ["with the switch off", () => vi.stubEnv("GITHUB_APP_LINK_ENABLED", ""), "github"],
    ["without the GitHub App set up", () => vi.stubEnv("GITHUB_APP_ID", ""), "github"],
    ["for GitLab", () => undefined, "gitlab"],
  ])("404s %s, GET and POST, before the session is read", async (_why, setUp, provider) => {
    setUp();
    expect((await get(provider)).status).toBe(404);
    expect((await post({ nonce: "card-1" }, provider)).status).toBe(404);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP, SITE));
  });
});

describe("who may use it", () => {
  it("401s when signed out, 403s a member and a cross-site POST, with nothing written", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post({ nonce: "card-1" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await get()).status).toBe(403);
    expect((await post({ nonce: "card-1" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await post({ nonce: "card-1" }, "github", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP, SITE));
  });

  it("treats another admin's card, another brand's card or a choose card as expired", async () => {
    session.getAdminContext.mockResolvedValue(otherAdmin);
    expect(await (await get()).json()).toEqual({ error: "choice_expired" });
    session.getAdminContext.mockResolvedValue(admin);
    jar.set("git_refresh_card", card({ tenant: "ten_trade" }));
    expect(await (await get()).json()).toEqual({ error: "choice_expired" });
    jar.set("git_refresh_card", chooseToken("ten_fern", "card-1", []));
    const res = await post({ nonce: "card-1" });
    expect(await res.json()).toEqual({ error: "choice_expired" });
    clears(res);
    expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP, SITE));
  });
});

describe("GET", () => {
  it("names the brand and lists what it would add, by name, writing nothing and keeping the card", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      brand: "Fernhill Plants",
      nonce: "card-1",
      accountLogin: "fernhill-web",
      added: [{ fullName: "fernhill-web/private", private: true }],
    });
    expect(res.headers.getSetCookie()).toEqual([]);
    expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP, SITE));
  });

  it("is expired when the install's set changed since the check, even at the same count", async () => {
    onGitHub = [SHOP, SITE, gh(704, "another")];
    const res = await get();
    expect(await res.json()).toEqual({ error: "choice_expired" });
    clears(res);
  });

  it("says not connected once the brand holds another install", async () => {
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", conn(kept(SHOP), 9)));
    expect(await (await get()).json()).toEqual({ error: "not_connected" });
  });
});

describe("POST", () => {
  it("writes exactly the card's set to this brand, by whom, and leaves the other brand on the install alone", async () => {
    const res = await post({ nonce: "card-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, added: 1 });
    clears(res);
    const seen = (await read("ten_fern"))?.seenRepos;
    expect(seen?.repos).toEqual([
      { id: 703, fullPath: "fernhill-web/private" },
      { id: 701, fullPath: "fernhill-web/shop" },
      { id: 702, fullPath: "fernhill-web/site" },
    ]);
    expect(seen?.takenBy).toBe("usr_nina");
    expect((await read("ten_trade"))?.seenRepos).toEqual(kept(SHOP));
  });

  it("writes nothing when one repository was swapped for another since the check, at the same count", async () => {
    onGitHub = [SHOP, SITE, gh(704, "another")];
    const res = await post({ nonce: "card-1" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "choice_expired" });
    clears(res);
    expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP, SITE));
  });

  it("refuses another card's nonce, no card, or a body that isn't one", async () => {
    expect(await (await post({ nonce: "card-0" })).json()).toEqual({ error: "choice_expired" });
    for (const body of [{}, { nonce: "card-1", tenantId: "ten_trade" }, { nonce: 1 }]) {
      jar.set("git_refresh_card", card());
      expect(await (await post(body)).json(), JSON.stringify(body)).toEqual({ error: "invalid_input" });
    }
    jar.clear();
    expect(await (await post({ nonce: "card-1" })).json()).toEqual({ error: "choice_expired" });
    expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP, SITE));
  });

  it("says not connected, writing nothing, once the brand holds another install", async () => {
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", conn(kept(SHOP), 9)));
    const res = await post({ nonce: "card-1" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not_connected" });
    expect((await read("ten_fern"))?.installationId).toBe(9);
    expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP));
  });

  it("a card sent again after use can only ever write its own set", async () => {
    const used = card();
    expect((await post({ nonce: "card-1" })).status).toBe(200);
    const after = (await read("ten_fern"))?.seenRepos;
    jar.set("git_refresh_card", used);
    onGitHub = [SHOP, SITE, PRIVATE, gh(705, "later")];
    expect(await (await post({ nonce: "card-1" })).json()).toEqual({ error: "choice_expired" });
    expect((await read("ten_fern"))?.seenRepos).toEqual(after);
  });

  it("is an exception, writing nothing, when GitHub won't list the install", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith("/access_tokens") ? new Response("{}", { status: 502 }) : usual(url)));
    try {
      const res = await post({ nonce: "card-1" });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "exception" });
      expect((await read("ten_fern"))?.seenRepos).toEqual(kept(SHOP, SITE));
    } finally {
      fetchMock.mockImplementation(usual);
      warn.mockRestore();
    }
  });
});
