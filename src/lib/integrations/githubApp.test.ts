import { afterEach, describe, it, expect, vi } from "vitest";
import { generateKeyPairSync, createVerify } from "node:crypto";
import {
  appJwt,
  authorizeUrl,
  canSeeWholeInstall,
  getInstallationAccount,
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
