import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { changeDataConnection, forTenant, type TenantContext } from "@/lib/tenant";
import type { ConnectorActor } from "../grants";
import { parseManifest, type ConnectorManifestInput } from "../manifest";
import { CONNECTOR_ERRORS, MCP_SIGN_IN_BUSY, mcpKeptMessage, mcpKeptUncheckedMessage, signedInAccountGoneMessage, signedInAccountNeededMessage, SIGNIN_REASONS } from "../messages";
import { fakeOAuthServer, OAUTH_ISSUER, OTHER_ISSUER, OTHER_MCP_URL, otherMcpOAuthManifest, PRM_URL, soloMcpOAuthManifest, testMcpOAuthManifest, type FakeOAuthOptions } from "../testing/oauthServer";
import type { Transport } from "../safeFetch";
import { ACCESS_SLOT, brandKeeperPort, freshMcpAccessToken, keepFresh, mcpRefresher, REFRESH_SLOT, type KeeperPort } from "../tokenKeeper";
import { openConnectorSecret, sealConnectorSecret, signConnectorState, VaultOpenError, verifyConnectorState } from "../vault";

// The made-up connectors that sign in to their MCP servers, offered as if their switches were on.
vi.mock("../registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../registry")>();
  const { parseManifest: parse } = await import("../manifest");
  const { testMcpOAuthManifest: one, otherMcpOAuthManifest: two, soloMcpOAuthManifest: three } = await import("../testing/oauthServer");
  const made = new Map([one, two, three].map((input) => [input.id, parse(input)] as const));
  return {
    ...actual,
    getConnector: (id: string) => made.get(id) ?? actual.getConnector(id),
    knownConnector: (id: string) => made.get(id) ?? actual.knownConnector(id),
  };
});

const { startMcpSignIn, finishMcpSignIn, CLIENT_ID_TOO_LONG, CLIENT_OTHER_SERVER, MCP_SIGN_IN_LIMIT } = await import("./signIn");
const { discover } = await import("./discovery");
const { refreshTokens, tokenFailureCode } = await import("./tokens");
const { check, disconnect, listAccounts, listForActor, pickAccount, readLiveFor, mcpRevokedMessage } = await import("../service");
const { accountPickerWords, accountWords, activityWords, bannerWords, changeWords, chooseWords, collectedCell, collectedLines, connectorStatus, LISTING_COPY, picksWhatItReads, PICKER_COPY, signInNounOf, stateOf, waitingSignInOf, youNeedOf } = await import("@/components/admin/connectors/words");
const { listingBanner } = await import("@/components/admin/connectors/listingBanner");
const { signInReasonWords } = await import("@/components/admin/connectors/words");
const { dataSourceItem } = await import("@/lib/review/summary");
const { noCurrencyNote } = await import("../mcp/hooks");
const { pickNounOf } = await import("../pickWords");
const { MANIFESTS } = await import("../manifests");
const { mcpAccountNoun } = await import("../manifest");
const { GET: clientDocumentRoute } = await import("@/app/api/connectors/oauth/client/[connectorId]/route");
const { clientMetadataDocument, resolveClient } = await import("./clients");
const clientDocument = (connectorId = "acme-signin") => clientDocumentRoute(new Request(`${ORIGIN}/api/connectors/oauth/client/${connectorId}`), { params: Promise.resolve({ connectorId }) });
const { readyMethods } = await import("../registry");
const { agentConnections } = await import("../agentApi");
const { setGrants } = await import("../service");
const { PLANNING } = await import("../testing/signals");
const { collectConnection } = await import("../collect/run");
const { purgeConnections, purgeLines } = await import("../purge");

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { tenantId: "ten_b", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const adminA: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const adminB: ConnectorActor = { kind: "human", uid: "usr_other", role: "admin" };
const NOW = new Date("2026-12-15T10:00:00.000Z");
const ORIGIN = "https://app.example.test";
const HEADERS = new Headers({ origin: ORIGIN, host: "app.example.test" });
const M = parseManifest(testMcpOAuthManifest);
const OTHER = parseManifest(otherMcpOAuthManifest);
const CALLBACK = "/api/admin/connectors/mcp-callback/acme-signin";
/** How a public client proves itself: nothing to send. */
const PUBLIC = { secret: null, problem: null };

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

async function signIn(ctx: TenantContext, actor: ConnectorActor, s: ReturnType<typeof server>, opts: { body?: unknown; approve?: Parameters<ReturnType<typeof server>["approve"]>[1]; connectorId?: string } = {}) {
  const connectorId = opts.connectorId ?? M.id;
  const started = await startMcpSignIn(ctx, actor, connectorId, opts.body ?? {}, HEADERS, deps(s));
  if (!started.ok) return { started, done: null };
  const query = s.approve(started.value.url, opts.approve);
  const cookieHeader = `${started.value.cookie.name}=${started.value.cookie.value}`;
  const done = await finishMcpSignIn(ctx, actor, { connectorId, query, cookieHeader }, deps(s));
  return { started, done };
}
/** Two servers' transports as one, each answering for its own hosts. */
const both = (one: ReturnType<typeof server>, two: ReturnType<typeof server>): Transport => (url, init, limits) =>
  (new URL(url).hostname.endsWith("2.example.test") ? two : one).transport(url, init, limits);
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
  vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "");
  vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET", "");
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

  it("refuses, in plain words, a server whose addresses are longer than a sign in keeps, or a client id that is", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", longTokenEndpoint: true });
    expect(await discover("https://mcp.example.test/v1/mcp", deps(s), { issuer: OAUTH_ISSUER })).toEqual({ ok: false, why: "too_long" });
    expect(await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s))).toMatchObject({ ok: false, status: 502, error: "discovery_failed", message: SIGNIN_REASONS.discovery_failed });
    expect(db.dump("data_connection_states")).toEqual([]);
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "x".repeat(1001));
    expect(await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(server()))).toMatchObject({ ok: false, status: 503, error: "oauth_unconfigured", message: CLIENT_ID_TOO_LONG });
    expect(db.dump("data_connection_states")).toEqual([]);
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
    // Named for the connector, so the vendor's consent screen says which connector it is for.
    expect(s.seen.find((x) => x.url.endsWith("/register"))?.json).toMatchObject({ client_name: "YouGrow for Acme Sign In" });
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).oauth).toMatchObject({ client: "dcr", clientId: "dcr-client-1", auth: "none" });
    expect((await load(B, "dcn_bbbbbbbbbbbbbbbbbbbb")).oauth).toMatchObject({ client: "dcr", clientId: "dcr-client-1" });
  });

  it("uses a client registered ahead first, with its secret in the form", async () => {
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-registered");
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET", "made-up-registered-secret");
    const s = server({ cimd: true });
    const { started, done } = await signIn(A, adminA, s);
    expect(started.ok && new URL(started.value.url).searchParams.get("client_id")).toBe("made-up-registered");
    expect(done).toMatchObject({ ok: true });
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).oauth).toMatchObject({ client: "registered", clientId: "made-up-registered", auth: "client_secret_post" });
    const exchange = s.seen.find((x) => x.form.grant_type === "authorization_code")!;
    expect(exchange.form).toMatchObject({ client_id: "made-up-registered", client_secret: "made-up-registered-secret", resource: "https://mcp.example.test/v1/mcp" });
    expect(s.registered).toEqual([]);
  });

  it("doesn't start with a client registered ahead with another server than the one found", async () => {
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-registered");
    // The pin is the registered client's issuer, so the start stops at discovery.
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, issuer: OTHER_ISSUER, registration: "ok" });
    const r = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    expect(r).toMatchObject({ ok: false, status: 502, error: "discovery_failed" });
    expect(s.registered).toEqual([]);
    expect(db.dump("data_connection_states")).toEqual([]);
    // And the client itself is never used at another server, whatever reaches it.
    const server2 = { issuer: OTHER_ISSUER, authorizationEndpoint: `${OTHER_ISSUER}/authorize`, tokenEndpoint: `${OTHER_ISSUER}/token`, registrationEndpoint: null, revocationEndpoint: null, cimd: false, authMethods: ["none"], issRequired: false };
    const method = M.connect[0] as { auth: Parameters<typeof resolveClient>[0]["oauth"] };
    expect(await resolveClient({ connectorId: M.id, connectorName: M.name, oauth: method.auth, server: server2, redirectUri: `${ORIGIN}${CALLBACK}` }, { controlDb: control })).toEqual({ ok: false, why: "client_other_server" });
    expect(CLIENT_OTHER_SERVER).toMatch(/another sign in server/);
  });

  it("uses this copy's client metadata document when the server takes one", async () => {
    const s = server({ cimd: true });
    const { started, done } = await signIn(A, adminA, s);
    expect(started.ok && new URL(started.value.url).searchParams.get("client_id")).toBe(`${ORIGIN}/api/connectors/oauth/client/acme-signin`);
    expect(started.ok && new URL(started.value.url).searchParams.get("redirect_uri")).toBe(`${ORIGIN}${CALLBACK}`);
    expect(done).toMatchObject({ ok: true });
    expect(s.registered).toEqual([]);
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).oauth).toMatchObject({ client: "cimd" });
  });

  it("connects nothing when the server refuses the registration, or hands back a secret with any method or none", async () => {
    for (const registration of ["refuse", "secret", "secret_public", "secret_no_method"] as const) {
      const r = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(server({ registration })));
      expect(r).toMatchObject({ ok: false, status: 502, error: "registration_refused", message: SIGNIN_REASONS.registration_refused });
    }
    expect(control.dump("connector_oauth_clients")).toEqual([]);
    expect(db.dump("data_connection_states")).toEqual([]);
  });

  it("serves its client metadata document from its configured origin, only while the switch is on", async () => {
    const res = await clientDocument();
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc).toEqual(clientMetadataDocument(ORIGIN, M));
    expect(doc.client_name).toBe("YouGrow for Acme Sign In");
    expect(doc).toMatchObject({ client_id: `${ORIGIN}/api/connectors/oauth/client/acme-signin`, redirect_uris: [`${ORIGIN}${CALLBACK}`], token_endpoint_auth_method: "none" });
    expect(res.headers.get("cache-control")).toBe("max-age=300");
    // Another connector's document lists only its own address; a connector that doesn't sign in has none.
    expect((await (await clientDocument("beta-signin")).json()).redirect_uris).toEqual([`${ORIGIN}/api/admin/connectors/mcp-callback/beta-signin`]);
    expect((await clientDocument("acme-answers")).status).toBe(404);
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    expect((await clientDocument()).status).toBe(404);
  });
});

describe("signing in", () => {
  it("seals the tokens with the brand and connection bound in, and waits for a company to be picked", async () => {
    const s = server();
    const { started, done } = await signIn(A, adminA, s);
    expect(started.ok && started.value.cookie.path).toBe(CALLBACK);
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

  it("fills a company the accounts tool lists by a number as a number, and one listed as text as text", async () => {
    const companies = [
      { id: 4021, name: "One Ltd" },
      { id: "0042", name: "Two Ltd" },
    ];
    const s = fakeOAuthServer({ mcp: { tools: { ...TOOLS(TWO), list_companies: () => ({ companies }) } }, registration: "ok" });
    await signIn(A, adminA, s);
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    const companyOfLastRead = async () => {
      await readLiveFor(A, adminA, id, { stream: "daily", period: "last_7_days" }, deps(s));
      const call = s.mcpRequests.filter((r) => r.method === "tools/call" && r.params.name === "history").at(-1)!;
      return (call.params.arguments as Record<string, unknown>).company;
    };
    expect(await pickAccount(A, adminA, id, { account: "4021" }, deps(s))).toMatchObject({ ok: true });
    expect((await load(A, id)).oauth).toMatchObject({ accountIsNumber: true });
    expect(await companyOfLastRead()).toBe(4021);
    // A text id that looks like a number stays text, leading zero and all.
    expect(await pickAccount(A, adminA, id, { account: "0042" }, deps(s))).toMatchObject({ ok: true });
    expect((await load(A, id)).oauth?.accountIsNumber).toBeUndefined();
    expect(await companyOfLastRead()).toBe("0042");
  });

  it("keeps a numeric company a number when it is the only one, and on a sign in again", async () => {
    const s = fakeOAuthServer({ mcp: { tools: { ...TOOLS(TWO), list_companies: () => ({ companies: [{ id: 77, name: "One Ltd" }] }) } }, registration: "ok" });
    await signIn(A, adminA, s);
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    expect(await load(A, id)).toMatchObject({ account: "77", oauth: { accountIsNumber: true } });
    expect((await signIn(A, adminA, s, { body: { connectionId: id } })).done).toMatchObject({ ok: true, reconnected: true });
    expect((await load(A, id)).oauth).toMatchObject({ accountIsNumber: true });
    await readLiveFor(A, adminA, id, { stream: "daily", period: "last_7_days" }, deps(s));
    const call = s.mcpRequests.filter((r) => r.method === "tools/call" && r.params.name === "history").at(-1)!;
    expect((call.params.arguments as Record<string, unknown>).company).toBe(77);
  });

  it("keeps a wider grant than it asked for, and logs only the extra scope names", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", grantedScope: "read write admin token=made-up-access-1 <b>x</b> {\"a\":1}" });
    const lines: string[] = [];
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    if (!started.ok) throw new Error("not started");
    const query = s.approve(started.value.url);
    const done = await finishMcpSignIn(A, adminA, { connectorId: M.id, query, cookieHeader: `${started.value.cookie.name}=${started.value.cookie.value}` }, { ...deps(s), log: (l: string) => lines.push(l) });
    expect(done).toMatchObject({ ok: true });
    expect(lines).toEqual(["[connectors] oauth auth.example.test wider_grant acme-signin write admin"]);
    expect(lines.join(" ")).not.toMatch(/made-up-(access|refresh)/);
  });

  it("lets a company past the picker's first 200 be picked and checked", async () => {
    const many = Array.from({ length: 205 }, (_, i) => ({ id: `Cmp_${i + 1}`, name: `Company ${i + 1}` }));
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(many) }, registration: "ok" });
    await signIn(A, adminA, s);
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    const listed = await listAccounts(A, adminA, id, deps(s));
    expect(listed).toMatchObject({ ok: true, value: { more: true } });
    expect(listed.ok && listed.value.accounts).toHaveLength(200);
    expect(await pickAccount(A, adminA, id, { account: "Cmp_204" }, deps(s))).toMatchObject({ ok: true });
    expect(await load(A, id)).toMatchObject({ account: "Cmp_204", label: "Company 204" });
    expect(await check(A, adminA, id, deps(s))).toMatchObject({ ok: true, value: { check: { ok: true } } });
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

  it("says this copy's setup is missing, in its own words, when the client registered ahead changed during the sign in", async () => {
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-registered");
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) } });
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    if (!started.ok) throw new Error("not started");
    const query = s.approve(started.value.url);
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-rotated");
    const done = await finishMcpSignIn(A, adminA, { connectorId: M.id, query, cookieHeader: `${started.value.cookie.name}=${started.value.cookie.value}` }, deps(s));
    expect(done).toMatchObject({ ok: false, reason: "oauth_unconfigured" });
    expect(SIGNIN_REASONS.oauth_unconfigured).not.toMatch(/Google/);
  });

  it("refuses another browser, and says when access wasn't given", async () => {
    const s = server();
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    if (!started.ok) throw new Error("not started");
    const query = s.approve(started.value.url);
    expect(await finishMcpSignIn(A, adminA, { connectorId: M.id, query, cookieHeader: null }, deps(s))).toMatchObject({ ok: false, reason: "wrong_browser" });
    const denied = await signIn(A, adminA, s, { approve: { error: "access_denied" } });
    expect(denied.done).toMatchObject({ ok: false, reason: "provider_denied" });
  });

  it("sends the vendor only an opaque nonce as the state, and keeps the signed state in the attempt's cookie", async () => {
    const s = server();
    const one = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    const two = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    if (!one.ok || !two.ok) throw new Error("not started");
    const nonce = new URL(one.value.url).searchParams.get("state") ?? "";
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(one.value.url).not.toContain(A.tenantId);
    expect(one.value.url).not.toContain(adminA.uid);
    // The cookie is named from the nonce and holds the verifier, then the signed state: not the nonce again.
    const [verifier, ...rest] = one.value.cookie.value.split(".");
    const signed = rest.join(".");
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifier).not.toBe(nonce);
    expect(signed).not.toBe("");
    expect(one.value.cookie.value.startsWith(nonce)).toBe(false);
    expect(one.value.url).not.toContain(signed);

    const query = s.approve(one.value.url);
    const back = (value: string) => finishMcpSignIn(A, adminA, { connectorId: M.id, query, cookieHeader: `${one.value.cookie.name}=${value}` }, deps(s));
    // Another attempt's signed state, or a changed one, in this attempt's cookie.
    const otherSigned = two.value.cookie.value.split(".").slice(1).join(".");
    expect(await back(`${verifier}.${otherSigned}`)).toMatchObject({ ok: false, reason: "bad_state" });
    expect(await back(`${verifier}.${signed}x`)).toMatchObject({ ok: false, reason: "bad_state" });
    expect(await back(verifier!)).toMatchObject({ ok: false, reason: "wrong_browser" });
    // A state signed without the MCP purpose, as Sign in with Google's is, is refused here.
    const fields = verifyConnectorState(signed)!;
    expect(fields.k).toBe("mcp");
    const { k: _purpose, ...googleLike } = fields;
    expect(await back(`${verifier}.${signConnectorState(googleLike)}`)).toMatchObject({ ok: false, reason: "bad_state" });
    expect(await back(`${verifier}.${signConnectorState({ ...googleLike, k: "google" })}`)).toMatchObject({ ok: false, reason: "bad_state" });
    // A state that isn't a nonce is refused before any cookie is read.
    const signedQuery = new URLSearchParams(query);
    signedQuery.set("state", signed);
    expect(await finishMcpSignIn(A, adminA, { connectorId: M.id, query: signedQuery, cookieHeader: `${one.value.cookie.name}=${one.value.cookie.value}` }, deps(s)))
      .toMatchObject({ ok: false, reason: "bad_state", cookieName: null });
    // The real cookie still finishes the sign in.
    expect(await back(one.value.cookie.value)).toMatchObject({ ok: true });
  });

  it("is refused while its switch is off, and isn't offered", async () => {
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    expect(await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(server()))).toMatchObject({ ok: false, status: 400, error: "method_not_supported" });
    expect(readyMethods(M)).toEqual([]);
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "true");
    expect(readyMethods(M)).toEqual(["mcp"]);
  });
});

describe("a mix-up between two vendors", () => {
  // A's authorization server is hostile: it sends the person on to B's, hoping B's code comes back
  // to A's sign in and is swapped at A's token endpoint with YouGrow's verifier.
  const setUp = () => {
    const a = server({ cimd: true });
    const b = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, issuer: OTHER_ISSUER, mcpUrl: OTHER_MCP_URL, cimd: true, cimdDocument: (id) => (id.startsWith(`${ORIGIN}/api/connectors/oauth/client/`) ? clientMetadataDocument(ORIGIN, id.endsWith("/beta-signin") ? OTHER : M) : null) });
    const d = { ...deps(a), transport: both(a, b) };
    return { a, b, d };
  };
  const bounce = (fromA: string, b: ReturnType<typeof server>, redirectUri: string) => {
    const at = new URL(fromA);
    const to = new URL(b.authorizeUrl);
    for (const k of ["response_type", "scope", "state", "code_challenge", "code_challenge_method"]) to.searchParams.set(k, at.searchParams.get(k) ?? "");
    to.searchParams.set("client_id", `${ORIGIN}/api/connectors/oauth/client/beta-signin`);
    to.searchParams.set("redirect_uri", redirectUri);
    to.searchParams.set("resource", OTHER_MCP_URL);
    return to.toString();
  };

  it("B refuses to send its code to A's address, since B's client lists only its own", async () => {
    const { a, b, d } = setUp();
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, d);
    if (!started.ok) throw new Error("not started");
    expect(() => b.approve(bounce(started.value.url, b, `${ORIGIN}${CALLBACK}`))).toThrow(/didn't list/);
    expect(a.seen.some((x) => x.url.endsWith("/token"))).toBe(false);
  });

  it("refuses B's code at B's address for a sign in that started for A, and swaps nothing at A", async () => {
    const { a, b, d } = setUp();
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, d);
    if (!started.ok) throw new Error("not started");
    const query = b.approve(bounce(started.value.url, b, `${ORIGIN}/api/admin/connectors/mcp-callback/beta-signin`));
    const cookieHeader = `${started.value.cookie.name}=${started.value.cookie.value}`;
    expect(await finishMcpSignIn(A, adminA, { connectorId: OTHER.id, query, cookieHeader }, d)).toMatchObject({ ok: false, reason: "bad_state" });
    expect(a.seen.some((x) => x.form.grant_type === "authorization_code")).toBe(false);
    expect(b.seen.some((x) => x.form.grant_type === "authorization_code")).toBe(false);
    expect(db.dump("data_connections")).toEqual([]);
    // The sign in for A is still waiting, unclaimed: nothing was used up by the refusal.
    expect(db.dump("data_connection_states")).toHaveLength(1);
  });

  it("refuses a callback that names B as the issuer of a sign in that started at A", async () => {
    const { done } = await signIn(A, adminA, server(), { approve: { iss: OTHER_ISSUER } });
    expect(done).toMatchObject({ ok: false, reason: "wrong_issuer" });
  });
});

describe("the issuer on the way back", () => {
  it("refuses a callback without iss when the server said it always names itself", async () => {
    const s = server({ issSupported: true });
    const { done } = await signIn(A, adminA, s, { approve: { iss: null } });
    expect(done).toMatchObject({ ok: false, reason: "wrong_issuer" });
    expect(s.seen.some((x) => x.form.grant_type === "authorization_code")).toBe(false);
  });

  it("takes a callback without iss from a server that never said it names itself", async () => {
    const { done } = await signIn(A, adminA, server(), { approve: { iss: null } });
    expect(done).toMatchObject({ ok: true });
  });

  it("keeps whether the server names itself on the connection's grant", async () => {
    await signIn(A, adminA, server({ issSupported: true }));
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).oauth).toMatchObject({ issRequired: true, redirectUri: `${ORIGIN}${CALLBACK}` });
  });

  it("refuses discovery that finds another issuer than the manifest pins", async () => {
    expect(await discover("https://mcp.example.test/v1/mcp", deps(server()), { issuer: "https://pinned.example.test" })).toEqual({ ok: false, why: "wrong_issuer" });
    expect(await discover("https://mcp.example.test/v1/mcp", deps(server()), { issuer: OAUTH_ISSUER })).toMatchObject({ ok: true, value: { server: { issuer: OAUTH_ISSUER } } });
  });
});

describe("tokens a refused sign in throws away", () => {
  it("revokes them at the source when the scope wasn't granted, or no refresh token came back", async () => {
    const narrow = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", grantedScope: "other" });
    expect((await signIn(A, adminA, narrow)).done).toMatchObject({ ok: false, reason: "provider_scope_not_granted" });
    expect(narrow.revoked).toHaveLength(1);
    expect(narrow.live().refresh).toEqual([]);
    const once = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", noRefreshToken: true });
    expect((await signIn(A, adminA, once)).done).toMatchObject({ ok: false, reason: "provider_no_refresh" });
    expect(once.revoked).toHaveLength(1);
    expect(once.live()).toEqual({ access: [], refresh: [] });
    expect(db.dump("data_connections")).toEqual([]);
  });

  it("revokes them when the first check fails", async () => {
    const s = fakeOAuthServer({ mcp: { tools: { ...TOOLS(TWO), who_am_i: () => ({ isError: true, text: "made-up refusal" }) } }, registration: "ok" });
    expect((await signIn(A, adminA, s)).done).toMatchObject({ ok: false, reason: "check_failed" });
    expect(s.live().refresh).toEqual([]);
  });

  it("keeps them when the account is taken by a connection signed in as the same client, whose grant they may share", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS([{ id: "Cmp_1", name: "One Ltd" }]) }, registration: "ok" });
    await signIn(A, adminA, s);
    expect((await signIn(A, adminA, s)).done).toMatchObject({ ok: false, reason: "account_taken" });
    expect(s.revoked).toEqual([]);
  });
});

describe("signing in again", () => {
  it("revokes the old sign in's refresh token when it was for another client, and leaves it when it was the same client", async () => {
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-registered");
    const s = fakeOAuthServer({ mcp: { tools: TOOLS([{ id: "Cmp_1", name: "One Ltd" }]) }, registration: "ok" });
    await signIn(A, adminA, s);
    const before = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const oldRefresh = openConnectorSecret("ten_a", before.id, REFRESH_SLOT, before.secrets[REFRESH_SLOT]!);
    // The same client: nothing revoked.
    expect((await signIn(A, adminA, s, { body: { connectionId: before.id } })).done).toMatchObject({ ok: true, reconnected: true });
    expect(s.revoked).toEqual([]);
    // The registered client taken away: the next sign in again registers on the spot, and the old one is revoked.
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "");
    const mid = await load(A, before.id);
    const midRefresh = openConnectorSecret("ten_a", mid.id, REFRESH_SLOT, mid.secrets[REFRESH_SLOT]!);
    expect(midRefresh).not.toBe(oldRefresh);
    expect((await signIn(A, adminA, s, { body: { connectionId: before.id } })).done).toMatchObject({ ok: true, reconnected: true });
    expect(s.revoked).toEqual([midRefresh]);
    expect((await load(A, before.id)).oauth).toMatchObject({ client: "dcr" });
  });

  it("revokes the old refresh token the record holds when the sign in again saves, after a refresh rotated it", async () => {
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-registered");
    const s = fakeOAuthServer({ mcp: { tools: TOOLS([{ id: "Cmp_1", name: "One Ltd" }]) }, registration: "ok" });
    await signIn(A, adminA, s);
    const before = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const stale = openConnectorSecret("ten_a", before.id, REFRESH_SLOT, before.secrets[REFRESH_SLOT]!);
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "");
    const started = await startMcpSignIn(A, adminA, M.id, { connectionId: before.id }, HEADERS, deps(s));
    if (!started.ok) throw new Error("not started");
    // A refresh lands after the sign in again read the old record and before it saves.
    const rotated = "made-up-refresh-rotated";
    let once = true;
    const transport: Transport = async (url, init, limits) => {
      if (once && new URL(url).hostname === "mcp.example.test") {
        once = false;
        await changeDataConnection(A, before.id, (cur) => ({ patch: { secrets: { ...cur.secrets, [REFRESH_SLOT]: sealConnectorSecret("ten_a", before.id, REFRESH_SLOT, rotated, NOW) } }, activity: [] }), db);
      }
      return s.transport(url, init, limits);
    };
    const query = s.approve(started.value.url);
    const done = await finishMcpSignIn(A, adminA, { connectorId: M.id, query, cookieHeader: `${started.value.cookie.name}=${started.value.cookie.value}` }, { ...deps(s), transport });
    expect(done).toMatchObject({ ok: true, reconnected: true });
    expect(once).toBe(false);
    expect(s.revoked).toEqual([rotated]);
    expect(s.revoked).not.toContain(stale);
  });
});

describe("signing in again on a connection that never picked", () => {
  it("takes the only company the sign in now sees, as a first sign in does", async () => {
    const companies = [...TWO];
    const s = fakeOAuthServer({ mcp: { tools: { ...TOOLS(TWO), list_companies: () => ({ companies }) } }, registration: "ok" });
    await signIn(A, adminA, s);
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    expect(await load(A, id)).toMatchObject({ account: "" });
    companies.shift();
    expect((await signIn(A, adminA, s, { body: { connectionId: id } })).done).toMatchObject({ ok: true, reconnected: true });
    expect(await load(A, id)).toMatchObject({ account: "Cmp_2", label: "Two Ltd" });
    expect(db.dump("data_connection_activity").filter((a) => a.connectionId === id).map((a) => a.kind)).toContain("account_picked");
  });

  it("leaves it to pick when another connection of the brand reads that company already", async () => {
    const companies = [...TWO];
    const s = fakeOAuthServer({ mcp: { tools: { ...TOOLS(TWO), list_companies: () => ({ companies }) } }, registration: "ok" });
    await signIn(A, adminA, s);
    await signIn(A, adminA, s);
    await pickAccount(A, adminA, "dcn_bbbbbbbbbbbbbbbbbbbb", { account: "Cmp_2" }, deps(s));
    companies.shift();
    expect((await signIn(A, adminA, s, { body: { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa" } })).done).toMatchObject({ ok: true, reconnected: true });
    expect(await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).toMatchObject({ account: "" });
  });
});

describe("signing in again while another connection uses the old client", () => {
  it("leaves the old refresh token alone while another connection of the brand still signs in as that client", async () => {
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-registered");
    const s = server();
    const { first, second } = await twoOnOneClient(s);
    expect(first.oauth).toMatchObject({ client: "registered" });
    // The registered client taken away: the first signs in again on the spot, the second still uses the old client.
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "");
    expect((await signIn(A, adminA, s, { body: { connectionId: first.id } })).done).toMatchObject({ ok: true, reconnected: true });
    expect((await load(A, first.id)).oauth).toMatchObject({ client: "dcr" });
    expect(s.revoked).toEqual([]);
    expect((await load(A, second.id)).oauth).toMatchObject({ client: "registered" });
  });
});

describe("the words for an account a sign in picks", () => {
  it("say the vendor's word for one, and leave Google's words as they were", async () => {
    const s = server();
    await signIn(A, adminA, s);
    const listed = await listForActor(A, adminA, deps(s));
    if (!listed.ok) throw new Error("not listed");
    const view = listed.value.connections.find((c) => c.id === "dcn_aaaaaaaaaaaaaaaaaaaa")!;
    expect(view).toMatchObject({ needsAccount: true, accountNoun: "company" });
    expect(stateOf(view).label).toBe("Choose a company");
    expect(connectorStatus(M.id, [view]).label).toBe("Choose a company");
    expect(bannerWords(view)).toBe("Acme Sign In is connected, but reads nothing until a company is chosen.");
    expect(accountWords("", view.accountNoun)).toBe("No company chosen yet");
    expect(chooseWords(null)).toBe("Choose a property");
    expect(chooseWords("account")).toBe("Choose an account");
    expect(changeWords(view.accountNoun)).toBe("Change company");
    expect(accountPickerWords("company", "Acme Sign In")).toMatchObject({ title: "Which company is this brand's?", connect: "Connect this company", legend: "Company" });
    expect(listingBanner({ status: "connected", reason: null, reconnected: true, noun: "company" })?.text).toBe("Signed in again. The company it reads, who can read it and its history all stay.");
    expect(listingBanner({ status: "connected", reason: null, reconnected: true })?.text).toBe(LISTING_COPY.reconnectedBanner);
    expect(activityWords({ kind: "account_picked", code: null }, "Acme Sign In", "mcp_oauth", null, false, "company")).toBe("Company chosen for Acme Sign In");
    expect(activityWords({ kind: "failed", code: "signin_again" }, "Acme Sign In", "mcp_oauth")).toBe("Acme Sign In check failed: the sign in ended");
    expect(await pickAccount(A, adminA, view.id, { account: "Cmp_9" }, deps(s))).toMatchObject({ ok: false, message: "That company isn't one this connection can read. Pick one from the list." });
  });

  it("offer the picker only to a sign in that picks, keep the company's name, and point the Listing at an unfinished pick", async () => {
    const s = server();
    await signIn(A, adminA, s);
    const before = await listForActor(A, adminA, deps(s));
    if (!before.ok) throw new Error("not listed");
    const waiting = before.value.connections.find((c) => c.id === "dcn_aaaaaaaaaaaaaaaaaaaa")!;
    expect(waitingSignInOf(before.value.connections, M.id)?.id).toBe(waiting.id);
    expect(picksWhatItReads(waiting)).toBe(true);
    expect(picksWhatItReads({ ...waiting, accountNoun: undefined })).toBe(false);
    expect(picksWhatItReads({ ...waiting, details: { ...waiting.details!, method: "oauth_pkce" }, accountNoun: undefined })).toBe(true);
    await pickAccount(A, adminA, waiting.id, { account: "Cmp_2" }, deps(s));
    expect(await load(A, waiting.id)).toMatchObject({ account: "Cmp_2", label: "Two Ltd" });
  });

  it("never say Google, site or property to an MCP sign in, and leave Google's words as they were", async () => {
    const SOLO = parseManifest(soloMcpOAuthManifest);
    const listing = (m: typeof M) => ({ name: m.name, connect: m.connect, ready: ["mcp" as const] });
    expect(youNeedOf(listing(M))).toBe("A Acme Sign In login that can see the company this brand uses.");
    expect(youNeedOf(listing(SOLO))).toBe("A Solo Sign In login that can see the account this brand uses.");
    expect(youNeedOf({ name: "Search Console", connect: [], ready: ["oauth_pkce"] })).toBe("A Google account that can see the site or property in Search Console.");
    expect(signInNounOf(M)).toBe("company");
    expect(signInNounOf(SOLO)).toBe("account");
    expect(accountPickerWords(signInNounOf(M)!, M.name).gone).toBe("This connection isn't waiting for a company. Start again from Browse.");
    expect(PICKER_COPY.gone).toBe("This connection isn't waiting for a property. Start again from Browse.");

    const waiting = { connectorName: "Acme Sign In", health: { state: "ok" }, needsAccount: true, part: null, details: { collect: { lastDay: null } } } as unknown as Parameters<typeof collectedCell>[0];
    expect(collectedCell({ ...waiting, accountNoun: "company" })?.main).toBe("Waits for a company");
    expect(collectedCell(waiting)?.main).toBe("Waits for a property");
    expect(collectedLines({ ...waiting, accountNoun: "company" }).map((l) => l.text)).toContain("Nothing is collected until a company is chosen.");
    expect(collectedLines(waiting).map((l) => l.text)).toContain("Nothing is collected until a property is chosen.");

    // A live read before a company is chosen says so in the tool's word.
    const s = server();
    await signIn(A, adminA, s);
    expect(await readLiveFor(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", { stream: "daily", period: "last_7_days" }, deps(s))).toMatchObject({ ok: false, error: "account_needed", message: signedInAccountNeededMessage("company") });
    expect(CONNECTOR_ERRORS.account_needed).toBe("Pick which site or property this connection reads first.");
  });

  it("say the account in the tool's word on Connected, Review, activity, refusals and notes, and leave every other connector's words as they were", async () => {
    // Connected's account line.
    expect(accountWords("", "company")).toBe("No company chosen yet");
    expect(accountWords("")).toBe("No property chosen yet");

    // Review: a broken sign in is signed in again, an unpicked one waits for its own account.
    const s = server();
    await signIn(A, adminA, s);
    const conn = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const NOW_ = new Date("2026-11-23T09:00:00.000Z");
    expect(dataSourceItem(conn, NOW_)?.detail).toBe("It reads nothing until a company is chosen, so no numbers are collected.");
    const broken = { ...conn, account: "Cmp_1", health: { ...conn.health, state: "broken" as const, since: "2026-11-19T09:00:00.000Z", lastErrorCode: "signin_again" as const } };
    expect(dataSourceItem(broken, NOW_)?.detail).toBe("It can't be read since 19 Nov, so no new numbers are collected. Reconnect it by signing in again.");
    expect(dataSourceItem({ ...broken, method: "token_fields" }, NOW_)?.detail).toContain("Reconnect it with a new token.");

    // The activity line for the old account's numbers, and the stopped hint.
    expect(activityWords({ kind: "erased", code: "old_site" }, "Acme Sign In", "mcp_oauth", null, false, "company")).toBe("Collected numbers for the old company of Acme Sign In deleted");
    expect(activityWords({ kind: "erased", code: "old_site" }, "Search Console", "oauth_pkce")).toBe("Collected numbers for the old property of Search Console deleted");
    const stopped = (method: string, accountNoun?: string) =>
      collectedLines({ connectorName: "Acme Sign In", needsAccount: false, health: { state: "broken", since: "2026-11-19T09:00:00.000Z" }, details: { method, pausedAt: null, collect: { lastDay: "2026-11-18", timeZone: "UTC" } }, ...(accountNoun ? { accountNoun } : {}) } as unknown as Parameters<typeof collectedLines>[0]).map((l) => l.text);
    expect(stopped("mcp_oauth", "company")).toContain("Nothing new is collected until YouGrow can read the company again.");
    expect(stopped("mcp_oauth")).toContain("Nothing new is collected until YouGrow can read Acme Sign In again.");
    expect(stopped("oauth_pkce")).toContain("Nothing new is collected until YouGrow can read the property again.");

    // A refused sign in names the account in the tool's word; without one the words stay as they were.
    expect(signInReasonWords("account_taken", "company")).toBe("Another connection reads this company already, so nothing was saved. Check or disconnect it on Connected.");
    expect(signInReasonWords("account_gone", "company")).toBe("This sign in can't see the company this connection reads any more, so nothing was changed. Sign in with the login that can see it.");
    expect(signInReasonWords("account_taken")).toBe("Another connection reads this account already, so nothing was saved. Check or disconnect it on Connected.");
    expect(signInReasonWords("account_gone")).toBe(SIGNIN_REASONS.account_gone);
    expect(listingBanner({ status: "error", reason: "account_taken", reconnected: false, signInNoun: "company" })?.text).toContain("this company already");
    expect(signInReasonWords("denied", "company")).toBe(SIGNIN_REASONS.denied);

    // A read's currency note asks about the login, not a key.
    expect(noCurrencyNote("Acme Sign In", { noun: "company" })).toBe("Acme Sign In didn't say which currency these amounts are in, so they have no figure. Check the login you signed in with can read the company's details.");
    expect(noCurrencyNote("Stripe")).toBe("Stripe didn't say which currency these amounts are in, so they have no figure. Check the key can read your account's details.");

    // Too many starts: true for both the minute's and the hour's limit.
    expect(MCP_SIGN_IN_BUSY).toMatch(/minute/);
    expect(MCP_SIGN_IN_BUSY).toMatch(/hour/);

    // The breadcrumbs' noun, read from the manifest as written, matches the parsed one's.
    for (const raw of [testMcpOAuthManifest, soloMcpOAuthManifest, otherMcpOAuthManifest, ...MANIFESTS] as ConnectorManifestInput[]) {
      expect(pickNounOf(raw)).toBe(mcpAccountNoun(parseManifest(raw)));
    }
    expect(chooseWords(pickNounOf(testMcpOAuthManifest))).toBe("Choose a company");
    expect(chooseWords(pickNounOf(MANIFESTS.find((m) => m.id === "google-analytics")))).toBe("Choose a property");
  });

  it("say a sign in that names its own account can't see it any more, never the key words", async () => {
    let team = "Made-up team";
    const s = fakeOAuthServer({ mcp: { tools: { ...TOOLS(TWO), who_am_i: () => ({ team }) } }, registration: "ok" });
    expect((await signIn(A, adminA, s, { connectorId: "solo-signin" })).done).toMatchObject({ ok: true });
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    expect(await load(A, id)).toMatchObject({ account: "made-up team" });
    team = "Another team";
    const r = await check(A, adminA, id, deps(s));
    const message = signedInAccountGoneMessage("Solo Sign In", "account", false);
    expect(message).toBe("This sign in can't see the account this connection reads any more. Sign in to Solo Sign In again with the login that can.");
    expect(r).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_refused", message } } });
    // Vizzy's words match Connected's: no other account to choose, since this tool names its own.
    vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
    await setGrants(A, adminA, id, { grants: PLANNING }, deps(s));
    const list = await agentConnections(A, { kind: "agent", agent: "vizzy", forRole: "admin" }, deps(s));
    const conn = (list.body as { connections: Array<{ id: string; problem: string | null }> }).connections.find((c) => c.id === id)!;
    expect(conn.problem).toBe(message);
  });

  it("say the company has gone in plain words, on Check now and on a sign in again", async () => {
    const companies = [...TWO];
    const s = fakeOAuthServer({ mcp: { tools: { ...TOOLS(TWO), list_companies: () => ({ companies }) } }, registration: "ok" });
    await signIn(A, adminA, s);
    await pickAccount(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", { account: "Cmp_2" }, deps(s));
    companies.pop();
    const r = await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s));
    expect(r).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_refused", message: signedInAccountGoneMessage("Acme Sign In", "company") } } });
    expect(signedInAccountGoneMessage("Acme Sign In", "company")).not.toMatch(/token|pasted/);
    const again = await signIn(A, adminA, s, { body: { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa" } });
    expect(again.done).toMatchObject({ ok: false, reason: "account_gone" });
    expect(SIGNIN_REASONS.account_gone).not.toMatch(/Google|site/);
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

  it("revokes what a refresh got when Disconnect landed while it was out, and keeps it while another connection signs in as the same client", async () => {
    const raced = async (s: ReturnType<typeof server>, id: string) => {
      const got: string[] = [];
      const transport: Transport = async (url, init, limits) => {
        const answer = await s.transport(url, init, limits);
        if (url === `${OAUTH_ISSUER}/token` && String(init?.body ?? "").includes("grant_type=refresh_token")) {
          const body = (await answer.clone().json()) as { refresh_token?: string };
          if (body.refresh_token) got.push(body.refresh_token);
          // Disconnect lands while the refresh is out.
          await disconnect(A, adminA, id, deps(s));
        }
        return answer;
      };
      const r = await check(A, adminA, id, { ...deps(s), transport });
      return { r, got };
    };
    // Alone: Disconnect revokes the old refresh token, and the refresh's new one is revoked too.
    const s = server({ expiresIn: 120 });
    await signIn(A, adminA, s);
    const ours = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const oldRefresh = openConnectorSecret("ten_a", ours.id, REFRESH_SLOT, ours.secrets[REFRESH_SLOT]!);
    const alone = await raced(s, ours.id);
    expect(alone.r.ok).toBe(false);
    expect(alone.got).toHaveLength(1);
    expect(s.revoked).toEqual([oldRefresh, alone.got[0]]);
    expect(s.live().refresh).toEqual([]);
    expect(await load(A, ours.id)).toMatchObject({ status: "disconnected", secrets: {} });

    // With another connection on the same client: neither is revoked.
    db = new FakeFirestore();
    ids = ["dcn_aaaaaaaaaaaaaaaaaaaa", "dcn_bbbbbbbbbbbbbbbbbbbb"];
    const t2 = server({ expiresIn: 120 });
    const { first } = await twoOnOneClient(t2);
    const kept = await raced(t2, first.id);
    expect(kept.got).toHaveLength(1);
    expect(t2.revoked).toEqual([]);
  });

  it("marks the connection Sign in again when the server ended the sign in", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", expiresIn: 30, refreshRefused: true });
    await signIn(A, adminA, s);
    const r = await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s));
    expect(r).toMatchObject({ ok: false, error: "signin_again" });
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).health).toMatchObject({ state: "broken", lastErrorCode: "signin_again" });
    expect(CONNECTOR_ERRORS.signin_again).toContain("Sign in again");
  });

  it("forgets a client registered on the spot when a refresh says the server no longer knows it, so the next start registers again", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", expiresIn: 30, refreshAnswer: { status: 401, body: { error: "invalid_client" } } });
    await signIn(A, adminA, s);
    expect(s.registered).toEqual(["dcr-client-1"]);
    expect(await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s))).toMatchObject({ ok: false, error: "signin_again" });
    expect(control.dump("connector_oauth_clients")).toEqual([]);
    const again = await startMcpSignIn(B, adminB, M.id, {}, HEADERS, deps(s));
    expect(s.registered).toHaveLength(2);
    expect(again.ok && new URL(again.value.url).searchParams.get("client_id")).toBe(s.registered[1]);
  });

  it("never forgets it for an error on the way back, which anyone can type, only for the token endpoint's own refusal", async () => {
    const s = server();
    for (const error of ["invalid_client", "unauthorized_client"]) {
      const denied = await signIn(A, adminA, s, { approve: { error } });
      expect(denied.done).toMatchObject({ ok: false, reason: "provider_stopped" });
    }
    expect(control.dump("connector_oauth_clients")).toHaveLength(1);
    await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    expect(s.registered).toHaveLength(1);
  });

  it("forgets it when the token endpoint refuses the client while swapping the code", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", exchangeAnswer: { status: 401, body: { error: "invalid_client" } } });
    expect((await signIn(A, adminA, s)).done).toMatchObject({ ok: false, reason: "provider_exchange_failed" });
    expect(control.dump("connector_oauth_clients")).toEqual([]);
  });

  it("limits how many sign ins one brand starts, with plain words, before anything is found or registered", async () => {
    const s = server();
    const asked: Array<[string, unknown]> = [];
    const busy = { ...deps(s), limit: async (subject: string, config: unknown) => (asked.push([subject, config]), true) };
    expect(await startMcpSignIn(A, adminA, M.id, {}, HEADERS, busy)).toMatchObject({ ok: false, status: 429, error: "rate_limited", message: MCP_SIGN_IN_BUSY });
    expect(asked).toEqual([["tenant:ten_a", MCP_SIGN_IN_LIMIT]]);
    expect(MCP_SIGN_IN_LIMIT).toMatchObject({ burstLimit: 5, hourlyLimit: 30 });
    expect(s.seen).toEqual([]);
    expect(s.registered).toEqual([]);
    expect(db.dump("data_connection_states")).toEqual([]);
  });

  it("checks the switch on the way back before anything else, an error from the server included", async () => {
    const s = server();
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    if (!started.ok) throw new Error("not started");
    const query = s.approve(started.value.url, { error: "access_denied" });
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    const cookieHeader = `${started.value.cookie.name}=${started.value.cookie.value}`;
    expect(await finishMcpSignIn(A, adminA, { connectorId: M.id, query, cookieHeader }, deps(s))).toMatchObject({ ok: false, reason: "connector_off" });
    expect(db.dump("data_connection_states")).toHaveLength(1);
  });

  it("refreshes at once and tries again when the MCP server refuses a token that hasn't run out", async () => {
    const s = server();
    await signIn(A, adminA, s);
    s.dropAccess();
    const r = await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s));
    expect(r).toMatchObject({ ok: true, value: { check: { ok: true } } });
    expect(s.seen.filter((x) => x.form.grant_type === "refresh_token")).toHaveLength(1);
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).health).toMatchObject({ state: "ok" });
  });

  it("treats a record with no refresh token as one that can't be opened, as for Google, and lets go of its lease", async () => {
    const s = server({ expiresIn: 120 });
    await signIn(A, adminA, s);
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    await changeDataConnection(A, id, (cur) => ({ patch: { secrets: { [ACCESS_SLOT]: cur.secrets[ACCESS_SLOT]! } }, activity: [] }), db);
    const cur = await load(A, id);
    expect(cur.secrets[REFRESH_SLOT]).toBeUndefined();
    const r = await freshMcpAccessToken(A, cur, { secret: null, problem: null }, "usr_admin", deps(s));
    expect(r).toMatchObject({ ok: false, code: "secret_unopenable" });
    expect(s.seen.filter((x) => x.form.grant_type === "refresh_token")).toHaveLength(0);
    expect((await load(A, id)).refresh).toEqual({ leaseId: null, leaseUntil: null });
  });

  it("forces a new token, not the one just refused, when the call's own refresh got the refused one", async () => {
    const s = server({ expiresIn: 120 });
    await signIn(A, adminA, s);
    // The token runs out within 5 minutes, so the call refreshes first; the server then refuses that new token once.
    let dropped = false;
    const transport: Transport = async (url, init, limits) => {
      const answer = await s.transport(url, init, limits);
      if (!dropped && url === `${OAUTH_ISSUER}/token` && String(init?.body ?? "").includes("grant_type=refresh_token")) {
        dropped = true;
        s.dropAccess();
      }
      return answer;
    };
    const r = await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", { ...deps(s), transport });
    expect(r).toMatchObject({ ok: true, value: { check: { ok: true } } });
    const refreshAt = s.seen.findIndex((x) => x.form.grant_type === "refresh_token");
    expect(s.seen.filter((x) => x.form.grant_type === "refresh_token")).toHaveLength(2);
    // The first call after the refresh used the token the server refused; the last one used another.
    const mcpAfter = s.seen.slice(refreshAt + 1).filter((x) => x.url.startsWith("https://mcp.example.test/v1/mcp"));
    const refused = mcpAfter[0]!.headers.authorization;
    expect(mcpAfter.at(-1)!.headers.authorization).not.toBe(refused);
  });

  it("does the same in the daily collect", async () => {
    const s = server();
    await signIn(A, adminA, s);
    await pickAccount(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", { account: "Cmp_2" }, deps(s));
    s.dropAccess();
    const r = await collectConnection(A, "dcn_aaaaaaaaaaaaaaaaaaaa", { deadlineMs: NOW.getTime() + 25_000, force: true }, deps(s));
    expect(r.status).not.toBe("failed");
    expect(s.seen.filter((x) => x.form.grant_type === "refresh_token")).toHaveLength(1);
    const calls = s.mcpRequests.filter((x) => x.method === "tools/call" && x.params.name === "history");
    expect((calls.at(-1)!.params.arguments as Record<string, unknown>).company).toBe("Cmp_2");
  });

  it("marks Sign in again when that forced refresh is refused too, counting the failure once", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", refreshRefused: true });
    await signIn(A, adminA, s);
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    const failedRows = () => db.dump("data_connection_activity").filter((a) => a.connectionId === id && a.code === "signin_again").length;
    s.dropAccess();
    expect(await check(A, adminA, id, deps(s))).toMatchObject({ ok: true, value: { check: { ok: false, code: "signin_again" } } });
    expect((await load(A, id)).health).toMatchObject({ state: "broken", lastErrorCode: "signin_again", failures: 1 });
    expect(failedRows()).toBe(1);
  });

  it("counts a refused forced refresh once on a live read, the account list and the daily collect", async () => {
    const id = "dcn_aaaaaaaaaaaaaaaaaaaa";
    const failedRows = () => db.dump("data_connection_activity").filter((a) => a.connectionId === id && a.code === "signin_again").length;
    const fresh = async () => {
      db = new FakeFirestore();
      control = new FakeFirestore();
      ids = [id];
      const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", refreshRefused: true });
      await signIn(A, adminA, s);
      await changeDataConnection(A, id, () => ({ patch: { account: "Cmp_2" }, activity: [] }), db);
      s.dropAccess();
      return s;
    };
    let s = await fresh();
    expect(await readLiveFor(A, adminA, id, { stream: "daily", period: "last_7_days" }, deps(s))).toMatchObject({ ok: false, error: "signin_again" });
    expect([(await load(A, id)).health.failures, failedRows()]).toEqual([1, 1]);
    s = await fresh();
    expect(await listAccounts(A, adminA, id, deps(s))).toMatchObject({ ok: false, error: "signin_again" });
    expect([(await load(A, id)).health.failures, failedRows()]).toEqual([1, 1]);
    s = await fresh();
    await collectConnection(A, id, { deadlineMs: NOW.getTime() + 25_000, force: true }, deps(s));
    expect([(await load(A, id)).health.failures, failedRows()]).toEqual([1, 1]);
  });

  it("takes a token whose lifetime the server left out as lasting 15 minutes", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", expiresIn: null });
    await signIn(A, adminA, s);
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).tokenExpiresAt).toBe(new Date(NOW.getTime() + 900_000).toISOString());
  });

  it("keeps a rotated refresh token when saving the new tokens fails once, or twice", async () => {
    for (const failures of [1, 2]) {
      db = new FakeFirestore();
      ids = ["dcn_aaaaaaaaaaaaaaaaaaaa"];
      const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", expiresIn: 120 });
      await signIn(A, adminA, s);
      const conn = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
      const real = brandKeeperPort(A, conn.id, { db });
      // The claim goes through; the next `failures` writes fail as the database would.
      let calls = 0;
      const port: KeeperPort = { ...real, change: async (plan) => (++calls > 1 && calls <= 1 + failures ? Promise.reject(new Error("made-up outage")) : real.change(plan)) };
      const r = await keepFresh(port, conn, "usr_admin", deps(s), mcpRefresher(A, conn, conn.oauth!, PUBLIC));
      expect(r.ok).toBe(true);
      const after = await load(A, conn.id);
      const newRefresh = openConnectorSecret("ten_a", conn.id, REFRESH_SLOT, after.secrets[REFRESH_SLOT]!);
      // The refresh token kept is the new one the server gave, which it still takes.
      expect(s.live().refresh).toEqual([newRefresh]);
      expect(after.refresh).toEqual({ leaseId: null, leaseUntil: null });
      // Saved on the second try: the new access token too. Written alone after two failures: the old one stays.
      expect(after.secrets[ACCESS_SLOT]!.blob.ct === conn.secrets[ACCESS_SLOT]!.blob.ct).toBe(failures === 2);
    }
  });

  it("asks to sign in again when the client registered ahead was swapped for another, and says the setup is missing when only its secret is", async () => {
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-registered");
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET", "made-up-registered-secret");
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, expiresIn: 30 });
    await signIn(A, adminA, s);
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET", "");
    expect(await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s))).toMatchObject({ ok: false, error: "oauth_unconfigured" });
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", "made-up-rotated");
    vi.stubEnv("CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET", "made-up-rotated-secret");
    expect(await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s))).toMatchObject({ ok: false, error: "signin_again" });
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).health).toMatchObject({ state: "broken", lastErrorCode: "signin_again" });
    // No refresh went out with either.
    expect(s.seen.some((x) => x.form.grant_type === "refresh_token")).toBe(false);
  });

  it("never opens another brand's sign in", async () => {
    const s = server();
    await signIn(B, adminB, s);
    const theirs = await load(B, "dcn_aaaaaaaaaaaaaaaaaaaa");
    expect(await freshMcpAccessToken(A, theirs, PUBLIC, "usr_admin", deps(s))).toMatchObject({ ok: false, code: "secret_unopenable" });
  });
});

describe("the callback", () => {
  /** Starts a sign in as brand A's admin, and gives what coming back would carry. */
  async function startedByA(s: ReturnType<typeof server>) {
    const started = await startMcpSignIn(A, adminA, M.id, {}, HEADERS, deps(s));
    if (!started.ok) throw new Error("not started");
    return { connectorId: M.id, query: s.approve(started.value.url), cookieHeader: `${started.value.cookie.name}=${started.value.cookie.value}` };
  }
  const exchanges = (s: ReturnType<typeof server>) => s.seen.filter((x) => x.form.grant_type === "authorization_code").length;

  it("refuses another admin of the same brand, and leaves the sign in for the one who started it", async () => {
    const s = server();
    const back = await startedByA(s);
    const otherAdmin: ConnectorActor = { kind: "human", uid: "usr_admin_two", role: "admin" };
    expect(await finishMcpSignIn({ ...A, userId: "usr_admin_two" }, otherAdmin, back, deps(s))).toMatchObject({ ok: false, reason: "wrong_admin" });
    expect(exchanges(s)).toBe(0);
    expect(db.dump("data_connections")).toEqual([]);
    expect(await finishMcpSignIn(A, adminA, back, deps(s))).toMatchObject({ ok: true });
  });

  it("refuses another brand's sign in, even with its cookie, and saves nothing in either brand", async () => {
    const s = server();
    const back = await startedByA(s);
    expect(await finishMcpSignIn(B, adminB, back, deps(s))).toMatchObject({ ok: false, reason: "bad_state" });
    expect(exchanges(s)).toBe(0);
    expect(db.dump("data_connections")).toEqual([]);
  });

  it("refuses the same state twice, so a replayed callback exchanges nothing", async () => {
    const s = server();
    const back = await startedByA(s);
    expect(await finishMcpSignIn(A, adminA, back, deps(s))).toMatchObject({ ok: true });
    expect(await finishMcpSignIn(A, adminA, back, deps(s))).toMatchObject({ ok: false, reason: "state_used" });
    expect(exchanges(s)).toBe(1);
    expect(db.dump("data_connections")).toHaveLength(1);
  });
});

describe("the token endpoint's refusals", () => {
  it("takes the client as refused only for invalid_client or unauthorized_client, never a bare 401", () => {
    expect(tokenFailureCode(401, { error: "invalid_client" })).toEqual({ code: "signin_again", clientRefused: true });
    expect(tokenFailureCode(400, { error: "unauthorized_client" }, "refresh")).toEqual({ code: "signin_again", clientRefused: true });
    expect(tokenFailureCode(401, null)).toEqual({ code: "provider_error" });
    expect(tokenFailureCode(401, {}, "refresh")).toEqual({ code: "provider_error" });
  });

  it("ends a sign in on a refresh's invalid_grant, invalid_scope or invalid_target, and keeps invalid_request soft", () => {
    for (const error of ["invalid_grant", "invalid_scope", "invalid_target"]) expect(tokenFailureCode(400, { error }, "refresh")).toEqual({ code: "signin_again" });
    expect(tokenFailureCode(400, { error: "invalid_scope" }, "exchange")).toEqual({ code: "provider_error" });
    expect(tokenFailureCode(400, { error: "invalid_request" }, "refresh")).toEqual({ code: "provider_error" });
    expect(tokenFailureCode(429, null, "refresh")).toEqual({ code: "rate_limited" });
  });

  it("logs a soft refusal by its error name, never a token or the server's description", async () => {
    const lines: string[] = [];
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, refreshAnswer: { status: 400, body: { error: "invalid_request", error_description: "made-up-refresh-9 was wrong" } } });
    const grant = { tokenEndpoint: `${OAUTH_ISSUER}/token`, clientId: "dcr-client-1", auth: "none" as const, resource: "https://mcp.example.test/v1/mcp" };
    const r = await refreshTokens(grant, null, "made-up-refresh-9", { transport: s.transport, log: (l: string) => lines.push(l) });
    expect(r).toMatchObject({ ok: false, code: "provider_error" });
    expect(lines).toEqual(["[connectors] oauth auth.example.test refresh provider_error 400 invalid_request"]);
  });

  it("reads a token answer too big to take as one it can't use, never as a data read too big", async () => {
    const lines: string[] = [];
    const big = JSON.stringify({ access_token: "made-up-access", token_type: "Bearer", pad: "x".repeat(300 * 1024) });
    const transport = async () => new Response(big, { status: 200, headers: { "content-type": "application/json" } });
    const grant = { tokenEndpoint: `${OAUTH_ISSUER}/token`, clientId: "dcr-client-1", auth: "none" as const, resource: "https://mcp.example.test/v1/mcp" };
    const r = await refreshTokens(grant, null, "made-up-refresh-9", { transport, log: (l: string) => lines.push(l) });
    expect(r).toMatchObject({ ok: false, code: "bad_response" });
    expect(lines).toEqual(["[connectors] oauth auth.example.test body_too_large 200"]);
  });

  it("keeps a refresh answered with a bare 401 soft: the connection isn't marked Sign in again", async () => {
    const s = fakeOAuthServer({ mcp: { tools: TOOLS(TWO) }, registration: "ok", expiresIn: 120, refreshAnswer: { status: 401, body: {} } });
    await signIn(A, adminA, s);
    expect(await check(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", deps(s))).toMatchObject({ ok: true });
    expect((await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa")).health.lastErrorCode ?? null).not.toBe("signin_again");
    expect(control.dump("connector_oauth_clients")).toHaveLength(1);
  });
});

/** The made-up connector's steps for removing YouGrow at the vendor. */
const REMOVE = "In Acme, open Settings, then Apps, and remove YouGrow.";

/** The database, with every query on brand A's data connections turned down, as a read that failed. */
const connectionQueriesFail = () => failingFirestore(db, { collections: ["data_connections"], tenants: ["ten_a"] });

/** Two connections of brand A to the made-up connector, one per company, signed in as the same client. */
async function twoOnOneClient(s: ReturnType<typeof server>) {
  await signIn(A, adminA, s);
  await pickAccount(A, adminA, "dcn_aaaaaaaaaaaaaaaaaaaa", { account: "Cmp_1" }, deps(s));
  await signIn(A, adminA, s);
  await pickAccount(A, adminA, "dcn_bbbbbbbbbbbbbbbbbbbb", { account: "Cmp_2" }, deps(s));
  const first = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
  const second = await load(A, "dcn_bbbbbbbbbbbbbbbbbbbb");
  expect(first).toMatchObject({ account: "Cmp_1", status: "connected" });
  expect(second).toMatchObject({ account: "Cmp_2", status: "connected" });
  expect(second.oauth?.clientId).toBe(first.oauth?.clientId);
  return { first, second, refreshOf: (c: typeof first) => openConnectorSecret("ten_a", c.id, REFRESH_SLOT, c.secrets[REFRESH_SLOT]!) };
}

describe("disconnecting", () => {
  it("keeps the access at the vendor while another connection of the brand signs in as the same client, and ends it with the last", async () => {
    const s = server();
    const { first, second, refreshOf } = await twoOnOneClient(s);
    // Disconnect on the first (Cancel on the picker is the same call): kept, in plain words, with how to remove it there.
    const kept = await disconnect(A, adminA, first.id, deps(s));
    expect(kept).toMatchObject({ ok: true, value: { revoked: false, message: mcpKeptMessage("Acme Sign In", REMOVE) } });
    expect(kept.ok && kept.value.message).toBe(
      "Disconnected. Another Acme Sign In connection in this brand signs in the same way, so YouGrow didn't end the access at Acme Sign In: that could end the other connection too. YouGrow no longer holds this sign in. In Acme, open Settings, then Apps, and remove YouGrow.",
    );
    expect(s.revoked).toEqual([]);
    expect(await load(A, first.id)).toMatchObject({ status: "disconnected", secrets: {} });
    expect(await check(A, adminA, second.id, deps(s))).toMatchObject({ ok: true, value: { check: { ok: true } } });
    const last = await load(A, second.id);
    expect(await disconnect(A, adminA, second.id, deps(s))).toMatchObject({ ok: true, value: { revoked: true, message: mcpRevokedMessage("Acme Sign In") } });
    expect(s.revoked).toEqual([refreshOf(last)]);
  });

  it("doesn't end the access when it can't check for another connection that signs in the same way, and says so", async () => {
    const s = server();
    await signIn(A, adminA, s);
    const ours = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const r = await disconnect(A, adminA, ours.id, { ...deps(s), db: connectionQueriesFail() });
    expect(r).toMatchObject({ ok: true, value: { revoked: false, message: mcpKeptUncheckedMessage("Acme Sign In", REMOVE) } });
    expect(r.ok && r.value.message).toContain("couldn't check whether another Acme Sign In connection");
    expect(r.ok && r.value.message).toContain(REMOVE);
    expect(s.revoked).toEqual([]);
    expect(await load(A, ours.id)).toMatchObject({ status: "disconnected", secrets: {} });
  });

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

  it("revokes at the source even with the switch turned off since, and says the remove words when pressed again", async () => {
    const s = server();
    await signIn(A, adminA, s);
    const ours = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const ourRefresh = openConnectorSecret("ten_a", ours.id, REFRESH_SLOT, ours.secrets[REFRESH_SLOT]!);
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    expect(await disconnect(A, adminA, ours.id, deps(s))).toMatchObject({ ok: true, value: { revoked: true } });
    expect(s.revoked).toEqual([ourRefresh]);
    expect(await disconnect(A, adminA, ours.id, deps(s))).toMatchObject({ ok: true, value: { revoked: false, message: "Disconnected. In Acme, open Settings, then Apps, and remove YouGrow." } });
    expect(s.revoked).toHaveLength(1);
  });

  it("revokes at the source when an operator purges it", async () => {
    const s = server();
    await signIn(A, adminA, s);
    const ours = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const ourRefresh = openConnectorSecret("ten_a", ours.id, REFRESH_SLOT, ours.secrets[REFRESH_SLOT]!);
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    const r = await purgeConnections(A, { connectionId: ours.id, apply: true, by: "ops", now: NOW, db, transport: s.transport, log: () => {} });
    expect(r.removed).toMatchObject([{ connectionId: ours.id, revoked: true }]);
    expect(s.revoked).toEqual([ourRefresh]);
  });

  it("keeps the access when one connection is purged alone while another signs in as the same client", async () => {
    const s = server();
    const { first, second, refreshOf } = await twoOnOneClient(s);
    const purge = (connectionId: string) => purgeConnections(A, { connectionId, apply: true, by: "ops", now: NOW, db, transport: s.transport, log: () => {} });
    const alone = await purge(first.id);
    expect(alone.removed).toMatchObject([{ connectionId: first.id, revoked: false, atVendor: true, keptForOther: true }]);
    expect(s.revoked).toEqual([]);
    expect(purgeLines(alone).join("\n")).toContain("sign in NOT revoked at the vendor (another connection of this brand signs in there as the same client)");
    // The last one purged alone ends it.
    const last = await purge(second.id);
    expect(last.removed).toMatchObject([{ connectionId: second.id, revoked: true, atVendor: true }]);
    expect(s.revoked).toEqual([refreshOf(second)]);
    expect(purgeLines(last).join("\n")).toContain("sign in revoked at the vendor");
  });

  it("keeps the access, with its own report line, when a purge of one connection can't check for another", async () => {
    const s = server();
    await signIn(A, adminA, s);
    const ours = await load(A, "dcn_aaaaaaaaaaaaaaaaaaaa");
    const r = await purgeConnections(A, { connectionId: ours.id, apply: true, by: "ops", now: NOW, db: connectionQueriesFail(), transport: s.transport, log: () => {} });
    expect(r.removed).toMatchObject([{ connectionId: ours.id, revoked: false, atVendor: true, keptUnchecked: true }]);
    expect(r.removed[0]).not.toHaveProperty("keptForOther");
    expect(s.revoked).toEqual([]);
    expect(purgeLines(r).join("\n")).toContain("sign in NOT revoked at the vendor (the check for another connection of this brand signing in there as the same client failed)");
  });

  it("revokes every one in a whole brand's purge, each with the refresh token it holds when it is stopped", async () => {
    const s = server();
    const { first, second, refreshOf } = await twoOnOneClient(s);
    // While the first is revoked, the second's refresh token rotates (a refresh by another caller).
    const newer = "made-up-refresh-newer";
    const transport: Transport = async (url, init, limits) => {
      if (url.endsWith("/revoke") && !s.revoked.length) {
        await changeDataConnection(A, second.id, (cur) => ({ patch: { secrets: { ...cur.secrets, [REFRESH_SLOT]: sealConnectorSecret("ten_a", second.id, REFRESH_SLOT, newer, NOW) } }, activity: [] }), db);
      }
      return s.transport(url, init, limits);
    };
    const r = await purgeConnections(A, { apply: true, by: "ops", now: NOW, db, transport, log: () => {} });
    expect(r.removed).toMatchObject([
      { connectionId: first.id, revoked: true },
      { connectionId: second.id, revoked: true },
    ]);
    expect(r.removed.some((x) => x.keptForOther)).toBe(false);
    expect(s.revoked).toEqual([refreshOf(first), newer]);
  });

  it("reads an empty connection id as a whole brand's purge on both its list and its revoke rule", async () => {
    const s = server();
    const { first, second, refreshOf } = await twoOnOneClient(s);
    const r = await purgeConnections(A, { connectionId: "", apply: true, by: "ops", now: NOW, db, transport: s.transport, log: () => {} });
    expect(r.removed.map((x) => x.connectionId)).toEqual([first.id, second.id]);
    expect(r.removed.some((x) => x.keptForOther || x.keptUnchecked)).toBe(false);
    expect(s.revoked).toEqual([refreshOf(first), refreshOf(second)]);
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

  it("needs the issuer pinned on every sign in to an MCP server", () => {
    const input = testMcpOAuthManifest as unknown as ConnectorManifestInput;
    const { issuer: _pinned, ...unpinned } = (testMcpOAuthManifest.connect[0] as { auth: Record<string, unknown> }).auth;
    expect(() => parseManifest({ ...input, connect: [{ ...testMcpOAuthManifest.connect[0], auth: { ...unpinned, client: undefined } }] } as unknown as ConnectorManifestInput)).toThrow(/issuer/);
  });

  it("ties a registered client's variables to the connector, and needs its issuer", () => {
    const input = testMcpOAuthManifest as unknown as ConnectorManifestInput;
    const withClient = (client: object) => ({ ...input, connect: [{ ...input.connect[0], auth: { ...(input.connect[0] as { auth: object }).auth, client } }] }) as ConnectorManifestInput;
    expect(() => parseManifest(withClient({ idEnv: "CONNECTOR_OTHER_OAUTH_CLIENT_ID", issuer: OAUTH_ISSUER }))).toThrow(/CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID/);
    expect(() => parseManifest(withClient({ idEnv: "CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", secretEnv: "CONNECTOR_OTHER_OAUTH_CLIENT_SECRET", issuer: OAUTH_ISSUER }))).toThrow(/CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_SECRET/);
    expect(() => parseManifest(withClient({ idEnv: "CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID" }))).toThrow();
    expect(() => parseManifest({ ...withClient({ idEnv: "CONNECTOR_ACME_SIGNIN_OAUTH_CLIENT_ID", issuer: OAUTH_ISSUER }) })).not.toThrow();
  });

  it("refuses a connector that signs in both with Google and to its MCP server", async () => {
    const input = testMcpOAuthManifest as unknown as ConnectorManifestInput;
    const { MANIFESTS: all } = await import("../manifests");
    const google = (all.find((x) => x.id === "search-console")! as ConnectorManifestInput).connect.find((c) => c.method === "oauth_pkce")!;
    expect(google).toBeDefined();
    expect(() => parseManifest({ ...input, connect: [...input.connect, google] } as ConnectorManifestInput)).toThrow(/signs in with Google \(oauth_pkce\) or to its MCP server, never both/);
    expect(() => parseManifest({ ...input, connect: [google, ...input.connect] } as ConnectorManifestInput)).toThrow(/never both/);
  });

  it("refuses verify.currency on a sign in that picks an account, since that call reads the default account", () => {
    const input = testMcpOAuthManifest as unknown as ConnectorManifestInput;
    const method = testMcpOAuthManifest.connect[0]!;
    expect(() => parseManifest({ ...input, connect: [{ ...method, verify: { ...method.verify, currency: "currency" } }] } as unknown as ConnectorManifestInput)).toThrow(/verify\.currency/);
    // A sign in that names its own account may take it.
    const solo = soloMcpOAuthManifest as unknown as ConnectorManifestInput;
    const soloMethod = soloMcpOAuthManifest.connect[0]!;
    expect(() => parseManifest({ ...solo, connect: [{ ...soloMethod, verify: { ...soloMethod.verify, currency: "currency" } }] } as unknown as ConnectorManifestInput)).not.toThrow();
  });

  it("refuses a stream whose call doesn't fill the account picked, and a detail call, on a sign in that picks one", () => {
    const input = testMcpOAuthManifest as unknown as ConnectorManifestInput;
    const withoutFill = input.produces.map((p) => (p.stream === "now" && p.mcp ? { ...p, mcp: { ...p.mcp, fill: {} } } : p));
    expect(() => parseManifest({ ...input, produces: withoutFill })).toThrow(/now reads one of several accounts, so its call fills account/);
    const withDetail = input.produces.map((p) =>
      p.stream === "now" && p.mcp ? { ...p, mcp: { ...p.mcp, measures: {}, detail: { tool: "prompt_detail", arg: "text", from: "prompt", measures: { cfVisits: "total" }, max: 5 } } } : p,
    );
    expect(() => parseManifest({ ...input, produces: withDetail })).toThrow(/detail call can't name one/);
    // Every stream of the made-up connector names the company picked.
    for (const p of M.produces) expect(Object.values(p.mcp?.fill ?? {})).toContain("account");
  });
});
