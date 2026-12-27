import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceDeps } from "@/lib/connectors/service";
import { toolCalls } from "@/lib/connectors/testing/mcpServer";
import { FIND_MESSAGES } from "@/lib/raise/find/words";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/** Find investors' routes: admins only, for the session's brand only, against a made-up tool. */

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
vi.mock("@/lib/connectors/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/registry")>();
  const { parseManifest } = await import("@/lib/connectors/manifest");
  const { testFirmsManifest } = await import("@/lib/connectors/testing/mcpServer");
  const m = parseManifest(testFirmsManifest);
  return { ...real, listConnectors: () => [m], getConnector: () => m, knownConnector: () => m };
});
// The routes take no deps, so the made-up server is put under the engine's own client.
const net = vi.hoisted(() => ({ transport: null as unknown }));
vi.mock("@/lib/connectors/investors", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/investors")>();
  return { ...real, findInvestors: (...a: Parameters<typeof real.findInvestors>) => real.findInvestors(a[0], a[1], a[2], a[3], { ...a[4], transport: net.transport as never, limit: async () => false, log: () => {} }) };
});

const { GET } = await import("./route");
const search = await import("./search/route");
const review = await import("./review/route");
const hide = await import("./hide/route");
const { ADMIN, CONNECTION, findSwitches, findWorld, fundServer, HARBOUR, LARCH, NOW } = await import("@/lib/raise/find/testing/world");
const { __resetRateLimitState } = await import("@/lib/tenant/rateLimit");

const member = { ...ADMIN, userId: "u_member", role: "member" };
const base = "http://localhost/api/admin/raise/investors";
const get = (headers: Record<string, string> = {}) => GET(new Request(base, { headers }));
const post = (route: { POST: (r: Request) => Promise<Response> }, body: unknown, headers: Record<string, string> = {}) =>
  route.POST(new Request(`${base}/x`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const ask = (over: Record<string, unknown> = {}) => ({ connectionId: CONNECTION, filters: { stage: "seed" }, ...over });

const at = "2026-09-01T00:00:00.000Z";
const brand = (id: string) => ({ id, tenantName: id, rootDomain: `${id.replace("_", "-")}.test`, status: "active", region: "us", allowedOrigins: [], ownerId: "u_admin", createdAt: at, updatedAt: at });
const funds = { now: [HARBOUR, LARCH] as unknown[] };
let db: FakeFirestore;
let server: ReturnType<typeof fundServer>;
const deps = (): ServiceDeps => ({ db, transport: server.transport, limit: async () => false, log: () => {}, now: NOW, newId: () => CONNECTION });

beforeEach(async () => {
  vi.clearAllMocks();
  __resetRateLimitState();
  funds.now = [HARBOUR, LARCH];
  db = new FakeFirestore();
  store.db = db;
  server = fundServer(funds);
  net.transport = server.transport;
  findSwitches((k, v) => vi.stubEnv(k, v));
  db.seed("tenants", "ten_a", brand("ten_a"));
  session.getAdminContext.mockResolvedValue(ADMIN);
});
afterEach(() => vi.unstubAllEnvs());

describe("the gate, on every route", () => {
  const all: Array<[string, (h?: Record<string, string>) => Promise<Response>]> = [
    ["state", (h) => get(h)],
    ["search", (h) => post(search, ask(), h)],
    ["review", (h) => post(review, ask({ picked: ["larch-capital.example"] }), h)],
    ["hide", (h) => post(hide, {}, h)],
  ];
  it.each(all)("%s: not there with a switch off, blocked from another site, 401 signed out, 403 for a member", async (_, call) => {
    for (const k of ["CONNECTOR_INVESTORS_ENABLED", "RAISE_PIPELINE_ENABLED", "RAISE_PASTE_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect((await call()).status).toBe(404);
      vi.stubEnv(k, "true");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect((await call({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await call()).status).toBe(403);
    expect(server.requests).toEqual([]);
  });
});

describe("what the board shows", () => {
  it("goes from the suggestion to nothing after Not for us, for this brand only", async () => {
    await findWorld(db, deps(), { connected: false });
    db.seed("tenants", "ten_b", brand("ten_b"));
    expect(await (await get()).json()).toMatchObject({ show: "suggest", tool: { name: "Acme Funds" } });
    expect(await (await post(hide, { tenantId: "ten_b" })).json()).toEqual({ hidden: true });
    expect(await (await get()).json()).toEqual({ show: "nothing" });
    expect(db.raw("tenants", "ten_a")).toMatchObject({ raiseFindHidden: { by: "u_admin", at: expect.any(String) } });
    expect(db.raw("tenants", "ten_b")).not.toHaveProperty("raiseFindHidden");
  });
});

describe("search and review", () => {
  beforeEach(async () => {
    await findWorld(db, deps());
    server.requests.length = 0;
  });
  const searches = () => toolCalls(server.requests).filter((c) => c.name === "find_funds").length;

  it("searches, then puts the firms ticked on one card from the tool's own answer", async () => {
    const found = await post(search, ask());
    expect(found.status).toBe(200);
    expect(found.headers.get("cache-control")).toBe("no-store");
    expect(await found.json()).toMatchObject({ firms: [{ name: "Harbour Table Ventures", blocked: null }, { name: "Larch Capital" }], usage: { used: 3 } });
    funds.now = [LARCH];
    const res = await post(review, ask({ picked: ["harbourtable.example", "larch-capital.example"] }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ gone: ["harbourtable.example"], batch: { tool: true, rows: [{ name: "Larch Capital" }] } });
    expect(searches()).toBe(2);
    expect(db.dump("companies")).toEqual([]);
  });

  it("refuses a body with anything but a connection, the known filters and domains, asking the tool nothing", async () => {
    for (const body of [null, {}, ask({ tenantId: "ten_b" }), ask({ filters: { stage: "seed", q: "words" } }), ask({ filters: { closedMonths: 7 } }), ask({ connectionId: "x" })]) {
      expect((await post(search, body)).status).toBe(400);
    }
    expect((await post(review, ask({ picked: [{ name: "Made up", website: "https://made-up.example" }] }))).status).toBe(400);
    const none = await post(review, ask({ picked: [] }));
    expect([none.status, await none.json()]).toEqual([400, { error: "pick_some" }]);
    const bad = await post(search, ask({ filters: { stage: "series_z" } }));
    expect([bad.status, await bad.json()]).toEqual([400, { error: "invalid_filters", message: "Pick a stage from the list." }]);
    expect(searches()).toBe(0);
  });

  it("says so when the firms ticked have gone", async () => {
    const res = await post(review, ask({ picked: ["elsewhere.example"] }));
    expect([res.status, await res.json()]).toEqual([409, { error: "firms_gone", message: FIND_MESSAGES.firms_gone, usage: expect.objectContaining({ limit: 300 }) }]);
    expect(db.dump("agent_actions")).toEqual([]);
  });

  it("slows a person down after 10 in a minute, searches and reviews together", async () => {
    const seen: number[] = [];
    for (let i = 0; i < 11; i++) seen.push((await (i % 2 ? post(review, ask({ picked: ["larch-capital.example"] })) : post(search, ask()))).status);
    expect(seen.slice(0, 10).every((s) => s === 200 || s === 201)).toBe(true);
    expect(seen[10]).toBe(429);
    expect(searches()).toBe(10);
  });
});
