import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { DATA_CONNECTION_ACTIVITY, DATA_CONNECTIONS } from "@/lib/tenant/dataConnections";
import { humanActor, type ConnectorActor } from "@/lib/connectors/grants";
import { connect, setGrants } from "@/lib/connectors/service";
import { fakeMcpServer, toolCalls, type FakeToolAnswer } from "@/lib/connectors/testing/mcpServer";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { applicationCreate, applicationSave } from "@/lib/raise/applications/api";
import { applicationSource } from "@/lib/raise/applications/search";
import { readApplication } from "@/lib/raise/applications/store";
import { capHoldOf, capOfferOf, capSaveNotice } from "./applications";
import { CAP_TABLE_LIMIT, readCapTable, vizzyActor } from "./read";
import { CAP_TABLE_COPY, capTableItemLines } from "./words";

/**
 * The cap table read end to end: the real read by use, the connectors' own service and limiters and
 * ours, against a made-up MCP server. The connector is the cap table tool's own lists under a made-up
 * name (Ledgerly) that connects with a pasted key, so no sign in is needed. Every company, round and
 * number is invented.
 */

vi.mock("@/lib/connectors/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/connectors/registry")>();
  const { parseManifest } = await import("@/lib/connectors/manifest");
  const { cartaManifest } = await import("@/lib/connectors/manifests/carta");
  const { testMcpManifest } = await import("@/lib/connectors/testing/mcpServer");
  const ledgerly = parseManifest({
    ...cartaManifest,
    id: "ledgerly",
    name: "Ledgerly",
    icon: undefined,
    home: undefined,
    beta: undefined,
    switch: "CONNECTOR_LEDGERLY_ENABLED",
    connect: [{ ...testMcpManifest.connect[0], verify: { tool: "who_am_i", account: "site", label: "name" } }],
    api: { ...cartaManifest.api, hosts: testMcpManifest.api.hosts },
    verify: testMcpManifest.verify,
    shares: testMcpManifest.shares,
    hooks: { live: "mcp.live" },
  });
  return {
    ...actual,
    // The list too: the cap table's connections are looked up by the connectors that give it.
    listConnectors: () => [...actual.listConnectors(), ledgerly],
    getConnector: (id: string) => (id === "ledgerly" ? ledgerly : actual.getConnector(id)),
    knownConnector: (id: string) => (id === "ledgerly" ? ledgerly : actual.knownConnector(id)),
  };
});

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const MEMBER: TenantContext = { ...A, userId: "usr_member", role: "member" };
const admin: ConnectorActor = humanActor(A);
const KEY = "ledgerly_madeup_key_000000";
const ID = "dcn_llllllllllllllllllll";
const NOW = new Date("2026-12-15T10:00:00.000Z");
type Args = Record<string, unknown>;

const meta = { as_of: "2026-12-15" };
/** The lists' answers, by command, for the made-up company 101. */
const ANSWERS: Record<string, (a: Args) => unknown> = {
  cap_table__list__ownership: () => ({ meta, summary: { total_fully_diluted: "10000000.000000" }, results: [] }),
  cap_table__list__share_classes: () => ({
    meta,
    results: [
      { name: "Common", stock_type: "Common", authorized_quantity: "12000000", board_approval_date: "2024-01-10" },
      { name: "Series Seed Preferred", stock_type: "Preferred", authorized_quantity: "2500000", board_approval_date: "2025-03-03" },
    ],
    next: null,
  }),
  cap_table__list__equity_plans: () => ({
    meta,
    results: [
      { name: "2024 Stock Plan", reserved_quantity: "1000000", available_quantity: "420000", expiration_date: "2034-01-10", parent_plan_id: null },
      { name: "2016 Stock Plan", reserved_quantity: "50000", available_quantity: null, expiration_date: "2026-01-10" },
    ],
    next: null,
  }),
  cap_table__list__financings: () => ({
    meta,
    results: [
      drift === "shape" ? { kind: "note_block", name: "Bridge SAFE", closing_date: "2026-03-03" } : { kind: "note_block", name: "Bridge SAFE", closing_date: "2026-03-03", cash_raised: [{ amount: "600000.00", currency: "USD" }], post_money: null },
      ...(noCurrencyRound ? [{ kind: "share_class", name: "Series A Preferred", closing_date: "2025-09-09", cash_raised: [{ amount: "4000000.00", currency: null }], post_money: { amount: "30000000.00" } }] : []),
      drift === "shape"
        ? { kind: "share_class", name: "Series Seed Preferred", closing_date: "2025-03-03" }
        : {
            kind: "share_class",
            name: "Series Seed Preferred",
            closing_date: "2025-03-03",
            cash_raised: [{ amount: drift === "cash_object" ? { value: "2000000.00" } : "2000000.00", currency: "USD" }],
            post_money: drift === "post_money_text" ? "12000000.00" : { amount: "12000000.00", currency: "USD" },
          },
    ],
    next: null,
  }),
  cap_table__list__valuations: () => ({
    meta,
    results: [{ effective_date: "2026-06-01", price: { amount: "1.20", currency: "USD" }, source: "409A", price_type: "FMV", status: "ACTIVE" }],
    next: null,
  }),
  cap_table__get__convertible_notes: () => ({ meta, summary: notes ?? { currency: "USD", total_dollar_amount: "600000.00", maturity: { total_outstanding_debt: "0" }, by_type: { SAFE: 2 } } }),
};
/** Every figure the made-up company has, as the tool writes it: none may be stored by a read. */
const FIGURES = ["10000000", "12000000", "2500000", "1000000", "420000", "600000", "2000000", "12000000"];

/** The tool throttles its rounds list, cutting the session there (test switch). */
let throttleRounds = false;
/** The rounds list has a Series A whose cash and post money come with no currency (test switch). */
let noCurrencyRound = false;
/**
 * How the seed round's row drifts from the shape the connector reads (test switch): its post money
 * as text, its cash as an object (each a measure the connector flags unread, D1's unreadMeasures),
 * or neither key at all (the whole list unread, unreadShape; the note block has no numbers either).
 */
let drift: "none" | "post_money_text" | "cash_object" | "shape" = "none";
/** The convertibles summary in place of two SAFEs (test switch): notes, ASAs, none, or no maturity block. */
let notes: Record<string, unknown> | null = null;
const tools: Record<string, (args: Args) => FakeToolAnswer> = {
  who_am_i: () => ({ site: "101", name: "Northwind Ltd" }),
  read_tool: (a) =>
    throttleRounds && a.name === "cap_table__list__financings"
      ? { isError: true, text: JSON.stringify({ error: { code: "throttled" } }) }
      : (ANSWERS[String(a.name)]?.(a) ?? { isError: true, text: JSON.stringify({ error: { code: "not_found" } }) }),
};

let db: FakeFirestore;
let server: ReturnType<typeof fakeMcpServer>;
const realLimit = (subject: string, config: RateLimitConfig) => isRateLimited(subject, config, { db });
const setup = () => ({ db, transport: server.transport, limit: async () => false, log: () => {}, newId: () => ID, now: NOW });
const deps = () => ({ db, now: () => NOW, connectors: { transport: server.transport, limit: realLimit, log: () => {} } });
const readRows = () => db.dump(DATA_CONNECTION_ACTIVITY).filter((r) => r.kind === "read");
/** Every collection the fake holds, by name, to see what a read wrote. */
function snapshot(): Record<string, unknown> {
  const cols = (db as unknown as { cols: Map<string, Map<string, unknown>> }).cols;
  return Object.fromEntries([...cols.entries()].map(([name, docs]) => [name, [...docs.entries()]]));
}

/** Saves one answer to a new application, reading the cap table through the given connector settings. */
async function saveAnswer(answer: string, connectors: Record<string, unknown>) {
  const d = { db, now: () => NOW, granted: async () => true, limited: async () => false, figures: async () => [], capTableDeps: { connectors } };
  vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "true");
  const c = await applicationCreate(A, { name: "Spring accelerator", paste: "1. How much have you raised to date?" }, d);
  const id = (c.body as { id: string }).id;
  const app = (await readApplication(A, id, { db }))!;
  const r = await applicationSave(A, id, { baseVersion: app.version, questions: [{ id: app.questions[0]!.id, q: app.questions[0]!.q, answer }] }, d as never);
  expect(r.status).toBe(200);
  return { after: (await readApplication(A, id, { db }))!, body: r.body as { application: { questions: Array<{ warnings: Array<{ code: string; text: string }> }> } } };
}

beforeEach(async () => {
  db = new FakeFirestore();
  __resetRateLimitState();
  throttleRounds = false;
  noCurrencyRound = false;
  drift = "none";
  notes = null;
  server = fakeMcpServer({ tools, sessionId: "made-up-session" });
  for (const k of ["RAISE_KIT_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_LEDGERLY_ENABLED", "RAISE_CAP_TABLE_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "cap-table-test-vault-root-0123456789abcdef");
  expect(await connect(A, admin, "ledgerly", { fields: { apiKey: KEY } }, setup())).toMatchObject({ ok: true });
  expect(await setGrants(A, admin, ID, { grants: PLANNING }, setup())).toMatchObject({ ok: true });
  server.requests.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("the cap table read against the tool", () => {
  it("reads every list in one session with the tool, about 12 requests", async () => {
    const t = await readCapTable(A, admin, deps());
    if (t.state !== "read") throw new Error(JSON.stringify(t));
    expect(t.figures).toEqual({
      fullyDiluted: 10_000_000,
      shareClasses: 2,
      pool: { reserved: 1_000_000, available: 420_000 },
      latestRound: { kind: "convertible", closed: "2026-03-03", cashRaised: 600_000, currency: "USD" },
      valuation: { closed: "2025-03-03", postMoney: 12_000_000, currency: "USD" },
      rounds: 2,
      raisedToDate: { total: 2_600_000, currency: "USD", rounds: 2 },
      convertibles: { invested: 600_000, currency: "USD", safes: 2, notesOutstanding: 0 },
    });
    expect(t.whole).toBe(true);
    // Every figure an application answer may hold, money raised and the price per share among them.
    expect(new Set(t.values.map((v) => v.meaning))).toEqual(new Set(["capFullyDiluted", "capAuthorizedShares", "capPoolReserved", "capPoolAvailable", "capFmvPerShare", "capPostMoney", "capConvertiblesInvested", "capNotesOutstanding", "capCashRaised"]));
    expect(t.values).toContainEqual({ meaning: "capCashRaised", connector: "Ledgerly", connectionId: expect.any(String), money: true, currency: "USD", value: 600_000 });
    expect(server.requests.filter((r) => r.method === "initialize")).toHaveLength(1);
    expect(toolCalls(server.requests).map((c) => c.args.name)).toEqual([
      "cap_table__list__ownership",
      "cap_table__list__share_classes",
      "cap_table__list__equity_plans",
      "cap_table__list__financings",
      "cap_table__list__financings",
      "cap_table__get__convertible_notes",
      "cap_table__list__valuations",
    ]);
    expect(server.requests.length).toBeLessThanOrEqual(12);
    // The rest of our minute still fits: our limit's reads stay inside the tool's 120 a minute.
    expect(CAP_TABLE_LIMIT.burstLimit * server.requests.length).toBeLessThan(120);
  });

  it("keeps no figure: a read writes only the limiters' counts and the connection's health and log", async () => {
    const before = snapshot();
    const t = await readCapTable(A, admin, deps());
    expect(t.state).toBe("read");
    const after = snapshot();
    const changed = Object.keys(after).filter((name) => JSON.stringify(after[name]) !== JSON.stringify(before[name]));
    // The limiters count in memory first, so their shared counts may or may not be written yet.
    expect(changed).toContain(DATA_CONNECTION_ACTIVITY);
    for (const name of changed) expect([DATA_CONNECTION_ACTIVITY, DATA_CONNECTIONS, "rate_limits"], name).toContain(name);
    const written = JSON.stringify(Object.fromEntries(changed.map((name) => [name, after[name]])));
    for (const f of FIGURES) expect(written, f).not.toContain(f);
    expect(written).not.toMatch(/share_class|note_block|Northwind/);
  });

  describe("a save that couldn't read every list holds an answer with a figure that could be the cap table's", () => {
    // Only the rounds list gives this figure: held as one that could be when that list couldn't be read, and by the match when it is.
    const MONEY = "We raised $2,000,000 in our seed round in March 2025.";
    const saveWith = (connectors: Record<string, unknown>) => saveAnswer(MONEY, connectors);

    it("when the tool throttles the rounds list part way", async () => {
      throttleRounds = true;
      const t = await readCapTable(A, admin, { db, now: () => NOW, connectors: { transport: server.transport, limit: async () => false, log: () => {} } });
      expect(t.state === "read" && t.whole).toBe(false);
      // Held as a figure that could be one, since no figure read matches it.
      expect(capHoldOf(capOfferOf(t)).matches(MONEY)).toBe(false);
      __resetRateLimitState();
      const { after, body } = await saveWith({ transport: server.transport, limit: async () => false, log: () => {} });
      expect(after.questions[0]).toMatchObject({ capHeld: true });
      expect(applicationSource(after).parts![0]!.text).toBe("How much have you raised to date?");
      const flag = body.application.questions[0]!.warnings.find((w) => w.code === "figures");
      expect(flag?.text).toContain("couldn't be checked against Ledgerly.");
    });

    it("when YouGrow's own limit for the connection tips over part way", async () => {
      let left = 5;
      const limit = async (_s: string, c: RateLimitConfig) => (c.prefix.startsWith("connector-conn:") ? left-- <= 0 : false);
      const { after } = await saveWith({ transport: server.transport, limit, log: () => {} });
      expect(after.questions[0]).toMatchObject({ capHeld: true });
      expect(applicationSource(after).parts![0]!.text).not.toContain("2,000,000");
    });

    it("and holds it by the real match when the whole cap table is read", async () => {
      const t = await readCapTable(A, admin, { db, now: () => NOW, connectors: { transport: server.transport, limit: async () => false, log: () => {} } });
      expect(t.state === "read" && t.whole).toBe(true);
      expect(capHoldOf(capOfferOf(t)).matches(MONEY)).toBe(true);
      __resetRateLimitState();
      const { after } = await saveWith({ transport: server.transport, limit: (s: string, c: RateLimitConfig) => isRateLimited(s, c, { db }), log: () => {} });
      expect(after.questions[0]!.capHeld).toBe(true);
    });
  });

  describe("a round whose cash the tool gives with no currency", () => {
    // The made-up Series A's cash and post money come with no currency: the connectors leave that money out and mark the read (unpriced).
    it("is read as not whole, with no sum of rounds offered, and says why", async () => {
      noCurrencyRound = true;
      const t = await readCapTable(A, admin, deps());
      if (t.state !== "read") throw new Error(JSON.stringify(t));
      expect(t.unpriced).toBe(true);
      expect(t.whole).toBe(false);
      expect(t.figures.raisedToDate).toBeNull();
      expect(t.values.map((v) => v.value)).not.toContain(4_000_000);
      expect(t.values.map((v) => v.value)).not.toContain(30_000_000);
      const offer = capOfferOf(t);
      if (offer?.state !== "read") throw new Error(JSON.stringify(offer));
      expect(offer.figures.join("\n")).not.toContain("Raised to date");
      expect(offer.line).toBe(CAP_TABLE_COPY.unpriced("Ledgerly"));
    });

    it("holds an answer that quotes that round's cash, which the read couldn't check", async () => {
      noCurrencyRound = true;
      const { after, body } = await saveAnswer("Our Series A in September 2025 raised $4,000,000.", { transport: server.transport, limit: async () => false, log: () => {} });
      expect(after.questions[0]).toMatchObject({ capHeld: true });
      expect(applicationSource(after).parts![0]!.text).toBe("How much have you raised to date?");
      const flag = body.application.questions[0]!.warnings.find((w) => w.code === "figures");
      expect(flag?.text).toContain("couldn't be checked against Ledgerly.");
    });
  });

  // Round 7 correctness C1 and security I1: a list the tool answers in a shape the connector can't
  // read, in part or in whole, through the real hook. Never whole: the answer is held, the save says
  // so, the list says why, a flag says it couldn't be checked, and the Room says what it left out.
  describe("a list whose numbers come in a shape the connector doesn't read", () => {
    for (const [d, answer, item] of [
      ["post_money_text", "Our post money after the seed round was $12,000,000.", "earlier_rounds"],
      ["cash_object", "We raised $2,000,000 in our seed round.", "earlier_rounds"],
      ["shape", "We raised $2,000,000 in our seed round.", "earlier_rounds"],
    ] as const) {
      it(`${d}: is read as not whole, holds the answer, and says so on the page, the flag and the Room`, async () => {
        drift = d;
        const t = await readCapTable(A, admin, deps());
        if (t.state !== "read") throw new Error(JSON.stringify(t));
        expect(t.whole).toBe(false);
        expect(t.missing?.values ?? t.missing?.rounds).toBe("shape");
        const offer = capOfferOf(t);
        if (offer?.state !== "read") throw new Error(JSON.stringify(offer));
        expect(offer.line).toBe(CAP_TABLE_COPY.shape("Ledgerly"));
        expect(capTableItemLines(t)[item]).toContain(CAP_TABLE_COPY.shapeRoom("Ledgerly"));
        __resetRateLimitState();
        const { after, body } = await saveAnswer(answer, { transport: server.transport, limit: async () => false, log: () => {} });
        expect(after.questions[0]).toMatchObject({ capHeld: true });
        expect(applicationSource(after).parts![0]!.text).toBe("How much have you raised to date?");
        expect((body as { capNotice?: string }).capNotice).toBe(capSaveNotice(offer));
        expect(body.application.questions[0]!.warnings.find((w) => w.code === "figures")?.text).toContain("couldn't be checked against Ledgerly.");
      });
    }
  });

  // Round 8 I1: the tool lists only the kinds of convertible a company has, so a company with notes or
  // ASAs and no SAFEs gives no SAFE count. That is no SAFEs, not a shape YouGrow can't read: the read is
  // whole. A summary with no maturity block leaves notes outstanding unread, which the hold compares,
  // so that read stays in part and says so (D1 flags it too).
  describe("a company whose convertibles aren't SAFEs", () => {
    for (const [label, summary, whole] of [
      ["SAFEs only", { currency: "USD", total_dollar_amount: "600000.00", maturity: { total_outstanding_debt: "0" }, by_type: { SAFE: 2 } }, true],
      ["notes only", { currency: "USD", total_dollar_amount: "600000.00", maturity: { total_outstanding_debt: "250000" }, by_type: { CONVERTIBLE_NOTE: 2 } }, true],
      ["ASAs only", { currency: "GBP", total_dollar_amount: "250000.00", maturity: { total_outstanding_debt: "0" }, by_type: { ASA: 3 } }, true],
      ["no maturity block", { currency: "USD", total_dollar_amount: "600000.00", by_type: { SAFE: 2 } }, false],
    ] as const) {
      it(`${label}: ${whole ? "is read whole, with no notice" : "is read in part, and a save says so"}`, async () => {
        notes = summary;
        const t = await readCapTable(A, admin, deps());
        if (t.state !== "read") throw new Error(JSON.stringify(t));
        expect(t.whole).toBe(whole);
        const offer = capOfferOf(t);
        if (offer?.state !== "read") throw new Error(JSON.stringify(offer));
        if (whole) {
          expect(t.missing).toBeUndefined();
          expect(capSaveNotice(offer)).toBeNull();
          expect(capHoldOf(offer).decide("We have 45 employees.")).toBe(false);
          return;
        }
        expect(t.missing?.convertibles).toBe("shape");
        expect(offer.line).toBe(CAP_TABLE_COPY.shape("Ledgerly"));
        expect(capSaveNotice(offer)).toBeTruthy();
        expect(capHoldOf(offer).decide("We have 45 employees.")).toBe(true);
      });
    }
  });

  // Round 9 R9-1: a SAFE count in a form the connector can't read is no number, as one left out is.
  // The read stays whole and says nothing (a company with notes has none), so the hold weighs the
  // count itself: a number of two or more digits before a SAFE word is held until it can be read.
  describe("a SAFE count the connector can't read", () => {
    const base = { currency: "USD", total_dollar_amount: "600000.00", maturity: { total_outstanding_debt: "0" } };
    for (const [label, safes, unread] of [
      ["a number (control)", 14, false],
      ["an object", { count: 14, amount: "600000.00" }, true],
      ["text with words", "14 SAFEs", true],
    ] as const) {
      it(`${label}: ${unread ? "holds a number before a SAFE word, read whole" : "holds only the count it read"}`, async () => {
        notes = { ...base, by_type: { SAFE: safes } };
        const t = await readCapTable(A, admin, deps());
        if (t.state !== "read") throw new Error(JSON.stringify(t));
        expect(t.whole).toBe(true);
        expect(t.safesUnread === true).toBe(unread);
        const offer = capOfferOf(t);
        if (offer?.state !== "read") throw new Error(JSON.stringify(offer));
        expect(capSaveNotice(offer)).toBeNull();
        const hold = capHoldOf(offer);
        expect(hold.decide("We closed 14 SAFEs from angels.")).toBe(true);
        expect(hold.decide("We closed 23 SAFEs from angels.")).toBe(unread);
        expect(hold.decide("We closed 12 BSA AIR with angels.")).toBe(unread);
        // A single digit, or a number not before a SAFE word, isn't held by this rule.
        expect(hold.decide("We closed 3 SAFEs.")).toBe(false);
        expect(hold.decide("We have 45 employees.")).toBe(false);
      });
    }
    it("notes only: still whole, and a SAFE count in an answer is held as the tool gave none", async () => {
      notes = { ...base, by_type: { CONVERTIBLE_NOTE: 2 } };
      const t = await readCapTable(A, admin, deps());
      if (t.state !== "read") throw new Error(JSON.stringify(t));
      expect(t.whole).toBe(true);
      const offer = capOfferOf(t);
      if (offer?.state !== "read") throw new Error(JSON.stringify(offer));
      expect(capSaveNotice(offer)).toBeNull();
      expect(capHoldOf(offer).decide("We have 45 employees.")).toBe(false);
      expect(capHoldOf(offer).decide("We closed 23 SAFEs.")).toBe(true);
    });
  });

  it("logs each read on the connection as whoever asked, a person or Vizzy, with no figure", async () => {
    expect((await readCapTable(A, admin, deps())).state).toBe("read");
    expect((await readCapTable(MEMBER, humanActor(MEMBER), deps())).state).toBe("read");
    expect((await readCapTable(A, vizzyActor(A), deps())).state).toBe("read");
    const rows = readRows();
    expect(rows.map((r) => r.by)).toEqual(["usr_admin", "usr_member", "agent:vizzy"]);
    for (const r of rows) for (const f of FIGURES) expect(JSON.stringify(r)).not.toContain(f);
    // Logged only, off the connection's recent list, as Vizzy's own reads are.
    const recent = (db.raw(DATA_CONNECTIONS, ID)?.recent ?? []) as Array<{ kind: string }>;
    expect(recent.length).toBeGreaterThan(0);
    expect(recent.some((r) => r.kind === "read")).toBe(false);
  });
});
