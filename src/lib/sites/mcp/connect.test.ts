import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProductConnection } from "@/lib/connect/adminApi";
import { BASE44_FUNCTION, BASE44_SECRET } from "@/lib/connect/base44Code";
import { __resetConnectionCaches } from "@/lib/connect/connectionAuth";
import type { TenantContext } from "@/lib/tenant/types";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { makeWorld, T0, type World } from "@/lib/work/testing/world";
import { PROPOSE_LIMIT, USERS_COUNTED } from "./connect";
import { handleSitesMcp, type SitesMcpDeps } from "./server";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { PRODUCTS_INSTRUCTIONS, PRODUCTS_WORDS, SITES_CALL_WORDS, SITES_INSTRUCTIONS, SITES_READ_WORDS, SITES_WRITE_WORDS } from "./words";

// The Products tools (Work task 34): what Base44's AI reads about the brand's Base44 app, on the
// made up Work world. Nina is an admin of Lumen Notes (US) and Lumen Europe, Sam a member of Lumen Notes.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let deps: SitesMcpDeps;

const HOST = "app.lumen.test";
const APP_A = "64b0c0ffee0000000000abcd";
const APP_B = "64b0c0ffee0000000000beef";

const ctxOf = (tenantId: string, region: "us" | "eu"): TenantContext => ({ tenantId, region, source: "idtoken", role: "admin", email: "nina@example.com", userId: NINA });

async function rpc(header: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Body> {
  const r = await handleSitesMcp(
    new Request(`https://${HOST}/api/mcp/sites`, {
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

const names = async (header: string) => ((await rpc(header, "tools/list")).result.tools as Body[]).map((t) => t.name as string);

const base44Key = async (userId = NINA, over: Parameters<typeof storedKey>[3] = {}) =>
  (await storedKey(w.control, userId, LUMEN_US, { app: "base44", permissions: ["sites", "products"], sessions: false, ...over })).header;
const sitesOnlyKey = async () => (await storedKey(w.control, NINA, LUMEN_US, { app: "antigravity", permissions: ["sites"], sessions: false })).header;

/** A product connection made the way Connect a product makes one. */
async function connect(name: string, o: { builtWith?: "base44" | null; tenantId?: string; region?: "us" | "eu" } = {}) {
  const region = o.region ?? "us";
  const r = await createProductConnection(ctxOf(o.tenantId ?? LUMEN_US, region), { name, kind: "custom", builtWith: o.builtWith === undefined ? "base44" : o.builtWith }, { origin: `https://${HOST}`, db: w.dbOf(region) });
  expect(r.status).toBe(201);
  return r.body as { connection: { id: string; keyId: string }; secret: string };
}

const stored = (id: string, region: "us" | "eu" = "us") => w.dbOf(region).raw("product_connections", id) as Body;

beforeEach(() => {
  __resetWorkKeyCaches();
  __resetConnectionCaches();
  for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "BASE44_MCP_ENABLED", "BASE44_CONNECT_ENABLED", "API_V2_ENABLED", "LIFECYCLE_ENABLED", "SITES_PAGES_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECT_SECRET_ENC_KEY", "unit-test-connect-root-key-rotate-me");
  w = makeWorld(new Date().toISOString());
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  deps = { ...w.deps, account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })), limit: async () => false, log: () => {} };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("who gets the Products tools", () => {
  it("offers them, and says so in the instructions, only to a key with Products ticked", async () => {
    const b = await base44Key();
    expect(await names(b)).toEqual(expect.arrayContaining(["get_connect_kit", "check_connection", "get_page_kit"]));
    const init = await rpc(b, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(init.result.instructions).toBe(`${SITES_INSTRUCTIONS} ${PRODUCTS_INSTRUCTIONS}`);

    const s = await sitesOnlyKey();
    expect(await names(s)).not.toContain("get_connect_kit");
    expect(await names(s)).not.toContain("check_connection");
    expect((await rpc(s, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })).result.instructions).toBe(SITES_INSTRUCTIONS);
    expect(await tool(s, "get_connect_kit")).toEqual({ refused: PRODUCTS_WORDS.noProducts });
  });

  it.each(["BASE44_MCP_ENABLED", "LIFECYCLE_ENABLED", "BASE44_CONNECT_ENABLED"])("offers none of them with %s off, and answers them as unknown", async (k) => {
    await connect("Notes app");
    const b = await base44Key();
    vi.stubEnv(k, "");
    const listed = await names(b);
    expect(listed).not.toContain("get_connect_kit");
    expect(listed).not.toContain("check_connection");
    expect((await rpc(b, "tools/call", { name: "get_connect_kit", arguments: {} })).error).toBeTruthy();
  });

  it("lets a member's key and a Read only key read them, since both only read", async () => {
    await connect("Notes app");
    expect((await tool(await base44Key(SAM), "check_connection")).app.name).toBe("Notes app");
    expect((await tool(await base44Key(NINA, { access: "read" }), "get_connect_kit")).app.name).toBe("Notes app");
  });
});

describe("get_connect_kit", () => {
  it("gives the app's key id, the secret's name and the whole prompt, and never the secret", async () => {
    const { connection, secret } = await connect("Notes app");
    vi.stubEnv("DEVELOPERS_DOCS_ENABLED", "true");
    const k = await tool(await base44Key(), "get_connect_kit");
    expect(k).toMatchObject({ app: { id: connection.id, name: "Notes app", status: "active", appId: null }, keyId: connection.keyId, secretName: BASE44_SECRET, secret: PRODUCTS_WORDS.secret, functionName: BASE44_FUNCTION, next: PRODUCTS_WORDS.kitNext });
    expect(k.prompt).toContain(connection.keyId);
    expect(k.prompt).toContain(BASE44_FUNCTION);
    expect(k.guide).toMatch(/\/developers\/base44\.md$/);
    const all = JSON.stringify(k);
    expect(all).not.toContain(secret);
    expect(all).not.toContain(secret.slice(0, 12));
    expect(all).not.toContain("secretEnc");
    vi.stubEnv("DEVELOPERS_DOCS_ENABLED", "");
    expect((await tool(await base44Key(), "get_connect_kit")).guide).toBeNull();
  });

  it("says how to connect one when the brand has no app built with Base44, leaving out other apps and revoked ones", async () => {
    await connect("Website", { builtWith: null });
    const gone = await connect("Old app");
    w.us.seed("product_connections", gone.connection.id, { ...stored(gone.connection.id), status: "revoked" });
    expect(await tool(await base44Key(), "get_connect_kit")).toEqual({ refused: PRODUCTS_WORDS.noApp });
  });

  it("asks which app when there are several, finds one by name or id, and never another brand's", async () => {
    const a = await connect("Notes app");
    const b = await connect("Notes beta");
    const eu = await connect("Europe app", { tenantId: LUMEN_EU, region: "eu" });
    const other = await connect("Someone else's app", { tenantId: "ten_other" });
    const key = await base44Key();
    const which = await tool(key, "get_connect_kit");
    expect(which.refused).toBe(`${PRODUCTS_WORDS.whichApp} Notes app (${a.connection.id}), Notes beta (${b.connection.id}).`);
    expect((await tool(key, "get_connect_kit", { app: "notes BETA" })).keyId).toBe(b.connection.keyId);
    expect((await tool(key, "check_connection", { app: a.connection.id })).app.id).toBe(a.connection.id);
    for (const ref of [eu.connection.id, other.connection.id, "Europe app", "Someone else's app"]) {
      const r = await tool(key, "get_connect_kit", { app: ref });
      expect(r.refused, ref).toBe(`${PRODUCTS_WORDS.appMissing} Notes app (${a.connection.id}), Notes beta (${b.connection.id}).`);
    }
  });
});

describe("check_connection", () => {
  it("says no sign up has come yet, then counts what the app sent, to 100, never listing anyone", async () => {
    const { connection } = await connect("Notes app");
    const other = await connect("Notes beta", { builtWith: null });
    const key = await base44Key();
    expect(await tool(key, "check_connection")).toMatchObject({ signUpSeen: false, lastEventAt: null, usersSent: 0, moreThan: false, says: PRODUCTS_WORDS.noSignUp });

    const user = (i: number, connectionId = connection.id) =>
      w.us.seed("product_users", `${connectionId}_u${i}`, { tenantId: LUMEN_US, connectionId, externalUserId: `u${i}`, email: `person${i}@example.com`, lastSeenAt: T0 });
    for (let i = 0; i < 3; i++) user(i);
    for (let i = 0; i < 5; i++) user(i, other.connection.id);
    w.us.seed("product_connections", connection.id, { ...stored(connection.id), health: { lastEventAt: T0 } });
    __resetConnectionCaches();
    const seen = await tool(key, "check_connection");
    expect(seen).toMatchObject({ signUpSeen: true, lastEventAt: T0, usersSent: 3, moreThan: false, says: PRODUCTS_WORDS.signUpSeen });
    expect(JSON.stringify(seen)).not.toContain("example.com");

    for (let i = 3; i < USERS_COUNTED + 5; i++) user(i);
    expect(await tool(key, "check_connection")).toMatchObject({ usersSent: USERS_COUNTED, moreThan: true });
  });

  it("checks an idea's waitlist pages too, only for the brand's own ideas", async () => {
    await connect("Notes app");
    w.us.seed("campaigns", "spring", { tenantId: LUMEN_US, waitlistName: "Offline notes", createdAt: T0, archivedAt: null });
    w.eu.seed("campaigns", "fern", { tenantId: "ten_fernhill", waitlistName: "Fern club", createdAt: T0, archivedAt: null });
    const key = await base44Key();
    expect((await tool(key, "check_connection", { idea: "spring" })).waitlist).toEqual({ idea: "spring", pages: [], live: false, says: PRODUCTS_WORDS.waitlistNotYet });
    const now = new Date().toISOString();
    w.us.seed("launch_pages", "p1", { tenantId: LUMEN_US, campaignId: "spring", url: "https://notes.lumen.example/", connected: true, lastCheck: { result: "live", at: now }, createdAt: T0, updatedAt: now });
    w.us.seed("launch_pages", "p2", { tenantId: "ten_other", campaignId: "spring", url: "https://elsewhere.example/", connected: true, lastCheck: { result: "live", at: now }, createdAt: T0, updatedAt: now });
    const live = await tool(key, "check_connection", { idea: "spring" });
    expect(live.waitlist).toMatchObject({ idea: "spring", live: true, says: PRODUCTS_WORDS.waitlistLive });
    expect(live.waitlist.pages).toEqual([expect.objectContaining({ url: "https://notes.lumen.example/", status: "live" })]);
    expect(await tool(key, "check_connection", { idea: "fern" })).toEqual({ refused: SITES_READ_WORDS.ideaMissing });
    vi.stubEnv("SITES_PAGES_ENABLED", "");
    expect((await tool(key, "check_connection", { idea: "spring" })).waitlist).toEqual({ idea: "spring", pages: null, off: SITES_WRITE_WORDS.pagesOff });
  });
});

describe("propose_catalog", () => {
  const STEPS = [{ id: "create_project", label: "Make your first project", path: "/projects/new" }, { id: "Invite friend", label: "Invite a friend" }];
  const FACTS = [{ id: "projects_made", label: "Projects made", source: "Project entity" }];

  it("keeps the proposal for a person to review, from an admin's key, and changes nothing in the catalog", async () => {
    const { connection } = await connect("Notes app");
    const before = stored(connection.id);
    const r = await tool(await base44Key(), "propose_catalog", { summary: "Notes for teams.", steps: STEPS, facts: FACTS });
    expect(r).toMatchObject({ app: { id: connection.id }, steps: ["create_project", "invite_friend"], facts: ["projects_made"], review: `https://${HOST}/admin/products/${connection.id}?tab=learn`, says: PRODUCTS_WORDS.proposed });
    const kept = w.us.raw("repo_analyses", r.proposal) as Body;
    expect(kept).toMatchObject({ tenantId: LUMEN_US, connectionId: connection.id, source: "base44", status: "done", repos: [] });
    expect(stored(connection.id).catalog).toEqual(before.catalog);
    const again = await tool(await base44Key(), "propose_catalog", { steps: [STEPS[0]] });
    expect(again.says).toBe(`${PRODUCTS_WORDS.proposed} ${PRODUCTS_WORDS.replaced}`);
    expect(w.us.raw("repo_analyses", r.proposal)).toBeFalsy();
  });

  it("is refused for a member, a Read only key and a key without Products, and writes nothing", async () => {
    await connect("Notes app");
    expect(await tool(await base44Key(SAM), "propose_catalog", { steps: STEPS })).toEqual({ refused: PRODUCTS_WORDS.adminPropose });
    expect(await tool(await base44Key(NINA, { access: "read" }), "propose_catalog", { steps: STEPS })).toEqual({ refused: KEY_CALL_MESSAGES.read_only });
    expect(await tool(await sitesOnlyKey(), "propose_catalog", { steps: STEPS })).toEqual({ refused: PRODUCTS_WORDS.noProducts });
    expect(w.us.dump("repo_analyses")).toHaveLength(0);
  });

  it("says plainly what's wrong with a proposal: nothing, a repeated id, too many, or another brand's app", async () => {
    await connect("Notes app");
    const other = await connect("Someone else's app", { tenantId: "ten_other" });
    const key = await base44Key();
    expect(await tool(key, "propose_catalog", {})).toEqual({ refused: PRODUCTS_WORDS.nothingProposed });
    expect(await tool(key, "propose_catalog", { steps: [STEPS[0], { id: "createProject", label: "Again" }] })).toEqual({ refused: PRODUCTS_WORDS.duplicateId });
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `step_${i}`, label: `Step ${i}` }));
    expect((await tool(key, "propose_catalog", { steps: many })).refused).toContain(SITES_CALL_WORDS.invalidInput);
    expect((await tool(key, "propose_catalog", { app: other.connection.id, steps: STEPS })).refused).toContain(PRODUCTS_WORDS.appMissing);
    expect(w.us.dump("repo_analyses")).toHaveLength(0);
  });

  it("holds proposals to the brand's limit", async () => {
    await connect("Notes app");
    const seen: string[] = [];
    deps.limit = async (subject, c) => {
      seen.push(`${c.prefix}:${subject}`);
      return c.prefix === PROPOSE_LIMIT.prefix;
    };
    expect(await tool(await base44Key(), "propose_catalog", { steps: STEPS })).toEqual({ refused: PRODUCTS_WORDS.proposeLimited });
    expect(seen).toContain(`${PROPOSE_LIMIT.prefix}:${LUMEN_US}`);
    expect(w.us.dump("repo_analyses")).toHaveLength(0);
  });
});

describe("the Base44 app id", () => {
  const from = (id: string) => ({ "x-base44-app-id": id });

  it("is stamped once, from an admin's key that writes back, and never from a member or a Read only key", async () => {
    const { connection } = await connect("Notes app");
    await tool(await base44Key(SAM), "check_connection", {}, from(APP_A));
    await tool(await base44Key(NINA, { access: "read" }), "check_connection", {}, from(APP_A));
    await tool(await base44Key(), "check_connection", {}, from("not-an-app-id"));
    expect(stored(connection.id).builtWith).toMatchObject({ appId: null, by: "chosen" });

    const k = await tool(await base44Key(), "get_connect_kit", {}, from(APP_A.toUpperCase()));
    expect(k.app.appId).toBe(APP_A);
    expect(stored(connection.id).builtWith).toMatchObject({ platform: "base44", appId: APP_A, by: "base44" });
    await tool(await base44Key(), "get_connect_kit", {}, from(APP_B));
    expect(stored(connection.id).builtWith.appId).toBe(APP_A);
  });

  it("chooses among the brand's own apps, and never puts one app's id on two", async () => {
    const a = await connect("Notes app");
    const b = await connect("Notes beta");
    const key = await base44Key();
    await tool(key, "get_connect_kit", { app: "Notes app" }, from(APP_A));
    expect((await tool(key, "check_connection", {}, from(APP_A))).app.id).toBe(a.connection.id);
    expect((await tool(key, "check_connection", {}, from(APP_B))).refused).toContain(PRODUCTS_WORDS.whichApp);
    await tool(key, "get_connect_kit", { app: "Notes beta" }, from(APP_A));
    expect(stored(b.connection.id).builtWith.appId).toBeNull();
    // An app id another brand stamped decides nothing here.
    const other = await connect("Someone else's app", { tenantId: "ten_other" });
    w.us.seed("product_connections", other.connection.id, { ...stored(other.connection.id), builtWith: { platform: "base44", appId: APP_B, by: "base44", at: T0 } });
    expect((await tool(key, "check_connection", {}, from(APP_B))).refused).toContain(PRODUCTS_WORDS.whichApp);
  });
});

it("never lets a Products tool take a brand, a tenant or a person", async () => {
  await connect("Notes app");
  const key = await base44Key();
  for (const extra of [{ brand: LUMEN_EU }, { tenantId: LUMEN_EU }, { userId: SAM }]) {
    const r = await tool(key, "check_connection", extra);
    expect(r.refused, JSON.stringify(extra)).toContain("isn't what this tool takes");
  }
});
