import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import type { ConnectorActor } from "../grants";
import { mcpMethod, mcpOAuthOf, parseManifest, type ConnectorManifestInput } from "../manifest";
import { accountUnconfirmedMessage, onePerBrandMessage, roleRefusedMessage, signedInAccountGoneMessage, signerPicksMessage, signInAgainMessage } from "../messages";
import { asTheyStandNote, noCurrencyNote } from "../mcp/hooks";
import { connectorHelp } from "../helpText";
import { fakeOAuthServer } from "../testing/oauthServer";
import type { FakeToolAnswer } from "../testing/mcpServer";
import { PLANNING } from "../testing/signals";
import { accountPickerWords } from "@/components/admin/connectors/words";
import { cartaManifest } from "./carta";

/**
 * Carta, a data only connector that signs in at Carta (ADR-0046), against C's made-up OAuth server
 * and a made-up MCP server that answers the way Carta's plugin and docs describe it: read_tool with
 * a command's name and arguments, list_accounts with corporation_pk: ids, totals as decimal strings
 * and money as { amount, currency }. Nothing reaches Carta: every company, plan, round and number is
 * invented.
 *
 * The fake signs in on its own hosts, so the engine tests read a copy of Carta's manifest moved onto
 * them (HOSTED): every stream, command, account rule and error code is Carta's own.
 */

// Carta's manifest on the made-up hosts, offered only while Carta's own switches would offer it.
vi.mock("../registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../registry")>();
  const { parseManifest: parse } = await import("../manifest");
  const { cartaManifest: carta } = await import("./carta");
  const { MCP_TEST_URL: url } = await import("../testing/mcpServer");
  const { OAUTH_ISSUER: issuer } = await import("../testing/oauthServer");
  const [method] = carta.connect as Array<Record<string, unknown> & { auth: Record<string, unknown> }>;
  const hosted = parse({
    ...carta,
    connect: [{ ...method, url, auth: { ...method!.auth, issuer } }],
    api: { ...carta.api, hosts: [new URL(url).hostname] },
    verify: { ...carta.verify, url },
  });
  return {
    ...actual,
    getConnector: (id: string) => (id === "carta" ? (actual.getConnector(id) ? hosted : null) : actual.getConnector(id)),
    knownConnector: (id: string) => (id === "carta" ? hosted : actual.knownConnector(id)),
  };
});

const { startMcpSignIn, finishMcpSignIn } = await import("../oauth/signIn");
const { discover } = await import("../oauth/discovery");
const { check, disconnect, listAccounts, listForActor, onePerBrandConnectionId, pickAccount, readLiveFor, readLiveManyFor, setGrants } = await import("../service");
const { agentConnections, agentLiveRead } = await import("../agentApi");
const { readByUse } = await import("../byUse");
const { addFaqQuestions, readFaq } = await import("@/lib/raise/said/faq");
const { faqAgentChange } = await import("@/lib/raise/said/faqApi");
const { CAP_UNCHECKED_WORDS, capTableCheck, capTableIssues } = await import("@/lib/raise/capTableMatch");
const { CAP_MEANINGS_MATCHED } = await import("@/lib/raise/capFigures");
const { reasonsOn } = await import("@/lib/raise/said/testing/env");
const { getConnector, readyMethods } = await import("../registry");
const { forTenant } = await import("@/lib/tenant");

const manifest = parseManifest(cartaManifest);

/** Every command Carta's read_tool may be sent from this connector: cap table totals, never a holder. */
const ALLOWED = [
  "cap_table__list__ownership",
  "cap_table__list__equity_plans",
  "cap_table__list__share_classes",
  "cap_table__list__valuations",
  "cap_table__list__financings",
  "cap_table__get__convertible_notes",
] as const;

/**
 * Why a manifest's Carta calls aren't allowed, or [] when every call is read_tool with a command on
 * the list, and the accounts and check tools are list_accounts.
 */
function refusedCalls(input: ConnectorManifestInput): string[] {
  const m = parseManifest(input);
  const out: string[] = [];
  const method = mcpOAuthOf(m);
  if (!method) return ["no MCP sign in"];
  if (method.verify.tool !== "list_accounts") out.push(`check calls ${method.verify.tool}`);
  if (method.auth.accounts?.tool !== "list_accounts") out.push(`accounts call ${method.auth.accounts?.tool}`);
  for (const scope of method.auth.scopes) if (!["openid", "read_mcp_companies"].includes(scope)) out.push(`asks for ${scope}`);
  for (const p of m.produces) {
    const block = p.mcp!;
    if (block.tool !== "read_tool") out.push(`${p.stream} calls ${block.tool}`);
    const command = block.args?.name;
    if (typeof command !== "string") {
      out.push(`${p.stream} names no command`);
      continue;
    }
    if (/__mutate__|__compute__|__list__stakeholders|certificate/.test(command)) out.push(`${p.stream} sends ${command}`);
    else if (!(ALLOWED as readonly string[]).includes(command)) out.push(`${p.stream} sends ${command}, which isn't on the list`);
    if (p.mcp?.detail) out.push(`${p.stream} makes a detail call`);
  }
  return out;
}

describe("the Carta manifest", () => {
  it("is in beta until a real Carta account has been tried, and its help says so", () => {
    expect(manifest.beta).toBe("It was built from Carta's own documentation and plugin, and not yet tried with a real account.");
    expect(connectorHelp(manifest).beta).toBe(manifest.beta);
    expect(manifest.category).toBe("fundraising");
  });

  it("signs in at Carta's own server, pinned to its issuer, asking to read companies only", () => {
    const method = mcpOAuthOf(manifest)!;
    expect(method.url).toBe("https://mcp.app.carta.com/mcp");
    expect(manifest.api.hosts).toEqual(["mcp.app.carta.com"]);
    expect(manifest.verify.url).toBe(method.url);
    expect(method.auth.issuer).toBe("https://mcp.app.carta.com/");
    expect(method.auth.scopes).toEqual(["openid", "read_mcp_companies"]);
    expect(method.auth.scopes.some((s) => s.startsWith("readwrite"))).toBe(false);
    // No client registered ahead: Carta takes the copy's client metadata document.
    expect(method.auth.client).toBeUndefined();
    expect(method.auth.accounts).toEqual({ tool: "list_accounts", args: { detail: "full" }, rows: "accounts", id: "id", idPrefix: "corporation_pk:", label: "name", noun: "company", cap: 200 });
    // Check now and a pick read the fully diluted total, and every read must answer for the company asked.
    expect(method.verify).toEqual({ tool: "list_accounts", args: { detail: "summary" }, stream: "cap_totals" });
    expect(method.accountEcho).toBe("meta.company.id");
  });

  it("calls only read_tool with a command on the list, and the company is filled into every call", () => {
    expect(refusedCalls(cartaManifest)).toEqual([]);
    expect(manifest.produces.map((p) => p.mcp!.args!.name)).toEqual([
      "cap_table__list__ownership",
      "cap_table__list__share_classes",
      "cap_table__list__equity_plans",
      "cap_table__list__valuations",
      "cap_table__list__financings",
      "cap_table__list__financings",
      "cap_table__get__convertible_notes",
    ]);
    for (const p of manifest.produces) {
      const fill = Object.entries(p.mcp!.fill ?? {});
      expect(fill, p.stream).toEqual([[p.stream === "share_classes" ? "arguments.company" : "arguments.corporation_id", "account"]]);
    }
    // The convertible notes are read as their summary only: the full detail names each investor.
    expect(manifest.produces.find((p) => p.stream === "convertibles")!.mcp!.args).toEqual({ name: "cap_table__get__convertible_notes", "arguments.detail": "summary" });
  });

  it("fails on call_tool, a mutate or compute command, stakeholders, certificates, or any command off the list", () => {
    const withCall = (patch: (m: ConnectorManifestInput & { produces: Array<{ mcp?: { tool: string; args?: Record<string, unknown> } }> }) => void) => {
      const m = structuredClone(cartaManifest) as ConnectorManifestInput & { produces: Array<{ mcp?: { tool: string; args?: Record<string, unknown> } }> };
      patch(m);
      return refusedCalls(m);
    };
    expect(withCall((m) => (m.produces[0]!.mcp!.tool = "call_tool"))).toEqual(["cap_totals calls call_tool"]);
    for (const bad of [
      "cap_table__mutate__issue_certificates",
      "cap_table__compute__waterfall",
      "cap_table__list__stakeholders",
      "cap_table__list__certificates",
      "cap_table__get__certificate",
    ]) {
      expect(withCall((m) => (m.produces[1]!.mcp!.args!.name = bad)), bad).toEqual([`share_classes sends ${bad}`]);
    }
    for (const bad of ["cap_table__list__safes", "cap_table__get__cap_table_by_stakeholder", "cap_table__list__grants", "fa__list__funds"]) {
      expect(withCall((m) => (m.produces[2]!.mcp!.args!.name = bad)), bad).toEqual([`option_pool sends ${bad}, which isn't on the list`]);
    }
    const askWrite = structuredClone(cartaManifest) as ConnectorManifestInput & { connect: Array<{ auth: { scopes: string[] } }>; shares: Array<{ needs?: string[] }> };
    askWrite.connect[0]!.auth.scopes = ["openid", "read_mcp_companies", "readwrite_mcp_companies"];
    askWrite.shares[0]!.needs = [...(askWrite.shares[0]!.needs ?? []), "readwrite_mcp_companies"];
    expect(refusedCalls(askWrite)).toEqual(["asks for readwrite_mcp_companies"]);
  });

  it("gives every number a meaning, none about a person, and reads Carta's money with its currency", () => {
    const measures = manifest.produces.flatMap((p) => p.measures);
    expect([...new Set(measures)]).toEqual([
      "capFullyDiluted",
      "capAuthorizedShares",
      "capPoolReserved",
      "capPoolAvailable",
      "capFmvPerShare",
      "capCashRaised",
      "capCashRaisedEntries",
      "capPostMoney",
      "capConvertiblesInvested",
      "capNotesOutstanding",
      "capSafeCount",
    ]);
    for (const k of measures) expect(MEANINGS[k as keyof typeof MEANINGS], k).toBeDefined();
    expect(manifest.produces.filter((p) => p.personal)).toEqual([]);
    expect(manifest.produces.every((p) => p.shape === "numbers" && p.mcp!.numbersAsText && !p.collect)).toBe(true);
    // Carta writes amounts in whole units, as decimal strings: never divided as cents.
    expect(manifest.produces.some((p) => p.mcp!.minorUnits)).toBe(false);
    expect(manifest.uses).toEqual(["vizzy.read", "equity.cap_table"]);
  });

  it("names no holder: no key reads a stakeholder, an investor, a holder or an email", () => {
    const paths = manifest.produces.flatMap((p) => [...Object.values(p.mcp!.keys), ...Object.values(p.mcp!.measures)]);
    for (const path of paths) expect(path, path).not.toMatch(/stakeholder|investor|holder|email|person|owner/i);
    // A round's or a SAFE block's name is written by the company and could name a person: rounds are keyed by kind and day.
    for (const stream of ["rounds", "round_values"]) expect(Object.values(manifest.produces.find((p) => p.stream === stream)!.mcp!.keys), stream).not.toContain("name");
    // Ownership is read for its summary only, never its rows.
    const totals = manifest.produces.find((p) => p.stream === "cap_totals")!;
    expect([totals.mcp!.oneRow, totals.mcp!.rows]).toEqual([true, "$"]);
  });

  it("says what it shares in the plan's words, and maps Carta's error codes", () => {
    expect(manifest.shares.map((s) => [s.what, s.detail ?? null, s.direction])).toEqual([
      ["Your company's cap table totals", "fully diluted shares, share classes, the option pool, 409A values, rounds, SAFEs and notes", "read"],
      [
        "Your cap table's current figures, to check what Vizzy writes for your raise",
        "read even when no one may read Carta in chat, so a number from your cap table stays out of decks, updates, FAQ answers and room answers",
        "read",
      ],
      ["The companies your Carta login can see, so you can pick the one this brand reads", null, "read"],
      ["Never reads named shareholders or their holdings. Never issues equity, approves anything or sends email.", null, "never"],
    ]);
    // The check's line says its figures stay in memory a minute, and only whether one matched is used.
    expect(manifest.shares[1]!.where).toBe("Kept in this server's memory for about a minute, never stored. Only whether a number matched is used, never the figure.");
    expect(mcpMethod(manifest)!.toolErrors).toEqual({
      code: ["error.code", "code"],
      role: ["role_required", "scope_required"],
      rate: ["throttled"],
      server: ["internal_error"],
      account: ["ambiguous"],
      accountField: { at: ["error.field", "field"], names: ["corporation_id", "company"], codes: ["not_found"] },
    });
  });

  it("finds Carta's sign in from its own published metadata, pinned issuer and all", async () => {
    // Carta's resource and authorization server metadata, as mcp.app.carta.com published them on 16 Dec 2026.
    const PRM = { resource: "https://mcp.app.carta.com/mcp", authorization_servers: ["https://mcp.app.carta.com/"], bearer_methods_supported: ["header"], scopes_supported: ["openid", "read_mcp_companies", "readwrite_mcp_companies"] };
    const AS = {
      issuer: "https://mcp.app.carta.com/",
      authorization_endpoint: "https://mcp.app.carta.com/authorize",
      token_endpoint: "https://mcp.app.carta.com/token",
      registration_endpoint: "https://mcp.app.carta.com/register",
      revocation_endpoint: "https://mcp.app.carta.com/revoke",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
    const asked: string[] = [];
    const transport = async (url: string) => {
      asked.push(url);
      const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
      if (url === "https://mcp.app.carta.com/mcp") return json({ error: "invalid_token" }, 401, { "www-authenticate": 'Bearer resource_metadata="https://mcp.app.carta.com/.well-known/oauth-protected-resource/mcp"' });
      if (url === "https://mcp.app.carta.com/.well-known/oauth-protected-resource/mcp") return json(PRM);
      if (url === "https://mcp.app.carta.com/.well-known/oauth-authorization-server") return json(AS);
      return json({ error: "not_found" }, 404);
    };
    const method = mcpOAuthOf(manifest)!;
    const r = await discover(method.url, { transport }, { issuer: method.auth.issuer });
    expect(r).toMatchObject({ ok: true, value: { resource: "https://mcp.app.carta.com/mcp", server: { issuer: "https://mcp.app.carta.com/", revocationEndpoint: "https://mcp.app.carta.com/revoke" } } });
    // Another issuer than the pin is refused.
    expect(await discover(method.url, { transport }, { issuer: "https://other.example.test/" })).toEqual({ ok: false, why: "wrong_issuer" });
  });
});

// --- Through the engine, on the made-up OAuth and MCP servers ------------------------------------

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { tenantId: "ten_b", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const adminA: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const adminB: ConnectorActor = { kind: "human", uid: "usr_other", role: "admin" };
const vizzy: ConnectorActor = { kind: "agent", agent: "vizzy", forRole: "admin" };
/** Another admin of brand A, who didn't sign in to Carta. */
const coAdminA: ConnectorActor = { kind: "human", uid: "usr_coadmin", role: "admin" };
const NOW = new Date("2026-12-16T10:00:00.000Z");
const ORIGIN = "https://app.example.test";
const HEADERS = new Headers({ origin: ORIGIN, host: "app.example.test" });
/** Carta is connected once per brand, so its connection's id is fixed by the brand. */
const ID = onePerBrandConnectionId(A.tenantId, "carta");
const ID_B = onePerBrandConnectionId(B.tenantId, "carta");
type Args = Record<string, unknown>;

/** The accounts a made-up Carta login sees: two companies (one typed fund, as Carta types a holding company), a fund and a firm. */
const ACCOUNTS = [
  { id: "corporation_pk:101", name: "Acme Robotics Ltd", type: "company" },
  { id: "corporation_pk:202", name: "Acme Holdings Inc", type: "fund" },
  { id: "fund_pk:7", name: "Made-up Fund I", type: "fund" },
  { id: "organization_pk:3", name: "Made-up Ventures", type: "firm" },
];

/** A Carta error, as its tools send one back. */
const cartaError = (code: string, flat = false, field: string | null = null): FakeToolAnswer => {
  const error = { code, ...(field ? { field } : {}), message: "Made-up words from Carta, never kept.", fix: "Ask a company admin for a role." };
  return { isError: true, text: JSON.stringify(flat ? error : { error }) };
};

/** Each answer's meta; the made-up Carta adds the company it answered for (cartaTools). */
const meta = { as_of: "2026-12-15" };

/** read_tool's answers, by command, for the made-up company 101. */
const ANSWERS: Record<string, (a: Args) => unknown> = {
  cap_table__list__ownership: () => ({
    meta,
    summary: { total_outstanding: "8000000", total_fully_diluted: "10000000.000000" },
    // Rows by class and plan: never read, and never a holder's name.
    results: [{ name: "Common", outstanding: "8000000", holder_name: "Ada Example" }],
    next: "made-up-next",
  }),
  cap_table__list__share_classes: (a) =>
    a.after === "page-2"
      ? { meta, results: [{ id: 3, name: "Series A Preferred", stock_type: "Preferred", authorized_quantity: "3000000", board_approval_date: null }], next: null }
      : {
          meta,
          results: [
            { id: 2, name: "Series Seed Preferred", stock_type: "Preferred", authorized_quantity: "2500000", board_approval_date: "2025-03-03" },
            { id: 1, name: "Common", stock_type: "Common", authorized_quantity: "12000000", board_approval_date: "2024-01-10" },
          ],
          next: "page-2",
        },
  cap_table__list__equity_plans: () => ({
    meta,
    results: [
      { equity_plan_id: 12, name: "UK EMI sub plan", reserved_quantity: "200000", available_quantity: null, is_expired: false, expiration_date: null, parent_plan_id: 11 },
      { equity_plan_id: 11, name: "2024 Stock Plan", reserved_quantity: "1000000", available_quantity: "420000", is_expired: false, expiration_date: "2034-01-10", parent_plan_id: null },
      { equity_plan_id: 3, name: "2016 Stock Plan", reserved_quantity: "50000", available_quantity: null, is_expired: true, expiration_date: "2026-01-10" },
    ],
    next: null,
  }),
  cap_table__list__valuations: () => ({
    meta,
    results: [
      { price: { amount: "0.500000000000", currency: "USD" }, source: "409a", price_type: "fmv", effective_date: "2026-06-01", expiration_date: "2027-06-01", status: "active", share_class_name: "Common" },
      { price: { amount: "0.420000000000", currency: "GBP" }, source: "emi", price_type: "umv", effective_date: "2026-02-01", status: "active", share_class_name: "Common" },
      { price: { amount: "0.300000000000", currency: null }, source: "409a", price_type: "asc718", effective_date: "2025-09-01", status: "expired", share_class_name: "Common" },
      { price: { amount: "0.210000000000", currency: "USD" }, source: "409a", price_type: "fmv", effective_date: "2024-11-15", expiration_date: "2025-11-15", status: "expired", share_class_name: "Common" },
    ],
    has_next: false,
    next: null,
  }),
  cap_table__list__financings: () => ({
    meta,
    results: [
      {
        kind: "share_class",
        id: 2,
        name: "Series Seed Preferred",
        closing_date: "2025-03-03",
        original_issue_price: { amount: "1.000000", currency: "USD" },
        shares_issued: "2000000",
        cash_raised: [
          { amount: "2000000.00", currency: "USD" },
          { amount: "150000.00", currency: "EUR" },
        ],
        post_money: { amount: "12000000.00", currency: "USD" },
        fully_diluted: "10000000",
      },
      { kind: "note_block", id: 9, name: "Pre seed SAFE", closing_date: "2024-03-03", original_issue_price: null, shares_issued: null, cash_raised: [{ amount: "500000.00", currency: "USD" }], post_money: null, fully_diluted: null },
      { kind: "share_class", id: 1, name: "Common", closing_date: "2023-01-01", original_issue_price: null, shares_issued: "8000000", cash_raised: [], post_money: null, fully_diluted: "8000000" },
    ],
    summary: { total_cash_raised: [{ amount: "2500000.00", currency: "USD" }] },
    has_next: false,
    next: null,
  }),
  cap_table__get__convertible_notes: () => ({
    meta,
    summary: {
      currency: "USD",
      total_dollar_amount: "500000.00",
      min_price_cap: "6000000",
      max_price_cap: "6000000",
      maturity: { nearest_date: null, total_outstanding_debt: "0" },
      by_type: { SAFE: 2 },
      by_status: { outstanding: 2 },
    },
  }),
};

/** A made-up Carta: list_accounts, read_tool for the commands above, and the write tool it lists but YouGrow never calls. */
function cartaTools(over: Record<string, (a: Args) => unknown> = {}, accounts = ACCOUNTS) {
  const answers = { ...ANSWERS, ...over };
  return {
    list_accounts: (a: Args) => ({ accounts: accounts.map((x) => (a.detail === "full" ? x : { ...x, name: "" })) }),
    read_tool: (a: Args) => {
      const answer = answers[String(a.name)];
      if (!answer) return cartaError("not_found");
      const args = (a.arguments ?? {}) as Args;
      const out = answer(args);
      // Each cap table read names the company it answered for, as Carta does: the one asked for, by its id.
      const asked = args.corporation_id ?? args.company;
      if (!out || typeof out !== "object" || !("meta" in out) || asked === undefined) return out;
      const given = (out as { meta: { company?: unknown } }).meta;
      return { ...out, meta: { ...given, company: given.company ?? { id: Number(asked), name: "" } } };
    },
    call_tool: () => {
      throw new Error("YouGrow never calls call_tool");
    },
    search_tools: () => ({ tools: [] }),
  };
}

let db: FakeFirestore;
let control: FakeFirestore;
let ids: string[];
const server = (over: Record<string, (a: Args) => unknown> = {}, accounts = ACCOUNTS, opts: Partial<Parameters<typeof fakeOAuthServer>[0]> = {}) =>
  fakeOAuthServer({ mcp: { tools: cartaTools(over, accounts) }, registration: "ok", ...opts });
const deps = (s: ReturnType<typeof server>) => ({ db, controlDb: control, transport: s.transport, limit: async () => false, log: () => {}, now: NOW, sleep: async () => {}, newId: () => ids.shift()! });
const load = async (ctx: TenantContext, id: string) => (await forTenant(ctx, db).dataConnections.getById(id))!;
/** What read_tool was sent, call by call. */
const readCalls = (s: ReturnType<typeof server>) => s.mcpRequests.filter((r) => r.method === "tools/call" && r.params.name === "read_tool").map((r) => r.params.arguments as Args);

async function signIn(ctx: TenantContext, actor: ConnectorActor, s: ReturnType<typeof server>, body: { connectionId?: string } = {}) {
  const started = await startMcpSignIn(ctx, actor, "carta", body, HEADERS, deps(s));
  if (!started.ok) throw new Error(`not started: ${started.error}`);
  const query = s.approve(started.value.url);
  return finishMcpSignIn(ctx, actor, { connectorId: "carta", query, cookieHeader: `${started.value.cookie.name}=${started.value.cookie.value}` }, deps(s));
}
/** A brand signed in to Carta with company 101 picked. */
async function connected(s: ReturnType<typeof server>, ctx = A, actor = adminA, id = ID) {
  expect(await signIn(ctx, actor, s)).toMatchObject({ ok: true, connectionId: id });
  expect(await pickAccount(ctx, actor, id, { account: "101" }, deps(s))).toMatchObject({ ok: true });
}
const read = (s: ReturnType<typeof server>, stream: string, ctx = A, actor = adminA, id = ID) => readLiveFor(ctx, actor, id, { stream, by: "day", period: "last_7_days" }, deps(s));

beforeEach(() => {
  db = new FakeFirestore();
  control = new FakeFirestore();
  ids = [ID, ID_B];
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "true");
  vi.stubEnv("CONNECTOR_CARTA_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "carta-test-vault-root-0123456789abcdef");
  vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", ORIGIN);
});
afterEach(() => vi.unstubAllEnvs());

describe("connecting Carta", () => {
  it("saves only one of two sign ins that finish together, on the brand's one connection id", async () => {
    const s = server();
    const starts = [await startMcpSignIn(A, adminA, "carta", {}, HEADERS, deps(s)), await startMcpSignIn(A, coAdminA, "carta", {}, HEADERS, deps(s))];
    const finishes = starts.map((st, i) => {
      if (!st.ok) throw new Error(st.error);
      return finishMcpSignIn(A, i ? coAdminA : adminA, { connectorId: "carta", query: s.approve(st.value.url), cookieHeader: `${st.value.cookie.name}=${st.value.cookie.value}` }, deps(s));
    });
    const done = await Promise.all(finishes);
    expect(done.filter((r) => r.ok)).toEqual([expect.objectContaining({ connectionId: ID })]);
    expect(done.filter((r) => !r.ok)).toEqual([expect.objectContaining({ reason: "one_per_brand" })]);
    expect((await forTenant(A, db).dataConnections.find({ where: [["connectorId", "==", "carta"]], limit: 5 })).map((c) => c.id)).toEqual([ID]);
  });

  it("starts again as new, with no grants, on the same id once the brand disconnected it", async () => {
    const s = server();
    await connected(s);
    await setGrants(A, adminA, ID, { grants: PLANNING }, deps(s));
    expect(await disconnect(A, adminA, ID, deps(s))).toMatchObject({ ok: true });
    expect(await signIn(A, coAdminA, s)).toMatchObject({ ok: true, connectionId: ID, reconnected: false });
    expect(await load(A, ID)).toMatchObject({ status: "connected", grants: [], ownerUid: "usr_coadmin", disconnectedAt: null });
  });

  it("connects once per brand: a co-admin's new sign in is refused with plain words, and signing in again on it still works", async () => {
    const s = server();
    // Two sign ins started before either finished: only the first to finish is saved.
    const late = await startMcpSignIn(A, adminA, "carta", {}, HEADERS, deps(s));
    if (!late.ok) throw new Error(late.error);
    expect(await signIn(A, adminA, s)).toMatchObject({ ok: true, connectionId: ID });
    const query = s.approve(late.value.url);
    expect(await finishMcpSignIn(A, adminA, { connectorId: "carta", query, cookieHeader: `${late.value.cookie.name}=${late.value.cookie.value}` }, deps(s))).toMatchObject({ ok: false, reason: "one_per_brand" });
    // A new sign in while one is connected is refused before Carta is asked anything.
    const second = await startMcpSignIn(A, coAdminA, "carta", {}, HEADERS, deps(s));
    expect(second).toMatchObject({ ok: false, status: 409, error: "one_per_brand" });
    expect(JSON.stringify(second)).toContain(onePerBrandMessage("Carta"));
    expect(onePerBrandMessage("Carta")).toBe("This brand has a Carta connection already, and it can have only one, so nothing was saved. To sign in with another login, press Reconnect on that connection on Connected.");
    // Signing in again on the brand's own connection stays open, and another brand connects its own.
    expect(await signIn(A, coAdminA, s, { connectionId: ID })).toMatchObject({ ok: true, reconnected: true });
    ids = [ID_B];
    expect(await signIn(B, adminB, s)).toMatchObject({ ok: true });
  });

  it("is offered only with the core, MCP, MCP sign in and its own switch, each exactly true", () => {
    expect(readyMethods(getConnector("carta")!)).toEqual(["mcp"]);
    vi.stubEnv("CONNECTOR_CARTA_ENABLED", "TRUE");
    expect(getConnector("carta")).toBeNull();
    vi.stubEnv("CONNECTOR_CARTA_ENABLED", "true");
    // Without MCP sign ins it has no way to connect, so it isn't offered.
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "false");
    expect(getConnector("carta")).toBeNull();
    vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "true");
    vi.stubEnv("CONNECTORS_OAUTH_ORIGIN", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(getConnector("carta")).toBeNull();
  });

  it("lists only the login's companies, without corporation_pk:, for the brand to pick, then fills the pick into every call", async () => {
    const s = server();
    expect(await signIn(A, adminA, s)).toMatchObject({ ok: true, connectionId: ID });
    // Two companies: nothing is picked by itself.
    expect((await load(A, ID)).account).toBe("");
    const listed = await listAccounts(A, adminA, ID, deps(s));
    // A fund or a firm has no cap table; a company Carta types fund (a holding company) still does.
    expect(listed).toMatchObject({ ok: true, value: { accounts: [{ id: "101", label: "Acme Robotics Ltd" }, { id: "202", label: "Acme Holdings Inc" }], current: "" } });
    for (const account of ["7", "fund_pk:7", "corporation_pk:101", "3"]) expect(await pickAccount(A, adminA, ID, { account }, deps(s)), account).toMatchObject({ ok: false, error: "account_refused" });
    expect(await pickAccount(A, adminA, ID, { account: "101" }, deps(s))).toMatchObject({ ok: true });
    expect(await load(A, ID)).toMatchObject({ account: "101", label: "Acme Robotics Ltd" });
    // As text, as Carta's own pages send it.
    expect((await load(A, ID)).oauth?.accountIsNumber).toBeUndefined();
    await read(s, "cap_totals");
    expect(readCalls(s).at(-1)).toEqual({ name: "cap_table__list__ownership", arguments: { size: 1, corporation_id: "101" } });
    // A check asks Carta which companies the login sees, and keeps the pick while it is one of them.
    expect(await check(A, adminA, ID, deps(s))).toMatchObject({ ok: true, value: { check: { ok: true } } });
    expect(s.mcpRequests.filter((r) => r.method === "tools/call" && r.params.name === "list_accounts").map((r) => r.params.arguments)).toContainEqual({ detail: "full" });
  });

  it("lets only the person who signed in list or pick the companies their Carta login sees", async () => {
    const s = server();
    expect(await signIn(A, adminA, s)).toMatchObject({ ok: true, connectionId: ID });
    const notSigner = { ok: false, status: 403, error: "not_signer", message: "Only the person who signed in to Carta can choose the company." };
    expect(signerPicksMessage("Carta", "company")).toBe(notSigner.message);
    const listsBefore = s.mcpRequests.filter((r) => r.method === "tools/call" && r.params.name === "list_accounts").length;
    // A co-admin is refused before Carta is asked anything.
    expect(await listAccounts(A, coAdminA, ID, deps(s))).toEqual(notSigner);
    expect(await pickAccount(A, coAdminA, ID, { account: "202" }, deps(s))).toEqual(notSigner);
    // So is Vizzy, acting for an admin, whether or not it may read the connection.
    for (const grants of [[], PLANNING]) {
      await setGrants(A, adminA, ID, { grants }, deps(s));
      for (const r of [await listAccounts(A, vizzy, ID, deps(s)), await pickAccount(A, vizzy, ID, { account: "202" }, deps(s))]) {
        expect(r.ok, JSON.stringify(r)).toBe(false);
        expect([403, 404]).toContain(r.ok ? 200 : r.status);
      }
    }
    expect(s.mcpRequests.filter((r) => r.method === "tools/call" && r.params.name === "list_accounts")).toHaveLength(listsBefore);
    expect((await load(A, ID)).account).toBe("");
    // The signer may.
    expect(await listAccounts(A, adminA, ID, deps(s))).toMatchObject({ ok: true });
    expect(await pickAccount(A, adminA, ID, { account: "101" }, deps(s))).toMatchObject({ ok: true });
    // A co-admin who signs in again with their own login is the signer from then on, and the first isn't.
    expect(await signIn(A, coAdminA, s, { connectionId: ID })).toMatchObject({ ok: true, connectionId: ID, reconnected: true });
    expect((await load(A, ID)).ownerUid).toBe("usr_coadmin");
    expect(await listAccounts(A, adminA, ID, deps(s))).toEqual(notSigner);
    expect(await listAccounts(A, coAdminA, ID, deps(s))).toMatchObject({ ok: true });
    // Reads go on for everyone allowed to read: the rule covers only choosing the company.
    expect(await read(s, "cap_totals")).toMatchObject({ ok: true });
  });

  it("says a list at Carta's cap of 200 may leave companies out, and reads a saved company missing from it directly", async () => {
    // 200 accounts unasked, ordered by name: company 101 comes first, so 202 falls past the page.
    const page = [ACCOUNTS[0]!, ...Array.from({ length: 199 }, (_, i) => ({ id: `fund_pk:${1000 + i}`, name: `Made-up Fund ${i}`, type: "fund" }))];
    const s = server({}, ACCOUNTS);
    await connected(s);
    // Under the cap the list is whole, and a company missing from it is gone.
    expect(await listAccounts(A, adminA, ID, deps(s))).toMatchObject({ ok: true, value: { more: false } });
    expect(await pickAccount(A, adminA, ID, { account: "303" }, deps(s))).toMatchObject({ ok: false, error: "account_refused" });
    const capped = server({}, page);
    ids = [ID];
    db = new FakeFirestore();
    control = new FakeFirestore();
    expect(await signIn(A, adminA, capped)).toMatchObject({ ok: true });
    // Only one company listed, but the list stopped at its cap: the picker says some may be missing.
    // The list stopped at 200 accounts of every kind, though only one is a company: the picker says so, never "the first 1".
    expect(await listAccounts(A, adminA, ID, deps(capped))).toMatchObject({ ok: true, value: { accounts: [{ id: "101" }], more: true, cappedAt: 200 } });
    expect(accountPickerWords("company", "Carta").capped(200)).toBe("Carta lists only its first 200 accounts here, so a company further down its list may be missing.");
    // A company not on the capped page is read directly: Carta answers for it, so it is kept.
    expect(await pickAccount(A, adminA, ID, { account: "202" }, deps(capped))).toMatchObject({ ok: true });
    expect(await check(A, adminA, ID, deps(capped))).toMatchObject({ ok: true, value: { check: { ok: true } } });
    expect(await load(A, ID)).toMatchObject({ account: "202" });
  });

  it("takes the only company by itself", async () => {
    const s = server({}, [ACCOUNTS[0]!, ACCOUNTS[2]!]);
    await signIn(A, adminA, s);
    expect(await load(A, ID)).toMatchObject({ account: "101", label: "Acme Robotics Ltd" });
  });

  it("proves the only company before it takes it: a login that can't read it waits for a pick, which says why", async () => {
    let answer: "role" | "throttled" | "ok" = "role";
    const s = server(
      { cap_table__list__ownership: (a) => (answer === "role" ? cartaError("role_required") : answer === "throttled" ? cartaError("throttled") : ANSWERS.cap_table__list__ownership!(a)) },
      [ACCOUNTS[0]!, ACCOUNTS[2]!],
    );
    expect(await signIn(A, adminA, s)).toMatchObject({ ok: true, connectionId: ID });
    expect(readCalls(s).map((c) => c.name)).toContain("cap_table__list__ownership");
    expect(await load(A, ID)).toMatchObject({ account: "" });
    expect(await pickAccount(A, adminA, ID, { account: "101" }, deps(s))).toMatchObject({ ok: false, error: "account_refused" });
    // Carta busy: the sign in says to try again, and nothing is saved.
    answer = "throttled";
    ids = [ID_B];
    expect(await signIn(B, adminB, s)).toMatchObject({ ok: false, reason: "check_failed" });
    // Once the login can read it, signing in again takes it.
    answer = "ok";
    expect(await signIn(A, adminA, s, { connectionId: ID })).toMatchObject({ ok: true, reconnected: true });
    expect(await load(A, ID)).toMatchObject({ account: "101", label: "Acme Robotics Ltd" });
  });

  it("never calls Carta's tool that changes data, or any command off the list", async () => {
    const s = server();
    await connected(s);
    for (const p of manifest.produces) await read(s, p.stream);
    const tools = s.mcpRequests.filter((r) => r.method === "tools/call").map((r) => r.params.name);
    expect([...new Set(tools)].sort()).toEqual(["list_accounts", "read_tool"]);
    for (const call of readCalls(s)) expect(ALLOWED as readonly string[]).toContain(call.name);
  });
});

describe("Carta's streams, read live", () => {
  it("reads the company's fully diluted shares from the ownership summary, never a holder", async () => {
    const s = server();
    await connected(s);
    const r = await read(s, "cap_totals");
    expect(r).toMatchObject({ ok: true, value: { rows: [{ asOf: "2026-12-15", capFullyDiluted: 10_000_000 }], notes: [asTheyStandNote("Carta")] } });
    expect(JSON.stringify(r)).not.toContain("Ada Example");
    // One call: the summary covers every page, so the cursor isn't followed.
    const before = readCalls(s).length;
    await read(s, "cap_totals");
    expect(readCalls(s).slice(before).filter((c) => c.name === "cap_table__list__ownership")).toHaveLength(1);
  });

  it("lists each share class across pages, by company, oldest approval first and undated last", async () => {
    const s = server();
    await connected(s);
    const r = await read(s, "share_classes");
    expect(r.ok && r.value.rows).toEqual([
      { approved: "2024-01-10", classId: "1", stockType: "Common", capAuthorizedShares: 12_000_000 },
      { approved: "2025-03-03", classId: "2", stockType: "Preferred", capAuthorizedShares: 2_500_000 },
      { approved: null, classId: "3", stockType: "Preferred", capAuthorizedShares: 3_000_000 },
    ]);
    expect(readCalls(s).filter((c) => c.name === "cap_table__list__share_classes").map((c) => c.arguments)).toEqual([{ company: "101" }, { company: "101", after: "page-2" }]);
  });

  it("reads each top equity plan's pool reserved and available, never a sub plan its parent already counts, and a plan Carta gives none for left without", async () => {
    const s = server();
    await connected(s);
    const r = await read(s, "option_pool");
    // The EMI sub plan's 200,000 come out of the 2024 plan's 1,000,000: the pool adds up to 1,050,000, not 1,250,000.
    expect(r.ok && r.value.rows).toEqual([
      { expires: "2026-01-10", planId: "3", capPoolReserved: 50_000, capPoolAvailable: null },
      { expires: "2034-01-10", planId: "11", capPoolReserved: 1_000_000, capPoolAvailable: 420_000 },
    ]);
    expect(JSON.stringify(r)).not.toContain("UK EMI sub plan");
    expect(readCalls(s).at(-1)).toEqual({ name: "cap_table__list__equity_plans", arguments: { size: 100, corporation_id: "101" } });
  });

  it("keeps every valuation, years old or not, oldest first, each price in the currency Carta names and none without one", async () => {
    const s = server();
    await connected(s);
    const r = await read(s, "valuations");
    expect(r.ok && r.value.rows).toEqual([
      { effective: "2024-11-15", currency: "USD", source: "409a", priceType: "fmv", status: "expired", capFmvPerShare: 0.21 },
      { effective: "2025-09-01", currency: null, source: "409a", priceType: "asc718", status: "expired", capFmvPerShare: null },
      { effective: "2026-02-01", currency: "GBP", source: "emi", priceType: "umv", status: "active", capFmvPerShare: 0.42 },
      { effective: "2026-06-01", currency: "USD", source: "409a", priceType: "fmv", status: "active", capFmvPerShare: 0.5 },
    ]);
    // A price with no currency has no figure, and the note says so in Carta's word for what was picked.
    expect(r.ok && r.value.notes).toEqual([asTheyStandNote("Carta"), noCurrencyNote("Carta", { noun: "company" })]);
    expect(r.ok && r.value.meanings.capFmvPerShare?.unit).toBe("money");
  });

  it("reads each round's cash raised in its first currency and how many entries it lists, and post money in its own, naming no investor", async () => {
    const s = server();
    await connected(s);
    const cash = await read(s, "rounds");
    expect(cash.ok && cash.value.rows).toEqual([
      { closed: "2023-01-01", kind: "share_class", currency: null, capCashRaised: null, capCashRaisedEntries: 0 },
      { closed: "2024-03-03", kind: "note_block", currency: "USD", capCashRaised: 500_000, capCashRaisedEntries: 1 },
      { closed: "2025-03-03", kind: "share_class", currency: "USD", capCashRaised: 2_000_000, capCashRaisedEntries: 2 },
    ]);
    expect(cash.ok && cash.value.meanings.capCashRaisedEntries?.unit).toBe("count");
    const values = await read(s, "round_values");
    expect(values.ok && values.value.rows).toEqual([
      { closed: "2023-01-01", kind: "share_class", currency: null, capPostMoney: null },
      { closed: "2024-03-03", kind: "note_block", currency: null, capPostMoney: null },
      { closed: "2025-03-03", kind: "share_class", currency: "USD", capPostMoney: 12_000_000 },
    ]);
    // A round's name is the company's own words, which could name a person: it is never read.
    expect(JSON.stringify([cash, values])).not.toMatch(/Pre seed SAFE|Series Seed Preferred/);
    // The second currency a round raised in isn't added to the first.
    expect(JSON.stringify(cash)).not.toContain("150000");
    // Common raised nothing and the SAFE has no post money: neither is an amount without its currency, so neither stream notes one.
    const unpriced = noCurrencyNote("Carta", { noun: "company" });
    expect(cash.ok && cash.value.notes).not.toContain(unpriced);
    expect(values.ok && values.value.notes).not.toContain(unpriced);
    expect(cash.ok && cash.value).not.toHaveProperty("unpriced");
    expect(values.ok && values.value).not.toHaveProperty("unpriced");
    // An amount Carta gives with no currency has no figure, and each stream says so.
    const noCode = server({
      cap_table__list__financings: () => ({
        meta,
        results: [{ kind: "share_class", id: 3, name: "Series A Preferred", closing_date: "2026-05-05", cash_raised: [{ amount: "4000000.00", currency: null }], post_money: { amount: "30000000.00" } }],
        has_next: false,
        next: null,
      }),
    });
    ids = [ID];
    db = new FakeFirestore();
    control = new FakeFirestore();
    await connected(noCode);
    for (const stream of ["rounds", "round_values"]) {
      const r = await read(noCode, stream);
      expect(r.ok && r.value.notes, stream).toContain(unpriced);
      expect(r.ok && r.value.unpriced, stream).toBe(true);
      expect(JSON.stringify(r.ok && r.value.rows), stream).not.toMatch(/4000000|30000000/);
    }
    // The cap check alone keeps each amount, in any currency ("*"), so it is matched however it is written, never dropped to go through unchecked.
    const byUse = await readByUse(A, "equity.cap_table", { measures: ["capFullyDiluted", "capCashRaised", "capPostMoney"], by: "day", period: "last_7_days", across: true }, { ...deps(noCode), job: "cap_table_check" });
    expect(byUse.failed).toEqual([]);
    expect(Object.fromEntries(byUse.reads.map((x) => [x.stream, x.unpriced ?? false]))).toEqual({ cap_totals: false, rounds: false, round_values: false });
    expect(byUse.reads.find((x) => x.stream === "round_values")!.rows.map((r) => [r.keys.currency, r.m.capPostMoney])).toEqual([["*", 30_000_000]]);
    expect(byUse.reads.find((x) => x.stream === "rounds")!.rows.map((r) => [r.keys.currency, r.m.capCashRaised])).toEqual([["*", 4_000_000]]);
    expect(byUse.reads.some((x) => x.unreadShape || x.unreadMeasures)).toBe(false);
  });

  it("counts a round's cash raised entries, not its currencies: the same currency twice is 2, an empty entry 1, and none when Carta leaves it out", async () => {
    const s = server({
      cap_table__list__financings: () => ({
        meta,
        results: [
          { kind: "share_class", id: 4, name: "Series B Preferred", closing_date: "2026-04-04", cash_raised: [{ amount: "1000000.00", currency: "USD" }, { amount: "2000000.00", currency: "USD" }], post_money: null },
          { kind: "share_class", id: 5, name: "Series A Preferred", closing_date: "2026-03-03", cash_raised: [{}], post_money: null },
          { kind: "note_block", id: 6, name: "Bridge notes", closing_date: "2026-02-02", post_money: null },
          { kind: "note_block", id: 7, name: "Seed notes", closing_date: "2026-01-01", cash_raised: null, post_money: null },
        ],
        has_next: false,
        next: null,
      }),
    });
    await connected(s);
    const cash = await read(s, "rounds");
    expect(cash.ok && cash.value.rows).toEqual([
      { closed: "2026-01-01", kind: "note_block", currency: null, capCashRaised: null, capCashRaisedEntries: null },
      { closed: "2026-02-02", kind: "note_block", currency: null, capCashRaised: null, capCashRaisedEntries: null },
      { closed: "2026-03-03", kind: "share_class", currency: null, capCashRaised: null, capCashRaisedEntries: 1 },
      { closed: "2026-04-04", kind: "share_class", currency: "USD", capCashRaised: 1_000_000, capCashRaisedEntries: 2 },
    ]);
    // The second entry is never added to the first, even in the same currency.
    expect(JSON.stringify(cash)).not.toMatch(/2000000|3000000/);
  });

  it("reads the SAFE and note totals from the summary, and no figure for money whose currency Carta doesn't name", async () => {
    const s = server();
    await connected(s);
    expect(await read(s, "convertibles")).toMatchObject({
      ok: true,
      value: { rows: [{ asOf: "2026-12-15", currency: "USD", capConvertiblesInvested: 500_000, capNotesOutstanding: 0, capSafeCount: 2 }] },
    });
    expect(readCalls(s).at(-1)).toEqual({ name: "cap_table__get__convertible_notes", arguments: { detail: "summary", corporation_id: "101" } });
    const noCurrency = server({ cap_table__get__convertible_notes: () => ({ meta, summary: { total_dollar_amount: "500000.00", maturity: { total_outstanding_debt: "100000" }, by_type: { SAFE: 2 } } }) });
    ids = [ID];
    db = new FakeFirestore();
    control = new FakeFirestore();
    await connected(noCurrency);
    const r = await read(noCurrency, "convertibles");
    expect(r.ok && r.value.rows).toEqual([{ asOf: "2026-12-15", currency: null, capConvertiblesInvested: null, capNotesOutstanding: null, capSafeCount: 2 }]);
    expect(r.ok && r.value.notes).toContain(noCurrencyNote("Carta", { noun: "company" }));
  });

  it("gives Vizzy every stream as numbers by day, once an admin lets it read", async () => {
    vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
    const s = server();
    await connected(s);
    await setGrants(A, adminA, ID, { grants: PLANNING }, deps(s));
    const list = await agentConnections(A, vizzy, deps(s));
    const conn = (list.body as { connections: Array<{ id: string; streams: Array<{ stream: string }> }> }).connections.find((c) => c.id === ID)!;
    expect(conn.streams.map((x) => x.stream)).toEqual(manifest.produces.map((p) => p.stream));
    expect(await agentLiveRead(A, vizzy, { connectionId: ID, stream: "option_pool", by: "day", period: "last_7_days" }, deps(s))).toMatchObject({
      status: 200,
      body: { rows: [{ planId: "3" }, { planId: "11", capPoolAvailable: 420_000 }] },
    });
  });
});

describe("when Carta refuses", () => {
  it("says the connected login can't see a read in Carta's words, whichever way Carta writes the code, and leaves the connection well", async () => {
    for (const flat of [false, true]) {
      db = new FakeFirestore();
      control = new FakeFirestore();
      ids = [ID];
      const s = server({ cap_table__list__equity_plans: () => cartaError("role_required", flat) });
      await connected(s);
      const r = await read(s, "option_pool");
      expect(r, String(flat)).toEqual({ ok: false, status: 409, error: "role_refused", message: "The Carta login connected here can't see this. A Carta admin can give it more access." });
      expect(roleRefusedMessage("Carta")).toBe("The Carta login connected here can't see this. A Carta admin can give it more access.");
      expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0 });
      // Other reads go on.
      expect(await read(s, "cap_totals")).toMatchObject({ ok: true });
    }
  });

  it("says Carta needs whoever connected it to sign in again when the sign in ran out and can't be refreshed, on the read and on Connected", async () => {
    const s = server({}, ACCOUNTS, { refreshRefused: true });
    await connected(s);
    s.dropAccess();
    expect(await read(s, "cap_totals")).toMatchObject({ ok: false, error: "signin_again", message: "Carta needs whoever connected it to sign in again." });
    expect((await load(A, ID)).health).toMatchObject({ state: "broken", lastErrorCode: "signin_again" });
    const listed = await listForActor(A, adminA, deps(s));
    const shown = listed.ok ? (listed.value as unknown as { connections: Array<{ id: string; health: { message: string | null } }> }).connections.find((c) => c.id === ID) : null;
    expect(shown?.health.message).toBe(signInAgainMessage("Carta"));
  });

  it("says the same to Vizzy, never the words for a pasted token", async () => {
    vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
    const s = server({}, ACCOUNTS, { refreshRefused: true });
    await connected(s);
    await setGrants(A, adminA, ID, { grants: PLANNING }, deps(s));
    s.dropAccess();
    await read(s, "cap_totals");
    const list = await agentConnections(A, vizzy, deps(s));
    const conn = (list.body as { connections: Array<{ id: string; problem: string | null }> }).connections.find((c) => c.id === ID)!;
    expect(conn.problem).toBe("Carta needs whoever connected it to sign in again.");
  });

  it("treats a scope Carta wants as the login's access, once: no fresh token, no new sign in, and the connection stays well", async () => {
    const s = server({ cap_table__list__valuations: () => cartaError("scope_required") });
    await connected(s);
    const r = await read(s, "valuations");
    expect(r).toMatchObject({ ok: false, status: 409, error: "role_refused", message: roleRefusedMessage("Carta") });
    // Asked once: YouGrow always asks for the same scopes, so a fresh token can't help.
    expect(readCalls(s).filter((c) => c.name === "cap_table__list__valuations")).toHaveLength(1);
    expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0 });
    expect(await read(s, "cap_totals")).toMatchObject({ ok: true });
  });

  it("refuses a command Carta turns down, in plain words, keeping none of Carta's own", async () => {
    const s = server({ cap_table__list__financings: () => cartaError("invalid_argument") });
    await connected(s);
    const r = await read(s, "rounds");
    expect(r).toMatchObject({ ok: false, status: 502, error: "query_refused" });
    expect(JSON.stringify(r)).not.toContain("Made-up words from Carta");
  });

  it("says the company needs attention when Carta finds two, or doesn't find the company field's, on a read and on Check now", async () => {
    const gone = signedInAccountGoneMessage("Carta", "company");
    const refusals: FakeToolAnswer[] = [cartaError("not_found", false, "company"), cartaError("not_found", true, "corporation_id"), cartaError("ambiguous", true)];
    for (const refusal of refusals) {
      const said = JSON.stringify(refusal);
      ids = [ID];
      db = new FakeFirestore();
      control = new FakeFirestore();
      let found = true;
      // The fully diluted total: read on its own and on Check now (Carta's verify stream).
      const s = server({ cap_table__list__ownership: (a) => (found ? ANSWERS.cap_table__list__ownership!(a) : refusal) });
      await connected(s);
      found = false;
      expect(await read(s, "cap_totals"), said).toMatchObject({ ok: false, error: "account_refused", message: gone });
      expect((await load(A, ID)).health, said).toMatchObject({ state: "broken", lastErrorCode: "account_refused" });
      // Check now asks Carta again and says the same.
      expect(await check(A, adminA, ID, deps(s)), said).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_refused", message: gone } } });
      found = true;
      expect(await check(A, adminA, ID, deps(s)), said).toMatchObject({ ok: true, value: { check: { ok: true } } });
    }
  });

  it("refuses the question, not the company, for a not_found on another argument or none, or the company argument's shape", async () => {
    for (const refusal of [cartaError("not_found"), cartaError("not_found", false, "after"), cartaError("invalid_argument", false, "company"), cartaError("invalid_argument", true, "corporation_id")]) {
      const said = JSON.stringify(refusal);
      ids = [ID];
      db = new FakeFirestore();
      control = new FakeFirestore();
      const s = server({ cap_table__list__financings: () => refusal });
      await connected(s);
      expect(await read(s, "rounds"), said).toMatchObject({ ok: false, status: 502, error: "query_refused" });
      expect((await load(A, ID)).health.state, said).not.toBe("broken");
    }
  });

  it("catches on Check now, and on a pick, a login whose role can't read the cap table at all", async () => {
    let refused = false;
    const s = server({ cap_table__list__ownership: (a) => (refused ? cartaError("role_required") : ANSWERS.cap_table__list__ownership!(a)) });
    await connected(s);
    expect(await check(A, adminA, ID, deps(s))).toMatchObject({ ok: true, value: { check: { ok: true } } });
    refused = true;
    expect(await check(A, adminA, ID, deps(s))).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_refused", message: signedInAccountGoneMessage("Carta", "company") } } });
    expect((await load(A, ID)).health).toMatchObject({ state: "broken", lastErrorCode: "account_refused" });
    // Picking a company the login's role can't read is refused before anything changes.
    expect(await pickAccount(A, adminA, ID, { account: "202" }, deps(s))).toMatchObject({ ok: false, error: "account_refused" });
    expect((await load(A, ID)).account).toBe("101");
  });

  it("refuses Check now when the fully diluted total answers for another company, or names none", async () => {
    let answer: "same" | "other" | "none" = "same";
    const s = server({
      cap_table__list__ownership: (a) => {
        const out = ANSWERS.cap_table__list__ownership!(a) as object;
        if (answer === "other") return { ...out, meta: { company: { id: 9101, name: "Unit 101 Ltd" } } };
        if (answer === "none") return { ...out, meta: { as_of: "2026-12-15", company: { name: "Unit 101 Ltd" } } };
        return out;
      },
    });
    await connected(s);
    answer = "other";
    expect(await check(A, adminA, ID, deps(s))).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_refused" } } });
    answer = "none";
    expect(await check(A, adminA, ID, deps(s))).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_unconfirmed", message: accountUnconfirmedMessage("Carta", "company") } } });
    // And a pick of a company whose total names none is refused.
    expect(await pickAccount(A, adminA, ID, { account: "202" }, deps(s))).toMatchObject({ ok: false, error: "account_unconfirmed" });
  });

  it("checks the company on every page: a later page for another company, or naming none, gives nothing", async () => {
    let page2: "same" | "other" | "none" = "same";
    const s = server({
      cap_table__list__share_classes: (a) => {
        const out = ANSWERS.cap_table__list__share_classes!(a) as object;
        if (a.after !== "page-2" || page2 === "same") return out;
        return { ...out, meta: page2 === "other" ? { company: { id: 9101, name: "Unit 101 Ltd" } } : { company: { name: "" } } };
      },
    });
    await connected(s);
    expect(await read(s, "share_classes")).toMatchObject({ ok: true });
    page2 = "other";
    expect(await read(s, "share_classes")).toMatchObject({ ok: false, error: "account_refused" });
    page2 = "none";
    const r = await read(s, "share_classes");
    expect(r).toMatchObject({ ok: false, error: "account_unconfirmed", message: "Carta didn't say which company this is for, so it isn't shown." });
    expect(JSON.stringify(r)).not.toContain("Series A Preferred");
  });

  it("refuses a read that Carta answers for another company than the one picked", async () => {
    let otherCompany = false;
    const s = server({
      cap_table__list__valuations: (a) => {
        const out = ANSWERS.cap_table__list__valuations!(a) as object;
        // "101" matched another company's name: Carta answers for it, naming its own id.
        return otherCompany ? { ...out, meta: { company: { id: 9101, name: "Unit 101 Ltd" } } } : out;
      },
    });
    await connected(s);
    expect(await read(s, "valuations")).toMatchObject({ ok: true });
    otherCompany = true;
    const r = await read(s, "valuations");
    expect(r).toMatchObject({ ok: false, error: "account_refused" });
    expect(JSON.stringify(r)).not.toMatch(/Unit 101|0\.5/);
  });
});

describe("the whole cap table in one read", () => {
  /** Every cap table number Carta gives, as a feature asks for them by meaning (readByUse). */
  const CAP = manifest.produces.flatMap((p) => p.measures) as MeaningKey[];
  const ask = { measures: CAP, by: "day", period: "last_7_days", across: true } as const;
  /** A made-up Carta that names its session, so a read's close is counted too. */
  const named = (over: Record<string, (a: Args) => unknown> = {}) => fakeOAuthServer({ mcp: { tools: cartaTools(over), sessionId: "made-up-session" }, registration: "ok" });
  const given = async (s: ReturnType<typeof server>) => {
    await connected(s);
    expect(await setGrants(A, adminA, ID, { grants: PLANNING }, deps(s))).toMatchObject({ ok: true });
  };

  it("reads every number in one MCP session: one initialize, one call a stream and its pages, one close", async () => {
    const s = named();
    await given(s);
    const before = s.mcpRequests.length;
    const counted: string[] = [];
    const limit = async (_subject: string, config: { prefix: string }) => (counted.push(config.prefix), false);
    const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), limit, job: "raise_deck" });
    expect(CAP).toHaveLength(11);
    expect(r.failed).toEqual([]);
    expect(r.reads.map((x) => x.stream)).toEqual(["cap_totals", "share_classes", "option_pool", "valuations", "rounds", "round_values", "convertibles"]);
    expect(new Set(r.reads.flatMap((x) => Object.keys(x.meanings)))).toEqual(new Set(CAP));
    expect(r.reads.find((x) => x.stream === "cap_totals")!.rows).toEqual([{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_000_000 } }]);
    const sent = s.mcpRequests.slice(before);
    expect(sent.filter((x) => x.method === "initialize")).toHaveLength(1);
    expect(sent.filter((x) => x.httpMethod === "DELETE")).toHaveLength(1);
    const calls = sent.filter((x) => x.method === "tools/call");
    expect(calls.every((x) => x.params.name === "read_tool")).toBe(true);
    // Seven streams, and share classes in two pages: initialize, initialized, eight calls, the close.
    expect(calls).toHaveLength(8);
    expect(sent).toHaveLength(11);
    // Each request is counted once against the connection's limit and once against the brand's.
    expect(counted.filter((p) => p === "connector-conn:carta")).toHaveLength(11);
    expect(counted.filter((p) => p === "connector-brand:carta")).toHaveLength(11);
    expect(11).toBeLessThan(manifest.api.limits.connection.perMinute);
    // Its health stays well.
    expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0 });
  });

  it("is read by the cap table check whatever members and Vizzy may read, and by no other job without both", async () => {
    const s = named();
    await connected(s);
    for (const grants of [[], [{ to: "members", can: "read" }], [{ to: "agent:vizzy", can: "read" }]] as const) {
      expect(await setGrants(A, adminA, ID, { grants: [...grants] }, deps(s))).toMatchObject({ ok: true });
      expect(await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" })).toEqual({ reads: [], failed: [] });
      const checked = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" });
      expect(checked.failed).toEqual([]);
      expect(checked.reads.map((x) => x.stream)).toEqual(["cap_totals", "share_classes", "option_pool", "valuations", "rounds", "round_values", "convertibles"]);
      // Only the cap table: another use reads nothing for the check.
      expect(await readByUse(A, "vizzy.read", { measures: ["capFullyDiluted"], by: "day", period: "last_7_days" }, { ...deps(s), job: "cap_table_check" })).toEqual({ reads: [], failed: [] });
    }
    // The service's own rule agrees: the check reads this cap table connection live, grants or not,
    // and only all at once through readLiveManyFor: never one stream through readLiveFor, nor across false.
    const job: ConnectorActor = { kind: "job", job: "cap_table_check" };
    expect(await readLiveManyFor(A, job, ID, [{ stream: "cap_totals", by: "day", period: "last_7_days" }], deps(s))).toMatchObject({ ok: true });
    expect(await readLiveFor(A, job, ID, { stream: "cap_totals", by: "day", period: "last_7_days" }, deps(s))).toMatchObject({ ok: false, status: 403, error: "no_read_grant" });
    const one = await readByUse(A, "equity.cap_table", { measures: ["capFullyDiluted"], by: "day", period: "last_7_days" }, { ...deps(s), job: "cap_table_check" });
    expect(one.reads).toEqual([]);
    expect(one.failed.map((f) => f.code)).toEqual(["no_read_grant"]);
  });

  it("refuses each of 15 FAQ answers in a minute while the brand's own limit says busy, with nothing asked of Carta and none let through unchecked", async () => {
    const s = named();
    await given(s);
    reasonsOn(["VIZZY_RAISE_ENABLED"]);
    // The real read the match makes, with the connector limit saying busy to every request.
    const busy = async () => true;
    const log = vi.fn();
    const capTable = { read: (ctx: TenantContext) => readByUse(ctx, "equity.cap_table", ask, { ...deps(s), limit: busy, job: "cap_table_check" }), log };
    await addFaqQuestions(A, ["Is your post money about $19.9M?"], { db, now: NOW });
    const [question] = await readFaq(A, db);
    const before = s.mcpRequests.length;
    for (let i = 0; i < 15; i++) {
      const r = await faqAgentChange(A, { op: "answer", id: question!.id, answer: i % 2 ? "Yes, about $19.9M." : "Yes, $19.9M." }, { db, granted: async () => true, capTable });
      expect(r).toEqual({ status: 400, body: { error: "cap_unchecked", issues: [CAP_UNCHECKED_WORDS] } });
    }
    expect(s.mcpRequests.length).toBe(before);
    expect((await readFaq(A, db))[0]!.answer ?? null).toBeNull();
    expect(log).toHaveBeenCalledWith("[raise] cap table check couldn't read, so the write waits", { host: "mcp.app.carta.com", code: "busy" });
  });

  it("lets an FAQ answer through when Carta answers its rounds in a shape we can't read: flagged on each read, one log line, and read again on the next", async () => {
    // Carta's rounds come back with no results list: a shape this connector doesn't read.
    const s = named({ cap_table__list__financings: () => ({ meta, financings: [], has_next: false, next: null }) });
    await given(s);
    const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" });
    expect(r.failed).toEqual([]);
    expect(r.reads.filter((x) => x.unreadShape).map((x) => x.stream).sort()).toEqual(["round_values", "rounds"]);
    expect(r.reads.filter((x) => !x.unreadShape).every((x) => x.rows.length > 0)).toBe(true);
    reasonsOn(["VIZZY_RAISE_ENABLED"]);
    const log = vi.fn();
    const capTable = { read: (ctx: TenantContext) => readByUse(ctx, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" }), log };
    await addFaqQuestions(A, ["Is your post money about $12M, or $11M?"], { db, now: NOW });
    const [question] = await readFaq(A, db);
    const before = s.mcpRequests.length;
    const first = await faqAgentChange(A, { op: "answer", id: question!.id, answer: "Yes, about $12M." }, { db, granted: async () => true, capTable });
    expect(first.status).toBe(200);
    expect((await readFaq(A, db))[0]!.answer).toBe("Yes, about $12M.");
    // Carta's own failure: the write goes through unchecked, with one line and its own code.
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[raise] cap table check read nothing from the tool, so the write goes unchecked", { host: "mcp.app.carta.com", code: "unread_shape" });
    // Kept for the minute, as Carta would answer the same way: the next write with a new figure reads nothing (a figure the answer had before is never checked).
    const read1 = s.mcpRequests.length;
    expect(read1).toBeGreaterThan(before);
    expect((await faqAgentChange(A, { op: "answer", id: question!.id, answer: "No, about $11M." }, { db, granted: async () => true, capTable })).status).toBe(200);
    expect(s.mcpRequests.length).toBe(read1);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("flags every stream Carta answers in a shape it doesn't read, and only those, leaving the connection well", async () => {
    // One connection, whose answers each read changes.
    let over: Record<string, (a: Args) => unknown> = {};
    const s = named(Object.fromEntries(ALLOWED.map((name) => [name, (a: Args) => (over[name] ?? ANSWERS[name]!)(a)])));
    await given(s);
    const flagged = async (answers: Record<string, (a: Args) => unknown>) => {
      over = answers;
      const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" });
      expect(r.failed).toEqual([]);
      expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0 });
      return r.reads.filter((x) => x.unreadShape).map((x) => x.stream).sort();
    };
    // The ownership summary answered as totals, the notes summary renamed, and post money under another name.
    expect(await flagged({ cap_table__list__ownership: () => ({ meta, totals: { total_outstanding: "8000000", total_fully_diluted: "10000000.000000" }, results: [], next: null }) })).toEqual(["cap_totals"]);
    expect(await flagged({ cap_table__get__convertible_notes: () => ({ meta, convertibles_summary: { currency: "USD", total_dollar_amount: "500000.00" } }) })).toEqual(["convertibles"]);
    const renamed = { meta, results: [{ kind: "share_class", closing_date: "2025-03-03", cash_raised: [{ amount: "2000000.00", currency: "USD" }], post_money_valuation: { amount: "12000000.00", currency: "USD" } }], has_next: false, next: null };
    expect(await flagged({ cap_table__list__financings: () => renamed })).toEqual(["round_values"]);
    // Items that aren't objects hold no number.
    expect(await flagged({ cap_table__list__financings: () => ({ meta, results: ["Series Seed", 12000000], has_next: false, next: null }) })).toEqual(["round_values", "rounds"]);
    // A brand with no rounds yet is read whole.
    expect(await flagged({ cap_table__list__financings: () => ({ meta, results: [], has_next: false, next: null }) })).toEqual([]);
  });

  it("gives each stream its own answer: one the login can't see fails alone, and the rest are read in the same session", async () => {
    const s = named({ cap_table__list__equity_plans: () => cartaError("role_required") });
    await given(s);
    const before = s.mcpRequests.length;
    const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
    expect(r.failed).toEqual([{ connectionId: ID, connectorId: "carta", code: "role_refused", stream: "option_pool" }]);
    expect(r.reads.map((x) => x.stream)).toEqual(["cap_totals", "share_classes", "valuations", "rounds", "round_values", "convertibles"]);
    expect(s.mcpRequests.slice(before).filter((x) => x.method === "initialize")).toHaveLength(1);
    expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0 });
  });

  it("counts one failure on the connection's health for the whole read when Carta is down, not one a stream, and stops calling", async () => {
    let down = false;
    const s = named(Object.fromEntries(ALLOWED.map((name) => [name, (a: Args) => (down ? cartaError("internal_error") : ANSWERS[name]!(a))])));
    await given(s);
    down = true;
    const before = s.mcpRequests.length;
    const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
    expect(r.reads).toEqual([]);
    expect(r.failed).toHaveLength(7);
    expect(new Set(r.failed.map((x) => x.code))).toEqual(new Set(["provider_error"]));
    // The first refusal stops the rest: one call, not seven.
    expect(s.mcpRequests.slice(before).filter((x) => x.method === "tools/call")).toHaveLength(1);
    expect((await load(A, ID)).health).toMatchObject({ failures: 1, lastErrorCode: "provider_error", pausedUntil: null });
    // Four more such reads pause it (five failures in an hour), as five single reads would.
    for (let i = 0; i < 4; i++) await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
    expect((await load(A, ID)).health.failures).toBe(5);
    expect((await load(A, ID)).health.pausedUntil).not.toBeNull();
  });

  it("never strikes the connection for one stream that keeps failing while the others are read, and strikes once when every stream fails", async () => {
    let refuseAll = false;
    const s = named({
      cap_table__list__equity_plans: () => cartaError("invalid_argument"),
      ...(Object.fromEntries(ALLOWED.filter((n) => n !== "cap_table__list__equity_plans").map((name) => [name, (a: Args) => (refuseAll ? cartaError("invalid_argument") : ANSWERS[name]!(a))])) as Record<string, (a: Args) => unknown>),
    });
    await given(s);
    for (let i = 0; i < 6; i++) {
      const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
      expect(r.failed).toEqual([{ connectionId: ID, connectorId: "carta", code: "query_refused", stream: "option_pool" }]);
      expect(r.reads).toHaveLength(6);
    }
    // Six reads with the pool refused each time: the connection is well, and Vizzy's own reads go on.
    expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0, pausedUntil: null });
    expect(await read(s, "cap_totals")).toMatchObject({ ok: true });
    refuseAll = true;
    const all = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
    expect(all.reads).toEqual([]);
    expect((await load(A, ID)).health).toMatchObject({ failures: 1, lastErrorCode: "query_refused" });
  });

  it("pauses the connection when Carta rate limits one stream, as a single read would, and keeps the streams read before it", async () => {
    const s = named({ cap_table__list__valuations: () => cartaError("throttled") });
    await given(s);
    const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
    expect(r.reads.map((x) => x.stream)).toEqual(["cap_totals", "share_classes", "option_pool"]);
    expect(r.failed[0]).toMatchObject({ stream: "valuations", code: "rate_limited" });
    const health = (await load(A, ID)).health;
    expect(health).toMatchObject({ lastErrorCode: "rate_limited" });
    expect(health.pausedUntil).not.toBeNull();
  });

  it("keeps the streams read before Carta fails part way, with no strike, and reads the rest again after a fresh token", async () => {
    let down = false;
    const failing = named({ cap_table__list__valuations: (a) => (down ? cartaError("internal_error") : ANSWERS.cap_table__list__valuations!(a)) });
    await given(failing);
    down = true;
    const before = failing.mcpRequests.length;
    const partial = await readByUse(A, "equity.cap_table", ask, { ...deps(failing), job: "raise_deck" });
    // Valuations fails, which stops the calls after it; the three read first are kept.
    expect(partial.reads.map((x) => x.stream)).toEqual(["cap_totals", "share_classes", "option_pool"]);
    expect(partial.failed.map((x) => [x.stream, x.code])).toEqual([["valuations", "provider_error"], ["rounds", "provider_error"], ["round_values", "provider_error"], ["convertibles", "provider_error"]]);
    expect(failing.mcpRequests.slice(before).filter((x) => x.method === "tools/call")).toHaveLength(5);
    expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0 });

    // The sign in's token turned down part way: refreshed once, and every stream read again in a new session.
    db = new FakeFirestore();
    control = new FakeFirestore();
    ids = [ID];
    let dropped = false;
    const holder: { s?: ReturnType<typeof server> } = {};
    const s = named({
      cap_table__list__equity_plans: (a) => {
        if (!dropped && holder.s) {
          dropped = true;
          holder.s.dropAccess();
        }
        return ANSWERS.cap_table__list__equity_plans!(a);
      },
    });
    await given(s);
    holder.s = s;
    const from = s.mcpRequests.length;
    const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
    expect(r.failed).toEqual([]);
    expect(r.reads).toHaveLength(7);
    expect(s.mcpRequests.slice(from).filter((x) => x.method === "initialize")).toHaveLength(2);
    expect((await load(A, ID)).health).toMatchObject({ state: "ok", failures: 0 });
  });

  it("stops at a company Carta no longer finds: the later streams aren't asked, and the connection needs attention", async () => {
    let gone = false;
    const s = named({ cap_table__list__share_classes: (a) => (gone ? cartaError("not_found", false, "company") : ANSWERS.cap_table__list__share_classes!(a)) });
    await given(s);
    gone = true;
    const before = s.mcpRequests.length;
    const r = await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" });
    expect(r.reads.map((x) => x.stream)).toEqual(["cap_totals"]);
    expect(new Set(r.failed.map((x) => x.code))).toEqual(new Set(["account_refused"]));
    expect(r.failed).toHaveLength(6);
    // cap_totals, then share_classes: nothing after it.
    expect(s.mcpRequests.slice(before).filter((x) => x.method === "tools/call")).toHaveLength(2);
    expect((await load(A, ID)).health).toMatchObject({ state: "broken", lastErrorCode: "account_refused" });
  });

  it("reads only the streams a feature asks for, and one stream alone without across", async () => {
    const s = named();
    await given(s);
    const pool = await readByUse(A, "equity.cap_table", { ...ask, measures: ["capPoolReserved", "capPoolAvailable", "capFullyDiluted"] }, { ...deps(s), job: "raise_deck" });
    expect(pool.reads.map((x) => x.stream)).toEqual(["option_pool", "cap_totals"]);
    const alone = await readByUse(A, "equity.cap_table", { ...ask, across: false, measures: ["capPoolReserved", "capPoolAvailable"] }, { ...deps(s), job: "raise_deck" });
    expect(alone.reads.map((x) => x.stream)).toEqual(["option_pool"]);
    // Without across, numbers no one stream gives together read nothing.
    const none = await readByUse(A, "equity.cap_table", { ...ask, across: false }, { ...deps(s), job: "raise_deck" });
    expect(none).toEqual({ reads: [], failed: [] });
  });
});

describe("a pause our own failures set", () => {
  it("keeps the cap table check waiting: query_refused five times pauses the connection, and the writes after it still wait", async () => {
    const { capTableIssues } = await import("@/lib/raise/capTableMatch");
    const CAP = manifest.produces.flatMap((p) => p.measures) as MeaningKey[];
    const ask = { measures: CAP, by: "day", period: "last_7_days", across: true } as const;
    // Every command refused with a reason the manifest doesn't list (query_refused), as our own bad arguments would be.
    let refusing = false;
    const s = fakeOAuthServer({ mcp: { tools: cartaTools(Object.fromEntries(ALLOWED.map((n) => [n, (a: Args) => (refusing ? cartaError("invalid_argument") : ANSWERS[n]!(a))]))), sessionId: "made-up-session" }, registration: "ok" });
    await connected(s);
    refusing = true;
    const codes: string[] = [];
    for (let i = 0; i < 7; i++) {
      const capTable = { offered: () => true, read: (ctx: TenantContext) => readByUse(ctx, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" }), log: vi.fn() };
      const issues = await capTableIssues(A, { places: [{ where: "answer", text: "Yes, our post money was $12M." }] }, capTable);
      codes.push(issues[0]?.code ?? "none");
    }
    expect(codes).toEqual(Array(7).fill("cap_unchecked"));
    // The connection did pause on its failures: the last two writes met that pause, and still waited.
    expect((await load(A, ID)).health).toMatchObject({ lastErrorCode: "query_refused", pausedUntil: expect.any(String) });
  });
});

describe("a cap table bigger than this copy reads", () => {
  it("keeps the cap table check waiting, with words that name the cause and who raises the cap", async () => {
    const { capTableIssues } = await import("@/lib/raise/capTableMatch");
    const CAP = manifest.produces.flatMap((p) => p.measures) as MeaningKey[];
    const ask = { measures: CAP, by: "day", period: "last_7_days", across: true } as const;
    // Every command answers more than the manifest's maxBytes: our own cap, not Carta's failure.
    let big = false;
    const s = fakeOAuthServer({ mcp: { tools: cartaTools(Object.fromEntries(ALLOWED.map((n) => [n, (a: Args) => (big ? { pad: "x".repeat(manifest.api.maxBytes + 1) } : ANSWERS[n]!(a))]))), sessionId: "made-up-session" }, registration: "ok" });
    await connected(s);
    big = true;
    const log = vi.fn();
    const capTable = { offered: () => true, read: (ctx: TenantContext) => readByUse(ctx, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" }), log };
    const issues = await capTableIssues(A, { places: [{ where: "answer", text: "Yes, our post money was $12M." }] }, capTable);
    expect(issues).toEqual([
      { where: null, code: "cap_unchecked", words: "We can't check the numbers against your cap table, as the Carta cap table is bigger than this copy of YouGrow reads. Ask whoever runs your copy to raise the limit, or take the number out." },
    ]);
    expect(log).toHaveBeenCalledWith("[raise] cap table check couldn't read, so the write waits", { host: "mcp.app.carta.com", code: "body_too_large" });
  });
});

describe("another brand", () => {
  it("is left alone: it can't read, list or pick on this brand's connection, and its own reads name only its own company", async () => {
    const s = server();
    await connected(s);
    expect(await read(s, "cap_totals", B, adminB, ID)).toMatchObject({ ok: false, status: 404 });
    expect(await listAccounts(B, adminB, ID, deps(s))).toMatchObject({ ok: false, status: 404 });
    expect(await pickAccount(B, adminB, ID, { account: "202" }, deps(s))).toMatchObject({ ok: false, status: 404 });
    expect((await load(A, ID)).account).toBe("101");
    // Brand B signs in for itself and picks the other company: each brand's calls name its own.
    expect(await signIn(B, adminB, s)).toMatchObject({ ok: true, connectionId: ID_B });
    expect(await pickAccount(B, adminB, ID_B, { account: "202" }, deps(s))).toMatchObject({ ok: true });
    const before = readCalls(s).length;
    await read(s, "cap_totals", B, adminB, ID_B);
    await read(s, "cap_totals");
    expect(readCalls(s).slice(before).map((c) => (c.arguments as Args).corporation_id)).toEqual(["202", "101"]);
  });
});

describe("a figure Carta gives in a shape we don't read", () => {
  const named = (over: Record<string, (a: Args) => unknown> = {}) => fakeOAuthServer({ mcp: { tools: cartaTools(over), sessionId: "made-up-session" }, registration: "ok" });
  const conv = (summary: unknown) => ({ cap_table__get__convertible_notes: () => ({ meta, summary }) });
  const financings = (results: unknown[]) => ({ cap_table__list__financings: () => ({ meta, results, has_next: false, next: null }) });
  /** One write checked as an admin, against a cap table check that reads this made-up Carta: its codes, and the code each log line gives. */
  const checked = async (over: Record<string, (a: Args) => unknown>, text: string) => {
    // A brand of its own each time, as each case is a separate connection.
    db = new FakeFirestore();
    control = new FakeFirestore();
    ids = [ID, ID_B];
    const s = named(over);
    await connected(s);
    expect(await setGrants(A, adminA, ID, { grants: PLANNING }, deps(s))).toMatchObject({ ok: true });
    const log = vi.fn();
    const read = (ctx: TenantContext) => readByUse(ctx, "equity.cap_table", { measures: [...CAP_MEANINGS_MATCHED], by: "day", period: "last_7_days", across: true }, { ...deps(s), job: "cap_table_check" });
    const issues = await capTableIssues(A, { places: [{ where: "answer", text }] }, { db, read, log, offered: () => true });
    return { codes: issues.map((i) => i.code), logged: log.mock.calls.map((c) => (c[1] as { code: string }).code) };
  };
  const SAFES = "We raised $500,000 in SAFEs.";
  const POST = "Our post money was $12,000,000.";

  it("matches an amount Carta gives with no currency it names, in any currency, for the cap check alone", async () => {
    for (const over of [
      conv({ total_dollar_amount: "500000.00", maturity: { total_outstanding_debt: "0" }, by_type: { SAFE: 2 } }),
      conv({ currency_code: "USD", total_dollar_amount: "500000.00", maturity: { total_outstanding_debt: "0" }, by_type: { SAFE: 2 } }),
      { cap_table__get__convertible_notes: () => ({ meta: { ...meta, currency: "USD" }, summary: { total_dollar_amount: "500000.00", maturity: { total_outstanding_debt: "0" }, by_type: { SAFE: 2 } } }) },
    ]) {
      expect(await checked(over, SAFES)).toEqual({ codes: ["cap_table"], logged: [] });
    }
    expect(await checked(financings([{ kind: "share_class", closing_date: "2025-03-03", cash_raised: [], post_money: { amount: "12000000.00", currency_code: "USD" } }]), POST)).toEqual({ codes: ["cap_table"], logged: [] });
  });

  it("flags and logs a stream where one figure the check matches isn't read, each judged on its own", async () => {
    const cases: Array<[Record<string, (a: Args) => unknown>, string]> = [
      // Carta's money shape where a total was: an object, not a number.
      [conv({ total_dollar_amount: { amount: "500000.00", currency: "USD" }, maturity: { total_outstanding_debt: { amount: "0", currency: "USD" } }, by_type: { SAFE: 2 } }), SAFES],
      // The money renamed while the SAFE count is where it says.
      [conv({ currency: "USD", total_invested: "500000.00", maturity: { outstanding_debt: "0" }, by_type: { SAFE: 2 } }), SAFES],
      // Text where the post money object was.
      [financings([{ kind: "share_class", closing_date: "2025-03-03", cash_raised: [], post_money: "12000000.00", currency: "USD" }]), POST],
      // A total with group marks, which a plain decimal never has.
      [{ cap_table__list__ownership: () => ({ meta, summary: { total_outstanding: "8,000,000", total_fully_diluted: "10,000,000.000000" }, results: [], next: null }) }, "We have 10,000,000 fully diluted shares."],
      // An authorized count as an object.
      [{ cap_table__list__share_classes: () => ({ meta, results: [{ id: 1, stock_type: "Common", authorized_quantity: { value: "12000000" }, board_approval_date: "2024-01-10" }], next: null }) }, "We have 12,000,000 authorized shares."],
      // The pool's reserved count renamed while its available count is where it says.
      [{ cap_table__list__equity_plans: () => ({ meta, results: [{ equity_plan_id: 11, reserved: "1000000", available_quantity: "420000", expiration_date: "2034-01-10", parent_plan_id: null }], next: null }) }, "Our option pool is 1,000,000 shares."],
    ];
    for (const [over, text] of cases) expect(await checked(over, text), text).toEqual({ codes: [], logged: ["unread_shape"] });
  });

  it("reads Carta's nothing to report as nothing, never as a shape it doesn't read", async () => {
    const FD = "We have 10,000,000 fully diluted shares.";
    const nothing: Array<Record<string, (a: Args) => unknown>> = [
      conv(null),
      conv({}),
      conv({ currency: "USD", total_dollar_amount: "0", maturity: { total_outstanding_debt: "0" }, by_type: {} }),
      conv({ currency: null, total_dollar_amount: null, maturity: null, by_type: {} }),
      // A company with SAFEs only: its note blocks have no post money.
      financings([{ kind: "note_block", closing_date: "2024-03-03", cash_raised: [{ amount: "500000.00", currency: "USD" }], post_money: null }]),
      { cap_table__list__equity_plans: () => ({ meta, results: [], next: null }) },
      { cap_table__list__valuations: () => ({ meta, results: [], has_next: false, next: null }) },
    ];
    for (const over of nothing) {
      expect(await checked(over, FD)).toEqual({ codes: ["cap_table"], logged: [] });
    }
    // No post money key on any row can't be told from one renamed: flagged, and the write still checked on the rest.
    expect(await checked(financings([{ kind: "note_block", closing_date: "2024-03-03", cash_raised: [{ amount: "500000.00", currency: "USD" }] }]), FD)).toEqual({ codes: ["cap_table"], logged: ["unread_shape"] });
  });
});

describe("a list longer than one read", () => {
  const named = (over: Record<string, (a: Args) => unknown> = {}) => fakeOAuthServer({ mcp: { tools: cartaTools(over), sessionId: "made-up-session" }, registration: "ok" });
  const ask = { measures: [...CAP_MEANINGS_MATCHED], by: "day", period: "last_7_days", across: true } as const;
  const classes = (id: number, authorized: string) => ({ id, stock_type: "Preferred", authorized_quantity: authorized, board_approval_date: "2025-03-03" });
  /** Share classes on three pages: 14,500,000 on the first, 3,000,000 on the second and 1,000,000 on the third, 18,500,000 in all. */
  const threePages = (a: Args) =>
    a.after === "page-3"
      ? { meta, results: [classes(4, "1000000")], next: null }
      : a.after === "page-2"
        ? { meta, results: [classes(3, "3000000")], next: "page-3" }
        : { meta, results: [classes(2, "2500000"), { ...classes(1, "12000000"), stock_type: "Common" }], next: "page-2" };
  /** A check of one write as an admin against this made-up Carta, as the app makes it: its codes, whether the notice shows, and each log line's code. */
  const checkOn = async (over: Record<string, (a: Args) => unknown>, text: string) => {
    db = new FakeFirestore();
    control = new FakeFirestore();
    ids = [ID, ID_B];
    const s = named(over);
    await connected(s);
    expect(await setGrants(A, adminA, ID, { grants: PLANNING }, deps(s))).toMatchObject({ ok: true });
    const log = vi.fn();
    const read = (ctx: TenantContext) => readByUse(ctx, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" });
    const r = await capTableCheck(A, { places: [{ where: "answer", text }] }, { db, read, log, offered: () => true });
    return { s, codes: r.issues.map((i) => i.code), notice: r.notice !== null, logged: log.mock.calls.map((c) => (c[1] as { code: string }).code) };
  };

  it("reads each list whole for the cap check, up to 10 pages, while every other job stops at the stream's own pages", async () => {
    const s = named({ cap_table__list__share_classes: threePages });
    await connected(s);
    expect(await setGrants(A, adminA, ID, { grants: PLANNING }, deps(s))).toMatchObject({ ok: true });
    const checked = (await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "cap_table_check" })).reads.find((x) => x.stream === "share_classes")!;
    expect([checked.rows.length, checked.more]).toEqual([4, false]);
    const deck = (await readByUse(A, "equity.cap_table", ask, { ...deps(s), job: "raise_deck" })).reads.find((x) => x.stream === "share_classes")!;
    expect([deck.rows.length, deck.more]).toEqual([3, true]);
    // The whole list is checked: the real total is refused, and the total of two pages is no figure of the company's.
    expect(await checkOn({ cap_table__list__share_classes: threePages }, "Authorized shares: 18,500,000.")).toMatchObject({ codes: ["cap_table"], notice: false, logged: [] });
    expect(await checkOn({ cap_table__list__share_classes: threePages }, "Authorized shares: 17,500,000.")).toMatchObject({ codes: [], notice: false, logged: [] });
  });

  it("reads the 101st financing on Carta's second page, so the latest round's post money is checked", async () => {
    const notes = Array.from({ length: 100 }, (_, i) => ({ kind: "note_block", id: 1000 + i, closing_date: "2023-01-01", cash_raised: [{ amount: "10000.00", currency: "USD" }], post_money: null }));
    const fin = (a: Args) =>
      a.after === "page-2"
        ? { meta, results: [{ kind: "share_class", id: 2, closing_date: "2026-03-03", cash_raised: [{ amount: "4000000.00", currency: "USD" }], post_money: { amount: "19850000.00", currency: "USD" } }], has_next: false, next: null }
        : { meta, results: notes, has_next: true, next: "page-2" };
    expect(await checkOn({ cap_table__list__financings: fin }, "Our post money was $19.85M.")).toMatchObject({ codes: ["cap_table"], notice: false, logged: [] });
  });

  it("lets the write through with the notice and one cut_short line when a list goes on past 10 pages, and stops asking at the tenth", async () => {
    const endless = (a: Args) => {
      const n = typeof a.after === "string" ? Number(a.after.slice(5)) : 1;
      return { meta, results: [classes(n, "1000000")], next: `page-${n + 1}` };
    };
    const r = await checkOn({ cap_table__list__share_classes: endless }, "Authorized shares: 18,500,000.");
    expect(r).toMatchObject({ codes: [], notice: true, logged: ["cut_short"] });
    expect(readCalls(r.s).filter((c) => c.name === "cap_table__list__share_classes")).toHaveLength(10);
  });

  it("lets the write through with the notice and one cut_short line when Carta answers the first page again for the next", async () => {
    const pageOneAgain = () => ({ meta, results: [classes(2, "2500000"), { ...classes(1, "12000000"), stock_type: "Common" }], next: "page-2" });
    expect(await checkOn({ cap_table__list__share_classes: pageOneAgain }, "Authorized shares: 17,500,000.")).toMatchObject({ codes: [], notice: true, logged: ["cut_short"] });
    // What was read is still checked: the first page's own total is refused.
    expect(await checkOn({ cap_table__list__share_classes: pageOneAgain }, "Authorized shares: 14,500,000.")).toMatchObject({ codes: ["cap_table"] });
  });

  it("gives the notice when every plan names a parent, so our filter leaves none: never read as no pool", async () => {
    const plans = () => ({
      meta,
      results: [
        { equity_plan_id: 11, reserved_quantity: "1000000", available_quantity: "420000", expiration_date: "2034-01-10", parent_plan_id: 0 },
        { equity_plan_id: 12, reserved_quantity: "200000", available_quantity: null, expiration_date: null, parent_plan_id: 11 },
      ],
      next: null,
    });
    expect(await checkOn({ cap_table__list__equity_plans: plans }, "Our option pool is 1,000,000 shares, 420,000 still free.")).toMatchObject({ codes: [], notice: true, logged: ["unread_shape"] });
  });
});
