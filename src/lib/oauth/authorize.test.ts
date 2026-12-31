import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRegisteredClient, saveClientDocument } from "@/lib/tenant/oauthClients";
import { getOAuthCode } from "@/lib/tenant/oauthCodes";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { LUMEN_EU, LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { allowBrands, backTo, checkAuthorizeRequest, isFreshSignIn, openAllow, type AuthorizeQuery } from "./authorize";
import { fingerprint, SIGN_IN_LIMITS, type OAuthClient } from "./types";
import { APP_ERRORS } from "./words";

// Sign in with YouGrow's page (website builder 9): the request is checked before anything else.
// Made up apps, people and brands; every address is example data.
const ISSUER = "https://app.example.test";
const ORIGINS = [ISSUER];
const APP_ID = "https://editor.example.test/oauth/client.json";
const REG_ID = "ygc_abcdefghijklmnopqrst";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

let w: World;

const documentApp = (over: Partial<OAuthClient> = {}): OAuthClient => ({
  clientId: APP_ID,
  kind: "document",
  name: "Example Editor",
  redirectUris: ["https://editor.example.test/callback", "http://localhost/callback"],
  host: "editor.example.test",
  createdAt: T0,
  usedAt: null,
  ...over,
});

/** An app on this computer: the only kind of address an error goes back to. */
const LOCAL = "http://localhost:51234/callback";

const query = (over: AuthorizeQuery = {}): AuthorizeQuery => ({
  response_type: "code",
  client_id: APP_ID,
  redirect_uri: "https://editor.example.test/callback",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  resource: `${ISSUER}/api/mcp/sites`,
  scope: "sites",
  state: "s-123",
  ...over,
});

const check = (q: AuthorizeQuery) =>
  checkAuthorizeRequest(q, { origins: ORIGINS, issuer: ISSUER }, { db: w.control, now: () => new Date(T0), fetchPage: async () => new Response("", { status: 404 }), pageReadsFull: async () => false });

function on(): void {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
}

beforeEach(async () => {
  on();
  w = makeWorld();
  await saveClientDocument(documentApp(), w.control);
});
afterEach(() => vi.unstubAllEnvs());

function backParams(r: Awaited<ReturnType<typeof check>>): URLSearchParams {
  if (r.ok || !("back" in r)) throw new Error(`expected a redirect, got ${JSON.stringify(r)}`);
  return new URL(r.back).searchParams;
}

describe("checking a sign in request", () => {
  it("takes a good request for one server", async () => {
    const r = await check(query());
    expect(r).toMatchObject({ ok: true, request: { redirectUri: "https://editor.example.test/callback", challenge: CHALLENGE, server: "sites", byAddress: true, state: "s-123" } });
  });

  it("shows the error page and sends nothing back for an unknown app", async () => {
    for (const client_id of [undefined, "nobody", "ygc_bbbbbbbbbbbbbbbbbbbb", "https://other.example.test/oauth/client.json", [APP_ID, APP_ID]]) {
      const r = await check(query({ client_id }));
      expect(r.ok, String(client_id)).toBe(false);
      expect(r).not.toHaveProperty("back");
    }
  });

  it("never takes an app page on this copy's own address, whatever it says", async () => {
    const own = `${ISSUER}/api/v2/anything.json`;
    await saveClientDocument(documentApp({ clientId: own, host: new URL(ISSUER).hostname }), w.control);
    expect(await check(query({ client_id: own }))).toEqual({ ok: false, page: "unknown_app" });
  });

  it("shows the error page and sends nothing back for a return address the app didn't register", async () => {
    for (const redirect_uri of ["https://evil.example.test/callback", "https://editor.example.test/callback/", "cursor://x/cb", "http://localhost:5000/other", ["https://editor.example.test/callback", "https://evil.example.test/cb"]]) {
      expect(await check(query({ redirect_uri }))).toEqual({ ok: false, page: "bad_return" });
    }
    // Missing: only an app with one return address may leave it out.
    expect(await check(query({ redirect_uri: undefined }))).toEqual({ ok: false, page: "bad_return" });
    await createRegisteredClient({ clientId: REG_ID, kind: "registered", name: "Page helper", redirectUris: ["http://127.0.0.1/cb"], host: null, createdAt: T0, usedAt: null }, w.control);
    expect(await check(query({ client_id: REG_ID, redirect_uri: undefined }))).toMatchObject({ ok: true, request: { redirectUri: "http://127.0.0.1/cb" } });
  });

  it("matches this computer's return address on any port", async () => {
    expect(await check(query({ redirect_uri: "http://localhost:51234/callback" }))).toMatchObject({ ok: true, request: { redirectUri: "http://localhost:51234/callback" } });
  });

  it("refuses a state longer than it takes, on the page", async () => {
    expect(await check(query({ state: "x".repeat(SIGN_IN_LIMITS.stateChars + 1) }))).toEqual({ ok: false, page: "bad_state" });
    expect((await check(query({ state: "x".repeat(SIGN_IN_LIMITS.stateChars) }))).ok).toBe(true);
  });

  it("sends other errors back to an app on this computer, with its state untouched and the issuer", async () => {
    const p = backParams(await check(query({ redirect_uri: LOCAL, response_type: "token", state: "a b&c=d" })));
    expect(p.get("error")).toBe("unsupported_response_type");
    expect(p.get("state")).toBe("a b&c=d");
    expect(p.get("iss")).toBe(ISSUER);
    expect(backParams(await check(query({ redirect_uri: LOCAL, state: undefined, response_type: "token" }))).has("state")).toBe(false);
  });

  it("shows other errors on the page for any other address, so YouGrow is never an open redirect", async () => {
    for (const over of [{ response_type: undefined }, { response_type: "token" }, { code_challenge_method: "plain" }, { resource: "https://evil.example.test/api/mcp/sites" }, { scope: "sites work", resource: undefined }]) {
      const r = await check(query(over));
      expect(r, JSON.stringify(over)).toMatchObject({ ok: false, page: "bad_request" });
      expect(r).not.toHaveProperty("back");
    }
    expect(await check(query({ code_challenge: undefined }))).toEqual({ ok: false, page: "bad_request", detail: APP_ERRORS.pkce });
  });

  it("needs PKCE with S256, never plain or none", async () => {
    for (const over of [{ code_challenge_method: "plain" }, { code_challenge_method: undefined }, { code_challenge: undefined }, { code_challenge: "short" }, { code_challenge: `${CHALLENGE}x` }]) {
      const p = backParams(await check(query({ redirect_uri: LOCAL, ...over })));
      expect(p.get("error"), JSON.stringify(over)).toBe("invalid_request");
      expect(p.get("error_description")).toBe(APP_ERRORS.pkce);
    }
  });

  it("is for one of this copy's servers, by its address or its one scope", async () => {
    const local = (over: AuthorizeQuery) => query({ redirect_uri: LOCAL, ...over });
    expect(await check(query({ resource: `${ISSUER}/api/mcp/work`, scope: "work offline_access" }))).toMatchObject({ ok: true, request: { server: "work" } });
    expect(await check(query({ resource: undefined, scope: "work" }))).toMatchObject({ ok: true, request: { server: "work", byAddress: false } });
    expect(await check(query({ scope: undefined }))).toMatchObject({ ok: true, request: { server: "sites" } });
    expect(backParams(await check(local({ resource: "https://evil.example.test/api/mcp/sites" }))).get("error")).toBe("invalid_target");
    expect(backParams(await check(local({ resource: `${ISSUER}/api/v2/work` }))).get("error")).toBe("invalid_target");
    expect(backParams(await check(local({ resource: [`${ISSUER}/api/mcp/sites`, `${ISSUER}/api/mcp/work`] }))).get("error")).toBe("invalid_target");
    expect(backParams(await check(local({ resource: `${ISSUER}/api/mcp/sites`, scope: "work" }))).get("error")).toBe("invalid_scope");
    expect(backParams(await check(local({ resource: undefined, scope: "sites work" }))).get("error")).toBe("invalid_scope");
    expect(backParams(await check(local({ resource: undefined, scope: undefined }))).get("error")).toBe("invalid_scope");
  });

  it("refuses a server that's off for this copy", async () => {
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    const p = backParams(await check(query({ redirect_uri: LOCAL })));
    expect(p.get("error")).toBe("invalid_target");
    expect(p.get("error_description")).toBe(APP_ERRORS.server_off);
  });
});

describe("the answer's address", () => {
  it("keeps the app's own query and adds the answer, the state and the issuer", () => {
    const href = backTo("https://editor.example.test/cb?app=1", { code: "ygo_x" }, "st", ISSUER);
    const u = new URL(href);
    expect(u.origin + u.pathname).toBe("https://editor.example.test/cb");
    expect([...u.searchParams]).toEqual([
      ["app", "1"],
      ["code", "ygo_x"],
      ["state", "st"],
      ["iss", ISSUER],
    ]);
  });
});

describe("a fresh sign in", () => {
  it("is in the last 10 minutes, with a minute's clock skew ahead", () => {
    const now = new Date(T0);
    expect(isFreshSignIn(new Date(now.getTime() - 9 * 60_000), now)).toBe(true);
    expect(isFreshSignIn(new Date(now.getTime() - 11 * 60_000), now)).toBe(false);
    expect(isFreshSignIn(new Date(now.getTime() + 30_000), now)).toBe(true);
    expect(isFreshSignIn(new Date(now.getTime() + 2 * 60_000), now)).toBe(false);
  });
});

describe("the Allow screen's brands and request", () => {
  it("lists the home brand and every brand the person is a member of, and drops suspended ones", async () => {
    const brands = await allowBrands(PEOPLE.nina, APP_ID, new Date(T0), { db: w.control });
    expect(brands.map((b) => b.name)).toEqual(["Lumen Notes", "Lumen Europe"]);
    w.control.seed("tenants", LUMEN_EU, { ...w.control.raw("tenants", LUMEN_EU), status: "suspended" });
    expect((await allowBrands(PEOPLE.nina, APP_ID, new Date(T0), { db: w.control })).map((b) => b.id)).toEqual([LUMEN_US]);
  });

  it("says when a brand's plan has no keys that write back", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), orgPlan: "free" });
    const brands = await allowBrands(PEOPLE.nina, APP_ID, new Date(T0), { db: w.control });
    expect(brands.find((b) => b.id === LUMEN_US)?.readOnly).toBe(true);
  });

  it("says which servers this app is already connected to in each brand", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { app: "mcp_other", permissions: ["sites"], hint: "none", sessions: false, signIn: { client: APP_ID, host: "editor.example.test", back: "editor.example.test" } });
    const brands = await allowBrands(PEOPLE.nina, APP_ID, new Date(T0), { db: w.control });
    expect(brands.find((b) => b.id === LUMEN_US)?.connected).toEqual(["sites"]);
    expect(brands.find((b) => b.id === LUMEN_EU)?.connected).toEqual([]);
    expect(brands.find((b) => b.id === LUMEN_US)?.access).toMatch(/^read(_write)?$/);
    expect(brands.find((b) => b.id === LUMEN_EU)?.access).toBeNull();
    expect((await allowBrands(PEOPLE.nina, "https://other.example.test/c.json", new Date(T0), { db: w.control })).every((b) => b.connected.length === 0)).toBe(true);
  });

  it("keeps a one time request tied to the person for 10 minutes", async () => {
    const r = await check(query());
    if (!r.ok) throw new Error("refused");
    const page = await openAllow(r.request, PEOPLE.nina, { db: w.control, now: () => new Date(T0) });
    expect(page.request).toMatch(/^ygq_[A-Za-z0-9_-]{43}[0-9A-Za-z]{6}$/);
    const kept = await getOAuthCode(fingerprint(page.request), w.control);
    expect(kept).toMatchObject({ kind: "request", userId: NINA, server: "sites", byAddress: true, state: "s-123", grantId: null, expiresAt: new Date(Date.parse(T0) + SIGN_IN_LIMITS.requestMs).toISOString() });
    expect(JSON.stringify(w.control.dump("oauth_codes"))).not.toContain(page.request);
  });
});
