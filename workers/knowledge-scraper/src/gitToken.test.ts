import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";

// fetchGitToken reads the tenant document straight from Firestore: a stub stands in for it here.
const stored = vi.hoisted(() => ({ doc: undefined as Record<string, unknown> | undefined, fail: false }));
vi.mock("./firestore", () => ({
  getDb: () => ({
    collection: () => ({
      doc: () => ({
        get: async () => {
          if (stored.fail) throw new Error("unavailable");
          return { data: () => stored.doc };
        },
      }),
    }),
  }),
}));

const { fetchGitToken, githubAppOnJob, githubAppTokenFor, isRepoSelected, mayUseCopyToken, mintGitHubAppToken, repoPathFromUrl, seenReposOf } = await import("./gitToken");

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();

describe("GitHub App tokens in the worker", () => {
  it("mints a read-only installation token", async () => {
    let body = "";
    const f = (async (_url: string, init?: RequestInit) => {
      body = String(init?.body);
      return new Response(JSON.stringify({ token: "ghs_x" }), { status: 201 });
    }) as unknown as typeof fetch;
    // PEMs are often stored with literal \n in env vars.
    const token = await mintGitHubAppToken(77, { GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: pem.replace(/\n/g, "\\n") }, f);
    expect(token).toBe("ghs_x");
    expect(JSON.parse(body)).toEqual({ permissions: { contents: "read", metadata: "read" } });
  });

  it("returns nothing (never throws a secret) when the Job isn't configured or GitHub refuses", async () => {
    expect(await mintGitHubAppToken(77, {})).toBeUndefined();
    const refuse = (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    expect(await mintGitHubAppToken(77, { GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: pem }, refuse)).toBeUndefined();
  });
});

describe("gitToken repo selection", () => {
  it("normalizes repo URLs like the app does", () => {
    expect(repoPathFromUrl("github", "https://github.com/Acme/App.git")).toBe("acme/app");
    expect(repoPathFromUrl("gitlab", "https://gitlab.com/g/s/p/-/tree/x")).toBe("g/s/p");
    expect(repoPathFromUrl("github", "https://evil.com/acme/app")).toBeNull();
  });

  it("uses the token for any repo on a legacy connection", () => {
    expect(isRepoSelected("github", undefined, "https://github.com/a/b")).toBe(true);
  });

  it("uses the token only for selected repos", () => {
    const repos = [{ fullPath: "acme/app" }];
    expect(isRepoSelected("github", repos, "https://github.com/acme/app")).toBe(true);
    expect(isRepoSelected("github", repos, "https://github.com/acme/secret")).toBe(false);
    expect(isRepoSelected("gitlab", [], "https://gitlab.com/g/p")).toBe(false);
  });
});

describe("GitHub App tokens limited to the repositories a brand may read (ADR-0030, addendum of 2026-11-30)", () => {
  // Made-up Fernhill: shop (id 701) and site (702) were on the install when it was linked; private
  // (703) was added later.
  const ENV = { GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: pem };
  const seenRepos = { repos: [{ id: 701, fullPath: "fernhill-web/shop" }, { id: 702, fullPath: "fernhill-web/site" }], takenAt: "2026-11-30T09:00:00.000Z" };
  const onGitHub: Record<string, number> = { "fernhill-web/shop": 701, "fernhill-web/site": 702, "fernhill-web/private": 703, "fernhill-web/storefront": 701 };
  let mints: Array<Record<string, unknown>> = [];
  let warn: ReturnType<typeof vi.spyOn>;
  const github = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/access_tokens")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      mints.push(body);
      // GitHub refuses a token for a repository no longer on the install.
      const ids = body.repository_ids as number[] | undefined;
      if (ids?.some((id) => !Object.values(onGitHub).includes(id))) return new Response("{}", { status: 422 });
      return new Response(JSON.stringify({ token: ids ? `ghs_repo_${ids.join("_")}` : body.permissions && !("contents" in (body.permissions as object)) ? "ghs_meta" : "ghs_all" }), { status: 201 });
    }
    const repo = u.match(/\/repos\/([^/]+)\/([^/]+)$/);
    if (repo) {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ghs_meta");
      const id = onGitHub[`${repo[1]}/${repo[2]}`];
      return id ? new Response(JSON.stringify({ id }), { status: 200 }) : new Response("{}", { status: 404 });
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;

  beforeEach(() => {
    mints = [];
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it("mints a token for the one repository asked for, by its id", async () => {
    const token = await githubAppTokenFor("ten_fern", { installationId: 77, seenRepos }, "https://github.com/Fernhill-Web/Shop.git", ENV, github);
    expect(token).toBe("ghs_repo_701");
    expect(mints).toEqual([{ permissions: { contents: "read", metadata: "read" }, repository_ids: [701] }]);
  });

  it("refuses a repository added after the list was kept: a code in the log, never a token", async () => {
    const token = await githubAppTokenFor("ten_fern", { installationId: 77, seenRepos }, "https://github.com/fernhill-web/private", ENV, github);
    expect(token).toBeUndefined();
    // Only a names-only token was minted, to look the path up; never one that reads code.
    expect(mints).toEqual([{ permissions: { metadata: "read" } }]);
    const logged = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("github_repo_held_back");
    expect(logged).not.toContain("ghs_");
  });

  it("follows a repository renamed since by its id", async () => {
    expect(await githubAppTokenFor("ten_fern", { installationId: 77, seenRepos }, "https://github.com/fernhill-web/storefront", ENV, github)).toBe("ghs_repo_701");
  });

  it("gets no token for a repository removed from the install since", async () => {
    const gone = { ...seenRepos, repos: [...seenRepos.repos, { id: 799, fullPath: "fernhill-web/archive" }] };
    expect(await githubAppTokenFor("ten_fern", { installationId: 77, seenRepos: gone }, "https://github.com/fernhill-web/archive", ENV, github)).toBeUndefined();
    expect(mints).toEqual([{ permissions: { contents: "read", metadata: "read" }, repository_ids: [799] }]);
  });

  it("works as before with no list stored: one token for the install", async () => {
    expect(await githubAppTokenFor("ten_fern", { installationId: 77 }, "https://github.com/fernhill-web/private", ENV, github)).toBe("ghs_all");
    expect(mints).toEqual([{ permissions: { contents: "read", metadata: "read" } }]);
  });

  it("reads nothing when the stored list can't be read", async () => {
    for (const bad of [null, {}, { repos: "all" }, { repos: [{ id: "701", fullPath: "fernhill-web/shop" }] }, { repos: [{ id: 701 }] }]) {
      expect(seenReposOf(bad), JSON.stringify(bad)).toBeNull();
      expect(await githubAppTokenFor("ten_fern", { installationId: 77, seenRepos: bad }, "https://github.com/fernhill-web/shop", ENV, github)).toBeUndefined();
    }
    expect(mints).toEqual([]);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("github_seen_repos_unreadable"))).toBe(true);
    // An empty list is a list: it holds everything back.
    expect(seenReposOf({ repos: [] })).toEqual([]);
    expect(await githubAppTokenFor("ten_fern", { installationId: 77, seenRepos: { repos: [] } }, "https://github.com/fernhill-web/shop", ENV, github)).toBeUndefined();
  });

  it("never mints a token scoped to nothing or to more than 500 repositories", async () => {
    expect(await mintGitHubAppToken(77, ENV, github, { repositoryIds: [] })).toBeUndefined();
    expect(await mintGitHubAppToken(77, ENV, github, { repositoryIds: Array.from({ length: 501 }, (_, k) => k + 1) })).toBeUndefined();
    expect(await mintGitHubAppToken(77, ENV, github, { repositoryIds: [0] })).toBeUndefined();
    expect(mints).toEqual([]);
    expect(await mintGitHubAppToken(77, ENV, github, { repositoryIds: [701, 702] })).toBe("ghs_repo_701_702");
  });

  describe("fetchGitToken", () => {
    const tenant = (github: Record<string, unknown>) => ({ gitConnections: { github } });
    const app = { kind: "app", installationId: 77 };
    beforeEach(() => {
      vi.stubEnv("GITHUB_APP_ID", "1");
      vi.stubEnv("GITHUB_APP_PRIVATE_KEY", pem);
      // A Job-wide fallback token that a refusal must never hand out instead.
      vi.stubEnv("GIT_TOKEN_GITHUB", "static-job-token");
      vi.stubGlobal("fetch", github);
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    it("refuses a held back repository without falling back to the Job's static token", async () => {
      stored.doc = tenant({ ...app, seenRepos });
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/private")).toBeUndefined();
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/site")).toBe("ghs_repo_702");
    });

    it("is unchanged for a connection with no list", async () => {
      stored.doc = tenant(app);
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/private")).toBe("ghs_all");
    });

    it("keeps repo selection working beside the list", async () => {
      stored.doc = tenant({ ...app, seenRepos, repos: [{ fullPath: "fernhill-web/site" }] });
      // On the list but not selected: no token.
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/shop")).toBeUndefined();
      // Selected and on the list: a token for that one.
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/site")).toBe("ghs_repo_702");
      // Selected but not on the list (added later): still none.
      stored.doc = tenant({ ...app, seenRepos, repos: [{ fullPath: "fernhill-web/private" }] });
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/private")).toBeUndefined();
    });
  });

  describe("the Job's static token", () => {
    // It opens whatever the person who set the copy up can open. With the GitHub App set up on the Job,
    // GitHub access is per brand through the app: GIT_TOKEN_GITHUB is never handed out. A Job without the app
    // keeps it, as a self-hosted copy that clones with one token does, and only for the copy's main brand: the
    // app sends USE_COPY_GIT_TOKEN with that brand's runs, and nothing with any other's.
    const throwing = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    beforeEach(() => {
      stored.fail = false;
      vi.stubEnv("GIT_TOKEN_GITHUB", "static-job-token");
      vi.stubEnv("GIT_TOKEN_GITLAB", "static-gitlab-token");
      vi.stubEnv("USE_COPY_GIT_TOKEN", "true");
    });
    afterEach(() => {
      stored.fail = false;
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    it("is never used with the app set up: not when the brand can't be read, a mint throws, or there's no connection", async () => {
      vi.stubEnv("GITHUB_APP_ID", "1");
      vi.stubEnv("GITHUB_APP_PRIVATE_KEY", pem);
      expect(githubAppOnJob()).toBe(true);
      stored.fail = true;
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/shop")).toBeUndefined();
      stored.fail = false;
      vi.stubGlobal("fetch", throwing);
      stored.doc = { gitConnections: { github: { kind: "app", installationId: 77 } } };
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/shop")).toBeUndefined();
      stored.doc = { gitConnections: {} };
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/shop")).toBeUndefined();
      // A classic connection whose token won't open doesn't fall back either.
      stored.doc = { gitConnections: { github: { kind: "oauth", enc: { ct: "x", iv: "y", tag: "z" } } } };
      expect(await fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/shop")).toBeUndefined();
      expect(warn.mock.calls.some((c) => String(c[0]).includes("github_connection_read_failed"))).toBe(true);
      expect(warn.mock.calls.some((c) => String(c[0]).includes("github_token_failed"))).toBe(true);
    });

    it("a mint that throws on the path with no list is no token, never a throw", async () => {
      expect(await githubAppTokenFor("ten_fern", { installationId: 77 }, "https://github.com/fernhill-web/shop", ENV, throwing)).toBeUndefined();
    });

    describe("on a Job without the app", () => {
      beforeEach(() => {
        vi.stubEnv("GITHUB_APP_ID", "");
        vi.stubEnv("GITHUB_APP_PRIVATE_KEY", "");
        stored.doc = { gitConnections: {} };
      });
      const github = () => fetchGitToken("ten_fern", "github", "https://github.com/fernhill-web/shop");
      const gitlab = () => fetchGitToken("ten_fern", "gitlab", "https://gitlab.com/fernhill-web/shop");

      it("is kept for the main brand's runs, as before", async () => {
        expect(githubAppOnJob()).toBe(false);
        expect(await github()).toBe("static-job-token");
        expect(await gitlab()).toBe("static-gitlab-token");
      });

      it("is never given to a run the app didn't mark: another brand, or an app older than this reader", async () => {
        for (const value of [undefined, "", "false", "1", "TRUE"]) {
          vi.stubEnv("USE_COPY_GIT_TOKEN", value);
          expect(mayUseCopyToken(), String(value)).toBe(false);
          expect(await github(), String(value)).toBeUndefined();
          expect(await gitlab(), String(value)).toBeUndefined();
          // Nor in place of a brand's own token that won't open.
          stored.doc = { gitConnections: { gitlab: { kind: "oauth", enc: { ct: "x", iv: "y", tag: "z" } } } };
          expect(await gitlab(), String(value)).toBeUndefined();
          stored.doc = { gitConnections: {} };
        }
      });

      it("is never given when the brand can't be read, whoever it is", async () => {
        stored.fail = true;
        expect(await github()).toBeUndefined();
        expect(await gitlab()).toBeUndefined();
        const logged = warn.mock.calls.map((c) => String(c[0])).join("\n");
        expect(logged).toContain("github_connection_read_failed");
        expect(logged).toContain("gitlab_connection_read_failed");
        expect(logged).not.toContain("static-");
      });
    });
  });
});
