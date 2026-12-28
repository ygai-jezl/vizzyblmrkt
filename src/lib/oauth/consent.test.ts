import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listWorkKeysByUser, revokeWorkKey, WORK_KEYS } from "@/lib/tenant";
import { saveClientDocument, getOAuthClient } from "@/lib/tenant/oauthClients";
import { getOAuthCode } from "@/lib/tenant/oauthCodes";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import type { TenantContext } from "@/lib/tenant/types";
import { openAllow, type CheckedRequest } from "./authorize";
import { consent, ConsentBodySchema, connectionName, type ConsentSession } from "./consent";
import { CODE_PREFIX, fingerprint, newSecret, REQUEST_PREFIX, SIGN_IN_LIMITS, type OAuthClient, type SignInServer } from "./types";

// Allow and Cancel (website builder 9) on a made up world: Lumen, owned by Nina, with Lumen Notes
// (Sam a member) and Lumen Europe. Every app and address is example data.
const ISSUER = "https://app.example.test";
const APP_ID = "https://editor.example.test/oauth/client.json";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

let w: World;
let lines: Array<Record<string, unknown>>;

const app: OAuthClient = {
  clientId: APP_ID,
  kind: "document",
  name: "Example Editor",
  redirectUris: ["http://localhost/callback"],
  host: "editor.example.test",
  createdAt: T0,
  usedAt: null,
};

const checked = (server: SignInServer = "sites", over: Partial<CheckedRequest> = {}): CheckedRequest => ({
  client: app,
  redirectUri: "http://localhost:51234/callback",
  challenge: CHALLENGE,
  server,
  byAddress: true,
  state: "st-1",
  ...over,
});

const minutesAgo = (m: number) => new Date(Date.parse(T0) - m * 60_000);

function session(ctx: TenantContext | null, home: TenantContext = PEOPLE.nina, signedInAt = minutesAgo(2)): ConsentSession {
  return { home, ctx, signedInAt };
}

const deps = () => ({ db: w.control, now: () => new Date(T0), log: (l: Record<string, unknown>) => lines.push(l), scopeFor: (ctx: TenantContext) => import("@/lib/work/scope").then((m) => m.workScopeFor(ctx, w.deps)) });

async function open(server: SignInServer = "sites", home: TenantContext = PEOPLE.nina, over: Partial<CheckedRequest> = {}): Promise<string> {
  return (await openAllow(checked(server, over), home, { db: w.control, now: () => new Date(T0) })).request;
}

const allow = (request: string, brandId = LUMEN_US, access: "read" | "read_write" = "read_write") => ConsentBodySchema.parse({ request, brandId, access });

function answer(r: Awaited<ReturnType<typeof consent>>): URLSearchParams {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  const u = new URL(r.redirect);
  expect(u.origin + u.pathname).toBe("http://localhost:51234/callback");
  return u.searchParams;
}

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_MCP_ENABLED", "true");
  vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
  __resetWorkKeyCaches();
  w = makeWorld();
  lines = [];
  await saveClientDocument(app, w.control);
});
afterEach(() => vi.unstubAllEnvs());

describe("what Allow takes", () => {
  it("is the page's request with a brand and access, or a Cancel", () => {
    const request = newSecret(REQUEST_PREFIX);
    expect(ConsentBodySchema.safeParse({ request, brandId: LUMEN_US, access: "read" }).success).toBe(true);
    expect(ConsentBodySchema.safeParse({ request, deny: true }).success).toBe(true);
    expect(ConsentBodySchema.safeParse({ request }).success).toBe(false);
    expect(ConsentBodySchema.safeParse({ request, brandId: LUMEN_US }).success).toBe(false);
    expect(ConsentBodySchema.safeParse({ request: newSecret(CODE_PREFIX), deny: true }).success).toBe(false);
    expect(ConsentBodySchema.safeParse({ request: `ygq_${"a".repeat(49)}`, deny: true }).success).toBe(false);
    expect(ConsentBodySchema.safeParse({ request, deny: true, userId: NINA }).success).toBe(false);
    expect(ConsentBodySchema.safeParse({ request, deny: false }).success).toBe(false);
  });
});

describe("Cancel", () => {
  it("sends the app access_denied with its state and the issuer, and connects nothing", async () => {
    const request = await open();
    const p = answer(await consent(ConsentBodySchema.parse({ request, deny: true }), session(null), ISSUER, deps()));
    expect(p.get("error")).toBe("access_denied");
    expect(p.get("state")).toBe("st-1");
    expect(p.get("iss")).toBe(ISSUER);
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
  });
});

describe("Allow", () => {
  it("makes a connection for the app, the person and the brand, and sends the app a one time code", async () => {
    const request = await open();
    const p = answer(await consent(allow(request), session(PEOPLE.nina), ISSUER, deps()));
    const code = p.get("code")!;
    expect(code).toMatch(/^ygo_[A-Za-z0-9_-]{43}[0-9A-Za-z]{6}$/);
    expect(p.get("state")).toBe("st-1");
    expect(p.get("iss")).toBe(ISSUER);

    const [key] = await listWorkKeysByUser(NINA, w.control);
    expect(key).toMatchObject({
      userId: NINA,
      brandId: LUMEN_US,
      name: "Example Editor",
      app: "mcp_other",
      access: "read_write",
      hint: "none",
      sessions: false,
      transcripts: false,
      permissions: ["sites"],
      signIn: { client: APP_ID, host: "editor.example.test", back: "localhost" },
      expiresAt: new Date(Date.parse(T0) + SIGN_IN_LIMITS.connectionMs).toISOString(),
    });
    expect(key!.hash).toMatch(/^[0-9a-f]{64}$/);

    const kept = await getOAuthCode(fingerprint(code), w.control);
    expect(kept).toMatchObject({ kind: "code", grantId: key!.id, redirectUri: "http://localhost:51234/callback", challenge: CHALLENGE, server: "sites", userId: NINA, usedAt: null });
    expect(JSON.stringify(w.control.dump("oauth_codes"))).not.toContain(code);
    expect((await getOAuthClient(APP_ID, w.control))?.usedAt).toBe(T0);
    expect(lines).toEqual([expect.objectContaining({ event: "oauth_allowed", keyId: key!.id, server: "sites", app: "editor.example.test", joined: false })]);
  });

  it("works once: the same request again is refused", async () => {
    const request = await open();
    expect((await consent(allow(request), session(PEOPLE.nina), ISSUER, deps())).ok).toBe(true);
    expect(await consent(allow(request), session(PEOPLE.nina), ISSUER, deps())).toEqual({ ok: false, status: 400, error: "request_gone" });
    expect(await consent(ConsentBodySchema.parse({ request, deny: true }), session(null), ISSUER, deps())).toEqual({ ok: false, status: 400, error: "request_gone" });
  });

  it("refuses a request older than 10 minutes, and one made for someone else", async () => {
    const old = await open();
    w.at(new Date(Date.parse(T0) + SIGN_IN_LIMITS.requestMs).toISOString());
    expect(await consent(allow(old), session(PEOPLE.nina), ISSUER, { ...deps(), now: () => new Date(Date.parse(T0) + SIGN_IN_LIMITS.requestMs) })).toMatchObject({ ok: false, error: "request_gone" });
    const ninas = await open();
    expect(await consent(allow(ninas), session(PEOPLE.sam, PEOPLE.sam), ISSUER, deps())).toMatchObject({ ok: false, error: "request_gone" });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
  });

  it("refuses a brand the person can't open, and a sign in from before the page's 10 minutes", async () => {
    expect(await consent(allow(await open(), LUMEN_EU), session(null), ISSUER, deps())).toEqual({ ok: false, status: 403, error: "not_your_brand" });
    expect(await consent(allow(await open(), LUMEN_EU), session(PEOPLE.nina), ISSUER, deps())).toEqual({ ok: false, status: 403, error: "not_your_brand" });
    expect(await consent(allow(await open()), session(PEOPLE.nina, PEOPLE.nina, minutesAgo(11)), ISSUER, deps())).toEqual({ ok: false, status: 401, error: "sign_in_again" });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
  });

  it("keeps the request after a refusal the person can fix, so the same page works on a second try", async () => {
    const request = await open();
    expect(await consent(allow(request, LUMEN_EU), session(PEOPLE.nina), ISSUER, deps())).toMatchObject({ ok: false, error: "not_your_brand" });
    expect(answer(await consent(allow(request), session(PEOPLE.nina), ISSUER, deps())).get("code")).toBeTruthy();
    expect(await consent(allow(request), session(PEOPLE.nina), ISSUER, deps())).toMatchObject({ ok: false, error: "request_gone" });
  });

  it("takes the request on Cancel, so it can't Allow afterwards", async () => {
    const request = await open();
    answer(await consent({ request, deny: true }, session(PEOPLE.nina), ISSUER, deps()));
    expect(await consent(allow(request), session(PEOPLE.nina), ISSUER, deps())).toMatchObject({ ok: false, error: "request_gone" });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
  });

  it("lets a member connect with their own role, as a key would", async () => {
    const request = await open("sites", PEOPLE.sam);
    const p = answer(await consent(allow(request), session(PEOPLE.sam, PEOPLE.sam), ISSUER, deps()));
    expect(p.get("code")).toBeTruthy();
    const [stored] = w.control.dump(WORK_KEYS) as Array<{ userId: string }>;
    expect(stored!.userId).toBe(SAM);
  });

  it("is Read only when the person picks it, or the brand's plan has no keys that write back", async () => {
    answer(await consent(allow(await open(), LUMEN_US, "read"), session(PEOPLE.nina), ISSUER, deps()));
    expect((w.control.dump(WORK_KEYS) as Array<{ access: string }>)[0]!.access).toBe("read");

    w = makeWorld();
    await saveClientDocument(app, w.control);
    vi.stubEnv("PLANS_ENABLED", "true");
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), orgPlan: "free" });
    answer(await consent(allow(await open()), session(PEOPLE.nina), ISSUER, deps()));
    expect((w.control.dump(WORK_KEYS) as Array<{ access: string }>)[0]!.access).toBe("read");
  });

  it("joins the second server to the same connection, with the access chosen this time", async () => {
    answer(await consent(allow(await open("sites")), session(PEOPLE.nina), ISSUER, deps()));
    const p = answer(await consent(allow(await open("work"), LUMEN_US, "read"), session(PEOPLE.nina), ISSUER, deps()));
    const keys = await listWorkKeysByUser(NINA, w.control);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ permissions: ["work", "sites"], access: "read" });
    expect((await getOAuthCode(fingerprint(p.get("code")!), w.control))?.grantId).toBe(keys[0]!.id);
    expect(lines.at(-1)).toMatchObject({ joined: true, server: "work" });
  });

  it("makes a new connection in another brand, and never joins someone else's", async () => {
    answer(await consent(allow(await open()), session(PEOPLE.nina), ISSUER, deps()));
    answer(await consent(allow(await open(), LUMEN_EU), session(PEOPLE.ninaEu), ISSUER, deps()));
    answer(await consent(allow(await open("sites", PEOPLE.sam)), session(PEOPLE.sam, PEOPLE.sam), ISSUER, deps()));
    expect(w.control.dump(WORK_KEYS)).toHaveLength(3);
  });

  it("stops at 20 live connections a person and 200 an organisation, apart from keys", async () => {
    for (let i = 0; i < 5; i += 1) await storedKey(w.control, NINA, LUMEN_US);
    for (let i = 0; i < SIGN_IN_LIMITS.perPerson; i += 1) {
      await storedKey(w.control, NINA, i % 2 ? LUMEN_US : LUMEN_EU, { app: "mcp_other", hint: "none", sessions: false, permissions: ["sites"], signIn: { client: `https://app${i}.example.test/c.json`, host: `app${i}.example.test`, back: "localhost" } });
    }
    const full = await open();
    expect(await consent(allow(full), session(PEOPLE.nina), ISSUER, deps())).toEqual({ ok: false, status: 409, error: "connections_full_person" });
    // Disconnecting one frees a place, and the same page works.
    const [one] = (await listWorkKeysByUser(NINA, w.control)).filter((k) => k.signIn);
    await revokeWorkKey(one!.id, { by: NINA, why: "not_needed", at: T0 }, w.control);
    expect((await consent(allow(full), session(PEOPLE.nina), ISSUER, deps())).ok).toBe(true);
    const sams = await open("sites", PEOPLE.sam);
    expect((await consent(allow(sams), session(PEOPLE.sam, PEOPLE.sam), ISSUER, deps())).ok).toBe(true);
  });

  it("refuses when the app's page can't be read any more, or the server was turned off", async () => {
    const request = await open();
    w.control.seed("oauth_clients", fingerprint(APP_ID), { ...app, createdAt: "2026-11-18T09:00:00.000Z", ttlAt: new Date(T0) });
    expect(await consent(allow(request), session(PEOPLE.nina), ISSUER, { ...deps(), fetchPage: async () => new Response("", { status: 500 }), pageReadsFull: async () => false })).toMatchObject({ ok: false, error: "request_gone" });
    await saveClientDocument(app, w.control);
    const other = await open();
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect(await consent(allow(other), session(PEOPLE.nina), ISSUER, deps())).toMatchObject({ ok: false, error: "request_gone" });
  });
});

describe("a connection's name", () => {
  it("is the app's own name, else its checked host, else words", () => {
    expect(connectionName({ name: "Example Editor", host: "editor.example.test" })).toBe("Example Editor");
    expect(connectionName({ name: "", host: "editor.example.test" })).toBe("editor.example.test");
    expect(connectionName({ name: "", host: null })).toBe("An app with no name");
  });
});
