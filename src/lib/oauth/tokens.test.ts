import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkKey, listWorkKeysByUser } from "@/lib/tenant";
import { saveClientDocument } from "@/lib/tenant/oauthClients";
import { getOAuthToken, OAUTH_TOKENS, saveOAuthTokens } from "@/lib/tenant/oauthTokens";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { __resetWorkKeyCaches, authenticateWorkKey } from "@/lib/work/keys/auth";
import { openAllow } from "./authorize";
import { consent, ConsentBodySchema } from "./consent";
import { revokeAnswer, tokenAnswer, verifierMatches, type TokenDeps } from "./tokens";
import { ACCESS_TOKEN_PREFIX, fingerprint, newSecret, REFRESH_TOKEN_PREFIX, SIGN_IN_LIMITS, type OAuthClient, type SignInServer } from "./types";

// Sign in with YouGrow's tokens (website builder 9), on a made up world: Nina in Lumen Notes signs
// in from an example editor. The PKCE secret and every token are made here, never written out.
const ISSUER = "https://app.example.test";
const APP_ID = "https://editor.example.test/oauth/client.json";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const RETURN = "http://localhost:51234/callback";

let w: World;
let clock: Date;
let lines: Array<Record<string, unknown>>;

const app: OAuthClient = { clientId: APP_ID, kind: "document", name: "Example Editor", redirectUris: ["http://localhost/callback"], host: "editor.example.test", createdAt: T0, usedAt: null };
const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const deps = (): TokenDeps => ({ db: w.control, now: () => clock, log: (l) => lines.push(l), limited: async () => false });

/** Allow for Nina on a server, and the code it gives. */
async function codeFor(server: SignInServer = "sites"): Promise<string> {
  const page = await openAllow({ client: app, redirectUri: RETURN, challenge: CHALLENGE, server, byAddress: true, state: null }, PEOPLE.nina, { db: w.control, now: () => clock });
  const r = await consent(ConsentBodySchema.parse({ request: page.request, brandId: LUMEN_US, access: "read_write" }), { home: PEOPLE.nina, ctx: PEOPLE.nina, signedInAt: clock }, ISSUER, {
    db: w.control,
    now: () => clock,
    log: () => {},
    scopeFor: (ctx) => import("@/lib/work/scope").then((m) => m.workScopeFor(ctx, w.deps)),
  });
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return new URL(r.redirect).searchParams.get("code")!;
}

function post(path: "token" | "revoke", body: Record<string, string>, json = false): Request {
  return new Request(`${ISSUER}/oauth/${path}`, {
    method: "POST",
    headers: { host: "app.example.test", "x-forwarded-proto": "https", "content-type": json ? "application/json" : "application/x-www-form-urlencoded" },
    body: json ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  });
}

const trade = (code: string, over: Record<string, string> = {}) =>
  tokenAnswer(post("token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: APP_ID, redirect_uri: RETURN, resource: `${ISSUER}/api/mcp/sites`, ...over }), deps());
const refresh = (token: string, over: Record<string, string> = {}) => tokenAnswer(post("token", { grant_type: "refresh_token", refresh_token: token, client_id: APP_ID, ...over }), deps());

async function pairOf(res: Response): Promise<{ access_token: string; refresh_token: string; expires_in: number; scope: string; token_type: string }> {
  expect(res.status).toBe(200);
  return (await res.json()) as never;
}
async function errorOf(res: Response): Promise<string> {
  expect(res.status).toBeGreaterThanOrEqual(400);
  return ((await res.json()) as { error: string }).error;
}

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  __resetWorkKeyCaches();
  w = makeWorld();
  clock = new Date(T0);
  lines = [];
  await saveClientDocument(app, w.control);
});
afterEach(() => vi.unstubAllEnvs());

describe("PKCE", () => {
  it("matches only the secret the challenge was made from", () => {
    expect(verifierMatches(VERIFIER, CHALLENGE)).toBe(true);
    expect(verifierMatches(`${VERIFIER.slice(0, -1)}A`, CHALLENGE)).toBe(false);
    expect(verifierMatches("short", CHALLENGE)).toBe(false);
    expect(verifierMatches(`${VERIFIER} `, CHALLENGE)).toBe(false);
  });
});

describe("trading a code", () => {
  it("gives a token to call with for an hour and a refresh token, keeping only their fingerprints", async () => {
    const res = await trade(await codeFor());
    expect(res.headers.get("cache-control")).toBe("no-store");
    const pair = await pairOf(res);
    expect(pair).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "sites" });
    expect(pair.access_token).toMatch(/^yga_[A-Za-z0-9_-]{43}[0-9A-Za-z]{6}$/);
    expect(pair.refresh_token).toMatch(/^ygr_[A-Za-z0-9_-]{43}[0-9A-Za-z]{6}$/);
    const [key] = await listWorkKeysByUser(NINA, w.control);
    expect(await getOAuthToken(fingerprint(pair.access_token), w.control)).toMatchObject({ kind: "access", grantId: key!.id, clientId: APP_ID, server: "sites", expiresAt: new Date(clock.getTime() + 3600_000).toISOString() });
    expect(await getOAuthToken(fingerprint(pair.refresh_token), w.control)).toMatchObject({ kind: "refresh", expiresAt: new Date(clock.getTime() + SIGN_IN_LIMITS.refreshIdleMs).toISOString() });
    const kept = JSON.stringify(w.control.dump(OAUTH_TOKENS));
    expect(kept).not.toContain(pair.access_token);
    expect(kept).not.toContain(pair.refresh_token);
  });

  it("takes JSON as well as a form, and the app's id from a Basic header with no password", async () => {
    await pairOf(await tokenAnswer(post("token", { grant_type: "authorization_code", code: await codeFor(), code_verifier: VERIFIER, client_id: APP_ID }, true), deps()));
    const code = await codeFor();
    const req = new Request(`${ISSUER}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${encodeURIComponent(APP_ID)}:`).toString("base64")}` },
      body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: VERIFIER }).toString(),
    });
    await pairOf(await tokenAnswer(req, deps()));
  });

  it("works once, and a second use ends the tokens the first gave for that server", async () => {
    const work = await pairOf(await tokenAnswer(post("token", { grant_type: "authorization_code", code: await codeFor("work"), code_verifier: VERIFIER, client_id: APP_ID }), deps()));
    const code = await codeFor("sites");
    const first = await pairOf(await trade(code));
    expect(await errorOf(await trade(code))).toBe("invalid_grant");
    expect(lines.find((l) => l.event === "oauth_code_reused")).toMatchObject({ server: "sites", ended: 2 });
    const [key] = await listWorkKeysByUser(NINA, w.control);
    expect((await getWorkKey(key!.id, w.control))?.signIn?.endings).toEqual({ sites: 1 });
    expect(await errorOf(await refresh(first.refresh_token))).toBe("invalid_grant");
    await pairOf(await refresh(work.refresh_token));
  });

  it("ends nothing when the code comes back without its app's PKCE secret", async () => {
    const code = await codeFor("sites");
    const first = await pairOf(await trade(code));
    const stranger = await tokenAnswer(post("token", { grant_type: "authorization_code", code, code_verifier: "x".repeat(43), client_id: APP_ID }), deps());
    expect(await errorOf(stranger)).toBe("invalid_grant");
    expect(lines.find((l) => l.event === "oauth_code_reused")).toMatchObject({ ended: 0 });
    await pairOf(await refresh(first.refresh_token));
  });

  it("can't be used up by a caller who only saw it: a wrong secret, app or return address leaves it for the real app", async () => {
    // Laptop A connected first; laptop B joins the same connection with its own code.
    const laptopA = await pairOf(await trade(await codeFor()));
    const code = await codeFor();
    const tries: Array<Record<string, string>> = [{ code_verifier: "x".repeat(43) }, { client_id: "https://other.example.test/c.json" }, { redirect_uri: "http://localhost:9/callback" }];
    for (const over of tries) {
      expect(await errorOf(await trade(code, over))).toBe("invalid_grant");
    }
    await pairOf(await trade(code));
    expect(lines.some((l) => l.event === "oauth_code_reused")).toBe(false);
    await pairOf(await refresh(laptopA.refresh_token));
  });

  it("leaves a code tried while its server is off for when it is on again", async () => {
    const code = await codeFor("sites");
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect(await errorOf(await trade(code))).toBe("invalid_target");
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    await pairOf(await trade(code));
  });

  it("ends after 10 minutes", async () => {
    const code = await codeFor();
    later(SIGN_IN_LIMITS.codeMs);
    expect(await errorOf(await trade(code))).toBe("invalid_grant");
  });

  it("needs the right PKCE secret, app and return address", async () => {
    expect(await errorOf(await trade(await codeFor(), { code_verifier: `${VERIFIER.slice(0, -1)}A` }))).toBe("invalid_grant");
    expect(await errorOf(await trade(await codeFor(), { code_verifier: "short" }))).toBe("invalid_request");
    expect(await errorOf(await trade(await codeFor(), { client_id: "https://other.example.test/c.json" }))).toBe("invalid_grant");
    expect(await errorOf(await trade(await codeFor(), { redirect_uri: "http://localhost:9/callback" }))).toBe("invalid_grant");
    expect(await errorOf(await trade(await codeFor(), { code: `ygo_${"a".repeat(43)}` }))).toBe("invalid_grant");
  });

  it("is for the code's server only", async () => {
    expect(await errorOf(await trade(await codeFor("sites"), { resource: `${ISSUER}/api/mcp/work` }))).toBe("invalid_target");
    expect(await errorOf(await trade(await codeFor("sites"), { resource: "https://evil.example.test/api/mcp/sites" }))).toBe("invalid_target");
    expect(await errorOf(await trade(await codeFor("sites"), { resource: "", scope: "work" }))).toBe("invalid_target");
    const pair = await pairOf(await tokenAnswer(post("token", { grant_type: "authorization_code", code: await codeFor("work"), code_verifier: VERIFIER, client_id: APP_ID, scope: "work offline_access" }), deps()));
    expect(pair.scope).toBe("work");
  });

  it("refuses once the connection was disconnected", async () => {
    const code = await codeFor();
    const [key] = await listWorkKeysByUser(NINA, w.control);
    const { revokeWorkKey } = await import("@/lib/tenant");
    await revokeWorkKey(key!.id, { by: NINA, why: "not_needed", at: clock.toISOString() }, w.control);
    expect(await errorOf(await trade(code))).toBe("invalid_grant");
  });

  it("needs the app's id, and takes only the two grants", async () => {
    const res = await tokenAnswer(post("token", { grant_type: "authorization_code", code: await codeFor(), code_verifier: VERIFIER }), deps());
    expect(res.status).toBe(401);
    expect(await errorOf(await tokenAnswer(post("token", { grant_type: "client_credentials", client_id: APP_ID }), deps()))).toBe("unsupported_grant_type");
    expect(await errorOf(await tokenAnswer(new Request(`${ISSUER}/oauth/token`, { method: "POST", body: "grant_type=x&grant_type=y&client_id=a" }), deps()))).toBe("invalid_request");
  });

  it("limits token requests for each address and everyone before any read, and never by the app's public id", async () => {
    const refresh = newSecret(REFRESH_TOKEN_PREFIX);
    for (const [which, want] of [
      ["ip", [`oauth_token_ip:${SIGN_IN_LIMITS.tokenAddressMinute}`]],
      ["all", [`oauth_token_ip:${SIGN_IN_LIMITS.tokenAddressMinute}`, `oauth_token_all:${SIGN_IN_LIMITS.tokenAllMinute}`]],
    ] as const) {
      const seen: string[] = [];
      const res = await tokenAnswer(post("token", { grant_type: "refresh_token", refresh_token: refresh, client_id: APP_ID }), {
        ...deps(),
        limited: async (subject, prefix, perMinute) => {
          seen.push(`${prefix}:${perMinute}`);
          expect(subject).not.toBe(fingerprint(APP_ID));
          return which === "ip" ? prefix === "oauth_token_ip" : subject === "everyone";
        },
      });
      expect(res.status, which).toBe(429);
      expect(seen, which).toEqual(want);
    }
  });

  it("refuses a made up code or refresh token before counting a limit or reading", async () => {
    const seen: string[] = [];
    const limited = async (_s: string, prefix: string) => (seen.push(prefix), false);
    const good = newSecret(REFRESH_TOKEN_PREFIX);
    const wrongCheck = `${good.slice(0, -1)}${good.endsWith("A") ? "B" : "A"}`;
    for (const body of [
      { grant_type: "refresh_token", refresh_token: `ygr_${"a".repeat(49)}` } as Record<string, string>,
      { grant_type: "refresh_token", refresh_token: wrongCheck },
      { grant_type: "authorization_code", code: `ygo_${"a".repeat(49)}`, code_verifier: "v".repeat(43) },
    ]) {
      expect(await errorOf(await tokenAnswer(post("token", { ...body, client_id: APP_ID }), { ...deps(), limited })), JSON.stringify(body)).toBe("invalid_grant");
    }
    expect(seen).toEqual([]);
  });
});

describe("refreshing", () => {
  it("changes the refresh token each time, and the old one works no more", async () => {
    const first = await pairOf(await trade(await codeFor()));
    later(60_000);
    const second = await pairOf(await refresh(first.refresh_token));
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(second.access_token).not.toBe(first.access_token);
    later(60_000);
    await pairOf(await refresh(second.refresh_token));
  });

  it("gives two racing calls a pair each within 30 seconds, and the app goes on with either", async () => {
    const first = await pairOf(await trade(await codeFor()));
    const a = await pairOf(await refresh(first.refresh_token));
    later(SIGN_IN_LIMITS.raceMs - 1);
    const b = await pairOf(await refresh(first.refresh_token));
    expect(a.refresh_token).not.toBe(b.refresh_token);
    later(1_000);
    const next = await pairOf(await refresh(b.refresh_token));
    later(60_000);
    await pairOf(await refresh(next.refresh_token));
  });

  it("ends the connection when both pairs a race gave are refreshed: the second is a copy", async () => {
    const first = await pairOf(await trade(await codeFor()));
    const a = await pairOf(await refresh(first.refresh_token));
    const b = await pairOf(await refresh(first.refresh_token));
    later(60_000);
    await pairOf(await refresh(a.refresh_token));
    expect(await errorOf(await refresh(b.refresh_token))).toBe("invalid_grant");
    expect(lines.some((l) => l.event === "oauth_refresh_reused")).toBe(true);
    expect(w.control.dump(OAUTH_TOKENS)).toHaveLength(0);
  });

  it("gives one race only: a third use within 30 seconds ends the connection", async () => {
    const first = await pairOf(await trade(await codeFor()));
    await pairOf(await refresh(first.refresh_token));
    await pairOf(await refresh(first.refresh_token));
    expect(await errorOf(await refresh(first.refresh_token))).toBe("invalid_grant");
    expect(lines.some((l) => l.event === "oauth_refresh_reused")).toBe(true);
    expect(w.control.dump(OAUTH_TOKENS)).toHaveLength(0);
  });

  it("ends the whole connection when an old refresh token comes back after 30 seconds", async () => {
    const work = await pairOf(await tokenAnswer(post("token", { grant_type: "authorization_code", code: await codeFor("work"), code_verifier: VERIFIER, client_id: APP_ID }), deps()));
    const first = await pairOf(await trade(await codeFor("sites")));
    const next = await pairOf(await refresh(first.refresh_token));
    later(SIGN_IN_LIMITS.raceMs + 1);
    expect(await errorOf(await refresh(first.refresh_token))).toBe("invalid_grant");
    expect(lines.some((l) => l.event === "oauth_refresh_reused")).toBe(true);
    const [key] = await listWorkKeysByUser(NINA, w.control);
    expect((await getWorkKey(key!.id, w.control))?.revokedAt).not.toBeNull();
    expect(w.control.dump(OAUTH_TOKENS)).toHaveLength(0);
    expect(await errorOf(await refresh(next.refresh_token))).toBe("invalid_grant");
    expect(await errorOf(await refresh(work.refresh_token))).toBe("invalid_grant");
  });

  it("ends after 30 days unused", async () => {
    const first = await pairOf(await trade(await codeFor()));
    later(SIGN_IN_LIMITS.refreshIdleMs - 1);
    const kept = await pairOf(await refresh(first.refresh_token));
    later(SIGN_IN_LIMITS.refreshIdleMs);
    expect(await errorOf(await refresh(kept.refresh_token))).toBe("invalid_grant");
  });

  it("never outlives the connection's year, however often it is used", async () => {
    let pair = await pairOf(await trade(await codeFor()));
    const [key] = await listWorkKeysByUser(NINA, w.control);
    const end = Date.parse(key!.expiresAt);
    const day = 24 * 60 * 60_000;
    while (clock.getTime() + 29 * day < end - 10 * 60_000) {
      later(29 * day);
      pair = await pairOf(await refresh(pair.refresh_token));
    }
    clock = new Date(end - 10 * 60_000);
    pair = await pairOf(await refresh(pair.refresh_token));
    expect(pair.expires_in).toBe(600);
    expect(Date.parse((await getOAuthToken(fingerprint(pair.refresh_token), w.control))!.expiresAt)).toBe(end);
    clock = new Date(end);
    expect(await errorOf(await refresh(pair.refresh_token))).toBe("invalid_grant");
  });

  it("leaves a refresh token as it was when the call fails a check, so a retry later still works", async () => {
    const first = await pairOf(await trade(await codeFor()));
    expect(await errorOf(await refresh(first.refresh_token, { client_id: "https://other.example.test/c.json" }))).toBe("invalid_grant");
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect(await errorOf(await refresh(first.refresh_token))).toBe("invalid_target");
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    later(SIGN_IN_LIMITS.raceMs + 60_000);
    const next = await pairOf(await refresh(first.refresh_token));
    await pairOf(await refresh(next.refresh_token));
    expect(lines.some((l) => l.event === "oauth_refresh_reused")).toBe(false);
  });

  it("refuses another app's refresh token, and another server", async () => {
    const first = await pairOf(await trade(await codeFor()));
    expect(await errorOf(await refresh(first.refresh_token, { client_id: "https://other.example.test/c.json" }))).toBe("invalid_grant");
    const second = await pairOf(await trade(await codeFor()));
    expect(await errorOf(await refresh(second.refresh_token, { resource: `${ISSUER}/api/mcp/work` }))).toBe("invalid_target");
  });
});

describe("handing a token back", () => {
  it("ends a token to call with alone", async () => {
    const pair = await pairOf(await trade(await codeFor()));
    const res = await revokeAnswer(post("revoke", { token: pair.access_token, client_id: APP_ID }), deps());
    expect(res.status).toBe(200);
    expect(await getOAuthToken(fingerprint(pair.access_token), w.control)).toBeNull();
    await pairOf(await refresh(pair.refresh_token));
  });

  it("ends every token for the refresh token's server, and leaves the other server's", async () => {
    const sites = await pairOf(await trade(await codeFor("sites")));
    const work = await pairOf(await tokenAnswer(post("token", { grant_type: "authorization_code", code: await codeFor("work"), code_verifier: VERIFIER, client_id: APP_ID }), deps()));
    await revokeAnswer(post("revoke", { token: sites.refresh_token }), deps());
    expect(await getOAuthToken(fingerprint(sites.access_token), w.control)).toBeNull();
    expect(await getOAuthToken(fingerprint(sites.refresh_token), w.control)).toBeNull();
    expect(await getOAuthToken(fingerprint(work.access_token), w.control)).not.toBeNull();
  });

  it("stops a handed back token at once on this instance, without waiting out the cache", async () => {
    const call = (token: string) =>
      authenticateWorkKey(`Bearer ${token}`, { controlDb: w.control, now: () => clock, account: async () => ({ disabled: false, tenantId: null, role: null }) }, { signIn: "sites" });
    const one = await pairOf(await trade(await codeFor()));
    expect(await call(one.access_token)).toMatchObject({ ok: true });
    await revokeAnswer(post("revoke", { token: one.access_token, client_id: APP_ID }), deps());
    expect(await call(one.access_token)).toMatchObject({ ok: false });
    const two = await pairOf(await trade(await codeFor()));
    expect(await call(two.access_token)).toMatchObject({ ok: true });
    await revokeAnswer(post("revoke", { token: two.refresh_token, client_id: APP_ID }), deps());
    expect(await call(two.access_token)).toMatchObject({ ok: false });
  });

  it("holds an end against a pair made under the old count while the tokens were going, and lets a new sign in work", async () => {
    const call = (token: string) =>
      authenticateWorkKey(`Bearer ${token}`, { controlDb: w.control, now: () => clock, account: async () => ({ disabled: false, tenantId: null, role: null }) }, { signIn: "sites" });
    const one = await pairOf(await trade(await codeFor()));
    const [key] = await listWorkKeysByUser(NINA, w.control);
    await revokeAnswer(post("revoke", { token: one.refresh_token, client_id: APP_ID }), deps());
    expect((await getWorkKey(key!.id, w.control))?.signIn?.endings).toEqual({ sites: 1 });
    // A refresh that read the connection before the end saves its pair after the deletes.
    const access = newSecret(ACCESS_TOKEN_PREFIX);
    const refreshToken = newSecret(REFRESH_TOKEN_PREFIX);
    const base = { grantId: key!.id, clientId: APP_ID, server: "sites" as const, createdAt: clock.toISOString(), usedAt: null, ending: 0 };
    const until = new Date(clock.getTime() + 3600_000).toISOString();
    await saveOAuthTokens([{ id: fingerprint(access), token: { ...base, kind: "access", expiresAt: until } }, { id: fingerprint(refreshToken), token: { ...base, kind: "refresh", expiresAt: until } }], w.control);
    expect(await call(access)).toMatchObject({ ok: false, error: "sign_in_ended" });
    expect(await errorOf(await refresh(refreshToken))).toBe("invalid_grant");
    // Gone, so using it again ends nothing.
    expect(await getOAuthToken(fingerprint(refreshToken), w.control)).toBeNull();
    // Signing in again makes tokens under the new count, which work and go on working.
    const two = await pairOf(await trade(await codeFor()));
    expect(await getOAuthToken(fingerprint(two.access_token), w.control)).toMatchObject({ ending: 1 });
    expect(await call(two.access_token)).toMatchObject({ ok: true });
    await pairOf(await refresh(two.refresh_token));
  });

  it("lets an ended token end nothing the person made since: handed back, or used again after 30 seconds", async () => {
    const call = (token: string) =>
      authenticateWorkKey(`Bearer ${token}`, { controlDb: w.control, now: () => clock, account: async () => ({ disabled: false, tenantId: null, role: null }) }, { signIn: "sites" });
    const one = await pairOf(await trade(await codeFor()));
    const [key] = await listWorkKeysByUser(NINA, w.control);
    await revokeAnswer(post("revoke", { token: one.refresh_token, client_id: APP_ID }), deps());
    // Two refresh tokens that outran the end, one of them used once already.
    const handBack = newSecret(REFRESH_TOKEN_PREFIX);
    const replay = newSecret(REFRESH_TOKEN_PREFIX);
    const base = { grantId: key!.id, clientId: APP_ID, server: "sites" as const, kind: "refresh" as const, createdAt: clock.toISOString(), expiresAt: new Date(clock.getTime() + 3600_000).toISOString(), ending: 0 };
    await saveOAuthTokens([{ id: fingerprint(handBack), token: { ...base, usedAt: null } }, { id: fingerprint(replay), token: { ...base, usedAt: clock.toISOString() } }], w.control);
    const two = await pairOf(await trade(await codeFor()));
    await revokeAnswer(post("revoke", { token: handBack, client_id: APP_ID }), deps());
    expect((await getWorkKey(key!.id, w.control))?.signIn?.endings).toEqual({ sites: 1 });
    expect(await getOAuthToken(fingerprint(handBack), w.control)).toBeNull();
    expect(await call(two.access_token)).toMatchObject({ ok: true });
    later(SIGN_IN_LIMITS.raceMs + 1_000);
    expect(await errorOf(await refresh(replay))).toBe("invalid_grant");
    expect(lines.some((l) => l.event === "oauth_refresh_reused")).toBe(false);
    expect(lines.find((l) => l.event === "oauth_refresh_reused_ended")).toMatchObject({ keyId: key!.id, server: "sites" });
    expect(await getWorkKey(key!.id, w.control)).toMatchObject({ revokedAt: null });
    expect(await call(two.access_token)).toMatchObject({ ok: true });
    await pairOf(await refresh(two.refresh_token));
  });

  it("answers 200 for a token it doesn't know or another app's, changing nothing", async () => {
    const pair = await pairOf(await trade(await codeFor()));
    expect((await revokeAnswer(post("revoke", { token: "nonsense" }), deps())).status).toBe(200);
    expect((await revokeAnswer(post("revoke", { token: pair.access_token, client_id: "https://other.example.test/c.json" }), deps())).status).toBe(200);
    expect(await getOAuthToken(fingerprint(pair.access_token), w.control)).not.toBeNull();
  });
});
