import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getTenantById } from "@/lib/tenant/registry";
import { encryptToken, signState, verifyState } from "./crypto";
import { LINK_MAX_AGE_MS, MAX_CHOICES, chooseToken, connectState, isConnectStep, readChooseToken, saveAppConnection, type InstallChoice } from "./githubAppLink";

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
    expect(readChooseToken(chooseToken("ten_fern", "card-1", [sam], 999), "ten_fern")?.partial).toBe(MAX_CHOICES);
    const odd = signState({ t: "ten_fern", p: "github", n: "card-1", ts: Date.now(), m: "choose", c: [{ i: 9 }], x: "3" });
    expect(readChooseToken(odd, "ten_fern")?.partial).toBe(0);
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
