import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { ConnectorActor } from "../grants";
import { parseManifest, type ConnectorManifestInput } from "../manifest";
import { CONNECTOR_ERRORS, SIGNIN_REASONS } from "../messages";
import { fakeOAuthServer, OAUTH_ISSUER, PRM_URL, testMcpOAuthManifest, type FakeOAuthOptions } from "../testing/oauthServer";
import { ACCESS_SLOT, freshMcpAccessToken, REFRESH_SLOT } from "../tokenKeeper";
import { openConnectorSecret, VaultOpenError } from "../vault";

// The made-up connector that signs in to its MCP server, offered as if its switch were on.
vi.mock("../registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../registry")>();
  const { parseManifest: parse } = await import("../manifest");
  const { testMcpOAuthManifest: input } = await import("../testing/oauthServer");
  const m = parse(input);
  return {
    ...actual,
    getConnector: (id: string) => (id === m.id ? m : actual.getConnector(id)),
    knownConnector: (id: string) => (id === m.id ? m : actual.knownConnector(id)),
  };
});

const { startMcpSignIn, finishMcpSignIn } = await import("./signIn");
const { discover } = await import("./discovery");
const { check, disconnect, listAccounts, pickAccount, readLiveFor, mcpRevokedMessage } = await import("../service");
const { GET: clientDocument } = await import("@/app/api/connectors/oauth/client/route");
const { readyMethods } = await import("../registry");

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { tenantId: "ten_b", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const adminA: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const adminB: ConnectorActor = { kind: "human", uid: "usr_other", role: "admin" };
const NOW = new Date("2026-12-15T10:00:00.000Z");
const ORIGIN = "https://app.example.test";
const HEADERS = new Headers({ origin: ORIGIN, host: "app.example.test" });
const M = parseManifest(testMcpOAuthManifest);

const TOOLS = (companies: { id: string; name: string }[]) => ({
  who_am_i: () => ({ team: "Made-up team" }),
  list_companies: () => ({ companies }),
  history: () => ({ data: [{ date: "2026-12-10", count: 3 }], pagination: { hasMore: false } }),
  cited: () => ({ data: [] }),
  prompts: () => ({ data: [], pagination: { hasMore: false } }),
});
const TWO = [
  { id: "Cmp_1", name: "One Ltd" },
  { id: "Cmp_2", name: "Two Ltd" },
];

let db: FakeFirestore;
let control: FakeFirestore;
let ids: string[];
const server = (over: Partial<FakeOAuthOptions> = {}) => fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", ...over });
const deps = (s: ReturnType<typeof server>, now = NOW) => ({ db, controlDb: control, transport: s.transport, limit: async () => false, log: () => {}, now, sleep: async () => {}, newId: () => ids.shift()! });

async function signIn(ctx: TenantContext, actor: ConnectorActor, s: ReturnType<typeof server>, opts: { body?: unknown; approve?: Parameters<ReturnType<typeof server>["approve"]>[1] } = {}) {
  const started = await startMcpSignIn(ctx, actor, M.id, opts.body ?? {}, HEADERS, deps(s));
  if (!started.ok) return { started, done: null };
  const query = s.approve(started.value.url, opts.approve);
  const cookieHeader = `${started.value.cookie.name}=${started.value.cookie.value}`;
  const done = await finishMcpSignIn(ctx, actor, { query, cookieHeader, headers: HEADERS }, deps(s));
  return { started, done };
}
const load = async (ctx: TenantContext, id: string) => (await forTenant(ctx, db).dataConnections.getById(id))!;

beforeEach(() => {
  db = new FakeFirestore();
  control = new FakeFirestore();
  ids = ["dcn_aaaaaaaaaaaaaaaaaaaa", "dcn_bbbbbbbbbbbbbbbbbbbb", "dcn_cccccccccccccccccccc"];
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "mcp-oauth-test-vault-root-0123456789abcd");
  vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", ORIGIN);
  vi.stubEnv("CONNECTOR_ACME_OAUTH_CLIENT_ID", "");
  vi.stubEnv("CONNECTOR_ACME_OAUTH_CLIENT_SECRET", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("discovery", () => {
  it("follows the 401's pointer to the resource metadata, then the issuer's metadata", async () => {
    const s = server();
    const r = await discover("https://mcp.example.test/v1/mcp", deps(s));
    expect(r).toMatchObject({ ok: true, value: { resource: "https://mcp.example.test/v1/mcp", server: { issuer: OAUTH_ISSUER, revocationEndpoint: `${OAUTH_ISSUER}/revoke` } } });
    expect(s.seen.map((x) => x.url).slice(0, 3)).toEqual(["https://mcp.example.test/v1/mcp", PRM_URL, `${OAUTH_ISSUER}/.well-known/oauth-authorization-server`]);
  });

  it("refuses a server whose metadata names another issuer", async () => {
    expect(await discover("https://mcp.example.test/v1/mcp", deps(server({ declaredIssuer: "https://other.example.test" })))).toEqual({ ok: false, why: "wrong_issuer" });
  });

  it("refuses a server without PKCE S256, and one whose metadata redirects", async () => {
    expect(await discover("https://mcp.example.test/v1/mcp", deps(server({ pkce: ["plain"] })))).toEqual({ ok: false, why: "no_s256" });
    expect(await discover("https://mcp.example.test/v1/mcp", deps(server({ metadataRedirect: true })))).toEqual({ ok: false, why: "no_server_metadata" });
  });
});

describe("the client, in order: registered ahead, client metadata document, registered on the spot", () => {
  it("registers on the spot once per connector and issuer, for every brand", async () => {
    const s = server();
    const a = await signIn(A, adminA, s);
    const b = await signIn(B, adminB, s);
    expect(a.done).toMatchObject({ ok: true });
    expect(b.done).toMatchObject({ ok: true });
    expect(s.registered).toEqual(["dcr-client-1"]);
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).oauth).toMatchObject({ client: "dcr", clientId: "dcr-client-1", auth: "none" });
    expect((await load(B, "dcn_bbbbbbbbbbbbbbbbbbbb")).oauth).toMatchObject({ client: "dcr", clientId: "dcr-client-1" });
  });

  it("uses a client registered ahead first, with its secret in the form", async () => {
    vi.stubEnv("CONNECTOR_ACME_OAUTH_CLIENT_ID", "made-up-registered");
    vi.stubEnv("CONNECTOR_ACME_OAUTH_CLIENT_SECRET", "made-up-registered-secret");
    const s = server({ cimd: true });
    const { started, done } = await signIn(A, adminA, s);
    expect(started.ok && new URL(started.value.url).searchParams.get("client_id")).toBe("made-up-registered");
    expect(done).toMatchObject({ ok: true });
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).oauth).toMatchObject({ client: "registered", clientId: "made-up-registered", auth: "client_secret_post" });
    const exchange = s.seen.find((x) => x.form.grant_type === "authorization_code")!;
    expect(exchange.form).toMatchObject({ client_id: "made-up-registered", client_secret: "made-up-registered-secret", resource: "https://mcp.example.test/v1/mcp" });
    expect(s.registered).toEqual([]);
  });

  it("uses this copy's client metadata document when the server takes one", async () => {
    const s = server({ cimd: true });
    const { started, done } = await signIn(A, adminA, s);
    expect(started.ok && new URL(started.value.url).searchParams.get("client_id")).toBe(`${ORIGIN}/api/connectors/oauth/client`);
    expect(done).toMatchObject({ ok: true });
    expect(s.registered).toEqual([]);
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).oauth).toMatchObject({ client: "cimd" });
  });

  it("connects nothing when the server refuses the registration, or wants a secret back", async () => {
    for (const registration of ["refuse", "secret"] as const) {
      const r = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(server({ registration })));
      expect(r).toMatchObject({ ok: false, status: 502, error: "registration_refused", message: SIGNIN_REASONS.registration_refused });
    }
    expect(db.dump("data_connection_states")).toEqual([]);
  });

  it("serves its client metadata document from its configured origin, only while the switch is on", async () => {
    const res = await clientDocument();
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc).toMatchObject({ client_id: `${ORIGIN}/api/connectors/oauth/client`, redirect_uris: [`${ORIGIN}/api/admin/connectors/mcp-callback`], token_endpoint_auth_method: "none" });
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    expect((await clientDocument()).status).toBe(404);
  });
});

describe("signing in", () => {
  it("seals the tokens with the brand and connection bound in, and waits for a company to be picked", async () => {
    const s = server();
    const { started, done } = await signIn(A, adminA, s);
    expect(started.ok && started.value.cookie.path).toBe("/api/admin/connectors/mcp-callback");
    expect(done).toMatchObject({ ok: true, connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", reconnected: false });
    const conn = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    expect(conn).toMatchObject({ method: "mcp_oauth", account: "", status: "connected", oauth: { issuer: OAUTH_ISSUER, tokenEndpoint: `${OAUTH_ISSUER}/token` } });
    expect(openConnectorSecret("ten_a", conn.id, ACCESS_SLOT, conn.secrets[ACCESS_SLOT]!)).toMatch(/^made-up-access-/);
    expect(() => openConnectorSecret("ten_b", conn.id, REFRESH_SLOT, conn.secrets[REFRESH_SLOT]!)).toThrow(VaultOpenError);

    const listed = await listAccounts(A, adminA, conn.id, deps(s));
    expect(listed).toMatchObject({ ok: true, value: { accounts: [{ id: "Cmp_1", label: "One Ltd" }, { id: "Cmp_2", label: "Two Ltd" }] } });
    expect(await pickAccount(A, adminA, conn.id, { account: "Cmp_9" }, deps(s))).toMatchObject({ ok: false, error: "account_refused" });
    expect(await pickAccount(A, adminA, conn.id, { account: "Cmp_2" }, deps(s))).toMatchObject({ ok: true });
    expect((await load(A, conn.id)).account).toBe("Cmp_2");
    // The company picked goes into every call as `account`.
    await readLiveFor(A, adminA, conn.id, { stream: "daily", period: "last_7_days" }, deps(s));
    const call = s.mcpRequests.filter((r) => r.method === "tools/call" && r.params.name === "history").at(-1)!;
    expect((call.params.arguments as Record<string, unknown>).company).toBe("Cmp_2");
  });

  it("takes the only company by itself", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS([{ id: "Cmp_1", name: "One Ltd" }]) }, registration: "ok" });
    await signIn(A, adminA, s);
    expect(await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).toMatchObject({ account: "Cmp_1", label: "One Ltd" });
  });

  it("refuses an issuer on the way back that isn't the one it started with, and saves nothing", async () => {
    const { done } = await signIn(A, adminA, server(), { approve: { iss: "https://other.example.test" } });
    expect(done).toMatchObject({ ok: false, reason: "wrong_issuer" });
    expect(db.dump("data_connections")).toEqual([]);
  });

  it("refuses another browser, and says when access wasn't given", async () => {
    const s = server();
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    if (!started.ok) throw new Error("not started");
    const query = s.approve(started.value.url);
    expect(await finishMcpSignIn(A, adminA, { query, cookieHeader: null, headers: HEADERS }, deps(s))).toMatchObject({ ok: false, reason: "wrong_browser" });
    const denied = await signIn(A, adminA, s, { approve: { error: "access_denied" } });
    expect(denied.done).toMatchObject({ ok: false, reason: "provider_denied" });
  });

  it("is refused while its switch is off, and isn't offered", async () => {
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    expect(await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(server()))).toMatchObject({ ok: false, status: 400, error: "method_not_supported" });
    expect(readyMethods(M)).toEqual([]);
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "true");
    expect(readyMethods(M)).toEqual(["mcp"]);
  });
});

describe("keeping it fresh", () => {
  it("refreshes at the connection's own token endpoint, naming the resource", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", expiresIn: 120 });
    await signIn(A, adminA, s);
    const before = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const r = await check(A, adminA, before.id, deps(s));
    expect(r).toMatchObject({ ok: true, value: { check: { ok: true } } });
    const refresh = s.seen.find((x) => x.form.grant_type === "refresh_token")!;
    expect(refresh.url).toBe(`${OAUTH_ISSUER}/token`);
    expect(refresh.form).toMatchObject({ client_id: "dcr-client-1", resource: "https://mcp.example.test/v1/mcp" });
    const after = await load(A, before.id);
    expect(after.secrets[ACCESS_SLOT]!.blob.ct).not.toBe(before.secrets[ACCESS_SLOT]!.blob.ct);
  });

  it("marks the connection Sign in again when the server ended the sign in", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", expiresIn: 30, refreshRefused: true });
    await signIn(A, adminA, s);
    const r = await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s));
    expect(r).toMatchObject({ ok: false, error: "signin_again" });
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).health).toMatchObject({ state: "broken", lastErrorCode: "signin_again" });
    expect(CONNECTOR_ERRORS.signin_again).toContain("Sign in again");
  });

  it("never opens another brand's sign in", async () => {
    const s = server();
    await signIn(B, adminB, s);
    const theirs = await load(B, "dcn_aaaaaaaaaaaaaaaaaaaa");
    expect(await freshMcpAccessToken(A, theirs, null, "usr_admin", deps(s))).toMatchObject({ ok: false, code: "secret_unopenable" });
  });
});

describe("disconnecting", () => {
  it("revokes the refresh token at the source, and leaves another brand's connection alone", async () => {
    const s = server();
    await signIn(A, adminA, s);
    await signIn(B, adminB, s);
    const theirs = await load(B, "dcn_bbbbbbbbbbbbbbbbbbbb");
    const ours = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const ourRefresh = openConnectorSecret("ten_a", ours.id, REFRESH_SLOT, ours.secrets[REFRESH_SLOT]!);
    const r = await disconnect(A, adminA, ours.id, deps(s));
    expect(r).toMatchObject({ ok: true, value: { revoked: true, message: mcpRevokedMessage("Acme Sign In") } });
    expect(s.revoked).toEqual([ourRefresh]);
    expect((await load(A, ours.id))).toMatchObject({ status: "disconnected", secrets: {} });
    expect(await load(B, theirs.id)).toEqual(theirs);
    expect(await check(B, adminB, theirs.id, deps(s))).toMatchObject({ ok: true, value: { check: { ok: true } } });
  });

  it("says how to remove YouGrow there when the server can't revoke", async () => {
    const s = server({ revocation: false });
    await signIn(A, adminA, s);
    const r = await disconnect(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s));
    expect(r).toMatchObject({ ok: true, value: { revoked: false, message: "Disconnected. In Acme, open Settings, then Apps, and remove YouGrow." } });
    expect(s.seen.some((x) => x.url.endsWith("/revoke"))).toBe(false);
  });
});

describe("the manifest", () => {
  it("needs the accounts hook exactly when the sign in picks an account", () => {
    const input = testMcpOAuthManifest as unknown as ConnectorManifestInput;
    expect(() => parseManifest({ ...input, hooks: { ...input.hooks, accounts: undefined } })).toThrow(/mcp.accounts/);
    const connect = (testMcpOAuthManifest.connect[0] as { auth: object }).auth;
    expect(() => parseManifest({ ...input, connect: [{ ...input.connect[0], auth: { ...connect, scopes: ["write"] } }] } as ConnectorManifestInput)).toThrow(/scope write has no shares line/);
  });
});
