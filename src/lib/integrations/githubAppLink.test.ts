import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getTenantById } from "@/lib/tenant/registry";
import { encryptToken, signState, verifyState } from "./crypto";
import {
  LINK_MAX_AGE_MS,
  MAX_CHOICES,
  MAX_INSTALLS,
  checkWholeInstall,
  chooseToken,
  connectState,
  freshInstallAccount,
  isConnectStep,
  linkableInstalls,
  readChooseToken,
  refreshSeenRepos,
  saveAppConnection,
  verifyLinkableInstall,
  type InstallChoice,
} from "./githubAppLink";

// Linking the read-only GitHub App: every hop's state carries a nonce, and the list of installs a
// person may link is a signed token for one brand, one card and ten minutes, never OAuth state.
// Saving writes the install (never a token) to this brand only. Made-up Fernhill Plants.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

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

beforeEach(() => {
  vi.stubEnv("GIT_TOKEN_ENC_KEY", "unit-test-root-key-please-rotate");
  vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "");
  vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "github-test-client");
  vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "github-test-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("connectState", () => {
  it("carries the brand, the nonce, the step and an install GitHub named", () => {
    expect(verifyState(connectState("ten_fern", "link", "nonce-1", 48213075))).toMatchObject({ t: "ten_fern", p: "github", n: "nonce-1", m: "link", i: 48213075 });
    const install = verifyState(connectState("ten_fern", "install", "nonce-2"))!;
    expect(install).toMatchObject({ t: "ten_fern", p: "github", n: "nonce-2", m: "install" });
    expect(install).not.toHaveProperty("i");
    expect(verifyState(connectState("ten_fern", "link", "n", 0))).not.toHaveProperty("i");
  });

  it("only link, install or no step may finish a connection", () => {
    expect([undefined, "link", "install"].every(isConnectStep)).toBe(true);
    expect(["choose", "", "LINK", 1].some(isConnectStep)).toBe(false);
  });
});

describe("the choose token", () => {
  it("reads back the installs for this brand, with its nonce", () => {
    const token = chooseToken("ten_fern", "card-1", [fernhillWeb, sam]);
    expect(readChooseToken(token, "ten_fern")).toEqual({ nonce: "card-1", choices: [fernhillWeb, sam], partial: 0 });
    expect(readChooseToken(token, "ten_fern", { nonce: "card-1" })?.choices).toHaveLength(2);
  });

  it("carries how many installs were left out as partial, so the card can say why", () => {
    expect(readChooseToken(chooseToken("ten_fern", "card-1", [sam], 2), "ten_fern")?.partial).toBe(2);
    expect(readChooseToken(chooseToken("ten_fern", "card-1", [sam], -1), "ten_fern")?.partial).toBe(0);
    // Up to every install GitHub lists, not just a card's worth.
    expect(readChooseToken(chooseToken("ten_fern", "card-1", [sam], 35), "ten_fern")?.partial).toBe(35);
    expect(readChooseToken(chooseToken("ten_fern", "card-1", [sam], 999), "ten_fern")?.partial).toBe(MAX_INSTALLS);
    const odd = signState({ t: "ten_fern", p: "github", n: "card-1", ts: Date.now(), m: "choose", c: [{ i: 9 }], x: "3" });
    expect(readChooseToken(odd, "ten_fern")?.partial).toBe(0);
  });

  it("carries a digest of the repositories each install covered when the check passed", () => {
    const counted = { ...fernhillWeb, repoDigest: "AbCdEfGhIjKlMnOpQrSt_-" };
    expect(readChooseToken(chooseToken("ten_fern", "card-1", [counted, sam]), "ten_fern")?.choices).toEqual([counted, sam]);
    const odd = signState({ t: "ten_fern", p: "github", n: "card-1", ts: Date.now(), m: "choose", c: [{ i: 9, d: 12 }, { i: 10, d: "short" }] });
    expect(readChooseToken(odd, "ten_fern")?.choices.map((c) => c.repoDigest)).toEqual([undefined, undefined]);
  });

  it("is refused when tampered with", () => {
    const token = chooseToken("ten_fern", "card-1", [sam]);
    const [body, sig] = token.split(".") as [string, string];
    const forged = JSON.parse(Buffer.from(body, "base64url").toString());
    forged.c[0].i = 123;
    expect(readChooseToken(`${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`, "ten_fern")).toBeNull();
    expect(readChooseToken(`${token}x`, "ten_fern")).toBeNull();
    expect(readChooseToken("", "ten_fern")).toBeNull();
  });

  it("is refused after ten minutes", () => {
    const token = chooseToken("ten_fern", "card-1", [sam]);
    expect(readChooseToken(token, "ten_fern", { now: Date.now() + LINK_MAX_AGE_MS - 1000 })).not.toBeNull();
    expect(readChooseToken(token, "ten_fern", { now: Date.now() + LINK_MAX_AGE_MS + 1000 })).toBeNull();
  });

  it("is refused for another brand, or another card's nonce", () => {
    const token = chooseToken("ten_fern", "card-1", [sam]);
    expect(readChooseToken(token, "ten_trade")).toBeNull();
    expect(readChooseToken(token, "ten_fern", { nonce: "card-2" })).toBeNull();
    expect(readChooseToken(token, "ten_fern", { nonce: "" })).toBeNull();
  });

  it("is never OAuth state, and OAuth state is never a choice", () => {
    const choose = verifyState(chooseToken("ten_fern", "card-1", [sam]))!;
    expect(choose.m).toBe("choose");
    expect(isConnectStep(choose.m)).toBe(false);
    expect(readChooseToken(connectState("ten_fern", "link", "card-1"), "ten_fern")).toBeNull();
    expect(readChooseToken(signState({ t: "ten_fern", p: "github", n: "card-1", ts: Date.now() }), "ten_fern")).toBeNull();
  });

  it("drops entries that aren't installs, and keeps at most a cookie's worth", () => {
    const raw = signState({ t: "ten_fern", p: "github", n: "card-1", ts: Date.now(), m: "choose", c: [null, { i: "9" }, { i: -1 }, { i: 9, l: 7, y: "Enterprise" }] });
    expect(readChooseToken(raw, "ten_fern")?.choices).toEqual([{ installationId: 9, accountLogin: null, accountType: null, repositorySelection: null }]);
    const many = Array.from({ length: 40 }, (_, k) => ({ ...fernhillWeb, installationId: 1_000_000_000 + k, accountLogin: `fernhill-web-${k}` }));
    const token = chooseToken("ten_fern", "card-1", many);
    expect(readChooseToken(token, "ten_fern")?.choices).toHaveLength(MAX_CHOICES);
    // Fits a cookie with room to spare.
    expect(token.length).toBeLessThan(3500);
  });
});

describe("saveAppConnection", () => {
  let db: FakeFirestore;
  const read = async (id: string) => (await getTenantById(id, db))?.gitConnections?.github;
  const revokeCalls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.filter(([u]) => String(u).startsWith("https://api.github.com/applications/"));

  beforeEach(() => {
    db = new FakeFirestore();
    store.db = db;
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants"));
    db.seed("tenants", "ten_trade", tenantDoc("Fernhill Trade", { github: { provider: "github", kind: "app", installationId: 48213075, accountLogin: "fernhill-web", connectedAt: "2026-11-01T00:00:00.000Z" } }));
  });

  it("stores the install and its account type on this brand only, never a token", async () => {
    await saveAppConnection("ten_fern", "usr_nina", fernhillWeb);
    const conn = await read("ten_fern");
    expect(conn).toMatchObject({ provider: "github", kind: "app", installationId: 48213075, accountLogin: "fernhill-web", accountType: "Organization", scope: "contents:read", connectedBy: "usr_nina" });
    expect(conn).not.toHaveProperty("enc");
    // The other brand on the same install is untouched.
    expect(await read("ten_trade")).toEqual({ provider: "github", kind: "app", installationId: 48213075, accountLogin: "fernhill-web", connectedAt: "2026-11-01T00:00:00.000Z" });
  });

  it("stores the repositories the brand may read when a link gives them, and none otherwise", async () => {
    const seen = { repos: [{ id: 701, fullPath: "fernhill-web/shop" }], takenAt: "2026-11-30T09:00:00.000Z", takenBy: "usr_nina" };
    await saveAppConnection("ten_fern", "usr_nina", fernhillWeb, seen);
    expect((await read("ten_fern"))?.seenRepos).toEqual(seen);
    await saveAppConnection("ten_fern", "usr_nina", fernhillWeb);
    expect(await read("ten_fern")).not.toHaveProperty("seenRepos");
    // The other brand on the same install keeps its own connection.
    expect(await read("ten_trade")).not.toHaveProperty("seenRepos");
  });

  it("writes no account type when it isn't known", async () => {
    await saveAppConnection("ten_fern", "usr_nina", { installationId: 9, accountLogin: null, accountType: null });
    const conn = await read("ten_fern");
    expect(conn).not.toHaveProperty("accountType");
    expect(conn?.accountLogin).toBeUndefined();
  });

  it("keeps a stored account type through the tenant read, and drops one it doesn't know", async () => {
    await saveAppConnection("ten_fern", "usr_nina", sam);
    expect((await read("ten_fern"))?.accountType).toBe("User");
    db.seed("tenants", "ten_odd", tenantDoc("Odd", { github: { provider: "github", kind: "app", installationId: 5, accountType: "Enterprise", connectedAt: "2026-11-01T00:00:00.000Z" } }));
    const odd = await read("ten_odd");
    expect(odd?.installationId).toBe(5);
    expect(odd?.accountType).toBeUndefined();
  });

  it("revokes an older classic token it replaces, after the save, only with the revoke switch on", async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", f);
    const classic = { provider: "github", kind: "oauth", enc: encryptToken("gho_old_classic"), connectedAt: "2026-11-01T00:00:00.000Z" };
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: classic }));
    await saveAppConnection("ten_fern", "usr_nina", fernhillWeb);
    expect(revokeCalls(f)).toHaveLength(0);

    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: classic }));
    await saveAppConnection("ten_fern", "usr_nina", fernhillWeb);
    expect(revokeCalls(f)).toHaveLength(1);
    expect(revokeCalls(f)[0]![0]).toBe("https://api.github.com/applications/github-test-client/token");
    expect((await read("ten_fern"))?.kind).toBe("app");
  });

  it("never revokes or uninstalls when it replaces another install", async () => {
    vi.stubEnv("CONNECTOR_REVOKE_ENABLED", "true");
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", f);
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: { provider: "github", kind: "app", installationId: 9, connectedAt: "2026-11-01T00:00:00.000Z" } }));
    await saveAppConnection("ten_fern", "usr_nina", fernhillWeb);
    expect(f).not.toHaveBeenCalled();
    expect((await read("ten_fern"))?.installationId).toBe(48213075);
  });
});

describe("which installs a person may link", () => {
  // A real key, made for this file, so the check can sign as the app.
  const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const app = { appId: "12345", slug: "yougrow-test", clientId: "Iv1.test", clientSecret: "test-only-secret", privateKey: KEY };
  const input = { code: "c", redirectUri: "https://yougrow.test/api/admin/integrations/github/callback" };
  type Install = { id: number; account: { login: string; type: string }; permissions: Record<string, string>; repository_selection: string; suspended_at?: string | null };
  const install = (id: number, over: Partial<Install> = {}): Install => ({
    id,
    account: { login: `fernhill-${id}`, type: "Organization" },
    permissions: { contents: "read", metadata: "read" },
    repository_selection: "selected",
    ...over,
  });

  /**
   * GitHub for one person: their installs, how many repositories they see in each (unset: all 9),
   * and any call that fails, by install id: "mint" for the app's token, "mine" for the person's count.
   */
  function github(installs: Install[], mine: Record<number, number> = {}, fail: Record<number, "mint" | "mine"> = {}) {
    const calls: string[] = [];
    const f = (async (url: string) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("login/oauth/access_token")) return new Response(JSON.stringify({ access_token: "ghu_user" }), { status: 200 });
      const userRepos = u.match(/\/user\/installations\/(\d+)\/repositories/);
      if (userRepos) {
        const id = Number(userRepos[1]);
        if (fail[id] === "mine") return new Response("{}", { status: 503 });
        return new Response(JSON.stringify({ total_count: mine[id] ?? 9 }), { status: 200 });
      }
      if (u.endsWith("/user/installations?per_page=100")) return new Response(JSON.stringify({ installations: installs }), { status: 200 });
      const mint = u.match(/\/app\/installations\/(\d+)\/access_tokens$/);
      if (mint) {
        // A suspended install, or a GitHub outage, refuses the app's token.
        if (fail[Number(mint[1])] === "mint") return new Response(JSON.stringify({ message: "This installation has been suspended" }), { status: 502 });
        return new Response(JSON.stringify({ token: "ghs_app" }), { status: 201 });
      }
      if (u.includes("/installation/repositories")) return new Response(JSON.stringify({ total_count: 9 }), { status: 200 });
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    return { f, calls };
  }

  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it("tells a short count apart from a GitHub that didn't answer", async () => {
    expect(await checkWholeInstall("ghu_user", 1, app, github([], {}).f)).toBe("whole");
    expect(await checkWholeInstall("ghu_user", 1, app, github([], { 1: 2 }).f)).toBe("partial");
    expect(await checkWholeInstall("ghu_user", 1, app, github([], {}, { 1: "mint" }).f)).toBe("unknown");
    expect(await checkWholeInstall("ghu_user", 1, app, github([], {}, { 1: "mine" }).f)).toBe("unknown");
    // Whoever runs the copy sees what failed, and never a token.
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
      "[github-link] whole-install check failed for installation 1: github_app_token_failed:502",
      "[github-link] whole-install check failed for installation 1: github_repo_count_failed:503",
    ]);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/ghu_|ghs_/);
  });

  it("a wrong private key is unknown, not partial", async () => {
    const bad = { ...app, privateKey: "not-a-key" };
    expect(await checkWholeInstall("ghu_user", 1, bad, github([]).f)).toBe("unknown");
  });

  it("a suspended install is never offered or counted", async () => {
    const gh = github([install(1, { suspended_at: "2026-11-20T00:00:00Z" }), install(2)]);
    expect(await linkableInstalls(input, app, null, gh.f)).toMatchObject({ ok: true, whole: [{ installationId: 2 }], partial: 0 });
    expect(gh.calls.some((u) => u.includes("/installations/1/"))).toBe(false);
  });

  it("an install whose check failed is neither listed nor counted as partial", async () => {
    const gh = github([install(1), install(2), install(3)], { 2: 2 }, { 3: "mint" });
    expect(await linkableInstalls(input, app, null, gh.f)).toEqual({
      ok: true,
      whole: [expect.objectContaining({ installationId: 1 })],
      partial: 1,
    });
  });

  it("is an exception, not installation_partial, when no install can be linked and a check failed", async () => {
    // A suspended install GitHub didn't mark, so the token mint fails: the only install.
    expect(await linkableInstalls(input, app, null, github([install(1)], {}, { 1: "mint" }).f)).toEqual({ ok: false, reason: "exception" });
    // An outage on the person's count, beside an install they see only part of.
    expect(await linkableInstalls(input, app, null, github([install(1), install(2)], { 1: 2 }, { 2: "mine" }).f)).toEqual({ ok: false, reason: "exception" });
    // Every install partial, with no failure, is still a real answer.
    expect(await linkableInstalls(input, app, null, github([install(1), install(2)], { 1: 2, 2: 2 }).f)).toEqual({ ok: true, whole: [], partial: 2 });
  });

  it("checks every install, not just the first card's worth, and counts every partial one", async () => {
    // A consultant: 24 organisations where they see part, then their own account, which they see whole.
    const many = Array.from({ length: 24 }, (_, k) => install(100 + k));
    const own = install(900, { account: { login: "sam-example", type: "User" } });
    const mine = Object.fromEntries(many.map((i) => [i.id, 2]));
    const r = await linkableInstalls(input, app, null, github([...many, own], mine).f);
    expect(r).toEqual({ ok: true, whole: [expect.objectContaining({ installationId: 900, accountType: "User" })], partial: 24 });
  });

  it("stops checking once the card is full", async () => {
    const many = Array.from({ length: 40 }, (_, k) => install(100 + k));
    const gh = github(many);
    const r = await linkableInstalls(input, app, null, gh.f);
    expect(r.ok && r.whole).toHaveLength(MAX_CHOICES);
    // Each install checked asks GitHub for the person's count once.
    const checked = new Set(gh.calls.filter((u) => /\/user\/installations\/\d+\/repositories\?per_page=1$/.test(u)));
    expect(checked.size).toBeLessThan(40);
  });

  it("lists the install GitHub named first", async () => {
    const r = await linkableInstalls(input, app, 3, github([install(1), install(2), install(3)]).f);
    expect(r.ok && r.whole.map((c) => c.installationId)).toEqual([3, 1, 2]);
  });

  it("an install returned with our state is partial when the person can't reach one of its repositories, even at the same count", async () => {
    // Nine on the install and nine the person reaches, but not the same nine.
    const onInstall = Array.from({ length: 9 }, (_, k) => k + 1);
    const theirs = [...onInstall.slice(0, 8), 99];
    const f = (async (url: string) => {
      const u = String(url);
      if (u.includes("login/oauth/access_token")) return new Response(JSON.stringify({ access_token: "ghu_user" }), { status: 200 });
      if (u.endsWith("/user/installations?per_page=100")) return new Response(JSON.stringify({ installations: [install(77)] }), { status: 200 });
      if (/\/user\/installations\/77\/repositories\?per_page=1$/.test(u)) return new Response(JSON.stringify({ total_count: 9 }), { status: 200 });
      if (u.includes("/user/installations/77/repositories")) return new Response(JSON.stringify({ total_count: 9, repositories: theirs.map((id) => ({ id })) }), { status: 200 });
      if (u.endsWith("/access_tokens")) return new Response(JSON.stringify({ token: "ghs_app" }), { status: 201 });
      if (u.includes("/installation/repositories?per_page=1")) {
        const all = onInstall.map((id) => ({ id, full_name: `fernhill-77/r${id}`, html_url: `https://github.com/fernhill-77/r${id}` }));
        return new Response(JSON.stringify({ total_count: 9, repositories: u.endsWith("per_page=1") ? [] : all }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    expect(await verifyLinkableInstall({ ...input, installationId: 77 }, app, f)).toEqual({ ok: false, reason: "installation_partial" });
  });

  it("an install returned with our state: partial is installation_partial, a failed check is exception", async () => {
    const one = { ...input, installationId: 1 };
    expect(await verifyLinkableInstall(one, app, github([install(1)]).f)).toMatchObject({ ok: true, install: { installationId: 1 } });
    expect(await verifyLinkableInstall(one, app, github([install(1)], { 1: 2 }).f)).toEqual({ ok: false, reason: "installation_partial" });
    expect(await verifyLinkableInstall(one, app, github([install(1)], {}, { 1: "mint" }).f)).toEqual({ ok: false, reason: "exception" });
    expect(await verifyLinkableInstall(one, app, github([install(1)], {}, { 1: "mine" }).f)).toEqual({ ok: false, reason: "exception" });
  });
});

describe("keeping the install's account on the connection", () => {
  const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const app = { appId: "12345", slug: "yougrow-test", clientId: "Iv1.test", clientSecret: "test-only-secret", privateKey: KEY };
  const conn = { provider: "github", kind: "app", installationId: 48213075, accountLogin: "fernhill-web", accountType: "Organization" as const, connectedAt: "2026-11-01T00:00:00.000Z" };
  const answering = (account: Record<string, unknown> | null, status = 200) => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(String(url));
      return new Response(JSON.stringify(account ? { account } : {}), { status });
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  let db: FakeFirestore;
  const read = async () => (await getTenantById("ten_fern", db))?.gitConnections?.github;

  beforeEach(() => {
    db = new FakeFirestore();
    store.db = db;
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: conn }));
  });

  it("saves an organisation's new name, so the stored manage link follows a rename", async () => {
    const gh = answering({ login: "fernhill-studio", type: "Organization" });
    expect(await freshInstallAccount("ten_fern", conn, app, { fetchImpl: gh.f })).toEqual({ accountLogin: "fernhill-studio", accountType: "Organization" });
    expect(gh.calls).toEqual(["https://api.github.com/app/installations/48213075"]);
    expect(await read()).toMatchObject({ installationId: 48213075, accountLogin: "fernhill-studio", accountType: "Organization" });
  });

  it("stores the kind of account for a connection saved before it was kept", async () => {
    const { accountType: _older, ...untyped } = conn;
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: untyped }));
    await freshInstallAccount("ten_fern", untyped, app, { fetchImpl: answering({ login: "fernhill-web", type: "Organization" }).f });
    expect((await read())?.accountType).toBe("Organization");
  });

  it("writes nothing when nothing changed", async () => {
    await freshInstallAccount("ten_fern", conn, app, { fetchImpl: answering({ login: "fernhill-web", type: "Organization" }).f });
    expect(db.raw("tenants", "ten_fern")?.updatedAt).toBe("2026-11-01T00:00:00.000Z");
  });

  it("is null and writes nothing when GitHub doesn't answer, and never throws", async () => {
    expect(await freshInstallAccount("ten_fern", conn, app, { fetchImpl: answering(null, 404).f })).toBeNull();
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await freshInstallAccount("ten_fern", conn, app, { fetchImpl: down })).toBeNull();
    expect(await freshInstallAccount("ten_fern", {}, app, { fetchImpl: down })).toBeNull();
    expect(await read()).toEqual(conn);
  });

  it("never writes onto an install the brand no longer holds", async () => {
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: { ...conn, installationId: 9, accountLogin: "sam-example", accountType: "User" } }));
    await freshInstallAccount("ten_fern", conn, app, { fetchImpl: answering({ login: "fernhill-studio", type: "Organization" }).f });
    expect(await read()).toMatchObject({ installationId: 9, accountLogin: "sam-example", accountType: "User" });
  });
});

describe("refreshSeenRepos", () => {
  // After a change on GitHub, an admin who sees the whole install replaces their brand's list; nobody
  // else's (ADR-0030, addendum of 2026-11-30). Two made-up Fernhill brands share one install.
  const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const app = { appId: "12345", slug: "yougrow-test", clientId: "Iv1.test", clientSecret: "test-only-secret", privateKey: KEY };
  const input = { code: "c", redirectUri: "https://yougrow.test/api/admin/integrations/github/callback", installationId: 48213075 };
  const gh = (id: number) => ({ id, full_name: `fernhill-web/r${id}`, html_url: `https://github.com/fernhill-web/r${id}` });
  const old = { repos: [{ id: 1, fullPath: "fernhill-web/r1" }], takenAt: "2026-11-01T00:00:00.000Z", takenBy: "usr_owner" };
  const conn = { provider: "github", kind: "app", installationId: 48213075, accountLogin: "fernhill-web", connectedAt: "2026-11-01T00:00:00.000Z", seenRepos: old };
  let db: FakeFirestore;
  const read = async (id: string) => (await getTenantById(id, db))?.gitConnections?.github;
  /** GitHub with the install's repositories now, and how many the person sees. */
  const github = (repos: ReturnType<typeof gh>[], mine = repos.length) =>
    (async (url: string) => {
      const u = String(url);
      if (u.includes("login/oauth/access_token")) return new Response(JSON.stringify({ access_token: "ghu_user" }), { status: 200 });
      if (/\/user\/installations\/\d+\/repositories\?per_page=1$/.test(u)) return new Response(JSON.stringify({ total_count: mine }), { status: 200 });
      if (/\/user\/installations\/\d+\/repositories/.test(u)) return new Response(JSON.stringify({ total_count: mine, repositories: repos.slice(0, mine) }), { status: 200 });
      if (u.endsWith("/user/installations?per_page=100")) {
        return new Response(JSON.stringify({ installations: [{ id: 48213075, account: { login: "fernhill-web", type: "Organization" }, permissions: { contents: "read", metadata: "read" } }] }), { status: 200 });
      }
      if (u.endsWith("/access_tokens")) return new Response(JSON.stringify({ token: "ghs_app" }), { status: 201 });
      if (u.includes("/installation/repositories")) return new Response(JSON.stringify({ total_count: repos.length, repositories: repos }), { status: 200 });
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

  beforeEach(() => {
    db = new FakeFirestore();
    store.db = db;
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: conn }));
    db.seed("tenants", "ten_trade", tenantDoc("Fernhill Trade", { github: conn }));
  });

  it("replaces this brand's list with what the install has now, and leaves the other brand's alone", async () => {
    expect(await refreshSeenRepos("ten_fern", "usr_nina", input, app, github([gh(1), gh(2)]))).toBe("refreshed");
    expect((await read("ten_fern"))?.seenRepos?.repos).toEqual([
      { id: 1, fullPath: "fernhill-web/r1" },
      { id: 2, fullPath: "fernhill-web/r2" },
    ]);
    expect((await read("ten_fern"))?.seenRepos?.takenBy).toBe("usr_nina");
    expect((await read("ten_trade"))?.seenRepos).toEqual(old);
  });

  it("lets a repository removed on GitHub drop out of the list", async () => {
    expect(await refreshSeenRepos("ten_fern", "usr_nina", input, app, github([gh(2)]))).toBe("refreshed");
    expect((await read("ten_fern"))?.seenRepos?.repos).toEqual([{ id: 2, fullPath: "fernhill-web/r2" }]);
  });

  it("keeps the list for someone who sees only part of the install", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await refreshSeenRepos("ten_fern", "usr_sam", input, app, github([gh(1), gh(2)], 1))).toBe("held");
    expect((await read("ten_fern"))?.seenRepos).toEqual(old);
    warn.mockRestore();
  });

  it("writes nothing onto a brand that no longer holds the install", async () => {
    db.seed("tenants", "ten_fern", tenantDoc("Fernhill Plants", { github: { ...conn, installationId: 9 } }));
    expect(await refreshSeenRepos("ten_fern", "usr_nina", input, app, github([gh(1), gh(2)]))).toBe("not_connected");
    expect((await read("ten_fern"))?.installationId).toBe(9);
    expect((await read("ten_fern"))?.seenRepos).toEqual(old);
  });
});
