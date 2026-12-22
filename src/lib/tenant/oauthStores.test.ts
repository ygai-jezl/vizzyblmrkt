import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { TenantIsolationError, TenantValidationError } from "./errors";
import { OAUTH_CLIENTS, createRegisteredClient, getOAuthClient, noteClientUsed, saveClientDocument } from "./oauthClients";
import { OAUTH_CODES, createOAuthCode, getOAuthCode, takeOAuthCode } from "./oauthCodes";
import { OAUTH_TOKENS, deleteOAuthToken, deleteOAuthTokensOfGrant, getOAuthToken, saveOAuthTokens, spendRefreshToken } from "./oauthTokens";
import { SIGN_IN_LIMITS, fingerprint, type OAuthClient, type OAuthCode, type OAuthToken } from "@/lib/oauth/types";

// Sign in with YouGrow's stores (website builder 9) on the fake control plane. Made up apps and
// people only: every address is at example.test.
const T0 = "2026-12-22T10:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(T0) + ms);
const GRANT = "wk_aaaaaaaaaaaaaaaaaaab";
const OTHER_GRANT = "wk_aaaaaaaaaaaaaaaaaaac";

const registered = (over: Partial<OAuthClient> = {}): OAuthClient => ({
  clientId: "ygc_abcdefghijklmnopqrst",
  kind: "registered",
  name: "Page helper",
  redirectUris: ["http://localhost/callback"],
  host: null,
  createdAt: T0,
  usedAt: null,
  ...over,
});

const document = (over: Partial<OAuthClient> = {}): OAuthClient => ({
  clientId: "https://editor.example.test/oauth/client.json",
  kind: "document",
  name: "Example Editor",
  redirectUris: ["https://editor.example.test/callback"],
  host: "editor.example.test",
  createdAt: T0,
  usedAt: null,
  ...over,
});

const aCode = (over: Partial<OAuthCode> = {}): OAuthCode => ({
  kind: "code",
  clientId: "https://editor.example.test/oauth/client.json",
  redirectUri: "https://editor.example.test/callback",
  challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  server: "sites",
  state: "abc",
  userId: "uid_nina",
  grantId: GRANT,
  createdAt: T0,
  expiresAt: at(SIGN_IN_LIMITS.codeMs).toISOString(),
  usedAt: null,
  ...over,
});

const aToken = (over: Partial<OAuthToken> = {}): OAuthToken => ({
  kind: "refresh",
  grantId: GRANT,
  clientId: "https://editor.example.test/oauth/client.json",
  server: "sites",
  createdAt: T0,
  expiresAt: at(SIGN_IN_LIMITS.refreshIdleMs).toISOString(),
  usedAt: null,
  ...over,
});

describe("apps", () => {
  it("keeps an app that registered itself under its id's fingerprint, once, gone a day later unless used", async () => {
    const db = new FakeFirestore();
    const c = registered();
    await createRegisteredClient(c, db);
    expect(await getOAuthClient(c.clientId, db)).toEqual(c);
    const raw = db.raw(OAUTH_CLIENTS, fingerprint(c.clientId))!;
    expect(raw.ttlAt).toEqual(at(SIGN_IN_LIMITS.unusedAppMs));
    await expect(createRegisteredClient({ ...c, name: "Other" }, db)).rejects.toBeInstanceOf(TenantIsolationError);
    await noteClientUsed(c.clientId, at(60_000), db);
    expect((await getOAuthClient(c.clientId, db))?.usedAt).toBe(at(60_000).toISOString());
    expect(db.raw(OAUTH_CLIENTS, fingerprint(c.clientId))!.ttlAt).toEqual(at(60_000 + SIGN_IN_LIMITS.connectionMs));
  });

  it("writes an app's own page over its older read, and stores it 30 days from the read", async () => {
    const db = new FakeFirestore();
    await saveClientDocument(document(), db);
    await saveClientDocument(document({ name: "Example Editor 2", createdAt: at(1000).toISOString() }), db);
    expect((await getOAuthClient(document().clientId, db))?.name).toBe("Example Editor 2");
    expect(db.raw(OAUTH_CLIENTS, fingerprint(document().clientId))!.ttlAt).toEqual(at(1000 + SIGN_IN_LIMITS.appPageStoreMs));
  });

  it("refuses the wrong kind or shape, and reads nothing for an unknown or oversized id", async () => {
    const db = new FakeFirestore();
    await expect(createRegisteredClient(document(), db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(saveClientDocument(registered(), db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(createRegisteredClient(registered({ redirectUris: [] }), db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(createRegisteredClient(registered({ name: "two\nlines" }), db)).rejects.toBeInstanceOf(TenantValidationError);
    expect(await getOAuthClient("ygc_unknownunknownunkn", db)).toBeNull();
    expect(await getOAuthClient("x".repeat(SIGN_IN_LIMITS.uriChars + 1), db)).toBeNull();
  });
});

describe("Allow pages and codes", () => {
  const ID = fingerprint("ygo_example");

  it("takes a code once, and a second take says it was used, with the code", async () => {
    const db = new FakeFirestore();
    await createOAuthCode(ID, aCode(), db);
    expect(db.raw(OAUTH_CODES, ID)!.ttlAt).toEqual(at(SIGN_IN_LIMITS.codeMs));
    const first = await takeOAuthCode(ID, "code", at(1000), db);
    expect(first).toMatchObject({ ok: true, code: { usedAt: at(1000).toISOString() } });
    expect(await takeOAuthCode(ID, "code", at(2000), db)).toMatchObject({ ok: false, why: "used", code: { grantId: GRANT } });
  });

  it("leaves a code untaken when the caller's check refuses it, and takes it once the check passes", async () => {
    const db = new FakeFirestore();
    await createOAuthCode(ID, aCode(), db);
    expect(await takeOAuthCode(ID, "code", at(1000), db, () => "verifier")).toMatchObject({ ok: false, why: "refused", reason: "verifier" });
    expect(db.raw(OAUTH_CODES, ID)!.usedAt).toBeNull();
    expect(await takeOAuthCode(ID, "code", at(2000), db, () => null)).toMatchObject({ ok: true });
  });

  it("gives nothing for the other kind, an expired one or an unknown id", async () => {
    const db = new FakeFirestore();
    await createOAuthCode(ID, aCode(), db);
    expect(await takeOAuthCode(ID, "request", at(1000), db)).toEqual({ ok: false, why: "missing" });
    expect(await takeOAuthCode(ID, "code", at(SIGN_IN_LIMITS.codeMs), db)).toEqual({ ok: false, why: "expired" });
    expect(await takeOAuthCode(fingerprint("nope"), "code", at(1000), db)).toEqual({ ok: false, why: "missing" });
    expect(await takeOAuthCode("not-an-id", "code", at(1000), db)).toEqual({ ok: false, why: "missing" });
  });

  it("reads a request without taking it, and never makes two under one id", async () => {
    const db = new FakeFirestore();
    const req = aCode({ kind: "request", grantId: null });
    await createOAuthCode(ID, req, db);
    expect(await getOAuthCode(ID, db)).toEqual(req);
    expect((await getOAuthCode(ID, db))?.usedAt).toBeNull();
    await expect(createOAuthCode(ID, req, db)).rejects.toBeInstanceOf(TenantIsolationError);
    await expect(createOAuthCode("short", req, db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(createOAuthCode(fingerprint("x"), aCode({ state: "s".repeat(SIGN_IN_LIMITS.stateChars + 1) }), db)).rejects.toBeInstanceOf(TenantValidationError);
  });
});

describe("tokens", () => {
  const R1 = fingerprint("ygr_one");
  const A1 = fingerprint("yga_one");

  it("keeps tokens under their fingerprints, never the token, gone at their expiry", async () => {
    const db = new FakeFirestore();
    await saveOAuthTokens([{ id: R1, token: aToken() }, { id: A1, token: aToken({ kind: "access", expiresAt: at(SIGN_IN_LIMITS.accessMs).toISOString() }) }], db);
    expect(await getOAuthToken(A1, db)).toMatchObject({ kind: "access", grantId: GRANT });
    expect(db.raw(OAUTH_TOKENS, A1)!.ttlAt).toEqual(at(SIGN_IN_LIMITS.accessMs));
    expect(JSON.stringify(db.dump(OAUTH_TOKENS))).not.toContain("ygr_one");
    await expect(saveOAuthTokens([{ id: R1, token: aToken() }], db)).rejects.toBeInstanceOf(TenantIsolationError);
  });

  it("uses a refresh token once: a second use within the window is a race, after it a reuse", async () => {
    const db = new FakeFirestore();
    await saveOAuthTokens([{ id: R1, token: aToken() }], db);
    expect(await spendRefreshToken(R1, at(1000), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "fresh" });
    expect(await spendRefreshToken(R1, at(1000 + SIGN_IN_LIMITS.raceMs), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "race" });
    expect(await spendRefreshToken(R1, at(1001 + SIGN_IN_LIMITS.raceMs), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "reused", token: { grantId: GRANT } });
  });

  it("lets one child of a raced token be used, and calls the other a reuse; keeps a used token while its children may live", async () => {
    const db = new FakeFirestore();
    const P = fingerprint("ygr_parent");
    const A = fingerprint("ygr_child_a");
    const B = fingerprint("ygr_child_b");
    await saveOAuthTokens([{ id: P, token: aToken() }, { id: A, token: aToken({ parent: P }) }, { id: B, token: aToken({ parent: P }) }], db);
    expect(await spendRefreshToken(A, at(1000), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "fresh" });
    expect(db.raw(OAUTH_TOKENS, P)!.childUsedAt).toBe(at(1000).toISOString());
    expect(db.raw(OAUTH_TOKENS, A)!.ttlAt).toEqual(at(1000 + SIGN_IN_LIMITS.refreshIdleMs));
    expect(await spendRefreshToken(B, at(2000), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "reused" });
    expect(db.raw(OAUTH_TOKENS, B)!.usedAt).toBeNull();
    // And a token whose child was used can't race any more.
    const Q = fingerprint("ygr_q");
    const C = fingerprint("ygr_c");
    await saveOAuthTokens([{ id: Q, token: aToken() }, { id: C, token: aToken({ parent: Q }) }], db);
    expect(await spendRefreshToken(Q, at(1000), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "fresh" });
    expect(await spendRefreshToken(C, at(1001), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "fresh" });
    expect(await spendRefreshToken(Q, at(1002), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "reused" });
  });

  it("leaves a refresh token unspent when the caller's check refuses it, but a reuse is a reuse whatever the check says", async () => {
    const db = new FakeFirestore();
    await saveOAuthTokens([{ id: R1, token: aToken() }], db);
    expect(await spendRefreshToken(R1, at(1000), SIGN_IN_LIMITS.raceMs, db, () => "off")).toMatchObject({ state: "refused", reason: "off" });
    expect(db.raw(OAUTH_TOKENS, R1)!.usedAt).toBeNull();
    expect(await spendRefreshToken(R1, at(2000), SIGN_IN_LIMITS.raceMs, db, () => null)).toMatchObject({ state: "fresh" });
    expect(await spendRefreshToken(R1, at(3000), SIGN_IN_LIMITS.raceMs, db, () => "app")).toMatchObject({ state: "refused" });
    expect(db.raw(OAUTH_TOKENS, R1)!.racedAt ?? null).toBeNull();
    expect(await spendRefreshToken(R1, at(2000 + SIGN_IN_LIMITS.raceMs + 1), SIGN_IN_LIMITS.raceMs, db, () => "app")).toMatchObject({ state: "reused" });
  });

  it("gives one race only, and none once the token has expired", async () => {
    const db = new FakeFirestore();
    await saveOAuthTokens([{ id: R1, token: aToken() }], db);
    expect(await spendRefreshToken(R1, at(1000), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "fresh" });
    expect(await spendRefreshToken(R1, at(1001), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "race", token: { racedAt: at(1001).toISOString() } });
    expect(await spendRefreshToken(R1, at(1002), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "reused" });
    const R2 = fingerprint("ygr_two");
    const expiresAt = at(2000).toISOString();
    await saveOAuthTokens([{ id: R2, token: aToken({ expiresAt }) }], db);
    expect(await spendRefreshToken(R2, at(1999), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "fresh" });
    expect(await spendRefreshToken(R2, at(2000), SIGN_IN_LIMITS.raceMs, db)).toMatchObject({ state: "reused" });
  });

  it("refuses an expired, unknown or access token as a refresh token", async () => {
    const db = new FakeFirestore();
    await saveOAuthTokens([{ id: R1, token: aToken() }, { id: A1, token: aToken({ kind: "access" }) }], db);
    expect(await spendRefreshToken(R1, at(SIGN_IN_LIMITS.refreshIdleMs), SIGN_IN_LIMITS.raceMs, db)).toEqual({ state: "expired" });
    expect(await spendRefreshToken(A1, at(1000), SIGN_IN_LIMITS.raceMs, db)).toEqual({ state: "missing" });
    expect(await spendRefreshToken(fingerprint("ygr_none"), at(1000), SIGN_IN_LIMITS.raceMs, db)).toEqual({ state: "missing" });
  });

  it("removes one token, or every token of one connection and no other's", async () => {
    const db = new FakeFirestore();
    const mine = Array.from({ length: 5 }, (_, i) => ({ id: fingerprint(`ygr_${i}`), token: aToken() }));
    const theirs = { id: fingerprint("ygr_theirs"), token: aToken({ grantId: OTHER_GRANT }) };
    await saveOAuthTokens([...mine, theirs], db);
    expect(await deleteOAuthToken(mine[0]!.id, db)).toBe(true);
    expect(await deleteOAuthToken(mine[0]!.id, db)).toBe(false);
    expect(await deleteOAuthTokensOfGrant(GRANT, db)).toBe(4);
    expect(await getOAuthToken(theirs.id, db)).not.toBeNull();
    await expect(deleteOAuthTokensOfGrant("not-a-key", db)).rejects.toBeInstanceOf(TenantValidationError);
  });

  it("removes only one server's tokens of a connection when asked", async () => {
    const db = new FakeFirestore();
    const sites = { id: fingerprint("ygr_sites"), token: aToken() };
    const sitesAccess = { id: fingerprint("yga_sites"), token: aToken({ kind: "access" }) };
    const work = { id: fingerprint("ygr_work"), token: aToken({ server: "work" }) };
    await saveOAuthTokens([sites, sitesAccess, work], db);
    expect(await deleteOAuthTokensOfGrant(GRANT, db, "sites")).toBe(2);
    expect(await getOAuthToken(work.id, db)).not.toBeNull();
    await expect(deleteOAuthTokensOfGrant(GRANT, db, "products" as never)).rejects.toBeInstanceOf(TenantValidationError);
  });
});
