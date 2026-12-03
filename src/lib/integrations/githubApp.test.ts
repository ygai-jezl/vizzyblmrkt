import { afterEach, describe, it, expect, vi } from "vitest";
import { generateKeyPairSync, createVerify } from "node:crypto";
import {
  __resetDeliveryCaches,
  appDeliveryReads,
  appJwt,
  authorizeUrl,
  canSeeWholeInstall,
  DELIVERY_TOKEN_PERMISSIONS,
  deliveryToken,
  forgetDeliveryToken,
  getInstallationAccount,
  hasDeliveryReads,
  installationDeliveryGate,
  installationPermissions,
  mintDeliveryToken,
  githubAppConfig,
  installRepoCounts,
  installUrl,
  installationSettingsUrl,
  listInstallationRepos,
  listUserInstallations,
  manageInstallationUrl,
  manageUrlFor,
  mintInstallationToken,
  storedSettingsUrl,
  userTokenFromCode,
  verifyUserInstallation,
} from "./githubApp";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const cfg = { appId: "12345", slug: "yougrow-connect", clientId: "Iv1.test", clientSecret: "test-only-secret", privateKey: pem };

type Call = { url: string; init?: RequestInit };
function fakeFetch(handler: (url: string, init?: RequestInit) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("GitHub App (read-only)", () => {
  it("is configured only with every value present and well-formed", () => {
    const env = { GITHUB_APP_ID: "12345", GITHUB_APP_SLUG: "yougrow-connect", GITHUB_APP_CLIENT_ID: "Iv1.x", GITHUB_APP_CLIENT_SECRET: "s", GITHUB_APP_PRIVATE_KEY: pem };
    expect(githubAppConfig(env)).not.toBeNull();
    expect(githubAppConfig({ ...env, GITHUB_APP_PRIVATE_KEY: "" })).toBeNull();
    expect(githubAppConfig({ ...env, GITHUB_APP_ID: "abc" })).toBeNull();
  });

  it("sends people to install the app, carrying the signed state", () => {
    expect(installUrl(cfg, "st.ate")).toBe("https://github.com/apps/yougrow-connect/installations/new?state=st.ate");
  });

  it("signs a short-lived app JWT that verifies with the app's public key", () => {
    const jwt = appJwt(cfg, 1_758_600_000);
    const [h, p, s] = jwt.split(".") as [string, string, string];
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iat: 1_758_599_940, exp: 1_758_600_540, iss: "12345" });
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("mints installation tokens down-scoped to reading contents", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 201, body: { token: "ghs_x", expires_at: "2026-09-23T01:00:00Z" } }));
    expect(await mintInstallationToken(77, cfg, f)).toEqual({ token: "ghs_x", expiresAt: "2026-09-23T01:00:00Z" });
    expect(calls[0]!.url).toBe("https://api.github.com/app/installations/77/access_tokens");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ permissions: { contents: "read", metadata: "read" } });
  });

  it("mints a token that reads names only when asked, for listing and counting a whole install", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 201, body: { token: "ghs_meta" } }));
    expect((await mintInstallationToken(77, cfg, f, { metadataOnly: true })).token).toBe("ghs_meta");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ permissions: { metadata: "read" } });
  });

  it("accepts an installation only if it's the user's and grants nothing beyond reading", async () => {
    const installs = (perms: Record<string, string>) =>
      fakeFetch((url) =>
        url.includes("login/oauth")
          ? { status: 200, body: { access_token: "ghu_user" } }
          : { status: 200, body: { installations: [{ id: 77, account: { login: "acme" }, permissions: perms, repository_selection: "selected" }] } },
      );
    const input = { code: "c", installationId: 77, redirectUri: "https://yougrow.test/cb" };

    const ok = installs({ contents: "read", metadata: "read" });
    expect(await verifyUserInstallation(input, cfg, ok.f)).toEqual({ ok: true, accountLogin: "acme", repositorySelection: "selected" });
    expect(ok.calls[1]!.url).toContain("/user/installations");

    expect(await verifyUserInstallation({ ...input, installationId: 99 }, cfg, installs({ contents: "read" }).f)).toEqual({ ok: false, reason: "installation_not_yours" });
    expect(await verifyUserInstallation(input, cfg, installs({ contents: "write" }).f)).toEqual({ ok: false, reason: "app_not_read_only" });
  });

  it("lists exactly the repositories the customer chose, with a read-only token", async () => {
    const { f, calls } = fakeFetch((url) =>
      url.endsWith("/access_tokens")
        ? { status: 201, body: { token: "ghs_x" } }
        : {
            status: 200,
            body: {
              total_count: 2,
              repositories: [
                { id: 101, full_name: "fernhill-web/shop", html_url: "https://github.com/fernhill-web/shop", default_branch: "main", private: true },
                { id: 102, full_name: "fernhill-web/docs", html_url: "https://github.com/fernhill-web/docs", default_branch: "main", private: false },
                { id: 103, full_name: "evil/x", html_url: "https://evil.example/x" },
                { full_name: "fernhill-web/no-id", html_url: "https://github.com/fernhill-web/no-id" },
              ],
            },
          },
    );
    const r = await listInstallationRepos(77, cfg, f);
    expect(r).toEqual({
      truncated: false,
      total: 2,
      repos: [
        { id: 102, fullName: "fernhill-web/docs", url: "https://github.com/fernhill-web/docs", defaultBranch: "main", private: false },
        { id: 101, fullName: "fernhill-web/shop", url: "https://github.com/fernhill-web/shop", defaultBranch: "main", private: true },
      ],
    });
    expect(calls[1]!.url).toContain("/installation/repositories");
    expect(new Headers(calls[1]!.init?.headers).get("authorization")).toBe("Bearer ghs_x");
    // As before, unless asked to list with a token that reads names only.
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ permissions: { contents: "read", metadata: "read" } });
    const meta = fakeFetch((url) => (url.endsWith("/access_tokens") ? { status: 201, body: { token: "ghs_m" } } : { status: 200, body: { total_count: 0, repositories: [] } }));
    await listInstallationRepos(77, cfg, meta.f, { metadataOnly: true });
    expect(JSON.parse(String(meta.calls[0]!.init?.body))).toEqual({ permissions: { metadata: "read" } });
  });

  it("says how many repositories the install covers past the first 500 it lists", async () => {
    let next = 1;
    const { f } = fakeFetch((url) =>
      url.endsWith("/access_tokens")
        ? { status: 201, body: { token: "ghs_x" } }
        : {
            status: 200,
            body: {
              total_count: 640,
              repositories: Array.from({ length: 100 }, () => {
                const id = next++;
                return { id, full_name: `fernhill-web/r${id}`, html_url: `https://github.com/fernhill-web/r${id}` };
              }),
            },
          },
    );
    const r = await listInstallationRepos(77, cfg, f);
    expect(r.repos).toHaveLength(500);
    expect(r).toMatchObject({ truncated: true, total: 640 });
  });

  it("links to GitHub's own page for adding or removing repositories", () => {
    expect(manageInstallationUrl(cfg)).toBe("https://github.com/apps/yougrow-connect/installations/new");
  });
});

describe("linking an install that already exists (GITHUB_APP_LINK_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sends people to GitHub's authorize page with our callback and state", () => {
    const u = new URL(authorizeUrl(cfg, "https://yougrow.test/api/admin/integrations/github/callback", "st.ate"));
    expect(u.origin + u.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: "Iv1.test",
      redirect_uri: "https://yougrow.test/api/admin/integrations/github/callback",
      state: "st.ate",
    });
  });

  it("exchanges the code for a user token it never keeps", async () => {
    const ok = fakeFetch(() => ({ status: 200, body: { access_token: "ghu_user" } }));
    expect(await userTokenFromCode({ code: "c", redirectUri: "https://yougrow.test/cb" }, cfg, ok.f)).toEqual({ ok: true, token: "ghu_user" });
    expect(new URLSearchParams(String(ok.calls[0]!.init?.body)).get("redirect_uri")).toBe("https://yougrow.test/cb");
    const refused = fakeFetch(() => ({ status: 200, body: { error: "bad_verification_code" } }));
    expect(await userTokenFromCode({ code: "c", redirectUri: "x" }, cfg, refused.f)).toEqual({ ok: false, reason: "token_exchange_failed" });
  });

  it("lists the installs the person can reach, with each account's kind, whether it only reads and whether it is suspended", async () => {
    const { f, calls } = fakeFetch(() => ({
      status: 200,
      body: {
        installations: [
          { id: 11, account: { login: "fernhill-web", type: "Organization" }, permissions: { contents: "read", metadata: "read" }, repository_selection: "all" },
          { id: 12, account: { login: "sam-example", type: "User" }, permissions: { contents: "read" }, repository_selection: "selected" },
          { id: 13, account: { login: "writer-org", type: "Organization" }, permissions: { contents: "write" }, repository_selection: "all" },
          { id: "14", account: { login: "bad-id" } },
          { id: 15, account: null },
          { id: 16, account: { login: "paused-org", type: "Organization" }, permissions: { contents: "read" }, repository_selection: "all", suspended_at: "2026-11-20T00:00:00Z" },
        ],
      },
    }));
    const r = await listUserInstallations("ghu_user", f);
    expect(new Headers(calls[0]!.init?.headers).get("authorization")).toBe("Bearer ghu_user");
    expect(r).toEqual({
      ok: true,
      installations: [
        { installationId: 11, accountLogin: "fernhill-web", accountType: "Organization", repositorySelection: "all", readOnly: true, suspended: false },
        { installationId: 12, accountLogin: "sam-example", accountType: "User", repositorySelection: "selected", readOnly: true, suspended: false },
        { installationId: 13, accountLogin: "writer-org", accountType: "Organization", repositorySelection: "all", readOnly: false, suspended: false },
        { installationId: 15, accountLogin: null, accountType: null, repositorySelection: null, readOnly: true, suspended: false },
        { installationId: 16, accountLogin: "paused-org", accountType: "Organization", repositorySelection: "all", readOnly: true, suspended: true },
      ],
    });
    expect(await listUserInstallations("ghu_user", fakeFetch(() => ({ status: 401, body: {} })).f)).toEqual({ ok: false, reason: "installations_lookup_failed" });
  });

  /** GitHub answering with `mine` repositories for the person and `all` for the install. */
  const counts = (mine: number, all: number) =>
    fakeFetch((url) =>
      url.includes("/user/installations/")
        ? { status: 200, body: { total_count: mine, repositories: [] } }
        : url.endsWith("/access_tokens")
          ? { status: 201, body: { token: "ghs_app" } }
          : { status: 200, body: { total_count: all, repositories: [] } },
    );

  it("offers an install only when the person sees every repository it covers", async () => {
    const equal = counts(9, 9);
    expect(await canSeeWholeInstall("ghu_user", 77, cfg, equal.f)).toBe(true);
    expect(equal.calls[0]!.url).toBe("https://api.github.com/user/installations/77/repositories?per_page=1");
    expect(new Headers(equal.calls[0]!.init?.headers).get("authorization")).toBe("Bearer ghu_user");
    expect(equal.calls[1]!.url).toBe("https://api.github.com/app/installations/77/access_tokens");
    expect(equal.calls[2]!.url).toBe("https://api.github.com/installation/repositories?per_page=1");
    expect(new Headers(equal.calls[2]!.init?.headers).get("authorization")).toBe("Bearer ghs_app");
    // A member who can reach 2 of the organisation's 9.
    expect(await canSeeWholeInstall("ghu_user", 77, cfg, counts(2, 9).f)).toBe(false);
    expect(await canSeeWholeInstall("ghu_user", 77, cfg, counts(0, 0).f)).toBe(true);
    // The app's token for the count reads names only: it sees the whole install.
    expect(JSON.parse(String(equal.calls[1]!.init?.body))).toEqual({ permissions: { metadata: "read" } });
  });

  it("gives both counts, so a link can keep the one the check passed", async () => {
    expect(await installRepoCounts("ghu_user", 77, cfg, counts(9, 9).f)).toEqual({ mine: 9, all: 9 });
    expect(await installRepoCounts("ghu_user", 77, cfg, counts(2, 9).f)).toEqual({ mine: 2, all: 9 });
  });

  it("throws when GitHub doesn't give a count, so callers can tell it apart from a short one", async () => {
    const down = fakeFetch(() => ({ status: 502, body: {} }));
    await expect(canSeeWholeInstall("ghu_user", 77, cfg, down.f)).rejects.toThrow("github_repo_count_failed:502");
  });

  it("links to the install's own settings page, by the kind of account it's on", () => {
    expect(installationSettingsUrl({ installationId: 48213075, accountLogin: "fernhill-web", accountType: "Organization" })).toBe(
      "https://github.com/organizations/fernhill-web/settings/installations/48213075",
    );
    expect(installationSettingsUrl({ installationId: 9, accountLogin: "sam-example", accountType: "User" })).toBe("https://github.com/settings/installations/9");
    expect(installationSettingsUrl({ installationId: 9, accountLogin: "sam-example" })).toBeNull();
    expect(installationSettingsUrl({ installationId: 9, accountLogin: "../evil", accountType: "Organization" })).toBeNull();
    expect(installationSettingsUrl({ installationId: 0, accountLogin: "x", accountType: "User" })).toBeNull();
  });

  it("asks GitHub, as the app, which account an install is on", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, body: { account: { login: "fernhill-web", type: "Organization" } } }));
    expect(await getInstallationAccount(77, cfg, f)).toEqual({ accountLogin: "fernhill-web", accountType: "Organization" });
    expect(calls[0]!.url).toBe("https://api.github.com/app/installations/77");
    expect(new Headers(calls[0]!.init?.headers).get("authorization")).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(await getInstallationAccount(77, cfg, fakeFetch(() => ({ status: 404, body: {} })).f)).toBeNull();
  });

  it("gives up on the account lookup after the time it is given", async () => {
    const hang = (async (_u: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const t0 = Date.now();
    await expect(getInstallationAccount(77, cfg, hang, 30)).rejects.toThrow();
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  describe("the manage link", () => {
    const app = (over: Record<string, unknown> = {}) => ({ kind: "app", installationId: 77, accountLogin: "fernhill-web", ...over });
    const orgPage = "https://github.com/organizations/fernhill-web/settings/installations/77";
    const picker = "https://github.com/apps/yougrow-connect/installations/new";

    it("uses the stored account type, switch on or off", () => {
      vi.stubEnv("GITHUB_APP_LINK_ENABLED", "");
      expect(manageUrlFor(app({ accountType: "Organization" }), cfg)).toBe(orgPage);
      vi.stubEnv("GITHUB_APP_LINK_ENABLED", "true");
      expect(manageUrlFor(app({ accountType: "Organization" }), cfg)).toBe(orgPage);
      expect(storedSettingsUrl(app({ accountType: "User" }))).toBe("https://github.com/settings/installations/77");
    });

    it("prefers the account GitHub just named, so a renamed organisation's link still opens", () => {
      const renamed = { accountLogin: "fernhill-studio", accountType: "Organization" as const };
      expect(manageUrlFor(app({ accountType: "Organization" }), cfg, renamed)).toBe("https://github.com/organizations/fernhill-studio/settings/installations/77");
      expect(manageUrlFor(app(), cfg, renamed)).toBe("https://github.com/organizations/fernhill-studio/settings/installations/77");
      // GitHub naming nothing useful keeps the stored page.
      expect(manageUrlFor(app({ accountType: "Organization" }), cfg, { accountLogin: null, accountType: null })).toBe(orgPage);
    });

    it("is today's page with nothing stored and nothing fresh, for a classic connection, or with no install", () => {
      expect(manageUrlFor(app(), cfg)).toBe(picker);
      expect(manageUrlFor(app(), cfg, null)).toBe(picker);
      expect(manageUrlFor({ kind: "oauth" }, cfg, { accountLogin: "fernhill-web", accountType: "Organization" })).toBe(picker);
      expect(manageUrlFor({ kind: "app" }, cfg)).toBe(picker);
      expect(storedSettingsUrl({ kind: "oauth", installationId: 77, accountType: "User" })).toBeNull();
    });
  });
});

describe("Work's delivery line (read only, never code)", () => {
  afterEach(() => __resetDeliveryCaches());

  const ALL = { contents: "read", metadata: "read", pull_requests: "read", checks: "read", statuses: "read" };
  const OLD = { contents: "read", metadata: "read" };
  const HOUR = "2026-12-03T12:00:00Z";
  const T = Date.parse("2026-12-03T11:00:00Z");

  /** GitHub as the app: GET /app, GET the install, and the mint. */
  const github = (o: { app?: Record<string, string>; install?: Record<string, string>; installStatus?: number; mintStatus?: number; suspended?: boolean } = {}) =>
    fakeFetch((url) => {
      if (url === "https://api.github.com/app") return { status: 200, body: { slug: "yougrow-connect", permissions: o.app ?? ALL } };
      if (url.endsWith("/access_tokens")) {
        return o.mintStatus ? { status: o.mintStatus, body: { message: "There is at least one repository that does not exist or is not accessible to the parent installation." } } : { status: 201, body: { token: "ghs_delivery", expires_at: HOUR } };
      }
      if (url.startsWith("https://api.github.com/app/installations/")) {
        if (o.installStatus) return { status: o.installStatus, body: {} };
        return { status: 200, body: { account: { login: "acme", type: "Organization" }, permissions: o.install ?? ALL, ...(o.suspended ? { suspended_at: "2026-12-01T00:00:00Z" } : {}) } };
      }
      return { status: 500, body: {} };
    });

  it("mints a token for one repository that reads pull requests, checks, commit statuses and metadata, and never contents", async () => {
    const { f, calls } = github();
    expect(await mintDeliveryToken(77, 101, cfg, f, { now: () => T })).toEqual({ token: "ghs_delivery", expiresAt: HOUR });
    expect(calls[0]!.url).toBe("https://api.github.com/app/installations/77/access_tokens");
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body).toEqual({ repository_ids: [101], permissions: { metadata: "read", pull_requests: "read", checks: "read", statuses: "read" } });
    expect(body.permissions).not.toHaveProperty("contents");
    expect(Object.values(DELIVERY_TOKEN_PERMISSIONS).every((v) => v === "read")).toBe(true);
  });

  it("keeps the token until 10 minutes before it expires, per repository, and drops it on a 401", async () => {
    const { f, calls } = github();
    await mintDeliveryToken(77, 101, cfg, f, { now: () => T });
    await mintDeliveryToken(77, 101, cfg, f, { now: () => T + 49 * 60_000 });
    expect(calls).toHaveLength(1);
    await mintDeliveryToken(77, 102, cfg, f, { now: () => T });
    expect(calls).toHaveLength(2);
    await mintDeliveryToken(77, 101, cfg, f, { now: () => T + 50 * 60_000 });
    expect(calls).toHaveLength(3);
    forgetDeliveryToken(77, 101);
    await mintDeliveryToken(77, 101, cfg, f, { now: () => T });
    expect(calls).toHaveLength(4);
  });

  it("leaves the knowledge token as it was: contents and metadata, or metadata alone", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 201, body: { token: "ghs_x" } }));
    await mintInstallationToken(77, cfg, f);
    await mintInstallationToken(77, cfg, f, { metadataOnly: true });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ permissions: { contents: "read", metadata: "read" } });
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ permissions: { metadata: "read" } });
  });

  it("asks GitHub, as the app, whether the App itself has the three reads, and keeps the answer 10 minutes", async () => {
    const yes = github();
    expect(await appDeliveryReads(cfg, yes.f, { now: () => T })).toBe(true);
    expect(yes.calls[0]!.url).toBe("https://api.github.com/app");
    expect(new Headers(yes.calls[0]!.init?.headers).get("authorization")).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    __resetDeliveryCaches();
    const no = github({ app: OLD });
    expect(await appDeliveryReads(cfg, no.f, { now: () => T })).toBe(false);
    expect(await appDeliveryReads(cfg, no.f, { now: () => T + 9 * 60_000 })).toBe(false);
    expect(no.calls).toHaveLength(1);
    await appDeliveryReads(cfg, no.f, { now: () => T + 11 * 60_000 });
    expect(no.calls).toHaveLength(2);
    __resetDeliveryCaches();
    await expect(appDeliveryReads(cfg, fakeFetch(() => ({ status: 502, body: {} })).f)).rejects.toThrow("github_app_read_failed:502");
  });

  it("reads an install's permissions with the same call as its account", async () => {
    const { f, calls } = github({ install: OLD });
    expect(await installationPermissions(77, cfg, f)).toEqual({
      ok: true,
      account: { accountLogin: "acme", accountType: "Organization" },
      permissions: OLD,
      suspended: false,
    });
    expect(await getInstallationAccount(77, cfg, f)).toEqual({ accountLogin: "acme", accountType: "Organization" });
    expect(calls.map((c) => c.url)).toEqual(["https://api.github.com/app/installations/77", "https://api.github.com/app/installations/77"]);
    expect(await installationPermissions(77, cfg, github({ installStatus: 404 }).f)).toEqual({ ok: false, status: 404 });
  });

  it("needs every one of the three reads", () => {
    expect(hasDeliveryReads(ALL)).toBe(true);
    expect(hasDeliveryReads(OLD)).toBe(false);
    expect(hasDeliveryReads({ ...ALL, statuses: "none" } as Record<string, string>)).toBe(false);
    expect(hasDeliveryReads(null)).toBe(false);
  });

  it("tells the three cases apart: the App, the install, then the repository", async () => {
    // The App doesn't ask for the reads: no install call and no mint.
    const app = github({ app: OLD });
    expect(await installationDeliveryGate(77, cfg, app.f)).toEqual({ ok: false, why: "app_missing", code: "github_app_missing_reads", account: null });
    expect(app.calls.map((c) => c.url)).toEqual(["https://api.github.com/app"]);
    __resetDeliveryCaches();

    // The install hasn't accepted them: no mint.
    const install = github({ install: OLD });
    expect(await installationDeliveryGate(77, cfg, install.f)).toEqual({ ok: false, why: "permission", code: "github_installation_missing_reads", account: "acme" });
    expect(install.calls.some((c) => c.url.endsWith("/access_tokens"))).toBe(false);
    __resetDeliveryCaches();

    // Both pass, and the mint answers 422: the repository is off the install.
    const off = github({ mintStatus: 422 });
    expect(await installationDeliveryGate(77, cfg, off.f)).toEqual({ ok: true, account: "acme" });
    expect(await deliveryToken(77, 101, cfg, off.f)).toEqual({ ok: false, why: "not_installed", code: "github_delivery_token_failed:422" });
    __resetDeliveryCaches();

    expect(await deliveryToken(77, 101, cfg, github().f, { now: () => T })).toEqual({ ok: true, token: "ghs_delivery" });
    expect(await deliveryToken(77, 101, cfg, github({ mintStatus: 500 }).f, { now: () => T + 3_600_000 })).toEqual({ ok: false, why: "error", code: "github_delivery_token_failed:500" });
  });

  it("reads an install that is gone as not installed, and a suspended one or an outage as an error", async () => {
    expect(await installationDeliveryGate(77, cfg, github({ installStatus: 404 }).f)).toMatchObject({ ok: false, why: "not_installed" });
    expect(await installationDeliveryGate(77, cfg, github({ installStatus: 502 }).f)).toEqual({ ok: false, why: "error", code: "github_installation_failed:502", account: null });
    expect(await installationDeliveryGate(77, cfg, github({ suspended: true }).f)).toEqual({ ok: false, why: "error", code: "github_installation_suspended", account: "acme" });
    __resetDeliveryCaches();
    expect(await installationDeliveryGate(77, cfg, fakeFetch(() => ({ status: 503, body: {} })).f)).toEqual({ ok: false, why: "error", code: "github_app_read_failed:503", account: null });
  });

  it("starts no call past the deadline, and gives codes only, never a URL or a repository", async () => {
    const { f, calls } = github();
    expect(await installationDeliveryGate(77, cfg, f, { deadline: T - 1, now: () => T })).toEqual({ ok: false, why: "error", code: "github_delivery_deadline", account: null });
    expect(await deliveryToken(77, 101, cfg, f, { deadline: T, now: () => T })).toEqual({ ok: false, why: "error", code: "github_delivery_deadline" });
    expect(calls).toHaveLength(0);
    const err = await mintDeliveryToken(77, 101, cfg, github({ mintStatus: 403 }).f).catch((e: Error) => e);
    expect((err as Error).message).toBe("github_delivery_token_failed:403");
    expect((err as Error).message).not.toMatch(/https?:|\/|acme/);
    await expect(mintDeliveryToken(77, 0, cfg, f)).rejects.toThrow("github_delivery_token_refused");
  });

  it("gives up at the caller's deadline, and says so apart from GitHub not answering", async () => {
    const hang = (async (_u: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const t0 = Date.now();
    expect(await deliveryToken(77, 101, cfg, hang, { deadline: Date.now() + 30 })).toEqual({ ok: false, why: "error", code: "github_delivery_deadline" });
    expect(Date.now() - t0).toBeLessThan(2_000);
    // GitHub's own 10 seconds ran out with the deadline still far off.
    const slow = (async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    expect(await deliveryToken(77, 101, cfg, slow, { deadline: Date.now() + 60_000 })).toEqual({ ok: false, why: "error", code: "github_delivery_timeout" });
    __resetDeliveryCaches();
    expect(await installationDeliveryGate(77, cfg, slow, { deadline: Date.now() + 60_000 })).toMatchObject({ ok: false, why: "error", code: "github_delivery_timeout" });
  });
});
