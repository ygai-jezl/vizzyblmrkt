import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRegisteredClient, saveClientDocument } from "@/lib/tenant/oauthClients";
import { createOAuthCode } from "@/lib/tenant/oauthCodes";
import { getOAuthToken, saveOAuthTokens } from "@/lib/tenant/oauthTokens";
import type { TenantContext } from "@/lib/tenant/types";
import { listWorkKeysByUser } from "@/lib/tenant";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedConnection } from "@/lib/work/testing/keys";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { __resetWorkKeyCaches, actingKeyNow, authenticateWorkKey } from "@/lib/work/keys/auth";
import { listWorkKeys } from "@/lib/work/keys/service";
import type { WorkKey } from "@/lib/work/keys/types";
import { checkAuthorizeRequest, openAllow } from "./authorize";
import { consent, ConsentBodySchema, type ConsentResult } from "./consent";
import { tokenAnswer } from "./tokens";
import { CODE_PREFIX, fingerprint, newSecret, REFRESH_TOKEN_PREFIX, SIGN_IN_LIMITS, type OAuthClient, type SignInServer } from "./types";
import { LOVABLE_KEY_NEXT, PAGE_REFUSAL_NEXT, PAGE_REFUSALS, pageRefusalNext } from "./words";

// Lovable's AI connects with a key (Work task 85), so YouGrow takes no sign in that goes back to Lovable's
// site, and a connection made by one has ended wherever it could be used. Every other app signs in as it
// did. Made up apps and people, on the made up world: Lumen, owned by Nina.

const ISSUER = "https://app.example.test";
/** Where Lovable's own page said its sign ins go back to, on 31 Dec 2026. */
const LOVABLE = "https://api.lovable.dev/workspaces/connectors/mcp/oauth/callback";
const ELSEWHERE = "https://tools.example.test/callback";
const VERIFIER = "a".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
/** What a key for Lovable's AI needs on, in the order a copy turns them on. */
const KEY_ON = ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "API_V2_ENABLED", "LIFECYCLE_ENABLED", "LOVABLE_CONNECT_ENABLED", "LOVABLE_MCP_ENABLED"];
/** Each way to have Lovable's AI off while apps may sign in: one of its own switches, or the products it reads. */
const LOVABLE_OFF = ["LOVABLE_MCP_ENABLED", "LOVABLE_CONNECT_ENABLED", "LIFECYCLE_ENABLED"];

/** Lovable, as its sign in names itself: its id is its own page, which gives its name and where its sign ins go back to. */
const LOVABLE_APP: OAuthClient = { clientId: "https://api.lovable.dev/.well-known/oauth-client", kind: "document", name: "Lovable", redirectUris: [LOVABLE], host: "api.lovable.dev", createdAt: T0, usedAt: null };
/** An app that registered itself: it picks its own name, and lists where its sign ins go back to. */
const registered = (id: string, redirectUris: string[]): OAuthClient => ({ clientId: id, kind: "registered", name: "Lovable", redirectUris, host: null, createdAt: T0, usedAt: null });
const EDITOR = registered("ygc_editorabcdefghijkl23", [ELSEWHERE]);

let w: World;

beforeEach(async () => {
  [...KEY_ON, "MCP_SIGN_IN_ENABLED"].forEach((s) => vi.stubEnv(s, "true"));
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
  __resetWorkKeyCaches();
  w = makeWorld();
  await saveClientDocument(LOVABLE_APP, w.control);
  await createRegisteredClient(EDITOR, w.control);
});
afterEach(() => vi.unstubAllEnvs());

const at = () => new Date(T0);
const ask = (o: { client?: OAuthClient; back?: string; server?: SignInServer; byScope?: boolean } = {}) => {
  const client = o.client ?? LOVABLE_APP;
  const server = o.server ?? "sites";
  return checkAuthorizeRequest(
    { response_type: "code", client_id: client.clientId, redirect_uri: o.back ?? client.redirectUris[0]!, code_challenge: CHALLENGE, code_challenge_method: "S256", ...(o.byScope ? { scope: server } : { resource: `${ISSUER}/api/mcp/${server}` }) },
    { origins: [ISSUER], issuer: ISSUER },
    { db: w.control, now: at },
  );
};
const connections = async () => (await listWorkKeysByUser(NINA, w.control)).filter((k) => k.signIn);
/** Allow or Cancel on a page that opened, as its buttons send it. */
const press = (request: string, body: Record<string, unknown> = { brandId: LUMEN_US, access: "read_write" }): Promise<ConsentResult> =>
  consent(ConsentBodySchema.parse({ request, ...body }), { home: PEOPLE.nina, ctx: PEOPLE.nina, signedInAt: at() }, ISSUER, {
    db: w.control,
    now: at,
    log: () => {},
    scopeFor: (ctx: TenantContext) => import("@/lib/work/scope").then((m) => m.workScopeFor(ctx, w.deps)),
  });
/** An Allow page for Nina, kept as it is once the request is checked. */
const openFor = async (client: OAuthClient, redirectUri: string, server: SignInServer = "sites") =>
  (await openAllow({ client, redirectUri, challenge: CHALLENGE, server, state: "s" }, PEOPLE.nina, { db: w.control, now: at })).request;

describe("a sign in that goes back to Lovable", () => {
  it("is refused on the page before anyone is asked anything, for both servers, and says to make a key", async () => {
    for (const server of ["sites", "work"] as const) {
      for (const byScope of [false, true]) expect(await ask({ server, byScope }), `${server} ${byScope}`).toEqual({ ok: false, page: "lovable_key" });
    }
    expect(w.control.dump("oauth_codes")).toEqual([]);
    expect(PAGE_REFUSALS.lovable_key).toBe("Lovable connects to YouGrow with a key, not by signing in, so nothing was sent back to it.");
    expect(pageRefusalNext("lovable_key")).toBe(LOVABLE_KEY_NEXT);
    expect(pageRefusalNext("bad_return")).toBe(PAGE_REFUSAL_NEXT);
  });

  it("is refused with any of its switches off too, without sending anyone to make a key that can't be made", async () => {
    for (const off of LOVABLE_OFF) {
      vi.stubEnv(off, "");
      for (const server of ["sites", "work"] as const) expect(await ask({ server }), `${off} ${server}`).toEqual({ ok: false, page: "builder_off" });
      vi.stubEnv(off, "true");
    }
  });

  it("is refused from anywhere on Lovable's site, whichever app asks and whatever it calls itself", async () => {
    const backs = [LOVABLE, `${LOVABLE}/other`, `${LOVABLE}?next=x`, "https://lovable.dev/oauth/callback", "https://new.api.lovable.dev/x", "https://API.Lovable.dev/x", LOVABLE.replace("lovable.dev", "lovable.dev."), LOVABLE.replace("lovable.dev", "lovable.dev:444")];
    for (const [i, back] of backs.entries()) {
      const client = registered(`ygc_movedabcdefghijklm2${"abcdefgh"[i]}`, [back]);
      await createRegisteredClient(client, w.control);
      expect(await ask({ client }), back).toEqual({ ok: false, page: "lovable_key" });
    }
  });

  it("is refused for an app that lists another address too, which signs in there as any app does", async () => {
    const both = registered("ygc_bothabcdefghijklmn23", [ELSEWHERE, LOVABLE]);
    await createRegisteredClient(both, w.control);
    expect(await ask({ client: both, back: LOVABLE })).toEqual({ ok: false, page: "lovable_key" });
    expect(await ask({ client: both, back: ELSEWHERE })).toMatchObject({ ok: true });
  });

  it("can only be cancelled from a page opened before this, which makes no connection", async () => {
    for (const mcp of ["true", ""]) {
      vi.stubEnv("LOVABLE_MCP_ENABLED", mcp);
      for (const server of ["sites", "work"] as const) expect(await press(await openFor(LOVABLE_APP, LOVABLE, server)), `${mcp} ${server}`).toEqual({ ok: false, status: 400, error: "builder_off" });
    }
    expect(await connections()).toEqual([]);
    const cancelled = await press(await openFor(LOVABLE_APP, LOVABLE), { deny: true });
    expect(cancelled.ok && new URL(cancelled.redirect).searchParams.get("error")).toBe("access_denied");
  });
});

describe("any other app", () => {
  it("signs in as it did, whether Lovable's AI is on or off, and is never refused for a name or an address like Lovable's", async () => {
    const backs = [ELSEWHERE, "http://localhost:51234/callback", "https://api.lovable.dev.example.test/cb", "https://notlovable.dev/cb", "https://fernhill.lovable.app/cb", "https://tools.example.test/lovable.dev"];
    for (const mcp of ["true", ""]) {
      vi.stubEnv("LOVABLE_MCP_ENABLED", mcp);
      for (const [i, back] of backs.entries()) {
        const client = registered(`ygc_otherabcdefghijkl${mcp ? "2" : "3"}2${"abcdefgh"[i]}`, [back]);
        await createRegisteredClient(client, w.control);
        for (const server of ["sites", "work"] as const) expect(await ask({ client, server }), `${back} ${server}`).toMatchObject({ ok: true, request: { redirectUri: back, server } });
        expect((await press(await openFor(client, back))).ok, back).toBe(true);
      }
    }
    expect(await connections()).toHaveLength(backs.length * 2);
  });
});

describe("a connection Lovable made by signing in before this", () => {
  /** As it was kept: with the mark of the builder its sign in was for, or from before there was one. */
  const LOVABLE_SIGN_IN = { client: LOVABLE_APP.clientId, host: "api.lovable.dev", back: "api.lovable.dev" };
  const KINDS: Array<[string, NonNullable<WorkKey["signIn"]>, boolean]> = [
    ["Lovable's, marked", { ...LOVABLE_SIGN_IN, builder: "lovable" }, false],
    ["Lovable's, from before the mark", LOVABLE_SIGN_IN, false],
    ["another app's", { client: EDITOR.clientId, host: null, back: "tools.example.test" }, true],
  ];
  const made = (signIn: NonNullable<WorkKey["signIn"]>, server: SignInServer = "sites") =>
    storedConnection(w.control, NINA, LUMEN_US, server, { key: { permissions: ["work", "sites", ...(signIn.builder ? (["products"] as const) : [])], signIn }, token: { clientId: signIn.client } });
  const auth = { account: async () => ({ disabled: false, tenantId: null, role: null }), now: at };
  const logged: string[] = [];
  const post = (body: Record<string, string>, now = at) =>
    tokenAnswer(new Request(`${ISSUER}/oauth/token`, { method: "POST", headers: { host: "app.example.test", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() }), { db: w.control, now, log: (l) => void logged.push(String(l.event)), limited: async () => false });

  it.each(KINDS)("takes a call on either server, or refuses it (%s)", async (_, signIn, works) => {
    for (const mcp of ["true", ""]) {
      vi.stubEnv("LOVABLE_MCP_ENABLED", mcp);
      for (const server of ["sites", "work"] as const) {
        const { header } = await made(signIn, server);
        expect(await authenticateWorkKey(header, { ...auth, controlDb: w.control }, { signIn: server }), `${server} ${mcp}`).toMatchObject(works ? { ok: true, via: "sign_in" } : { ok: false, status: 401, error: "sign_in_ended" });
      }
    }
  });

  it.each(KINDS)("renews its tokens, or doesn't (%s)", async (_, signIn, works) => {
    const { key } = await made(signIn);
    const refresh = newSecret(REFRESH_TOKEN_PREFIX);
    await saveOAuthTokens([{ id: fingerprint(refresh), token: { kind: "refresh", grantId: key.id, clientId: signIn.client, server: "sites", createdAt: T0, expiresAt: new Date(at().getTime() + SIGN_IN_LIMITS.refreshIdleMs).toISOString(), usedAt: null, parent: null } }], w.control);
    const r = await post({ grant_type: "refresh_token", refresh_token: refresh, client_id: signIn.client });
    expect([r.status, ((await r.json()) as { error?: string }).error]).toEqual(works ? [200, undefined] : [400, "invalid_grant"]);
  });

  it("keeps its record as it was when its token comes back again and again, and no one is told it was stolen", async () => {
    const { key } = await made(KINDS[0]![1]);
    const refresh = newSecret(REFRESH_TOKEN_PREFIX);
    await saveOAuthTokens([{ id: fingerprint(refresh), token: { kind: "refresh", grantId: key.id, clientId: LOVABLE_APP.clientId, server: "sites", createdAt: T0, expiresAt: new Date(at().getTime() + SIGN_IN_LIMITS.refreshIdleMs).toISOString(), usedAt: null, parent: null } }], w.control);
    logged.length = 0;
    for (const minutes of [0, 5, 10]) expect((await post({ grant_type: "refresh_token", refresh_token: refresh, client_id: LOVABLE_APP.clientId }, () => new Date(at().getTime() + minutes * 60_000))).status).toBe(400);
    expect(logged).toEqual(["oauth_refresh_reused_ended"]);
    expect(await getOAuthToken(fingerprint(refresh), w.control)).toBeNull();
    expect((await connections()).map((k) => [k.revokedAt, k.revokedWhy])).toEqual([[key.revokedAt, key.revokedWhy]]);
  });

  /** A code an app holds for a connection, and what trading it answers. */
  const trade = async (signIn: NonNullable<WorkKey["signIn"]>, redirectUri: string) => {
    const { key } = await made(signIn);
    const code = newSecret(CODE_PREFIX);
    await createOAuthCode(
      fingerprint(code),
      { kind: "code", clientId: signIn.client, redirectUri, challenge: CHALLENGE, server: "sites", state: null, userId: NINA, grantId: key.id, createdAt: T0, expiresAt: new Date(at().getTime() + SIGN_IN_LIMITS.codeMs).toISOString(), usedAt: null },
      w.control,
    );
    const r = await post({ grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: signIn.client, redirect_uri: redirectUri });
    return [r.status, ((await r.json()) as { error?: string }).error];
  };
  it.each(KINDS)("trades a code it was already given, or doesn't (%s)", async (_, signIn, works) => {
    expect(await trade(signIn, works ? ELSEWHERE : LOVABLE)).toEqual(works ? [200, undefined] : [400, "invalid_grant"]);
  });

  it("trades no code that went to Lovable, even one for a connection the same app made from elsewhere", async () => {
    expect(await trade(KINDS[2]![1], LOVABLE)).toEqual([400, "invalid_grant"]);
  });

  it.each(KINDS)("sends a page with a pass it already holds, or doesn't (%s)", async (_, signIn, works) => {
    const { key } = await made(signIn);
    expect(await actingKeyNow(key.id, "sites", { ...auth, controlDb: w.control })).toMatchObject(works ? { ok: true } : { ok: false, status: 401, error: "sign_in_ended" });
  });

  it("is never joined: the same app signing in from elsewhere gets a connection of its own, which works", async () => {
    const both = registered("ygc_bothabcdefghijklmn23", [ELSEWHERE, LOVABLE]);
    await createRegisteredClient(both, w.control);
    const old = await made({ client: both.clientId, host: null, back: "api.lovable.dev" });
    const allowed = await press(await openFor(both, ELSEWHERE));
    const code = allowed.ok ? new URL(allowed.redirect).searchParams.get("code")! : "";
    expect((await post({ grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: both.clientId, redirect_uri: ELSEWHERE })).status).toBe(200);
    expect((await connections()).map((k) => [k.id === old.key.id, k.signIn!.back]).sort()).toEqual([[false, "tools.example.test"], [true, "api.lovable.dev"]]);
  });

  it("isn't on Work keys, for its person or the owners, and takes no place among the 20", async () => {
    for (let i = 0; i < SIGN_IN_LIMITS.perPerson; i += 1) await made(KINDS[i % 2]![1]);
    const listed = async (who: TenantContext) => {
      const r = await listWorkKeys(await w.scope(who), { ...w.deps, controlDb: w.control, now: at } as never);
      if (!r.ok) throw new Error(r.error);
      return [r.value.apps!.length, r.value.everyone?.apps?.length ?? null, r.value.yours.length];
    };
    expect(await listed(PEOPLE.nina)).toEqual([0, 0, 0]);
    expect((await press(await openFor(EDITOR, ELSEWHERE))).ok).toBe(true);
    expect(await listed(PEOPLE.nina)).toEqual([1, 0, 0]);
  });
});
