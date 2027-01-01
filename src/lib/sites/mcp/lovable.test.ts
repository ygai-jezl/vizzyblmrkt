import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProductConnection } from "@/lib/connect/adminApi";
import { BUILDERS } from "@/lib/connect/builders";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { __resetConnectionCaches } from "@/lib/connect/connectionAuth";
import { LOVABLE_EDGE_FUNCTION, LOVABLE_FILES, LOVABLE_FUNCTION, LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { checkAuthorizeRequest, openAllow } from "@/lib/oauth/authorize";
import { consent, ConsentBodySchema } from "@/lib/oauth/consent";
import { tokenAnswer } from "@/lib/oauth/tokens";
import { saveClientDocument } from "@/lib/tenant/oauthClients";
import type { TenantContext } from "@/lib/tenant/types";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { WORK_KEY_ACCESS_LABEL, type WorkKey } from "@/lib/work/keys/types";
import { handleWorkMcp } from "@/lib/work/keys/http";
import { revokeWorkKey } from "@/lib/tenant";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedConnection, storedKey } from "@/lib/work/testing/keys";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { tagHtml } from "../tagVerify";
import { LOVABLE_PRODUCTS_TOOLS, PROPOSALS_PER_DAY, PRODUCTS_TOOLS } from "./connect";
import { handleSitesMcp, type SitesMcpDeps } from "./server";
import { LOVABLE_PRODUCTS_INSTRUCTIONS, LOVABLE_PRODUCTS_WORDS, PRODUCTS_FOR, PRODUCTS_WORDS, SHARED_DAILY_CAP, SITES_CALL_WORDS, SITES_INSTRUCTIONS, SITES_WRITE_WORDS } from "./words";

// The Products tools for Lovable's AI (Work task 85, LOVABLE_MCP_ENABLED), on the made up Work world. It
// calls with a key made for Lovable. Nina is an admin of Lumen Notes (US) and Lumen Europe, Sam a member
// of Lumen Notes. Base44's own tests are in connect.test.ts.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let deps: SitesMcpDeps;

/** Lovable's own app: its id is a page about itself, and it goes back to the same host. */
const LOVABLE_APP = { client: "https://api.lovable.dev/.well-known/oauth-client", host: "api.lovable.dev", back: "api.lovable.dev" };

const HOST = "app.lumen.test";
const ORIGIN = `https://${HOST}`;
const PRODUCTS = ["get_connect_kit", "check_connection", "propose_catalog"];
const LOVABLE_ON = ["LOVABLE_MCP_ENABLED", "LOVABLE_CONNECT_ENABLED"];
const BASE44_ON = ["BASE44_MCP_ENABLED", "BASE44_CONNECT_ENABLED"];

const ctxOf = (tenantId: string, region: "us" | "eu"): TenantContext => ({ tenantId, region, source: "idtoken", role: "admin", email: "nina@example.com", userId: NINA });

async function rpc(header: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Body> {
  const r = await handleSitesMcp(
    new Request(`${ORIGIN}/api/mcp/sites`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, authorization: header, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    deps,
  );
  return (await r.json()) as Body;
}
async function tool(header: string, name: string, args: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Body> {
  const r = await rpc(header, "tools/call", { name, arguments: args }, headers);
  if (r.error) throw new Error(`rpc error: ${r.error.message}`);
  return r.result.isError ? { refused: r.result.content[0].text } : r.result.structuredContent;
}
/** Whether calling it answers that there is no such tool. */
const unknown = async (header: string, name: string) =>
  (await rpc(header, "tools/call", { name, arguments: { steps: [{ id: "a", label: "A" }] } })).error?.message === `Unknown tool: ${name}`;
const listed = async (header: string) => (await rpc(header, "tools/list")).result.tools as Body[];
const names = async (header: string) => (await listed(header)).map((t) => t.name as string);
const instructions = async (header: string) =>
  (await rpc(header, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })).result.instructions as string;

/** A key made for Lovable, as Work keys and the product's Integration guide make one. */
const lovable = async (userId = NINA, over: Partial<WorkKey> = {}) =>
  (await storedKey(w.control, userId, LUMEN_US, { name: "Lovable", app: "lovable", permissions: ["sites", "products"], sessions: false, ...over })).header;
/** A connection an app signed in for, as consent makes one, with a token that outlives the test. */
const signedIn = async (signIn: NonNullable<WorkKey["signIn"]>, permissions: WorkKey["permissions"] = ["sites", "products"]) =>
  (await storedConnection(w.control, NINA, LUMEN_US, "sites", { key: { name: "App", permissions, signIn }, token: { clientId: signIn.client, expiresAt: "2099-12-31T09:00:00.000Z" } })).header;
const base44 = async () => (await storedKey(w.control, NINA, LUMEN_US, { app: "base44", permissions: ["sites", "products"], sessions: false })).header;

/** A product connection made the way Connect a product makes one. */
async function connect(name: string, o: { builtWith?: "base44" | "lovable" | null; tenantId?: string; region?: "us" | "eu" } = {}) {
  const region = o.region ?? "us";
  const r = await createProductConnection(ctxOf(o.tenantId ?? LUMEN_US, region), { name, kind: "custom", builtWith: o.builtWith === undefined ? "lovable" : o.builtWith }, { origin: ORIGIN, db: w.dbOf(region) });
  expect(r.status).toBe(201);
  return r.body as { connection: { id: string; keyId: string }; secret: string };
}
const stored = (id: string) => w.us.raw("product_connections", id) as Body;

beforeEach(() => {
  __resetWorkKeyCaches();
  __resetConnectionCaches();
  for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "API_V2_ENABLED", "LIFECYCLE_ENABLED", "SITES_PAGES_ENABLED", "MCP_SIGN_IN_ENABLED", ...LOVABLE_ON, ...BASE44_ON]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECT_SECRET_ENC_KEY", "unit-test-connect-root-key-rotate-me");
  w = makeWorld(new Date().toISOString());
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  deps = { ...w.deps, account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })), limit: async () => false, log: () => {} };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("who gets Lovable's Products tools", () => {
  it("is a key made for Lovable: its own three, once each, and the instructions that go with them", async () => {
    const l = await lovable();
    const tools = await listed(l);
    for (const name of PRODUCTS) {
      const got = tools.filter((t) => t.name === name);
      expect(got.map((t) => t.description), name).toEqual([LOVABLE_PRODUCTS_TOOLS.find((t) => t.name === name)!.description]);
    }
    expect(JSON.stringify(tools.filter((t) => PRODUCTS.includes(t.name)))).not.toContain("Base44");
    expect(await instructions(l)).toBe(`${SITES_INSTRUCTIONS} ${LOVABLE_PRODUCTS_INSTRUCTIONS}`);
    // Base44's AI keeps its own.
    const b = await base44();
    expect((await listed(b)).filter((t) => PRODUCTS.includes(t.name)).map((t) => t.description)).toEqual(PRODUCTS_TOOLS.map((t) => t.description));
    expect(await instructions(b)).toBe(`${SITES_INSTRUCTIONS} ${PRODUCTS_FOR.base44!.instructions}`);
  });

  it("gives a Lovable key with Products left unticked the Sites tools only", async () => {
    await connect("Fern care");
    const l = await lovable(NINA, { permissions: ["sites"] });
    const all = await names(l);
    expect(all).toContain("get_page_kit");
    for (const name of PRODUCTS) {
      expect(all).not.toContain(name);
      expect(await tool(l, name, { steps: [{ id: "a", label: "A" }] }), name).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.noProducts });
    }
    expect(await instructions(l)).toBe(SITES_INSTRUCTIONS);
  });

  it("gives an app that signed in the Sites tools only, whatever it calls itself", async () => {
    await connect("Fern care");
    const l = await signedIn({ client: "https://lovable.example/app.json", host: "lovable.example", back: "lovable.example" });
    const all = await names(l);
    expect(all).toContain("get_page_kit");
    for (const name of PRODUCTS) {
      expect(all).not.toContain(name);
      expect(await tool(l, name, { steps: [{ id: "a", label: "A" }] }), name).toEqual({ refused: PRODUCTS_WORDS.noProducts });
    }
    expect(await instructions(l)).toBe(SITES_INSTRUCTIONS);
  });

  it.each(LOVABLE_ON)("has no tools at all with %s off, says why, and leaves Base44's key alone", async (k) => {
    await connect("Fern care");
    await connect("Fern shop", { builtWith: "base44" });
    const l = await lovable();
    const b = await base44();
    const before = await names(b);
    vi.stubEnv(k, "");
    expect(await names(l)).toEqual([]);
    expect(await instructions(l)).toBe(KEY_CALL_MESSAGES.lovable_off);
    for (const name of ["get_brand", ...PRODUCTS]) expect(await tool(l, name), name).toEqual({ refused: KEY_CALL_MESSAGES.lovable_off });
    expect(await names(b)).toEqual(before);
    expect((await tool(b, "check_connection")).app.name).toBe("Fern shop");
    vi.stubEnv(k, "true");
    vi.stubEnv(BASE44_ON[0]!, "");
    expect(await names(l)).toEqual(expect.arrayContaining(PRODUCTS));
    expect(await instructions(b)).toBe(KEY_CALL_MESSAGES.base44_off);
  });

  it("is never let into Work, and is refused once it's revoked or has run out", async () => {
    await connect("Fern care");
    const key = { app: "lovable", permissions: ["sites", "products"], sessions: false } as Partial<WorkKey>;
    const post = (path: string, header: string) =>
      new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: HOST, authorization: header }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    const work = (await (await handleWorkMcp(post("/api/mcp/work", await lovable()), deps)).json()) as Body;
    expect(work.result.tools).toEqual([]);
    const revoked = await storedKey(w.control, NINA, LUMEN_US, key);
    await revokeWorkKey(revoked.key.id, { by: NINA, why: "not_needed", at: new Date().toISOString() }, w.control);
    const old = await storedKey(w.control, NINA, LUMEN_US, { ...key, expiresAt: new Date(Date.now() - 1000).toISOString() });
    for (const [header, error] of [[revoked.header, "key_revoked"], [old.header, "key_expired"]] as const) {
      const r = await handleSitesMcp(post("/api/mcp/sites", header), deps);
      expect(r.status, error).toBe(401);
      expect(((await r.json()) as Body).error).toBe(error);
    }
  });

  it("keeps its Sites tools with lifecycle journeys off, which its own three need", async () => {
    await connect("Fern care");
    const l = await lovable();
    vi.stubEnv("LIFECYCLE_ENABLED", "");
    const all = await names(l);
    expect(all).toContain("get_page_kit");
    for (const name of PRODUCTS) expect(all).not.toContain(name);
    expect(await instructions(l)).toBe(SITES_INSTRUCTIONS);
    // A chat that listed them before can still call one: they're gone, and it never hears to make a Base44 key.
    for (const name of PRODUCTS) expect(await unknown(l, name), name).toBe(true);
  });

  it("are unknown tools to a connection marked for a builder this version doesn't know, which keeps the Sites tools", async () => {
    await connect("Fern care");
    const l = await signedIn({ client: "ygc_bolt", host: null, back: "bolt.example", builder: "bolt" });
    const all = await names(l);
    expect(all).toContain("get_page_kit");
    for (const name of PRODUCTS) {
      expect(all).not.toContain(name);
      expect(await unknown(l, name), name).toBe(true);
    }
    expect((await tool(l, "list_ideas")).ideas).toBeTruthy();
    expect(await instructions(l)).toBe(SITES_INSTRUCTIONS);
  });

  it("are unknown tools to every other key when no builder's AI is on", async () => {
    await connect("Fern care");
    for (const k of [LOVABLE_ON[0]!, BASE44_ON[0]!]) vi.stubEnv(k, "");
    expect(await unknown((await storedKey(w.control, NINA, LUMEN_US, { app: "cursor", permissions: ["sites"], sessions: false })).header, "check_connection")).toBe(true);
  });

  it("work with Base44's AI off, and Base44's with Lovable's off", async () => {
    await connect("Fern care");
    await connect("Fern shop", { builtWith: "base44" });
    vi.stubEnv(BASE44_ON[0]!, "");
    expect((await tool(await lovable(), "check_connection")).app.name).toBe("Fern care");
    // Any other key hears Lovable's words, the only ones left.
    expect(await tool((await storedKey(w.control, NINA, LUMEN_US, { app: "cursor", permissions: ["sites"], sessions: false })).header, "check_connection")).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.noProducts });
    vi.stubEnv(BASE44_ON[0]!, "true");
    vi.stubEnv(LOVABLE_ON[0]!, "");
    expect((await tool(await base44(), "check_connection")).app.name).toBe("Fern shop");
  });

  it("a member's and a Read only key read and check, and can't propose", async () => {
    await connect("Fern care");
    for (const l of [await lovable(SAM), await lovable(NINA, { access: "read" })]) {
      expect((await tool(l, "check_connection")).app.name).toBe("Fern care");
      expect((await tool(l, "get_connect_kit")).app.name).toBe("Fern care");
    }
    const steps = [{ id: "first_plant", label: "Add your first plant" }];
    expect(await tool(await lovable(SAM), "propose_catalog", { steps })).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.adminPropose });
    // It hears what a person can do in Lovable, and before it's asked: the tool isn't listed.
    const read = await lovable(NINA, { access: "read" });
    expect(await names(read)).not.toContain("propose_catalog");
    expect(await tool(read, "propose_catalog", { steps })).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.readOnly });
    expect(await instructions(read)).toBe(`${SITES_INSTRUCTIONS} ${LOVABLE_PRODUCTS_INSTRUCTIONS} ${LOVABLE_PRODUCTS_WORDS.readOnly}`);
    expect(LOVABLE_PRODUCTS_WORDS.readOnly).toContain(`makes a new key with ${WORK_KEY_ACCESS_LABEL.read_write}`);
    expect(w.us.dump("repo_analyses")).toHaveLength(0);
  });

  it("says the same once the brand's plan only reads, and Base44's AI still hears about its key", async () => {
    await connect("Fern care");
    await connect("Fern shop", { builtWith: "base44" });
    const [l, b] = [await lovable(), await base44()];
    const b44 = (await storedKey(w.control, NINA, LUMEN_US, { app: "base44", permissions: ["sites", "products"], sessions: false, access: "read" })).header;
    const steps = [{ id: "a", label: "A" }];
    expect(await instructions(l)).toBe(`${SITES_INSTRUCTIONS} ${LOVABLE_PRODUCTS_INSTRUCTIONS}`);
    expect(await tool(b44, "propose_catalog", { steps })).toEqual({ refused: KEY_CALL_MESSAGES.read_only });
    expect(await instructions(b44)).toBe(`${SITES_INSTRUCTIONS} ${PRODUCTS_FOR.base44!.instructions}`);
    vi.stubEnv("PLANS_ENABLED", "true");
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), orgPlan: "free" });
    expect(await names(l)).not.toContain("propose_catalog");
    expect(await tool(l, "propose_catalog", { steps })).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.readOnly });
    expect(await instructions(l)).toBe(`${SITES_INSTRUCTIONS} ${LOVABLE_PRODUCTS_INSTRUCTIONS} ${LOVABLE_PRODUCTS_WORDS.readOnly}`);
    expect(await tool(b, "propose_catalog", { steps })).toEqual({ refused: KEY_CALL_MESSAGES.plan_read_only });
    expect(await instructions(b)).toBe(`${SITES_INSTRUCTIONS} ${PRODUCTS_FOR.base44!.instructions}`);
  });
});

describe("whose products each builder's AI sees", () => {
  it("is its own builder's in its own brand, by any name or id it asks for", async () => {
    const mine = await connect("Fern care");
    const b44 = await connect("Fern shop", { builtWith: "base44" });
    const plain = await connect("Website", { builtWith: null });
    const eu = await connect("Europe app", { tenantId: LUMEN_EU, region: "eu" });
    const other = await connect("Someone else's app", { tenantId: "ten_other" });
    const [l, b] = [await lovable(), await base44()];
    expect((await tool(l, "get_connect_kit")).app.id).toBe(mine.connection.id);
    expect((await tool(b, "get_connect_kit")).app.id).toBe(b44.connection.id);
    for (const ref of [b44, plain, eu, other].flatMap((c, i) => [c.connection.id, ["Fern shop", "Website", "Europe app", "Someone else's app"][i]!])) {
      for (const name of PRODUCTS) {
        const r = await tool(l, name, { app: ref, ...(name === "propose_catalog" ? { steps: [{ id: "a", label: "A" }] } : {}) });
        expect(r.refused, `${name} ${ref}`).toBe(`${LOVABLE_PRODUCTS_WORDS.appMissing} Fern care (${mine.connection.id}).`);
      }
    }
    expect((await tool(b, "get_connect_kit", { app: mine.connection.id })).refused).toBe(`${PRODUCTS_WORDS.appMissing} Fern shop (${b44.connection.id}).`);
    expect(w.us.dump("repo_analyses")).toHaveLength(0);
  });

  it("says how to connect one when there is none, leaving out a revoked one, and asks which when there are two", async () => {
    const gone = await connect("Old app");
    w.us.seed("product_connections", gone.connection.id, { ...stored(gone.connection.id), status: "revoked" });
    await connect("Fern shop", { builtWith: "base44" });
    const l = await lovable();
    expect(await tool(l, "get_connect_kit")).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.noApp });
    const [a, b] = [await connect("Fern care"), await connect("Fern club")];
    expect((await tool(l, "check_connection")).refused).toBe(`${LOVABLE_PRODUCTS_WORDS.whichApp} Fern care (${a.connection.id}), Fern club (${b.connection.id}).`);
    expect((await tool(l, "check_connection", { app: "fern CLUB" })).app.id).toBe(b.connection.id);
  });

  it("follows Built with when a person changes it, and takes nothing from Base44's header", async () => {
    const a = await connect("Fern care");
    const l = await lovable();
    const from = { "x-base44-app-id": "64b0c0ffee0000000000abcd" };
    w.us.seed("product_connections", a.connection.id, { ...stored(a.connection.id), builtWith: { platform: "lovable", appId: "64b0c0ffee0000000000beef", by: "chosen", at: T0 } });
    __resetConnectionCaches();
    expect((await tool(l, "check_connection", {}, from)).app.id).toBe(a.connection.id);
    w.us.seed("product_connections", a.connection.id, { ...stored(a.connection.id), builtWith: { platform: "base44", appId: null, by: "chosen", at: T0 } });
    __resetConnectionCaches();
    expect(await tool(l, "check_connection")).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.noApp });
  });
});

describe("what Lovable's AI is given", () => {
  it("is the key id, the secret's name, both functions' names and the prompt a person would paste, never the secret", async () => {
    const { connection, secret } = await connect("Fern care");
    vi.stubEnv("DEVELOPERS_DOCS_ENABLED", "true");
    const k = await tool(await lovable(), "get_connect_kit");
    expect(k).toMatchObject({
      app: { id: connection.id, name: "Fern care", status: "active" },
      keyId: connection.keyId,
      secretName: LOVABLE_SECRET,
      secret: LOVABLE_PRODUCTS_WORDS.secret,
      functionName: { newer: LOVABLE_FUNCTION, older: LOVABLE_EDGE_FUNCTION },
      next: LOVABLE_PRODUCTS_WORDS.kitNext,
    });
    expect(k.app).not.toHaveProperty("appId");
    expect(k.prompt).toContain("This app is built with Lovable.");
    expect(k.prompt).toContain(connection.keyId);
    expect(k.guide).toMatch(/\/developers\/lovable\.md$/);
    const all = JSON.stringify(k);
    for (const part of [secret, secret.slice(0, 12), "secretEnc", "Base44"]) expect(all, part).not.toContain(part);
    vi.stubEnv("DEVELOPERS_DOCS_ENABLED", "");
    expect((await tool(await lovable(), "get_connect_kit")).guide).toBeNull();
  });

  it("has the steps to send only once a person has added them, as propose_catalog says", async () => {
    const { connection } = await connect("Fern care");
    const l = await lovable();
    const part = `Getting started steps and facts`;
    const r = await tool(l, "propose_catalog", { steps: [{ id: "first_plant", label: "Add your first plant" }] });
    expect(r.says).toContain(`call get_connect_kit again and build its ${part} part`);
    expect((await tool(l, "get_connect_kit")).prompt).not.toContain(part);
    const c = stored(connection.id);
    w.us.seed("product_connections", connection.id, { ...c, catalog: { ...c.catalog, onboardingSteps: [{ id: "first_plant", label: "Add your first plant", order: 1, completion: null, url: null, kind: null }] } });
    __resetConnectionCaches();
    const { prompt } = await tool(l, "get_connect_kit");
    expect(prompt).toMatch(new RegExp(`^#### \\d+\\. ${part}$`, "m"));
    expect(prompt).toContain("`first_plant`: Add your first plant");
  });

  it("says when the latest call used a different secret, sent before or not, until one gets in with the right one", async () => {
    const { connection } = await connect("Fern care");
    const shop = await connect("Fern shop", { builtWith: "base44" });
    const l = await lovable();
    const [early, late, last] = ["2026-12-20T09:00:00.000Z", "2026-12-20T10:00:00.000Z", "2026-12-20T11:00:00.000Z"];
    const health = async (id: string, h: Record<string, string>, who = l) => {
      w.us.seed("product_connections", id, { ...stored(id), health: h });
      __resetConnectionCaches();
      return tool(who, "check_connection");
    };
    expect(await health(connection.id, { lastWrongSecretAt: early })).toMatchObject({ signUpSeen: false, wrongSecretAt: early, says: LOVABLE_PRODUCTS_WORDS.wrongSecret });
    expect(await health(connection.id, { lastEventAt: early, lastWrongSecretAt: late })).toMatchObject({ signUpSeen: true, wrongSecretAt: late, says: LOVABLE_PRODUCTS_WORDS.wrongSecret });
    const mended = await health(connection.id, { lastEventAt: early, lastWrongSecretAt: late, lastAuthOkAt: last });
    expect(mended).toMatchObject({ says: LOVABLE_PRODUCTS_WORDS.signUpSeen });
    expect(mended).not.toHaveProperty("wrongSecretAt");
    // Base44's AI is answered as before.
    const b = await health(shop.connection.id, { lastEventAt: early, lastWrongSecretAt: late }, await base44());
    expect(b).toMatchObject({ says: PRODUCTS_WORDS.signUpSeen });
    expect(b).not.toHaveProperty("wrongSecretAt");
  });

  it("counts who the app sent, never listing anyone", async () => {
    const { connection } = await connect("Fern care");
    const l = await lovable();
    expect(await tool(l, "check_connection")).toMatchObject({ signUpSeen: false, usersSent: 0, says: LOVABLE_PRODUCTS_WORDS.noSignUp });
    for (let i = 0; i < 3; i++) w.us.seed("product_users", `${connection.id}_u${i}`, { tenantId: LUMEN_US, connectionId: connection.id, externalUserId: `u${i}`, email: `person${i}@example.com`, lastSeenAt: T0 });
    w.us.seed("product_connections", connection.id, { ...stored(connection.id), health: { lastEventAt: T0 } });
    __resetConnectionCaches();
    const seen = await tool(l, "check_connection");
    expect(seen).toMatchObject({ signUpSeen: true, lastEventAt: T0, usersSent: 3, says: LOVABLE_PRODUCTS_WORDS.signUpSeen });
    expect(JSON.stringify(seen)).not.toContain("example.com");
  });

  it("keeps its proposal as Lovable's for a person to review, changes nothing in the catalog, and shares Base44's daily limit", async () => {
    const { connection } = await connect("Fern care");
    await connect("Fern shop", { builtWith: "base44" });
    const before = stored(connection.id).catalog;
    const steps = [{ id: "First plant", label: "Add your first plant", path: "/plants/new" }];
    const r = await tool(await lovable(), "propose_catalog", { summary: "Plant care.", steps, facts: [{ id: "plants", label: "Plants added" }] });
    expect(r).toMatchObject({ app: { id: connection.id }, steps: ["first_plant"], facts: ["plants"], review: `${ORIGIN}/admin/products/${connection.id}?tab=learn`, says: LOVABLE_PRODUCTS_WORDS.proposed });
    expect(w.us.raw("repo_analyses", r.proposal)).toMatchObject({ tenantId: LUMEN_US, connectionId: connection.id, source: "lovable", status: "done", repos: [] });
    expect(stored(connection.id).catalog).toEqual(before);
    const b = await base44();
    for (let i = 1; i < PROPOSALS_PER_DAY; i += 1) expect((await tool(b, "propose_catalog", { steps })).proposal, `proposal ${i}`).toBeTruthy();
    expect(await tool(await lovable(), "propose_catalog", { steps })).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.dailyCap });
    expect(LOVABLE_PRODUCTS_WORDS.dailyCap).toContain(`${PROPOSALS_PER_DAY} proposals`);
    // Shared, the limit is nobody's by name; with Lovable's AI off, Base44's hears it as before.
    expect(LOVABLE_PRODUCTS_WORDS.dailyCap).toBe(SHARED_DAILY_CAP);
    expect(await tool(b, "propose_catalog", { steps })).toEqual({ refused: SHARED_DAILY_CAP });
    vi.stubEnv(LOVABLE_ON[0]!, "");
    expect(await tool(b, "propose_catalog", { steps })).toEqual({ refused: PRODUCTS_WORDS.dailyCap });
  });

  it("waits while YouGrow learns the app from its code, said as that and not as the limit it shares", async () => {
    const { connection } = await connect("Fern care");
    w.us.seed("repo_analyses", "ra_code", { tenantId: LUMEN_US, connectionId: connection.id, status: "running", createdAt: new Date().toISOString(), repos: [{ provider: "github", url: "https://github.com/lumen/fern", ref: null, label: "fern" }], map: null });
    expect(await tool(await lovable(), "propose_catalog", { steps: [{ id: "a", label: "A" }] })).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.learning });
  });

  it("never takes a brand, an organisation or a person in a call", async () => {
    await connect("Fern care");
    const l = await lovable();
    for (const extra of [{ brand: LUMEN_EU }, { tenantId: LUMEN_EU }, { userId: SAM }, { builder: "base44" }]) {
      expect((await tool(l, "check_connection", extra)).refused, JSON.stringify(extra)).toContain(SITES_CALL_WORDS.invalidInput);
    }
  });

  it("is said in words that never name Base44, or tell anyone to sign in from Lovable", () => {
    const all = [LOVABLE_PRODUCTS_INSTRUCTIONS, ...Object.values(LOVABLE_PRODUCTS_WORDS), SITES_WRITE_WORDS.lovableKit, SITES_WRITE_WORDS.lovableTag, SITES_WRITE_WORDS.lovableDomain];
    for (const line of all) expect(line).not.toMatch(/Base44|base44|\bAllow\b|[Tt]his connection/);
    // Written out in full so the help page can quote it: the label is the one on the Settings tab.
    expect(LOVABLE_PRODUCTS_WORDS.noApp).toContain(`picks it under ${BUILT_WORDS.setting.label} on the Settings tab`);
    // The secret goes in Lovable's form, wherever it's asked for, and nothing it proposes is kept until a person adds it.
    for (const line of [LOVABLE_PRODUCTS_INSTRUCTIONS, LOVABLE_PRODUCTS_WORDS.secret, LOVABLE_PRODUCTS_WORDS.wrongSecret]) expect(line).toMatch(/with your secret form, (and )?never in the chat/);
    // It gets the kit twice, the second time to send the app's steps: nobody makes a new secret for that.
    for (const line of [LOVABLE_PRODUCTS_INSTRUCTIONS, LOVABLE_PRODUCTS_WORDS.secret]) expect(line).toContain(`If the app has no ${LOVABLE_SECRET} yet, ask the person for it`);
    expect(LOVABLE_PRODUCTS_WORDS.secret).toMatch(/enters the new one and publishes the app\.$/);
    expect(LOVABLE_PRODUCTS_WORDS.proposed).toMatch(/^Proposed\. Nothing changes until a person reviews it on the product's Learn from repo tab and adds what they keep to the catalog\./);
    // Its function sends no one at example.com, and one sent from the preview says nothing of the live app.
    expect(LOVABLE_PRODUCTS_WORDS.noSignUp).toContain("one at example.com isn't sent");
    expect(LOVABLE_PRODUCTS_WORDS.signUpSeen).toContain("only once it's published");
  });
});

describe("get_page_kit for a Lovable app", () => {
  const PAGE_KEY = "pk_test0000000000000000";
  beforeEach(() => {
    for (const k of ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED"]) vi.stubEnv(k, "true");
    w.us.seed("campaigns", "spring", { tenantId: LUMEN_US, waitlistName: "Fern club", createdAt: T0, archivedAt: null });
    w.us.seed("launch_page_keys", "spring", { tenantId: LUMEN_US, campaignId: "spring", keyId: PAGE_KEY, createdBy: NINA, createdAt: T0, updatedAt: T0, replacedAt: null, replacedBy: null });
  });

  it("says that an admin can connect the page, to a key that only reads and has no tool for it", async () => {
    await connect("Fern care");
    const read = await lovable(NINA, { access: "read" });
    expect(await names(read)).not.toContain("connect_page");
    const { waitlist } = await tool(read, "check_connection", { idea: "spring" });
    expect(waitlist).toMatchObject({ idea: "spring", live: false, says: LOVABLE_PRODUCTS_WORDS.waitlistNotYet });
    expect(LOVABLE_PRODUCTS_WORDS.waitlistNotYet).toMatch(/connect it with connect_page, or ask an admin to connect it on the idea's Page & widget tab\.$/);
  });

  it("has the head for both kinds of app and the part with page-key, and says how its address takes sign ups", async () => {
    const k = await tool(await lovable(), "get_page_kit", { idea: "spring", stack: "lovable" });
    expect(k).toMatchObject({ stack: "lovable", pageKey: PAGE_KEY, reactKey: SITES_WRITE_WORDS.reactKey, lovable: SITES_WRITE_WORDS.lovableKit, addresses: SITES_WRITE_WORDS.lovableDomain });
    const code = k.files.map((f: Body) => `${f.where}\n${f.code}`).join("\n");
    for (const part of [LOVABLE_FILES.head.newer, LOVABLE_FILES.head.older, `scripts: [{ src: "${ORIGIN}/sites.js", defer: true }]`, `<script src="${ORIGIN}/sites.js" defer></script>`, `<yg-waitlist page-key="${PAGE_KEY}">`]) expect(code).toContain(part);
    expect(k).not.toHaveProperty("base44");

    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    const token = "0123456789abcdef0123456789abcdef";
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), pageTagClaims: [{ origin: "https://fern-care.lovable.app", token, state: "pending", addedAt: T0 }] });
    const tagged = await tool(await lovable(), "get_page_kit", { idea: "spring", stack: "lovable" });
    expect(tagged.pageAddresses).toEqual([{ origin: "https://fern-care.lovable.app", state: "pending", tag: tagHtml(token) }]);
    expect(tagged.addresses).toBe(SITES_WRITE_WORDS.lovableTag);
  });

  it("isn't there, or named, with Lovable's AI off: the tool is as it was", async () => {
    const key = (await storedKey(w.control, NINA, LUMEN_US, { app: "claude_code", permissions: ["sites"], sessions: false })).header;
    const kit = async () => JSON.stringify((await listed(key)).find((t) => t.name === "get_page_kit"));
    expect(await kit()).toContain("a Lovable app");
    vi.stubEnv(LOVABLE_ON[0]!, "");
    const off = await kit();
    expect(off.toLowerCase()).not.toContain("lovable");
    expect(off).toContain("for plain HTML, React, Next.js, Astro or a Base44 app:");
    expect(off).toContain("html, react, next, astro or base44.");
    expect((await tool(key, "get_page_kit", { idea: "spring", stack: "lovable" })).refused).toContain(SITES_CALL_WORDS.invalidInput);
  });
});

/** Lovable signs in for Nina as the routes run it: the Allow page, her choice on it, the code, then the token to call with. */
async function signIn(choice: { access: "read" | "read_write"; products: boolean }): Promise<string> {
  const back = BUILDERS.lovable.signInReturn!;
  const verifier = "a".repeat(43);
  const now = () => new Date();
  // Read just now, so the sign in uses this copy and never the real page.
  const client = await saveClientDocument({ clientId: LOVABLE_APP.client, kind: "document", name: "Lovable", redirectUris: [back], host: LOVABLE_APP.host, createdAt: now().toISOString(), usedAt: null }, w.control);
  const checked = await checkAuthorizeRequest(
    { response_type: "code", client_id: client.clientId, redirect_uri: back, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: `${ORIGIN}/api/mcp/sites` },
    { origins: [ORIGIN], issuer: ORIGIN },
    { db: w.control, now },
  );
  if (!checked.ok) throw new Error("refused");
  const page = await openAllow(checked.request, PEOPLE.nina, { db: w.control, now });
  expect(page.products).toBe("Lovable");
  const allowed = await consent(ConsentBodySchema.parse({ request: page.request, brandId: LUMEN_US, ...choice }), { home: PEOPLE.nina, ctx: PEOPLE.nina, signedInAt: now() }, ORIGIN, {
    db: w.control,
    now,
    log: () => {},
    scopeFor: (ctx) => import("@/lib/work/scope").then((m) => m.workScopeFor(ctx, w.deps)),
  });
  if (!allowed.ok) throw new Error(`refused: ${allowed.error}`);
  const to = new URL(allowed.redirect);
  expect(`${to.origin}${to.pathname}`).toBe(back);
  const pair = (await (
    await tokenAnswer(
      new Request(`${ORIGIN}/oauth/token`, {
        method: "POST",
        headers: { host: HOST, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: to.searchParams.get("code")!, code_verifier: verifier, client_id: client.clientId, redirect_uri: back }).toString(),
      }),
      { db: w.control, now, log: () => {}, limited: async () => false },
    )
  ).json()) as { access_token: string };
  return `Bearer ${pair.access_token}`;
}

it("opens Products from one sign in, end to end: Allow with the tick on, the code, the token, then the call", async () => {
  const { connection } = await connect("Fern care");
  const header = await signIn({ access: "read", products: true });
  expect(await names(header)).toEqual(expect.arrayContaining(["get_brand", "get_connect_kit", "check_connection"]));
  expect(await names(header)).not.toContain("propose_catalog");
  expect((await tool(header, "check_connection")).app.id).toBe(connection.id);
});

it("closes Products as soon as the tick is taken off, for the token it had before too", async () => {
  await connect("Fern care");
  const first = await signIn({ access: "read_write", products: true });
  expect(await names(first)).toEqual(expect.arrayContaining(PRODUCTS));
  const second = await signIn({ access: "read_write", products: false });
  // The older token first: it's the one that would still find the connection as this instance had it.
  for (const header of [first, second]) {
    expect(await names(header)).not.toContain("check_connection");
    expect(await tool(header, "propose_catalog", { steps: [{ id: "a", label: "A" }] })).toEqual({ refused: LOVABLE_PRODUCTS_WORDS.noProducts });
  }
  expect(w.us.dump("repo_analyses")).toHaveLength(0);
});
