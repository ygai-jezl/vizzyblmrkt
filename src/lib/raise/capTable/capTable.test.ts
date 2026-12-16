import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createDataConnection, type TenantContext } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { freshCollect } from "@/lib/types/dataConnection";
import type { UseAsk, UseRead, UseResult } from "@/lib/connectors/byUse";
import { healthyAt } from "@/lib/connectors/health";
import { parseManifest, type ConnectorManifest } from "@/lib/connectors/manifest";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { testMcpManifest } from "@/lib/connectors/testing/mcpServer";
import { dashesIn } from "@/lib/content/writingRules";
import { ACME, FERNHILL, NOW } from "@/lib/raise/docs/testing/fixtures";
import { asksAboutMoney } from "./asks";
import { CAP_TABLE_LIMIT, CAP_TABLE_PARTS, CAP_TABLE_USE, capTableFigures, capTableWhy, readCapTable, type CapTable } from "./read";
import { starterItem } from "@/lib/raise/room/types";
import { CAP_TABLE_ITEMS, CAP_TABLE_WORDS, capDay, capMoney, capTableFigureLines, capTableLines } from "./words";

// The cap table in the Raise kit: read live by meaning through the equity.cap_table use, never kept.
// The tool is never called: a fake read by use answers as the connector does. Every company, round
// and number is made up, and so is the tool's name (Ledgerly).

const CONN = "dcn_cccccccccccccccccccc";
const readOf = (stream: string, rows: UseRead["rows"], over: Partial<UseRead> = {}): UseRead => ({
  connectionId: CONN,
  connectorId: "ledgerly",
  connector: "Ledgerly",
  stream,
  from: "live",
  period: null,
  rows,
  more: false,
  notes: [],
  meanings: {},
  ...over,
});
const one = (r: UseRead): UseResult => ({ reads: [r], failed: [] });

/** Each part's answer, by the first meaning it asks for. */
const ANSWERS: Record<string, UseResult> = {
  capFullyDiluted: one(readOf("totals", [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }])),
  capAuthorizedShares: one(
    readOf("classes", [
      { keys: { day: "2021-03-01", shareClass: "Common" }, m: { capAuthorizedShares: 12_000_000 } },
      { keys: { day: "2023-05-01", shareClass: "Seed Preferred" }, m: { capAuthorizedShares: 2_000_000 } },
      { keys: { day: null, shareClass: "Series A Preferred" }, m: { capAuthorizedShares: 3_000_000 } },
      { keys: { day: null, shareClass: "Founders" }, m: { capAuthorizedShares: 5_000_000 } },
    ]),
  ),
  capPoolReserved: one(
    readOf("pool", [
      { keys: { day: "2031-01-01", plan: "2021 Plan" }, m: { capPoolReserved: 800_000, capPoolAvailable: 300_000 } },
      { keys: { day: null, plan: "2024 Plan" }, m: { capPoolReserved: 200_000, capPoolAvailable: 120_000 } },
    ]),
  ),
  capCashRaised: one(
    readOf("rounds", [
      { keys: { day: "2023-05-01", round: "Seed", kind: "priced", currency: "USD" }, m: { capCashRaised: 1_500_000 } },
      { keys: { day: "2026-03-03", round: "Pre series A SAFE", kind: "note_block", currency: "USD" }, m: { capCashRaised: 500_000 } },
      { keys: { day: null, round: "Common", kind: "priced", currency: null }, m: { capCashRaised: null } },
    ]),
  ),
  capPostMoney: one(readOf("values", [{ keys: { day: "2023-05-01", round: "Seed", kind: "priced", currency: "USD" }, m: { capPostMoney: 8_000_000 } }])),
  capConvertiblesInvested: one(readOf("convertibles", [{ keys: { day: "2026-11-25", currency: "USD" }, m: { capConvertiblesInvested: 750_000, capSafeCount: 2, capNotesOutstanding: 100_000 } }])),
};

let db: FakeFirestore;
let asks: Array<{ ctx: TenantContext; use: string; ask: UseAsk }>;
let answers: Record<string, UseResult>;
const read = vi.fn(async (ctx: TenantContext, use: string, ask: UseAsk, _deps?: unknown) => {
  asks.push({ ctx, use, ask });
  return answers[ask.measures[0]!] ?? { reads: [], failed: [] };
});
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, read: read as never, limited: async () => false, ...extra });

beforeEach(() => {
  db = new FakeFirestore();
  __resetRateLimitState();
  asks = [];
  answers = { ...ANSWERS };
  read.mockClear();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_CARTA_ENABLED", "true");
  vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("reading the cap table", () => {
  it("reads nothing with its switch off, or without the cap table connector", async () => {
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    expect(await readCapTable(ACME, deps())).toEqual({ state: "off" });
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "true");
    vi.stubEnv("CONNECTOR_CARTA_ENABLED", "false");
    expect(await readCapTable(ACME, deps())).toEqual({ state: "off" });
    expect(read).not.toHaveBeenCalled();
  });

  it("asks for every part by meaning, by day, through the cap table use, as one of the brand's jobs", async () => {
    const t = await readCapTable(ACME, deps());
    expect(t.state).toBe("read");
    expect(asks.map((a) => a.ask.measures)).toEqual(Object.values(CAP_TABLE_PARTS));
    for (const a of asks) {
      expect(a.use).toBe(CAP_TABLE_USE);
      expect(a.ctx).toBe(ACME);
      expect(a.ask.by).toBe("day");
      expect(a.ask.shape).toBeUndefined();
      expect(a.ask.personal).toBeUndefined();
    }
    expect(read.mock.calls[0]![3]).toMatchObject({ job: "raise_cap_table" });
  });

  it("gives the totals, the pool across plans, the latest round with its post money, and the SAFEs and notes", async () => {
    const t = await readCapTable(ACME, deps());
    if (t.state !== "read") throw new Error(t.state);
    expect(t).toMatchObject({ connector: "Ledgerly", connectionId: CONN, asOf: "2026-11-25", refused: {} });
    expect(t.figures).toEqual({
      fullyDiluted: 10_000_000,
      shareClasses: 4,
      pool: { reserved: 1_000_000, available: 420_000 },
      latestRound: { name: "Pre series A SAFE", closed: "2026-03-03", cashRaised: 500_000, currency: "USD", postMoney: null, postMoneyCurrency: null },
      rounds: 3,
      convertibles: { invested: 750_000, currency: "USD", safes: 2, notesOutstanding: 100_000 },
    });
  });

  it("matches a priced round to its post money by day and name", () => {
    const seed = ANSWERS.capCashRaised!.reads[0]!.rows.slice(0, 1);
    const f = capTableFigures({ rounds: readOf("rounds", seed), values: ANSWERS.capPostMoney!.reads[0] });
    expect(f.latestRound).toEqual({ name: "Seed", closed: "2023-05-01", cashRaised: 1_500_000, currency: "USD", postMoney: 8_000_000, postMoneyCurrency: "USD" });
  });

  it("says there is no cap table when no connection gives one", async () => {
    answers = {};
    expect(await readCapTable(ACME, deps())).toEqual({ state: "none" });
  });

  it("says busy and reads nothing over our own limit, counting each read once for the brand", async () => {
    expect(await readCapTable(ACME, deps({ limited: async () => true }))).toEqual({ state: "busy" });
    expect(read).not.toHaveBeenCalled();
    const limitedDeps = { db, now: () => NOW, read: read as never };
    for (let i = 0; i < CAP_TABLE_LIMIT.burstLimit; i++) expect((await readCapTable(ACME, limitedDeps)).state).toBe("read");
    expect((await readCapTable(ACME, limitedDeps)).state).toBe("busy");
    // Another brand has its own count.
    expect((await readCapTable(FERNHILL, limitedDeps)).state).toBe("read");
  });

  it("names the tool whose role refused one part, and still shows the rest", async () => {
    answers.capPoolReserved = { reads: [], failed: [{ connectionId: CONN, code: "role_refused" }] };
    const t = await readCapTable(ACME, deps());
    if (t.state !== "read") throw new Error(t.state);
    expect(t.refused).toEqual({ pool: "role_refused" });
    const lines = capTableLines(t);
    expect(lines.option_pool).toBe("Your Ledgerly role can't see this. A Ledgerly admin can give you more access.");
    expect(lines.cap_table).toContain("10,000,000 fully diluted");
  });

  it("stops at a sign in that ended, in the tool's words, and names the tool when nothing was read", async () => {
    answers.capAuthorizedShares = { reads: [], failed: [{ connectionId: CONN, code: "signin_again" }] };
    expect(await readCapTable(ACME, deps())).toEqual({ state: "unread", connector: "Ledgerly", why: "signin_again" });
    const ledgerly: ConnectorManifest = { ...parseManifest(testMcpManifest), id: "ledgerly", name: "Ledgerly", uses: ["vizzy.read", "equity.cap_table"] };
    await seedConnection(ACME, CONN, "ledgerly");
    answers = Object.fromEntries(Object.keys(ANSWERS).map((k) => [k, { reads: [], failed: [{ connectionId: CONN, code: "role_refused" }] }]));
    const t = await readCapTable(ACME, deps({ manifestOf: (id: string) => (id === "ledgerly" ? ledgerly : null) }));
    expect(t).toEqual({ state: "unread", connector: "Ledgerly", why: "role_refused" });
    expect(capTableLines(t)).toEqual({ cap_table: "Your Ledgerly role can't see this. A Ledgerly admin can give you more access." });
    expect(capTableLines({ state: "unread", connector: "Ledgerly", why: "signin_again" })).toEqual({ cap_table: "Ledgerly needs you to sign in again." });
  });

  it("puts a provider's failure codes in the Raise kit's words", () => {
    expect(capTableWhy("role_refused")).toBe("role_refused");
    for (const code of ["signin_again", "token_refused", "disconnected"]) expect(capTableWhy(code)).toBe("signin_again");
    for (const code of ["network", "timeout", "busy", "bad_response"]) expect(capTableWhy(code)).toBe("failed");
  });

  it("never reads another brand's connection", async () => {
    const ledgerly: ConnectorManifest = { ...parseManifest(testMcpManifest), id: "ledgerly", name: "Ledgerly", uses: ["vizzy.read", "equity.cap_table"] };
    await seedConnection(FERNHILL, CONN, "ledgerly");
    const { readByUse } = await import("@/lib/connectors/byUse");
    const t = await readCapTable(ACME, { db, now: () => NOW, limited: async () => false, read: readByUse, manifestOf: (id: string) => (id === "ledgerly" ? ledgerly : null) });
    expect(t).toEqual({ state: "none" });
  });

  it("keeps nothing: the brand's data is the same after a read", async () => {
    await seedConnection(ACME, CONN, "ledgerly");
    const before = everything();
    await readCapTable(ACME, deps());
    expect(everything()).toBe(before);
  });
});

describe("the cap table's words", () => {
  let t: CapTable;
  beforeEach(async () => {
    t = await readCapTable(ACME, deps());
  });

  it("gives one line under each of the three items, from the tool by name", () => {
    expect(capTableLines(t)).toEqual({
      cap_table: "From Ledgerly: 10,000,000 fully diluted, 4 share classes. Add Ledgerly's export as the file.",
      option_pool: "From Ledgerly: 1,000,000 reserved, 420,000 left.",
      earlier_rounds: "From Ledgerly: Pre series A SAFE, $500,000 raised, closed 3 Mar 2026. 2 SAFEs, $750,000 in SAFEs and notes.",
    });
  });

  it("names only starter items the data room has", () => {
    for (const k of Object.keys(CAP_TABLE_ITEMS)) expect(starterItem(`s_${k}`), k).toBeDefined();
  });

  it("says what to do with no cap table, and when it was read a moment ago, under the Cap table item only", () => {
    expect(capTableLines({ state: "none" })).toEqual({ cap_table: CAP_TABLE_WORDS.none });
    expect(capTableLines({ state: "busy" })).toEqual({ cap_table: CAP_TABLE_WORDS.busy });
    expect(capTableLines({ state: "off" })).toEqual({});
  });

  it("offers figures labelled with the tool and the day, in the company's currency", () => {
    const lines = capTableFigureLines(t);
    expect(lines).toContain("Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)");
    expect(lines).toContain("Cash raised in Pre series A SAFE: $500,000, closed 3 Mar 2026 (from Ledgerly, as of 25 Nov)");
    expect(lines).toContain("Notes outstanding: $100,000 (from Ledgerly, as of 25 Nov)");
    expect(capTableFigureLines({ state: "none" })).toEqual([]);
  });

  it("writes money in the currency the tool names, and a code for one the kit doesn't know", () => {
    expect(capMoney(500_000, "USD")).toBe("$500,000");
    expect(capMoney(2_000_000, "eur")).toBe("€2,000,000");
    expect(capMoney(750_000, "CHF")).toBe("CHF 750,000");
    expect(capMoney(1_250, null)).toBe("1,250");
    expect(capDay("2026-03-03")).toBe("3 Mar 2026");
    expect(capDay("soon")).toBe("");
  });

  it("uses no dashes", () => {
    const all = [...Object.values(capTableLines(t)), ...capTableFigureLines(t), CAP_TABLE_WORDS.none, CAP_TABLE_WORDS.busy, CAP_TABLE_WORDS.failed("Ledgerly")];
    for (const line of all) expect(dashesIn(line), line).toEqual([]);
  });
});

describe("which application questions are offered the figures", () => {
  it.each([
    "How much have you raised to date?",
    "List your previous funding rounds.",
    "What is your current valuation?",
    "Describe your cap table and the option pool.",
    "Have you raised a SAFE or convertible note?",
    "Who are your investors?",
    "What was your post money valuation at the seed round?",
  ])("offers them to %s", (q) => expect(asksAboutMoney(q)).toBe(true));

  it.each(["What problem are you solving?", "Tell us about your team.", "How many customers do you have?", "What makes you different from competitors?", "Describe your traction in the last 12 months."])(
    "never offers them to %s",
    (q) => expect(asksAboutMoney(q)).toBe(false),
  );
});

/** Every document the fake holds, to show a read wrote nothing. */
function everything(): string {
  const cols = (db as unknown as { cols: Map<string, Map<string, unknown>> }).cols;
  return JSON.stringify([...cols.entries()].map(([name, docs]) => [name, [...docs.entries()]]));
}

async function seedConnection(ctx: TenantContext, id: string, connectorId: string) {
  const at = "2026-11-01T10:00:00.000Z";
  await createDataConnection(
    ctx,
    {
      id,
      connectorId,
      method: "mcp_oauth",
      label: "Northwind Ltd",
      account: "corp_1",
      ownerUid: "usr_admin",
      grants: PLANNING,
      secrets: {},
      health: healthyAt(new Date(at)),
      pausedAt: null,
      pausedBy: null,
      status: "connected",
      createdAt: at,
      updatedAt: at,
      disconnectedAt: null,
      collect: freshCollect(at),
    },
    [{ kind: "connected", by: "usr_admin", at }],
    db,
  );
}
