import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";

// A sign in to a connector's MCP server (ADR-0046) through the start route and its own callback
// route. The vendor is the made-up OAuth server in src/lib/connectors/testing/oauthServer.ts, behind
// a stub of the global fetch that src/lib/security/ssrf.ts uses; the made-up connector that signs in
// this way is added to the registry.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
vi.mock("@/lib/connectors/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/connectors/registry")>();
  const { parseManifest } = await import("@/lib/connectors/manifest");
  const { testMcpOAuthManifest } = await import("@/lib/connectors/testing/oauthServer");
  const made = parseManifest(testMcpOAuthManifest);
  return {
    ...actual,
    getConnector: (id: string) => (id === made.id ? made : actual.getConnector(id)),
    knownConnector: (id: string) => (id === made.id ? made : actual.knownConnector(id)),
  };
});

const startRoute = await import("./[connectorId]/start/route");
const callbackRoute = await import("./mcp-callback/[connectorId]/route");
const { fakeOAuthServer } = await import("@/lib/connectors/testing/oauthServer");

const ORIGIN = "https://app.yougrow.test";
const ID = "acme-signin";
const CALLBACK_PATH = `/api/admin/connectors/mcp-callback/${ID}`;
const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };

let db: FakeFirestore;
let vendor: ReturnType<typeof fakeOAuthServer>;

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitState();
  db = new FakeFirestore();
  store.db = db;
  vendor = fakeOAuthServer({ mcp: { tools: TOOLS }, registration: "ok" });
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init: RequestInit = {}) => vendor.transport(String(url), init, { maxRedirects: 0, allowedPorts: [443], timeoutMs: 1000 })));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "mcp-sign-in-route-test-vault-root-012345");
  vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", ORIGIN);
  vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "");
  vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET", "");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The made-up MCP server's tools, as src/lib/connectors/oauth/oauth.test.ts gives them, with one company. */
const TOOLS = {
  who_am_i: () => ({ team: "Made-up team" }),
  list_companies: () => ({ companies: [{ id: "Cmp_1", name: "One Ltd" }] }),
  history: () => ({ data: [{ date: "2026-12-10", count: 3 }], pagination: { hasMore: false } }),
  cited: () => ({ data: [] }),
  prompts: () => ({ data: [], pagination: { hasMore: false } }),
};

const p = (connectorId = ID) => ({ params: Promise.resolve({ connectorId }) });

async function start(): Promise<{ url: string; cookie: string; setCookie: string }> {
  const res = await startRoute.POST(
    new Request(`${ORIGIN}/api/admin/connectors/${ID}/start`, { method: "POST", headers: { "content-type": "application/json", host: "app.yougrow.test" }, body: "{}" }),
    p(),
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  return { url: ((await res.json()) as { url: string }).url, cookie: setCookie.split(";")[0]!, setCookie };
}

function callback(query: URLSearchParams, cookie: string | null, connectorId = ID) {
  return callbackRoute.GET(
    new Request(`${ORIGIN}/api/admin/connectors/mcp-callback/${connectorId}?${query}`, {
      headers: { host: "app.yougrow.test", "sec-fetch-site": "cross-site", ...(cookie ? { cookie } : {}) },
    }),
    p(connectorId),
  );
}
const location = (res: Response) => res.headers.get("location") ?? "";
const reason = (res: Response) => new URL(location(res), ORIGIN).searchParams.get("reason");
/** The answer carries no code, state or token from the vendor, only a path into the app. */
function plain(res: Response, query: URLSearchParams) {
  const to = location(res);
  expect(to.startsWith("/")).toBe(true);
  expect(to).not.toMatch(/[?&](code|state|iss)=/);
  for (const v of [query.get("code"), query.get("state")]) if (v) expect(to).not.toContain(v);
  expect(to).not.toContain("made-up-access");
  expect(to).not.toContain("made-up-refresh");
}

describe("the MCP sign in's callback route", () => {
  it("connects, sends the browser into the app by path with nothing of the vendor's in it, and clears the cookie at its own path", async () => {
    const started = await start();
    expect(started.setCookie).toContain(`Path=${CALLBACK_PATH}`);
    const query = vendor.approve(started.url);
    const res = await callback(query, started.cookie);
    expect(res.status).toBe(303);
    expect(new URL(location(res), ORIGIN).searchParams.get("status")).toBe("connected");
    plain(res, query);
    const cleared = res.headers.get("set-cookie") ?? "";
    expect(cleared).toContain(`${started.cookie.split("=")[0]}=`);
    expect(cleared).toContain(`Path=${CALLBACK_PATH}`);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(db.dump("data_connections")).toHaveLength(1);
  });

  it("refuses another browser in plain words, still with nothing of the vendor's in the address", async () => {
    const started = await start();
    const query = vendor.approve(started.url);
    const res = await callback(query, null);
    expect(res.status).toBe(303);
    expect(reason(res)).toBe("wrong_browser");
    plain(res, query);
    expect(res.headers.get("set-cookie") ?? "").toContain(`Path=${CALLBACK_PATH}`);
    expect(db.dump("data_connections")).toHaveLength(0);
  });

  it("is off with connectors off, and refuses with the sign in switch off", async () => {
    const started = await start();
    const query = vendor.approve(started.url);
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    const off = await callback(query, started.cookie);
    expect(reason(off)).toBe("connector_off");
    plain(off, query);
    vi.stubEnv("CONNECTORS_ENABLED", "false");
    const none = await callback(query, started.cookie);
    expect(none.status).toBe(404);
    expect(none.headers.get("location")).toBeNull();
    expect(db.dump("data_connections")).toHaveLength(0);
  });

  it("refuses a connector that doesn't sign in to its MCP server, without clearing any cookie", async () => {
    const res = await callback(new URLSearchParams({ code: "made-up-code", state: "x".repeat(43) }), "yg_dcs_0=made-up", "search-console");
    expect(reason(res)).toBe("bad_state");
    expect(res.headers.get("set-cookie")).toBeNull();
    plain(res, new URLSearchParams({ code: "made-up-code" }));
  });

  it("sends someone signed out to sign in, and refuses a member", async () => {
    const started = await start();
    const query = vendor.approve(started.url);
    session.getAdminContext.mockResolvedValue(null);
    const out = await callback(query, started.cookie);
    expect(out.status).toBe(303);
    expect(location(out)).toBe("/login");
    session.getAdminContext.mockResolvedValue(member);
    const refused = await callback(query, started.cookie);
    expect(reason(refused)).toBe("forbidden");
    plain(refused, query);
    expect(db.dump("data_connections")).toHaveLength(0);
  });
});
