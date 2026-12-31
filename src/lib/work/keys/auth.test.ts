import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkKey, getWorkKey, revokeWorkKey } from "@/lib/tenant";
import { widenSignInConnection } from "@/lib/tenant/workKeys";
import type { LiveAccount } from "@/lib/auth/liveAccount";
import { isLoopsOperator } from "@/lib/loops/operators";
import { workScopeFor } from "../scope";
import { LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG, SAM } from "../testing/fixtures";
import { LEO, makeWorld, T0, type World } from "../testing/world";
import { __resetWorkKeyCaches, authenticateWorkKey, forgetWorkKey, noteWorkKeyUse, type WorkKeyAuthDeps } from "./auth";
import { storedConnection, storedKey, storedToken } from "../testing/keys";
import { REFRESH_TOKEN_PREFIX, newSecret } from "@/lib/oauth/types";
import { newWorkKey, workKeyChecksum, workKeyHash, workKeyHint } from "./token";
import { keyPermissions, type WorkKey } from "./types";

// A Work key's calls, on a made up world (src/lib/work/testing/world.ts): Lumen, owned by Nina, with
// Lumen Notes in the United States and Lumen Europe; Fernhill Plants. Keys are made by the code
// (newWorkKey, through storedKey), never written out whole in a file.

let w: World;
let accounts: Record<string, LiveAccount | null>;
let deps: WorkKeyAuthDeps;

beforeEach(() => {
  __resetWorkKeyCaches();
  w = makeWorld();
  accounts = {};
  // An account nobody set here is a live one with no claims; null is one Auth doesn't have.
  deps = { controlDb: w.control, now: () => w.deps.now!(), account: vi.fn(async (uid: string) => (uid in accounts ? accounts[uid]! : { disabled: false, tenantId: null, role: null })) };
  // Sam is a member of Lumen Notes; Leo an admin of Lumen Europe (the world gives everyone admin rows).
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
});
afterEach(() => vi.unstubAllEnvs());

const aKey = (userId: string, brandId: string, over: Partial<WorkKey> = {}) => storedKey(w.control, userId, brandId, over);

/** This key's id with another key's secret: a good format and checksum, so only the hash check can refuse it. */
function wrongSecret(token: string): string {
  const body = `${token.slice(0, 25)}${newWorkKey().token.slice(25, 68)}`;
  return `Bearer ${body}${workKeyChecksum(body)}`;
}

describe("a key's format", () => {
  it("refuses a malformed key, a bad checksum or no Bearer header without reading anything", async () => {
    const { token } = await aKey(NINA, LUMEN_US);
    const calls = w.control.collectionCalls("work_keys");
    for (const header of [null, "", "Basic abc", `Bearer ${token.slice(0, -1)}`, `Bearer ${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`]) {
      expect(await authenticateWorkKey(header, deps)).toEqual({ ok: false, status: 401, error: "key_invalid", message: expect.any(String) });
    }
    expect(w.control.collectionCalls("work_keys")).toBe(calls);
  });
});

describe("a key's secret and state", () => {
  it("answers an unknown id and a wrong secret the same", async () => {
    const { token } = await aKey(NINA, LUMEN_US);
    const unknown = await authenticateWorkKey(`Bearer ${newWorkKey().token}`, deps);
    const wrong = await authenticateWorkKey(wrongSecret(token), deps);
    expect(unknown).toEqual({ ok: false, status: 401, error: "key_invalid", message: "That Work key isn't one Work knows. Make a new one on Work keys, then connect it again in your own terminal." });
    expect(wrong).toEqual(unknown);
  });

  it("says a key expired or was revoked only once its secret matched", async () => {
    const expired = await aKey(NINA, LUMEN_US, { expiresAt: "2026-11-20T08:00:00.000Z" });
    expect(await authenticateWorkKey(expired.header, deps)).toMatchObject({ ok: false, status: 401, error: "key_expired" });
    expect(await authenticateWorkKey(wrongSecret(expired.token), deps)).toMatchObject({ error: "key_invalid" });

    const revoked = await aKey(NINA, LUMEN_US);
    await revokeWorkKey(revoked.key.id, { by: NINA, why: "lost", at: T0 }, w.control);
    expect(await authenticateWorkKey(revoked.header, deps)).toMatchObject({ ok: false, status: 401, error: "key_revoked" });
    expect(await authenticateWorkKey(wrongSecret(revoked.token), deps)).toMatchObject({ error: "key_invalid" });
  });
});

describe("the person and the brand, read live", () => {
  it("acts as the person, with their role from their row, and carries no address", async () => {
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "nina@lumen.example");
    const { header, key } = await aKey(NINA, LUMEN_US);
    const r = await authenticateWorkKey(header, deps);
    expect(r).toMatchObject({ ok: true, key: { id: key.id } });
    if (!r.ok) throw new Error("refused");
    expect(r.ctx).toEqual({ tenantId: LUMEN_US, region: "us", userId: NINA, role: "admin", source: "work_key" });
    expect(r.brand.id).toBe(LUMEN_US);
    // No address, so a key is never a loops operator in K.
    expect(isLoopsOperator(r.ctx)).toBe(false);
    // The account is read too, for a turned off one.
    expect(deps.account).toHaveBeenCalledWith(NINA);
  });

  it("stops a key whose person has a row on the brand but whose account is turned off, or gone from Auth", async () => {
    const { header } = await aKey(SAM, LUMEN_US);
    accounts[SAM] = { disabled: true, tenantId: "ten_other_home", role: "admin" };
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: false, status: 401, error: "account_disabled" });
    __resetWorkKeyCaches();
    accounts[SAM] = null;
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: false, status: 403, error: "not_on_team" });
  });

  it("reads the account at most once a minute, as the key", async () => {
    const { header } = await aKey(SAM, LUMEN_US);
    await authenticateWorkKey(header, deps);
    await authenticateWorkKey(header, deps);
    expect(deps.account).toHaveBeenCalledTimes(1);
    w.at("2026-11-20T09:01:01.000Z");
    await authenticateWorkKey(header, deps);
    expect(deps.account).toHaveBeenCalledTimes(2);
  });

  it("checks the brand they first signed in with by their account's claims now", async () => {
    const { header } = await aKey("uid_home", LUMEN_US);
    accounts.uid_home = { disabled: false, tenantId: LUMEN_US, role: "admin" };
    const r = await authenticateWorkKey(header, deps);
    expect(r).toMatchObject({ ok: true, ctx: { userId: "uid_home", role: "admin" } });
    expect(deps.account).toHaveBeenCalledWith("uid_home");
    __resetWorkKeyCaches();
    accounts.uid_home = { disabled: false, tenantId: LUMEN_US, role: null };
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: true, ctx: { role: "member" } });
  });

  it("stops a key whose person has no row and whose claims name another brand, or who Auth doesn't know", async () => {
    const { header } = await aKey("uid_gone", LUMEN_US);
    accounts.uid_gone = { disabled: false, tenantId: "ten_fernhill", role: "admin" };
    expect(await authenticateWorkKey(header, deps)).toEqual({ ok: false, status: 403, error: "not_on_team", message: expect.any(String) });
    __resetWorkKeyCaches();
    accounts.uid_gone = null;
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ status: 403, error: "not_on_team" });
  });

  it("stops a key whose account is turned off", async () => {
    const { header } = await aKey("uid_off", LUMEN_US);
    accounts.uid_off = { disabled: true, tenantId: LUMEN_US, role: "admin" };
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: false, status: 401, error: "account_disabled" });
  });

  it("stops a key whose brand is suspended or gone", async () => {
    const { header } = await aKey(NINA, LUMEN_US);
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), status: "suspended" });
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: false, status: 403, error: "brand_unavailable" });
    const gone = await aKey(NINA, "ten_nowhere");
    expect(await authenticateWorkKey(gone.header, deps)).toMatchObject({ ok: false, status: 403, error: "brand_unavailable" });
  });

  it("throws when the control plane can't be read, so the caller answers 503 and decides nothing", async () => {
    const { header } = await aKey(NINA, LUMEN_US);
    const broken = { ...deps, controlDb: { collection: () => { throw new Error("UNAVAILABLE"); }, runTransaction: async () => { throw new Error("UNAVAILABLE"); } } };
    await expect(authenticateWorkKey(header, broken as unknown as WorkKeyAuthDeps)).rejects.toThrow("UNAVAILABLE");
  });
});

describe("the key's cache", () => {
  it("reads a key once a minute, an unknown id every 10 seconds, and forgets a key on revoke", async () => {
    const { header, key } = await aKey(NINA, LUMEN_US);
    const reads = () => w.control.collectionCalls("work_keys");
    await authenticateWorkKey(header, deps);
    const after = reads();
    await authenticateWorkKey(header, deps);
    expect(reads()).toBe(after);
    w.at("2026-11-20T09:01:01.000Z");
    await authenticateWorkKey(header, deps);
    expect(reads()).toBe(after + 1);

    // Revoked, then forgotten here: the next call reads it again and hears it was revoked.
    await revokeWorkKey(key.id, { by: NINA, why: "lost", at: T0 }, w.control);
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: true });
    forgetWorkKey(key.id);
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: false, error: "key_revoked" });
  });

  it("keeps an unknown id unknown for 10 seconds", async () => {
    const made = newWorkKey();
    const header = `Bearer ${made.token}`;
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ error: "key_invalid" });
    await createWorkKey(
      { id: made.keyId, userId: NINA, brandId: LUMEN_US, name: "Laptop", app: "script", access: "read", hash: workKeyHash(made.keyId, made.secret), hint: workKeyHint(made.secret), createdAt: T0, expiresAt: "2027-02-18T09:00:00.000Z", lastUsedAt: null, lastTool: null, today: null, revokedAt: null, revokedBy: null, revokedWhy: null, revokedMark: null },
      w.control,
    );
    w.at("2026-11-20T09:00:09.000Z");
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ error: "key_invalid" });
    w.at("2026-11-20T09:00:11.000Z");
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: true });
  });

  it("notes the last use at most every 15 minutes, and keeps the cache in step", async () => {
    const { header, key } = await aKey(NINA, LUMEN_US);
    const first = await authenticateWorkKey(header, deps);
    if (!first.ok) throw new Error("refused");
    await noteWorkKeyUse(first.key, "get_task", deps);
    expect(await getWorkKey(key.id, w.control)).toMatchObject({ lastUsedAt: T0, lastTool: "get_task" });
    const again = await authenticateWorkKey(header, deps);
    if (!again.ok) throw new Error("refused");
    expect(again.key.lastTool).toBe("get_task");
    w.at("2026-11-20T09:10:00.000Z");
    await noteWorkKeyUse(again.key, "save_plan", deps);
    expect((await getWorkKey(key.id, w.control))?.lastTool).toBe("get_task");
  });
});

describe("Work's view through a key", () => {
  const scopeOf = async (header: string) => {
    const r = await authenticateWorkKey(header, deps);
    if (!r.ok) throw new Error(r.error);
    const s = await workScopeFor(r.ctx, w.deps, { actor: { kind: "coding_agent", keyId: r.key.id, app: r.key.app, session: null } });
    if (!s.ok) throw new Error(s.why);
    return s.scope;
  };

  it("sees what its person sees: an owner both regions, a member their brand only, and no loop lines", async () => {
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "nina@lumen.example");
    const owner = await scopeOf((await aKey(NINA, LUMEN_US)).header);
    // An owner's agent sees what they see, but deletes, imports and counts for operators never.
    expect(owner).toMatchObject({ organisationId: ORG, owner: true, view: "organisation", operator: false, canDelete: false, canImport: false, actor: { kind: "coding_agent", app: "claude_code" } });
    expect(owner.brands.map((b) => b.region).sort()).toEqual(["eu", "us"]);
    const member = await scopeOf((await aKey(SAM, LUMEN_US)).header);
    expect(member).toMatchObject({ owner: false, view: "brand", canDelete: false });
    expect(member.brands.map((b) => b.id)).toEqual([LUMEN_US]);
  });

  it("follows a brand move with no change to the key", async () => {
    const { header, key } = await aKey(LEO, LUMEN_EU);
    expect((await scopeOf(header)).organisationId).toBe(ORG);
    // Lumen Europe moves into Fernhill's organisation.
    w.control.seed("tenants", LUMEN_EU, { ...w.control.raw("tenants", LUMEN_EU), organisationId: OTHER_ORG });
    w.control.seed("organisations", OTHER_ORG, { ...w.control.raw("organisations", OTHER_ORG), brandIds: ["ten_fernhill", LUMEN_EU] });
    w.control.seed("organisations", ORG, { ...w.control.raw("organisations", ORG), brandIds: [LUMEN_US] });
    const moved = await scopeOf(header);
    // Fernhill's organisation has no owners, so Leo, an admin of one of its two brands, sees his brand.
    expect(moved).toMatchObject({ organisationId: OTHER_ORG, view: "brand" });
    expect(moved.brands.map((b) => b.id)).toEqual([LUMEN_EU]);
    expect(await getWorkKey(key.id, w.control)).toEqual(key);
  });
});

describe("a sign in token (website builder 9)", () => {
  beforeEach(() => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
  });
  const tokenReads = () => w.control.collectionCalls("oauth_tokens");
  const SIGNED_OUT = { ok: false, status: 401, error: "sign_in_ended", message: "This app's sign in has ended, or it was disconnected on Work keys. Sign in again from the app." };

  it("acts as the connection's person on the server the token is for, and says it came by sign in", async () => {
    const { header, key } = await storedConnection(w.control, SAM, LUMEN_US, "sites");
    const r = await authenticateWorkKey(header, deps, { signIn: "sites" });
    expect(r).toMatchObject({ ok: true, via: "sign_in", key: { id: key.id } });
    if (!r.ok) throw new Error("refused");
    expect(r.ctx).toEqual({ tenantId: LUMEN_US, region: "us", userId: SAM, role: "member", source: "work_key" });
    // A key still says it came by key.
    expect(await authenticateWorkKey((await aKey(NINA, LUMEN_US)).header, deps, { signIn: "sites" })).toMatchObject({ ok: true, via: "key" });
  });

  it("refuses a token for the other server", async () => {
    const { header } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    expect(await authenticateWorkKey(header, deps, { signIn: "work" })).toEqual(SIGNED_OUT);
  });

  it("is a string that isn't a key, reading nothing, while the switch is off or the door takes keys only", async () => {
    const { header } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    const reads = tokenReads();
    expect(await authenticateWorkKey(header, deps)).toMatchObject({ ok: false, status: 401, error: "key_invalid" });
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toMatchObject({ ok: false, status: 401, error: "key_invalid" });
    expect(tokenReads()).toBe(reads);
  });

  it("refuses an unknown token, an expired one, a refresh token and one shaped wrong, all the same", async () => {
    const { key } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    const unknown = `Bearer ${newSecret("yga_")}`;
    const expired = `Bearer ${await storedToken(w.control, key.id, "sites", { expiresAt: "2026-11-20T08:59:59.000Z" })}`;
    const refreshKind = `Bearer ${await storedToken(w.control, key.id, "sites", { kind: "refresh" })}`;
    for (const header of [unknown, expired, refreshKind]) expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toEqual(SIGNED_OUT);
    // A refresh token's own shape is no token to call with, so it's a string that isn't a key.
    expect(await authenticateWorkKey(`Bearer ${newSecret(REFRESH_TOKEN_PREFIX)}`, deps, { signIn: "sites" })).toMatchObject({ error: "key_invalid" });
  });

  it("refuses a token that names a key rather than a connection, or another app's connection", async () => {
    const plain = await aKey(NINA, LUMEN_US, { permissions: ["work", "sites"] });
    const onKey = `Bearer ${await storedToken(w.control, plain.key.id, "sites")}`;
    expect(await authenticateWorkKey(onKey, deps, { signIn: "sites" })).toEqual(SIGNED_OUT);
    const { key } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    const otherApp = `Bearer ${await storedToken(w.control, key.id, "sites", { clientId: "https://other.example.test/client.json" })}`;
    expect(await authenticateWorkKey(otherApp, deps, { signIn: "sites" })).toEqual(SIGNED_OUT);
  });

  it("stops within a minute of a disconnect on another instance, and at once on this one", async () => {
    const { header, key } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toMatchObject({ ok: true });
    await revokeWorkKey(key.id, { by: NINA, why: "not_needed", at: T0 }, w.control);
    w.at("2026-11-20T09:00:30.000Z");
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toMatchObject({ ok: true });
    w.at("2026-11-20T09:01:01.000Z");
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toEqual(SIGNED_OUT);

    const next = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    expect(await authenticateWorkKey(next.header, deps, { signIn: "sites" })).toMatchObject({ ok: true });
    await revokeWorkKey(next.key.id, { by: NINA, why: "not_needed", at: T0 }, w.control);
    forgetWorkKey(next.key.id);
    expect(await authenticateWorkKey(next.header, deps, { signIn: "sites" })).toEqual(SIGNED_OUT);
  });

  it("ends with its connection's year, and a token outliving it is refused", async () => {
    const { header } = await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { expiresAt: "2026-11-20T09:30:00.000Z" } });
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toMatchObject({ ok: true });
    w.at("2026-11-20T09:30:00.000Z");
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toEqual(SIGNED_OUT);
  });

  it("takes a token for a server the connection was just joined to, though the connection was cached before", async () => {
    const { header, key } = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toMatchObject({ ok: true });
    await widenSignInConnection(key.id, { server: "work", access: "read_write" }, w.control);
    const work = `Bearer ${await storedToken(w.control, key.id, "work")}`;
    expect(await authenticateWorkKey(work, deps, { signIn: "work" })).toMatchObject({ ok: true, via: "sign_in" });
    // A token for a server the connection doesn't open is refused, read fresh or not.
    const lone = await storedConnection(w.control, NINA, LUMEN_US, "sites");
    const stray = `Bearer ${await storedToken(w.control, lone.key.id, "work")}`;
    expect(await authenticateWorkKey(stray, deps, { signIn: "work" })).toEqual(SIGNED_OUT);
  });

  it("holds what the person chose this time at once, for the token that sign in gave, though another instance took it", async () => {
    const { header, key } = await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { permissions: ["sites", "products"] } });
    const opens = async (h: string) => {
      const r = await authenticateWorkKey(h, deps, { signIn: "sites" });
      return r.ok ? [r.key.access, ...keyPermissions(r.key)] : r.error;
    };
    const [before, after] = [["read_write", "sites", "products"], ["read", "sites"]];
    expect(await opens(header)).toEqual(before);
    // Signed in again on another instance: Products off and Read only. This one isn't told.
    await widenSignInConnection(key.id, { server: "sites", access: "read", products: false }, w.control);
    const next = `Bearer ${await storedToken(w.control, key.id, "sites", { createdAt: "2026-11-20T09:00:10.000Z" })}`;
    w.at("2026-11-20T09:00:20.000Z");
    expect(await opens(header)).toEqual(before);
    const reads = w.control.collectionCalls("work_keys");
    expect(await opens(next)).toEqual(after);
    // Read again once, then cached for every token of the connection.
    expect(await opens(next)).toEqual(after);
    expect(await opens(header)).toEqual(after);
    expect(w.control.collectionCalls("work_keys")).toBe(reads + 1);
  });

  it("checks the person and the brand live, as for a key", async () => {
    const { header } = await storedConnection(w.control, SAM, LUMEN_US, "sites");
    accounts[SAM] = { disabled: true, tenantId: null, role: null };
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toMatchObject({ ok: false, status: 401, error: "account_disabled" });
    __resetWorkKeyCaches();
    accounts[SAM] = null;
    w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: "uid_nobody", tenantId: "ten_none", role: "member", joinedAt: T0 });
    expect(await authenticateWorkKey(header, deps, { signIn: "sites" })).toMatchObject({ ok: false, status: 403, error: "not_on_team" });
  });

  it("acts only in the brand the person allowed", async () => {
    const eu = await storedConnection(w.control, LEO, LUMEN_EU, "sites");
    const r = await authenticateWorkKey(eu.header, deps, { signIn: "sites" });
    if (!r.ok) throw new Error("refused");
    expect(r.ctx.tenantId).toBe(LUMEN_EU);
    expect(r.brand.id).toBe(LUMEN_EU);
  });
});
