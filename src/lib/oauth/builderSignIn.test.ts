import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILDERS } from "@/lib/connect/builders";
import { getWorkKey, listWorkKeysByUser, revokeWorkKey } from "@/lib/tenant";
import { createRegisteredClient, saveClientDocument } from "@/lib/tenant/oauthClients";
import type { TenantContext } from "@/lib/tenant/types";
import { LUMEN_EU, LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { keyOpens, keyPermissions, type WorkKey } from "@/lib/work/keys/types";
import { checkAuthorizeRequest, openAllow, productsBuilderOf, type AllowPage, type CheckedRequest } from "./authorize";
import { readClientDocument } from "./clientMetadata";
import { consent, ConsentBodySchema, type ConsentResult } from "./consent";
import type { OAuthClient, SignInServer } from "./types";

// Lovable's AI signing in to YouGrow (Work task 85, LOVABLE_MCP_ENABLED): what makes it Lovable is the
// address its sign in goes back to, and that it names YouGrow's server by address, so only that one is
// offered Products, whatever an app calls itself. Made up apps and people, on the made up world: Lumen,
// owned by Nina.

const ISSUER = "https://app.example.test";
const LOVABLE = BUILDERS.lovable.signInReturn!;
const ELSEWHERE = "https://tools.example.test/callback";
const CHALLENGE = createHash("sha256").update("a".repeat(43)).digest("base64url");
const SWITCHES = ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "MCP_SIGN_IN_ENABLED", "API_V2_ENABLED", "LIFECYCLE_ENABLED", "LOVABLE_CONNECT_ENABLED", "LOVABLE_MCP_ENABLED"];

/** Lovable, as its sign in names itself: its id is its own page, which gives its name and where its sign ins go back to. */
const LOVABLE_APP: OAuthClient = {
  clientId: "https://api.lovable.dev/.well-known/oauth-client",
  kind: "document",
  name: "Lovable",
  redirectUris: [LOVABLE],
  host: "api.lovable.dev",
  createdAt: T0,
  usedAt: null,
};

/** An app that registered itself: it picks its own name, and lists where its sign ins go back to. */
const registered = (over: Partial<OAuthClient> = {}): OAuthClient => ({
  clientId: "ygc_anyappabcdefghijklm2",
  kind: "registered",
  name: "Lovable",
  redirectUris: [LOVABLE],
  host: null,
  createdAt: T0,
  usedAt: null,
  ...over,
});

let w: World;
let lines: Array<Record<string, unknown>>;

beforeEach(async () => {
  SWITCHES.forEach((s) => vi.stubEnv(s, "true"));
  __resetWorkKeyCaches();
  w = makeWorld();
  lines = [];
  await saveClientDocument(LOVABLE_APP, w.control);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const deps = () => ({
  db: w.control,
  now: () => new Date(T0),
  log: (l: Record<string, unknown>) => lines.push(l),
  scopeFor: (ctx: TenantContext) => import("@/lib/work/scope").then((m) => m.workScopeFor(ctx, w.deps)),
});

/** The app opens the Allow page, checked as the page checks it, for Nina. `byScope` names the server by its scope alone. */
async function open(o: { client?: OAuthClient; back?: string; server?: SignInServer; byScope?: boolean } = {}): Promise<AllowPage & { checked: CheckedRequest }> {
  const client = o.client ?? LOVABLE_APP;
  const server = o.server ?? "sites";
  const r = await checkAuthorizeRequest(
    { response_type: "code", client_id: client.clientId, redirect_uri: o.back ?? LOVABLE, code_challenge: CHALLENGE, code_challenge_method: "S256", ...(o.byScope ? { scope: server } : { resource: `${ISSUER}/api/mcp/${server}` }), state: "s" },
    { origins: [ISSUER], issuer: ISSUER },
    { db: w.control, now: () => new Date(T0) },
  );
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return { ...(await openAllow(r.request, PEOPLE.nina, { db: w.control, now: () => new Date(T0) })), checked: r.request };
}
/** The brand the tests connect, as the page lists it. */
const lumen = (page: AllowPage) => page.brands.find((b) => b.id === LUMEN_US);

/** Allow on that page, as its button sends it. */
const allow = (page: AllowPage, over: Record<string, unknown> = {}): Promise<ConsentResult> =>
  consent(ConsentBodySchema.parse({ request: page.request, brandId: LUMEN_US, access: "read_write", ...over }), { home: PEOPLE.nina, ctx: PEOPLE.nina, signedInAt: new Date(T0) }, ISSUER, deps());

const connections = async () => (await listWorkKeysByUser(NINA, w.control)).filter((k) => k.signIn);
const only = async (): Promise<WorkKey> => {
  const all = await connections();
  expect(all).toHaveLength(1);
  return all[0]!;
};
const REFUSED = { ok: false, status: 400, error: "invalid_input" };

describe("the sign in that goes back to Lovable", () => {
  // Lovable's page as it was on 31 Dec 2026, read as a sign in reads it. If Lovable moves the address, its sign ins
  // are refused while YouGrow keeps this copy, a day at most, then an ordinary app's until its builder entry has the new one.
  it("goes back to the address Lovable's own page gives", async () => {
    const page = {
      client_id: LOVABLE_APP.clientId,
      client_name: "Lovable",
      redirect_uris: ["https://api.lovable.dev/workspaces/connectors/mcp/oauth/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_uri: "https://lovable.dev",
      policy_uri: "https://lovable.dev/privacy",
      tos_uri: "https://lovable.dev/terms",
      software_id: "lovable",
      code_challenge_methods_used: ["S256"],
    };
    expect(await readClientDocument(LOVABLE_APP.clientId, { fetchPage: async () => Response.json(page), now: () => new Date(T0) })).toEqual({ ok: true, client: LOVABLE_APP });
  });

  it("is offered Products by Lovable's name, and Allow opens them on a connection marked as Lovable's", async () => {
    const page = await open();
    expect(page.products).toBe("Lovable");
    expect(page.brands.find((b) => b.id === LUMEN_US)?.products).toBeNull();
    expect((await allow(page, { products: true })).ok).toBe(true);
    const key = await only();
    expect(keyPermissions(key)).toEqual(["sites", "products"]);
    expect(key).toMatchObject({ app: "mcp_other", access: "read_write", signIn: { client: LOVABLE_APP.clientId, host: "api.lovable.dev", back: "api.lovable.dev", builder: "lovable" } });
    expect(lines.at(-1)).toMatchObject({ event: "oauth_allowed", builder: "lovable", products: true });
  });

  it.each([["is off", { products: false }], ["wasn't shown", {}]])("opens what any other app gets when the tick %s", async (_, over) => {
    expect((await allow(await open(), over)).ok).toBe(true);
    expect(keyPermissions(await only())).toEqual(["sites"]);
    expect(lines.at(-1)).toMatchObject({ builder: "lovable", products: false });
  });

  it("reads and checks, and proposes nothing, when the person picks Read only", async () => {
    await allow(await open(), { products: true, access: "read" });
    const key = await only();
    expect([key.access, keyOpens(key, "products")]).toEqual(["read", true]);
  });

  it("takes Products away when it's unticked later, and gives them back when it's ticked, on the one connection", async () => {
    await allow(await open(), { products: true });
    const again = await open();
    expect(again.brands.find((b) => b.id === LUMEN_US)).toMatchObject({ connected: ["sites"], products: true });
    expect(again.brands.find((b) => b.id === LUMEN_EU)).toMatchObject({ connected: [], products: null });
    await allow(again, { products: false });
    expect(keyPermissions(await only())).toEqual(["sites"]);
    const third = await open();
    expect(third.brands.find((b) => b.id === LUMEN_US)?.products).toBe(false);
    await allow(third, { products: true });
    expect(keyPermissions(await only())).toEqual(["sites", "products"]);
  });

  it("keeps Products as they were when it signs in to Work, where they aren't offered", async () => {
    await allow(await open(), { products: true });
    const work = await open({ server: "work" });
    expect(work.products).toBeNull();
    expect((await allow(work)).ok).toBe(true);
    expect(keyPermissions(await only())).toEqual(["work", "sites", "products"]);
    expect(await allow(await open({ server: "work" }), { products: true })).toEqual(REFUSED);
  });

  it("keeps Products off when they're unticked while a sign in to Work is on its way", async () => {
    await allow(await open(), { products: true });
    const [work, sites] = [await open({ server: "work" }), await open()];
    const store = w.control;
    const real = store.runTransaction.bind(store);
    // Work's Allow has found the connection, Products and all; Sites' Allow, unticked, goes through first.
    vi.spyOn(store, "runTransaction").mockImplementationOnce(async (fn) => {
      expect((await allow(sites, { products: false })).ok).toBe(true);
      return real(fn);
    });
    expect((await allow(work)).ok).toBe(true);
    expect(keyPermissions(await only())).toEqual(["work", "sites"]);
  });

  it("starts with the tick on after a sign in to Work alone, where nobody was asked", async () => {
    await allow(await open({ server: "work" }));
    expect(lumen(await open())).toMatchObject({ connected: ["work"], products: null });
  });

  it.each([true, false])("keeps the tick as it was sent (%s) when the connection is disconnected while the page is open", async (products) => {
    await allow(await open(), { products: true });
    const old = await only();
    const page = await open();
    const store = w.control;
    const real = store.runTransaction.bind(store);
    // Allow has found the connection; it is disconnected on Work keys just before Allow takes the page's request.
    vi.spyOn(store, "runTransaction").mockImplementationOnce(async (fn) => {
      await revokeWorkKey(old.id, { by: NINA, why: "not_needed", at: T0 }, store);
      return real(fn);
    });
    expect((await allow(page, { products })).ok).toBe(true);
    const live = (await connections()).filter((k) => k.revokedAt === null);
    expect(live.map((k) => [k.id === old.id, keyPermissions(k), k.signIn!.builder])).toEqual([[false, products ? ["sites", "products"] : ["sites"], "lovable"]]);
  });

  it.each(["LOVABLE_MCP_ENABLED", "LOVABLE_CONNECT_ENABLED", "LIFECYCLE_ENABLED"])("is refused for both servers while %s is off, however it names the server, and for a page left open", async (name) => {
    const before = await open();
    vi.stubEnv(name, "");
    for (const server of ["sites", "work"] as const) {
      for (const byScope of [false, true]) await expect(open({ server, byScope }), server).rejects.toThrow('"page":"builder_off"');
    }
    for (const over of [{ products: true }, { products: false }, {}]) expect(await allow(before, over)).toEqual({ ok: false, status: 400, error: "builder_off" });
    expect(await connections()).toHaveLength(0);
    // Nothing was used up: once it's on again, the same page works.
    vi.stubEnv(name, "true");
    expect((await allow(before, { products: true })).ok).toBe(true);
    expect(keyPermissions(await only())).toEqual(["sites", "products"]);
  });

  it("can still be cancelled from a page left open", async () => {
    const before = await open();
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    const r = await consent(ConsentBodySchema.parse({ request: before.request, deny: true }), { home: PEOPLE.nina, ctx: PEOPLE.nina, signedInAt: new Date(T0) }, ISSUER, deps());
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && new URL(r.redirect).searchParams.get("error")).toBe("access_denied");
  });

  it("is refused while the switch is off from anywhere on Lovable's site, whichever app asks", async () => {
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    for (const [i, back] of ["https://lovable.dev/oauth/callback", "https://api.lovable.dev/another/callback", LOVABLE.replace("lovable.dev", "lovable.dev.")].entries()) {
      const client = registered({ clientId: `ygc_movedabcdefghijklm2${i + 2}`, redirectUris: [back] });
      await createRegisteredClient(client, w.control);
      await expect(open({ client, back }), back).rejects.toThrow('"page":"builder_off"');
    }
  });

  it("leaves every other app as it was while the switch is off", async () => {
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    const other = registered({ clientId: "ygc_otherabcdefghijklm23", redirectUris: [ELSEWHERE] });
    await createRegisteredClient(other, w.control);
    expect((await allow(await open({ client: other, back: ELSEWHERE }))).ok).toBe(true);
    expect(keyPermissions(await only())).toEqual(["sites"]);
  });
});

describe("any other sign in", () => {
  it("is never offered Products, and is refused if it asks, whatever it calls itself", async () => {
    const lookalike = LOVABLE.replace("api.lovable.dev", "api.lovable.dev.example.test");
    const apps: OAuthClient[] = [
      registered({ clientId: "ygc_otherabcdefghijklm23", redirectUris: [ELSEWHERE] }),
      registered({ clientId: "ygc_lookalikeabcdefghi23", redirectUris: [lookalike] }),
      registered({ clientId: "ygc_otherpageabcdefghi23", redirectUris: [`${LOVABLE}/other`] }),
      registered({ clientId: "ygc_thiscomputerabcdef23", redirectUris: ["http://localhost/oauth/callback"] }),
    ];
    for (const client of apps) {
      await createRegisteredClient(client, w.control);
      const page = await open({ client, back: client.redirectUris[0] });
      expect(page.products, client.redirectUris[0]).toBeNull();
      expect(productsBuilderOf(page.checked)).toBeNull();
      expect(await allow(page, { products: true }), client.redirectUris[0]).toEqual(REFUSED);
    }
    expect(await connections()).toHaveLength(0);
    const page = await open({ client: apps[0], back: ELSEWHERE });
    expect((await allow(page)).ok).toBe(true);
    const key = await only();
    expect(keyPermissions(key)).toEqual(["sites"]);
    expect(key.signIn).not.toHaveProperty("builder");
    expect(lines.at(-1)).not.toHaveProperty("builder");
  });

  // Someone could add a server of theirs to Lovable that sends people here to sign in, and be handed the token.
  it("isn't Lovable when it goes back there but names no address of YouGrow's, so its token never opens Products", async () => {
    await allow(await open(), { products: true });
    const theirs = await only();
    for (const server of ["sites", "work"] as const) {
      const page = await open({ byScope: true, server });
      expect([page.checked.server, page.products, lumen(page)?.products]).toEqual([server, null, server === "sites" ? null : false]);
      expect(await allow(page, { products: true }), server).toEqual(REFUSED);
      expect((await allow(page)).ok).toBe(true);
    }
    const rest = (await connections()).filter((k) => k.id !== theirs.id);
    expect(rest.map((k) => [k.signIn!.builder, keyPermissions(k)])).toEqual([[undefined, ["work", "sites"]]]);
    expect(keyPermissions((await getWorkKey(theirs.id, w.control))!)).toEqual(["sites", "products"]);
  });

  it("isn't Lovable for an app whose own page is on Lovable's site, unless it goes back to Lovable's address", async () => {
    const client: OAuthClient = { ...LOVABLE_APP, clientId: "https://api.lovable.dev/another-app.json", redirectUris: [ELSEWHERE, LOVABLE] };
    await saveClientDocument(client, w.control);
    expect((await open({ client, back: ELSEWHERE })).products).toBeNull();
    expect((await open({ client })).products).toBe("Lovable");
  });

  // What is sent there reaches Lovable whoever asked, so the app's id doesn't matter, as its name doesn't.
  it("is Lovable's when it goes back there, for an app that registered itself too", async () => {
    await createRegisteredClient(registered(), w.control);
    expect((await open({ client: registered() })).products).toBe("Lovable");
  });

  it("never joins Lovable's connection, so an app that names both addresses gets no token that opens Products", async () => {
    const both = registered({ clientId: "ygc_bothabcdefghijklmn23", redirectUris: [ELSEWHERE, LOVABLE] });
    await createRegisteredClient(both, w.control);
    // First somewhere else, then back at Lovable with the tick, then somewhere else again.
    await allow(await open({ client: both, back: ELSEWHERE }));
    const [first] = await connections();
    const lovable = await open({ client: both });
    expect(lovable.brands.find((b) => b.id === LUMEN_US)).toMatchObject({ connected: [], products: null });
    await allow(lovable, { products: true });
    const after = await open({ client: both, back: ELSEWHERE });
    expect(after.brands.find((b) => b.id === LUMEN_US)).toMatchObject({ connected: ["sites"], products: false });
    await allow(after);
    const all = await connections();
    expect(all).toHaveLength(2);
    expect(keyPermissions((await getWorkKey(first!.id, w.control))!)).toEqual(["sites"]);
    const theirs = all.find((k) => k.signIn!.builder === "lovable")!;
    expect(theirs.id).not.toBe(first!.id);
    expect(keyPermissions(theirs)).toEqual(["sites", "products"]);
    // Every code names the connection made for the address it was sent to, so no token crosses over.
    const codes = (w.control.dump("oauth_codes") as Array<{ kind: string; redirectUri: string; grantId: string | null }>).filter((c) => c.kind === "code");
    expect(codes.map((c) => [c.redirectUri, c.grantId]).sort()).toEqual([[LOVABLE, theirs.id], [ELSEWHERE, first!.id], [ELSEWHERE, first!.id]].sort());
  });

  it("gives a connection made before this nothing new: Lovable's next sign in makes its own", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { app: "mcp_other", hint: "none", sessions: false, permissions: ["sites"], signIn: { client: LOVABLE_APP.clientId, host: "api.lovable.dev", back: "api.lovable.dev" } });
    const [old] = await connections();
    await allow(await open(), { products: true });
    expect(keyPermissions((await getWorkKey(old!.id, w.control))!)).toEqual(["sites"]);
    expect((await connections()).map((k) => k.signIn!.builder ?? null).sort()).toEqual(["lovable", null].sort());
  });
});
