import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createDataConnection, type TenantContext } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { freshCollect } from "@/lib/types/dataConnection";
import type { UseAsk, UseRead, UseResult } from "@/lib/connectors/byUse";
import { cartaManifest } from "@/lib/connectors/manifests/carta";
import { accountUnconfirmedMessage, CONNECTOR_ERRORS, connectorMessage, roleRefusedMessage, signedInAccountGoneMessage, signInAgainMessage } from "@/lib/connectors/messages";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { humanActor } from "@/lib/connectors/grants";
import { healthyAt } from "@/lib/connectors/health";
import { parseManifest, type ConnectorManifest } from "@/lib/connectors/manifest";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { dashesIn } from "@/lib/content/writingRules";
import { ACME, FERNHILL, NOW } from "@/lib/raise/docs/testing/fixtures";
import { CAP_TABLE_LIMIT, CAP_TABLE_MEASURES, CAP_TABLE_PARTS, CAP_TABLE_USE, capTableFigures, capTableWhy, readCapTable, vizzyActor, type CapConnection, type CapTable } from "./read";
import { starterItem } from "@/lib/raise/room/types";
import { capCheckOf, capHoldOf, capOfferOf } from "./applications";
import { CAP_TABLE_ITEMS, CAP_TABLE_COPY, capDay, capMoney, capRoundWords, capTableFigureLines, capTableItemLines, capUnpickedWords } from "./words";

// The cap table in the Raise kit: read live by meaning through the equity.cap_table use, never kept.
// The tool is never called: a fake read by use answers as the connector does, with the cap table
// connector's own lists under a made-up name (Ledgerly). Every company, round and number is made up.

const CONN = "dcn_cccccccccccccccccccc";
const FERN_CONN = "dcn_ffffffffffffffffffff";
const admin = humanActor(ACME);
const ACME_MEMBER: TenantContext = { ...ACME, userId: "usr_member", role: "member" };
/** The cap table connector's own lists under a made-up name, so a list that failed names its part. */
const ledgerly: ConnectorManifest = { ...parseManifest(cartaManifest), id: "ledgerly", name: "Ledgerly" };
const manifestOf = (id: string) => (id === "ledgerly" ? ledgerly : null);
const readOf = (stream: string, measures: readonly MeaningKey[], rows: UseRead["rows"], over: Partial<UseRead> = {}): UseRead => ({
  connectionId: CONN,
  connectorId: "ledgerly",
  connector: "Ledgerly",
  stream,
  from: "live",
  period: null,
  rows,
  more: false,
  notes: [],
  meanings: Object.fromEntries(measures.map((k) => [k, MEANINGS[k]])),
  ...over,
});

/** Each list's answer, as one read across them gives it, newest round first as the tool lists them. */
const READS: Record<string, UseRead> = {
  cap_totals: readOf("cap_totals", ["capFullyDiluted"], [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }]),
  share_classes: readOf("share_classes", ["capAuthorizedShares"], [
    { keys: { day: "2021-03-01", shareClass: "Common", stockType: "Common" }, m: { capAuthorizedShares: 12_000_000 } },
    { keys: { day: "2023-05-01", shareClass: "Seed Preferred", stockType: "Preferred" }, m: { capAuthorizedShares: 2_000_000 } },
    { keys: { day: null, shareClass: "Series A Preferred", stockType: "Preferred" }, m: { capAuthorizedShares: 3_000_000 } },
    { keys: { day: null, shareClass: "Founders", stockType: "Common" }, m: { capAuthorizedShares: 5_000_000 } },
  ]),
  option_pool: readOf("option_pool", ["capPoolReserved", "capPoolAvailable"], [
    { keys: { day: "2031-01-01", plan: "2021 Plan" }, m: { capPoolReserved: 800_000, capPoolAvailable: 300_000 } },
    { keys: { day: null, plan: "2024 Plan" }, m: { capPoolReserved: 200_000, capPoolAvailable: 120_000 } },
    // Expired before today: nothing more can be awarded from it, so it is left out.
    { keys: { day: "2026-01-10", plan: "2016 Plan" }, m: { capPoolReserved: 50_000, capPoolAvailable: null } },
  ]),
  // Each round lists its cash raised in one entry; the last raised nothing, so lists none.
  rounds: readOf("rounds", ["capCashRaised", "capCashRaisedEntries"], [
    { keys: { day: "2026-03-03", kind: "note_block", currency: "USD" }, m: { capCashRaised: 500_000, capCashRaisedEntries: 1 } },
    { keys: { day: "2023-05-01", kind: "share_class", currency: "USD" }, m: { capCashRaised: 1_500_000, capCashRaisedEntries: 1 } },
    { keys: { day: null, kind: "share_class", currency: null }, m: { capCashRaised: null, capCashRaisedEntries: 0 } },
  ]),
  round_values: readOf("round_values", ["capPostMoney"], [
    { keys: { day: "2026-03-03", kind: "note_block", currency: null }, m: { capPostMoney: null } },
    { keys: { day: "2023-05-01", kind: "share_class", currency: "USD" }, m: { capPostMoney: 8_000_000 } },
  ]),
  convertibles: readOf("convertibles", ["capConvertiblesInvested", "capNotesOutstanding", "capSafeCount"], [
    { keys: { day: "2026-11-25", currency: "USD" }, m: { capConvertiblesInvested: 750_000, capSafeCount: 2, capNotesOutstanding: 100_000 } },
  ]),
  valuations: readOf("valuations", ["capFmvPerShare"], [{ keys: { day: "2026-06-01", currency: "USD", status: "active", priceType: "fmv" }, m: { capFmvPerShare: 0.5 } }]),
};
const all = (): UseResult => ({ reads: Object.values(READS), failed: [] });
/** Every list but one, which failed with this code. */
const without = (stream: string, code: string): UseResult => ({ reads: Object.values(READS).filter((r) => r.stream !== stream), failed: [{ connectionId: CONN, code, stream }] });

let db: FakeFirestore;
let asks: Array<{ ctx: TenantContext; use: string; ask: UseAsk }>;
let answer: UseResult;
const read = vi.fn(async (ctx: TenantContext, use: string, ask: UseAsk, _deps?: unknown) => {
  asks.push({ ctx, use, ask });
  return answer;
});
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, read: read as never, limited: async () => false, manifestOf, ...extra });

beforeEach(async () => {
  db = new FakeFirestore();
  __resetRateLimitState();
  asks = [];
  answer = all();
  read.mockClear();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_CARTA_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_ENABLED", "true");
  vi.stubEnv("CONNECTOR_MCP_OAUTH_ENABLED", "true");
  vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "true");
  // The brand's cap table connection: picked, and given to members and Vizzy.
  await seedConnection(ACME, CONN, "ledgerly");
});
afterEach(() => vi.unstubAllEnvs());

describe("reading the cap table", () => {
  it("reads nothing with its switch off, or without the cap table connector and the MCP sign ins it connects with", async () => {
    for (const k of ["RAISE_CAP_TABLE_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_KIT_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect(await readCapTable(ACME, admin, deps()), k).toEqual({ state: "off" });
      vi.stubEnv(k, "true");
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("asks once, across the tool's lists, for every number by meaning, by day, through the cap table use", async () => {
    const t = await readCapTable(ACME, admin, deps());
    expect(t.state).toBe("read");
    expect(read).toHaveBeenCalledTimes(1);
    const [a] = asks;
    expect(a!.use).toBe(CAP_TABLE_USE);
    expect(a!.ctx).toBe(ACME);
    expect(a!.ask).toMatchObject({ measures: CAP_TABLE_MEASURES, by: "day", across: true });
    expect(a!.ask.shape).toBeUndefined();
    expect(a!.ask.personal).toBeUndefined();
    expect(CAP_TABLE_MEASURES).toEqual(Object.values(CAP_TABLE_PARTS).flat());
    expect(read.mock.calls[0]![3]).toMatchObject({ job: "raise_room" });
  });

  it("gives the totals, the pool across plans, the latest round by kind and day, and the SAFEs and notes", async () => {
    const t = await readCapTable(ACME, admin, deps());
    if (t.state !== "read") throw new Error(t.state);
    expect(t).toMatchObject({ connector: "Ledgerly", connectionId: CONN, asOf: "2026-11-25", refused: {} });
    expect(t.figures).toEqual({
      fullyDiluted: 10_000_000,
      shareClasses: 4,
      pool: { reserved: 1_000_000, available: 420_000 },
      latestRound: { kind: "convertible", closed: "2026-03-03", cashRaised: 500_000, currency: "USD" },
      // The SAFEs closed after the priced round, which still gives the valuation.
      valuation: { closed: "2023-05-01", postMoney: 8_000_000, currency: "USD" },
      rounds: 3,
      // Every round with cash names it in one currency, so their sum is offered (the third raised nothing).
      raisedToDate: { total: 2_000_000, currency: "USD", rounds: 2 },
      convertibles: { invested: 750_000, currency: "USD", safes: 2, notesOutstanding: 100_000 },
    });
    expect(t.whole).toBe(true);
  });

  it("says raised to date only for every round read, in one currency", () => {
    const rounds = READS.rounds!;
    expect(capTableFigures({ rounds }, "2026-12-01").raisedToDate).toEqual({ total: 2_000_000, currency: "USD", rounds: 2 });
    // Two currencies, a round with cash but no currency, a list cut short, or one round: no sum.
    const euro = { ...rounds, rows: [...rounds.rows, { keys: { day: "2020-01-01", kind: "share_class", currency: "EUR" }, m: { capCashRaised: 100_000, capCashRaisedEntries: 1 } }] };
    expect(capTableFigures({ rounds: euro }, "2026-12-01").raisedToDate).toBeNull();
    const unnamed = { ...rounds, rows: [...rounds.rows, { keys: { day: "2020-01-01", kind: "share_class", currency: null }, m: { capCashRaised: 100_000, capCashRaisedEntries: 1 } }] };
    expect(capTableFigures({ rounds: unnamed }, "2026-12-01").raisedToDate).toBeNull();
    expect(capTableFigures({ rounds: { ...rounds, more: true } }, "2026-12-01").raisedToDate).toBeNull();
    expect(capTableFigures({ rounds: { ...rounds, rows: rounds.rows.slice(0, 1) } }, "2026-12-01").raisedToDate).toBeNull();
    // A round whose cash the tool gave with no currency: the connectors drop it and mark the read.
    expect(capTableFigures({ rounds: { ...rounds, unpriced: true } as UseRead }, "2026-12-01").raisedToDate).toBeNull();
    // A round with its cash in two entries gives the first only, and one whose entries the tool left
    // out can't be told: no sum either way. With exactly one each, the sum.
    const entries = (n: number | null) => ({ ...rounds, rows: rounds.rows.map((r, i) => (i === 1 ? { ...r, m: { ...r.m, capCashRaisedEntries: n } } : r)) });
    expect(capTableFigures({ rounds: entries(2) }, "2026-12-01").raisedToDate).toBeNull();
    expect(capTableFigures({ rounds: entries(null) }, "2026-12-01").raisedToDate).toBeNull();
    expect(capTableFigures({ rounds: entries(1) }, "2026-12-01").raisedToDate).toEqual({ total: 2_000_000, currency: "USD", rounds: 2 });
  });

  it("isn't whole, and says why, when a round lists its cash raised in more than one entry", async () => {
    // The Seed's cash came in many entries: only the first is read, so the round isn't whole.
    const rounds = { ...READS.rounds!, rows: READS.rounds!.rows.map((r, i) => (i === 1 ? { ...r, m: { ...r.m, capCashRaisedEntries: 37 } } : r)) };
    answer = { reads: Object.values(READS).map((r) => (r.stream === "rounds" ? rounds : r)), failed: [] };
    const t = await readCapTable(ACME, admin, deps());
    expect(t).toMatchObject({ state: "read", whole: false, split: true });
    expect(t.state === "read" && t.figures.raisedToDate).toBeNull();
    // How many entries a round lists is never offered or held as a figure an answer quotes.
    expect(t.state === "read" ? t.counts ?? [] : []).not.toContain(37);
    expect(t.state === "read" ? t.numbers : []).not.toContain(37);
    const offer = capOfferOf(t);
    expect(offer).toMatchObject({ state: "read", whole: false, line: CAP_TABLE_COPY.split("Ledgerly") });
    expect(offer && offer.state === "read" ? offer.figures.join(" ") : "").not.toContain("Raised to date");
  });

  it("isn't whole when a list answered in a shape the connector doesn't read", async () => {
    // The tool answered the valuations list, but not in a shape its connector reads: no rows, and flagged.
    answer = { reads: Object.values(READS).map((r) => (r.stream === "round_values" ? ({ ...r, rows: [], unreadShape: true } as UseRead) : r)), failed: [] };
    const t = await readCapTable(ACME, admin, deps());
    expect(t).toMatchObject({ state: "read", whole: false });
    const offer = capOfferOf(t);
    expect(offer).toMatchObject({ state: "read", whole: false, line: CAP_TABLE_COPY.shape("Ledgerly") });
    // A flag on a save then says the figure couldn't be checked against it.
    expect(capCheckOf(offer)?.unchecked).toBe("Ledgerly");
    // Every list in its own shape: whole.
    answer = { reads: Object.values(READS), failed: [] };
    expect(await readCapTable(ACME, admin, deps())).toMatchObject({ state: "read", whole: true });
  });

  it("isn't whole, and offers no raised to date, when a round's cash came with no currency", async () => {
    // The Series A's 4,000,000 came with no currency, so the connectors dropped it: the rows left
    // would sum to the other rounds only.
    const rounds = { ...READS.rounds!, rows: [...READS.rounds!.rows, { keys: { day: "2025-09-01", kind: "share_class", currency: null }, m: { capCashRaised: null } }], unpriced: true } as UseRead;
    answer = { reads: Object.values(READS).map((r) => (r.stream === "rounds" ? rounds : r)), failed: [] };
    const t = await readCapTable(ACME, admin, deps());
    expect(t).toMatchObject({ state: "read", whole: false, unpriced: true });
    expect(t.state === "read" && t.figures.raisedToDate).toBeNull();
    const offer = capOfferOf(t);
    expect(offer).toMatchObject({ state: "read", whole: false, line: expect.any(String) });
    expect(offer && offer.state === "read" ? offer.figures.join(" ") : "").not.toContain("Raised to date");
    // An answer with that round's cash is held, though no figure read matches it.
    expect(capHoldOf(offer).decide("Our Series A in September 2025 raised $4,000,000.")).toBe(true);
    expect(capHoldOf(offer).matches("Our Series A in September 2025 raised $4,000,000.")).toBe(false);
    // Every list in full with nothing dropped: whole, and the sum offered.
    answer = { reads: Object.values(READS), failed: [] };
    const all = await readCapTable(ACME, admin, deps());
    expect(all).toMatchObject({ state: "read", whole: true });
    expect(all).not.toHaveProperty("unpriced");
  });

  it("says why a read isn't whole: a lasting reason in its own words, money with no currency, or just now", async () => {
    const lineOf = async (got: UseResult) => {
      answer = got;
      const offer = capOfferOf(await readCapTable(ACME, admin, deps()));
      return offer && offer.state === "read" ? offer.line : undefined;
    };
    // A role that can't see a list lasts until someone changes it: every save until then holds.
    expect(await lineOf(without("rounds", "role_refused"))).toBe(`${roleRefusedMessage("Ledgerly")} Until then, some of Ledgerly isn't listed here, and a figure that isn't listed can't be checked against it.`);
    expect(await lineOf(without("rounds", "paused"))).toBe(`${CONNECTOR_ERRORS.paused} Until then, some of Ledgerly isn't listed here, and a figure that isn't listed can't be checked against it.`);
    // The tool slowing YouGrow down, or a failure that may pass: just now.
    for (const code of ["rate_limited", "timeout"]) {
      expect(await lineOf(without("rounds", code)), code).toBe(CAP_TABLE_COPY.partial("Ledgerly"));
    }
    // A lasting reason first, whatever else failed.
    expect(await lineOf({ reads: Object.values(READS).filter((r) => r.stream !== "rounds" && r.stream !== "convertibles"), failed: [{ connectionId: CONN, code: "timeout", stream: "rounds" }, { connectionId: CONN, code: "role_refused", stream: "convertibles" }] })).toContain(roleRefusedMessage("Ledgerly"));
    // Money the tool gave with no currency.
    expect(await lineOf({ reads: Object.values(READS).map((r) => (r.stream === "rounds" ? ({ ...r, unpriced: true } as UseRead) : r)), failed: [] })).toBe(
      "Ledgerly gives some amounts with no currency, which YouGrow leaves out, so a figure that isn't listed here can't be checked against it.",
    );
    for (const line of [CAP_TABLE_COPY.partial(""), CAP_TABLE_COPY.partialUntil("", "Why."), CAP_TABLE_COPY.unpriced(""), CAP_TABLE_COPY.split("")]) expect(dashesIn(line)).toEqual([]);
  });

  it("is whole only when every list the connection gives answered in full", async () => {
    for (const [why, got] of [
      ["a list that failed", without("rounds", "timeout")],
      ["a list left out of the session", { reads: Object.values(READS).filter((r) => r.stream !== "convertibles"), failed: [] }],
      ["a list cut short", { reads: Object.values(READS).map((r) => (r.stream === "rounds" ? { ...r, more: true } : r)), failed: [] }],
      ["a failure with no list", { reads: Object.values(READS), failed: [{ connectionId: CONN, code: "busy" }] }],
      ["an answer from a connection the brand's list doesn't have", { reads: Object.values(READS).map((r) => ({ ...r, connectionId: "dcn_zzzzzzzzzzzzzzzzzzzz" })), failed: [] }],
    ] as const) {
      answer = got as UseResult;
      const t = await readCapTable(ACME, admin, deps());
      expect(t.state, why).toBe("read");
      expect(t.state === "read" && t.whole, why).toBe(false);
    }
  });

  it("treats every failure of our own as couldn't read, never as no cap table, so an application save holds", async () => {
    const ours = (code: string, over: Record<string, unknown> = {}) => ({ connectionId: CONN, connectorId: "ledgerly", code, ours: true as const, ...over });
    for (const f of [ours("network"), ours("busy"), ours("secret_unopenable"), ours("vault_unconfigured"), { connectionId: CONN, code: "paused", pausedBy: "person" as const }]) {
      // The whole read, and one list of it.
      for (const got of [{ reads: [], failed: [f] }, { reads: Object.values(READS).filter((r) => r.stream !== "rounds"), failed: [{ ...f, stream: "rounds" }] }] as UseResult[]) {
        answer = got;
        const t = await readCapTable(ACME, admin, deps());
        expect(t.state, f.code).not.toBe("none");
        const offer = capOfferOf(t);
        expect(offer, f.code).not.toBeNull();
        expect(capHoldOf(offer).decide("We raised $3.7M at a $41M post money valuation."), f.code).toBe(true);
      }
    }
  });

  it("tells a pause a person set from one the tool's failures set by the read's own word", async () => {
    answer = { reads: [], failed: [{ connectionId: CONN, code: "paused", pausedBy: "person" }] };
    expect(await readCapTable(ACME, admin, deps())).toMatchObject({ state: "unread", why: "paused" });
    answer = { reads: [], failed: [{ connectionId: CONN, code: "paused", pausedBy: "failures" }] };
    expect(await readCapTable(ACME, admin, deps())).toMatchObject({ state: "unread", why: "slowed" });
  });

  it("never reads a connection it couldn't look at, or a read that threw or gave nothing, as no cap table", async () => {
    const conns = async () => {
      throw new Error("deadline exceeded");
    };
    expect(await readCapTable(ACME, admin, deps({ connections: conns }))).toEqual({ state: "unread", connector: "", why: "failed" });
    const threw = vi.fn(async () => {
      throw new Error("firestore unavailable");
    });
    expect(await readCapTable(ACME, admin, deps({ read: threw }))).toEqual({ state: "unread", connector: "Ledgerly", why: "failed" });
    answer = { reads: [], failed: [] };
    expect(await readCapTable(ACME, admin, deps())).toEqual({ state: "unread", connector: "Ledgerly", why: "failed" });
  });

  it("takes the valuation from the latest priced round with one, by the day it closed, never by a name", () => {
    const values = READS.round_values!;
    const later = { ...values, rows: [{ keys: { day: "2025-06-01", kind: "share_class", currency: "EUR" }, m: { capPostMoney: 20_000_000 } }, ...values.rows] };
    expect(capTableFigures({ values: later }, "2026-12-01").valuation).toEqual({ closed: "2025-06-01", postMoney: 20_000_000, currency: "EUR" });
    // A priced round with no post money figure, or SAFEs and notes, give none.
    const none = { ...values, rows: [{ keys: { day: "2026-01-01", kind: "share_class", currency: null }, m: { capPostMoney: null } }, values.rows[0]!] };
    expect(capTableFigures({ values: none }, "2026-12-01").valuation).toBeNull();
    // Never an older round's in place of the latest priced round's: one left with no figure, in either list, gives none.
    const older = { ...values, rows: [{ keys: { day: "2025-09-09", kind: "share_class", currency: null }, m: { capPostMoney: null } }, ...values.rows] };
    expect(capTableFigures({ values: older }, "2026-12-01").valuation).toBeNull();
    const laterRound = { ...READS.rounds!, rows: [...READS.rounds!.rows, { keys: { day: "2025-09-09", kind: "share_class", currency: null }, m: { capCashRaised: null } }] };
    expect(capTableFigures({ values, rounds: laterRound }, "2026-12-01").valuation).toBeNull();
    expect(capTableFigures({ values, rounds: READS.rounds! }, "2026-12-01").valuation).toEqual({ closed: "2023-05-01", postMoney: 8_000_000, currency: "USD" });
    // The latest round is the latest by day, whatever order the tool lists them in.
    const seed = READS.rounds!.rows.slice(1, 2);
    expect(capTableFigures({ rounds: { ...READS.rounds!, rows: [...seed, READS.rounds!.rows[2]!] } }, "2026-12-01").latestRound).toEqual({ kind: "priced", closed: "2023-05-01", cashRaised: 1_500_000, currency: "USD" });
  });

  it("adds up the pool from the top plans in force only, and gives no total when a plan lacks its figure", () => {
    const pool = READS.option_pool!;
    const today = "2026-12-01";
    expect(capTableFigures({ pool }, today).pool).toEqual({ reserved: 1_000_000, available: 420_000 });
    // The expired plan counts again on a day it was still in force.
    expect(capTableFigures({ pool }, "2025-12-01").pool).toEqual({ reserved: 1_050_000, available: null });
    // A plan in force with no figure: that total is unknown, never counted as zero.
    const gap = { ...pool, rows: [...pool.rows, { keys: { day: null, plan: "UK Plan" }, m: { capPoolReserved: 75_000, capPoolAvailable: null } }] };
    expect(capTableFigures({ pool: gap }, today).pool).toEqual({ reserved: 1_075_000, available: null });
    // Every plan expired, or none listed: no pool to show.
    expect(capTableFigures({ pool: { ...pool, rows: pool.rows.slice(2) } }, today).pool).toBeNull();
    expect(capTableFigures({ pool: { ...pool, rows: [] } }, today).pool).toBeNull();
  });

  it("reads as whoever asked, and logs the read as theirs", async () => {
    const { readByUse } = await import("@/lib/connectors/byUse");
    const liveMany = vi.fn(async (_c: TenantContext, _a: unknown, _id: string, queries: readonly unknown[]) => ({
      ok: true as const,
      status: 200 as const,
      value: queries.map(() => ({ ok: true as const, status: 200 as const, value: { period: { from: "2026-11-20", to: "2026-11-26", timeZone: null }, rows: [], more: false, notes: [] } as never })),
    }));
    const vizzy = vizzyActor(ACME_MEMBER);
    await readCapTable(ACME, vizzy, { db, now: () => NOW, limited: async () => false, read: readByUse, manifestOf, liveMany: liveMany as never });
    expect(liveMany).toHaveBeenCalledTimes(1);
    const [, actor, id, , , record] = liveMany.mock.calls[0] as unknown[];
    expect(actor).toEqual({ kind: "agent", agent: "vizzy", forRole: "member" });
    expect(id).toBe(CONN);
    expect(record).toBe("read");
    await readCapTable(ACME, admin, { db, now: () => NOW, limited: async () => false, read: readByUse, manifestOf, liveMany: liveMany as never });
    expect(liveMany.mock.calls[1]![1]).toEqual({ kind: "human", uid: "usr_admin", role: "admin" });
  });

  it("says there is no cap table when no connection gives one, and never reads or counts it", async () => {
    db = new FakeFirestore();
    const limited = vi.fn(async () => false);
    expect(await readCapTable(ACME, admin, deps({ limited }))).toEqual({ state: "none" });
    expect(read).not.toHaveBeenCalled();
    expect(limited).not.toHaveBeenCalled();
  });

  it("shares a read under way for the same brand and reader, so it is read and counted once", async () => {
    let finish!: (r: UseResult) => void;
    read.mockImplementationOnce(async (ctx: TenantContext, use: string, ask: UseAsk) => {
      asks.push({ ctx, use, ask });
      return new Promise<UseResult>((resolve) => (finish = resolve));
    });
    const limited = vi.fn(async () => false);
    const first = readCapTable(ACME, admin, deps({ limited }));
    const again = readCapTable(ACME, admin, deps({ limited }));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    finish(all());
    expect((await first).state).toBe("read");
    expect(await again).toEqual(await first);
    expect(limited).toHaveBeenCalledTimes(1);
    // Done, it isn't kept: the next read reads again.
    expect((await readCapTable(ACME, admin, deps({ limited }))).state).toBe("read");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("says to choose the company when the tool is signed in but hasn't one yet, and who can", async () => {
    answer = { reads: [], failed: [] };
    // Empty until the person who signed in picks it.
    db = new FakeFirestore();
    await seedConnection(ACME, CONN, "ledgerly", { account: "" });
    const t = await readCapTable(ACME, admin, deps());
    expect(t).toEqual({ state: "unpicked", connector: "Ledgerly", noun: "company" });
    expect(capTableItemLines(t)).toEqual({ cap_table: "Choose which company this connection reads first. Only the person who signed in to Ledgerly can choose the company." });
    // Once chosen but not yet given to members and Vizzy, it can't be read here, and says how to tick both.
    db = new FakeFirestore();
    await seedConnection(ACME, CONN, "ledgerly", { grants: [] });
    const ungranted = await readCapTable(ACME, admin, deps());
    expect(ungranted).toEqual({ state: "unread", connector: "Ledgerly", why: "no_read_grant" });
    expect(capTableItemLines(ungranted)).toEqual({ cap_table: CAP_TABLE_COPY.noReadGrant("Ledgerly") });
    expect(read).not.toHaveBeenCalled();
  });

  it("finds the cap table connection however many other connections the brand has", async () => {
    // Sixty connections of another tool first, then the cap table tool's own (Carta, from the registry,
    // with no manifests of the test's own): more than the fifty a brand's list read looks at.
    for (let i = 0; i < 60; i++) await seedConnection(ACME, `dcn_otherconnectionx${"abcdefghijklmnopqrstuvwxyz"[Math.floor(i / 26)]}${"abcdefghijklmnopqrstuvwxyz"[i % 26]}zz`, "papermark");
    const CARTA = "dcn_cartacartacartacarta";
    await seedConnection(ACME, CARTA, "carta");
    answer = { reads: Object.values(READS).map((r) => ({ ...r, connectionId: CARTA, connectorId: "carta", connector: "Carta" })), failed: [] };
    const t = await readCapTable(ACME, admin, { db, now: () => NOW, read: read as never, limited: async () => false });
    expect(t).toMatchObject({ state: "read", connector: "Carta", connectionId: CARTA, whole: true });
  });

  it("says busy and reads nothing over our own limit, counting each read once for the brand", async () => {
    expect(await readCapTable(ACME, admin, deps({ limited: async () => true }))).toEqual({ state: "busy" });
    expect(read).not.toHaveBeenCalled();
    // Our limit that can't be checked (its store failed) counts as over it: busy, and nothing read.
    expect(await readCapTable(ACME, admin, deps({ limited: async () => Promise.reject(new Error("limit store down")) }))).toEqual({ state: "busy" });
    expect(read).not.toHaveBeenCalled();
    expect(capOfferOf({ state: "busy" })).toMatchObject({ state: "unread", line: CAP_TABLE_COPY.busy, again: false });
    const limitedDeps = { db, now: () => NOW, read: read as never, manifestOf };
    for (let i = 0; i < CAP_TABLE_LIMIT.burstLimit; i++) expect((await readCapTable(ACME, admin, limitedDeps)).state).toBe("read");
    expect((await readCapTable(ACME, admin, limitedDeps)).state).toBe("busy");
    // Another brand has its own count.
    await seedConnection(FERNHILL, FERN_CONN, "ledgerly");
    expect((await readCapTable(FERNHILL, admin, limitedDeps)).state).toBe("read");
  });

  it("stays under the tool's own limits: a whole read is about 10 requests, so our limit's reads fit its minute and its hour", () => {
    const per = ledgerly.api.limits;
    const REQUESTS_A_READ = 10;
    expect(CAP_TABLE_LIMIT.burstLimit * REQUESTS_A_READ).toBeLessThanOrEqual(Math.min(per.connection.perMinute, per.brand.perMinute) * 0.6);
    expect(CAP_TABLE_LIMIT.hourlyLimit * REQUESTS_A_READ).toBeLessThanOrEqual(Math.min(per.connection.perHour, per.brand.perHour) * 0.6);
  });

  it("says busy, never failed, when the connection was asked a lot, and that the tool slowed reads when it did", async () => {
    answer = { reads: [], failed: [{ connectionId: CONN, code: "busy" }] };
    expect(await readCapTable(ACME, admin, deps())).toEqual({ state: "busy" });
    answer = { reads: [], failed: [{ connectionId: CONN, code: "rate_limited" }] };
    const t = await readCapTable(ACME, admin, deps());
    expect(t).toEqual({ state: "unread", connector: "Ledgerly", why: "slowed" });
    expect(capTableItemLines(t).cap_table).toBe(CONNECTOR_ERRORS.rate_limited);
  });

  it("gives a failure a person must act on its own line, never one that says to try later", async () => {
    const lineFor = async (code: string, over: Partial<CapConnection> = {}) => {
      answer = { reads: [], failed: [{ connectionId: CONN, code }] };
      const conn: CapConnection = { id: CONN, name: "Ledgerly", gives: true, picked: true, noun: "company", lists: new Map(), ...over };
      return capTableItemLines(await readCapTable(ACME, admin, deps({ connections: async () => [conn] }))).cap_table!;
    };
    expect(await lineFor("paused", { pausedByPerson: true })).toBe(CONNECTOR_ERRORS.paused);
    // A pause the tool's own limit set: it ends by itself, and says when if known.
    expect(await lineFor("paused", { pausedUntil: new Date(NOW.getTime() + 12 * 60_000).toISOString() })).toBe(`${CONNECTOR_ERRORS.rate_limited} Open this again in about 12 minutes.`);
    expect(await lineFor("paused", { pausedUntil: null })).toBe(CONNECTOR_ERRORS.rate_limited);
    expect(await lineFor("no_read_grant")).toBe(CAP_TABLE_COPY.noReadGrant("Ledgerly"));
    expect(await lineFor("connector_off")).toBe(CAP_TABLE_COPY.connectorOff("Ledgerly"));
    expect(await lineFor("account_unconfirmed")).toBe(accountUnconfirmedMessage("Ledgerly", "company"));
    expect(await lineFor("plan_refused")).toBe(connectorMessage("plan_refused", { name: "Ledgerly", chat: false }));
    expect(await lineFor("disconnected")).toBe(CONNECTOR_ERRORS.disconnected);
    for (const code of ["paused", "no_read_grant", "connector_off", "account_unconfirmed", "plan_refused", "disconnected", "tool_missing"]) {
      expect(await lineFor(code, { pausedByPerson: true }), code).not.toMatch(/again later|try again/i);
    }
    // A sign in that ends, or a company the tool didn't name, outranks a part's refusal.
    answer = { reads: [], failed: [{ connectionId: CONN, code: "role_refused", stream: "share_classes" }, { connectionId: CONN, code: "account_unconfirmed" }] };
    expect((await readCapTable(ACME, admin, deps())) as { why?: string }).toMatchObject({ why: "account_unconfirmed" });
  });

  it("names the tool whose role refused one list, and still shows the rest", async () => {
    answer = without("option_pool", "role_refused");
    const t = await readCapTable(ACME, admin, deps());
    if (t.state !== "read") throw new Error(t.state);
    expect(t.refused).toEqual({ pool: "role_refused" });
    const lines = capTableItemLines(t);
    expect(lines.option_pool).toBe(roleRefusedMessage("Ledgerly"));
    expect(lines.option_pool).toBe("The Ledgerly login connected here can't see this. A Ledgerly admin can give it more access.");
    expect(lines.cap_table).toContain("10,000,000 fully diluted");
  });

  it("stops at a sign in that ended, in the tool's words, and names the tool when nothing was read", async () => {
    answer = without("share_classes", "signin_again");
    expect(await readCapTable(ACME, admin, deps())).toEqual({ state: "unread", connector: "Ledgerly", why: "signin_again" });
    answer = { reads: [], failed: [{ connectionId: CONN, code: "role_refused" }] };
    const t = await readCapTable(ACME, admin, deps());
    expect(t).toEqual({ state: "unread", connector: "Ledgerly", why: "role_refused" });
    expect(capTableItemLines(t)).toEqual({ cap_table: roleRefusedMessage("Ledgerly") });
    expect(capTableItemLines({ state: "unread", connector: "Ledgerly", why: "signin_again" })).toEqual({ cap_table: "Ledgerly needs whoever connected it to sign in again." });
    expect(signInAgainMessage("Ledgerly")).toBe("Ledgerly needs whoever connected it to sign in again.");
  });

  it("stops when the sign in can't read the company picked, or a list answered for another, and says so in the connectors' words", async () => {
    answer = without("rounds", "account_refused");
    const t = await readCapTable(ACME, admin, deps());
    expect(t).toEqual({ state: "unread", connector: "Ledgerly", why: "account_refused", noun: "company" });
    expect(capTableItemLines(t)).toEqual({ cap_table: signedInAccountGoneMessage("Ledgerly", "company") });
    expect(capTableItemLines(t).cap_table).toBe("This sign in can't see the company this connection reads any more. Sign in to Ledgerly again with the login that can, or choose another company.");
    answer = { reads: [], failed: [{ connectionId: CONN, code: "account_refused" }] };
    expect(await readCapTable(ACME, admin, deps())).toEqual({ state: "unread", connector: "Ledgerly", why: "account_refused", noun: "company" });
  });

  it("puts a provider's failure codes in the Raise kit's words", () => {
    expect(capTableWhy("role_refused")).toBe("role_refused");
    expect(capTableWhy("account_refused")).toBe("account_refused");
    for (const code of ["signin_again", "token_refused", "signin_refused"]) expect(capTableWhy(code)).toBe("signin_again");
    expect(capTableWhy("busy")).toBe("busy");
    expect(capTableWhy("rate_limited")).toBe("slowed");
    for (const code of ["paused", "no_read_grant", "connector_off", "account_unconfirmed"]) expect(capTableWhy(code)).toBe(code);
    for (const code of ["disconnected", "secret_unopenable", "plan_refused", "tool_missing", "a_code_from_later"]) expect(capTableWhy(code)).toBe("lasting");
    for (const code of ["network", "timeout", "bad_response", "provider_error"]) expect(capTableWhy(code)).toBe("failed");
  });

  it("never reads another brand's connection", async () => {
    db = new FakeFirestore();
    await seedConnection(FERNHILL, CONN, "ledgerly");
    const { readByUse } = await import("@/lib/connectors/byUse");
    const t = await readCapTable(ACME, admin, { db, now: () => NOW, limited: async () => false, read: readByUse, manifestOf });
    expect(t).toEqual({ state: "none" });
  });

});

describe("the cap table's words", () => {
  let t: CapTable;
  beforeEach(async () => {
    t = await readCapTable(ACME, admin, deps());
  });

  it("gives one line under each of the three items, from the tool by name, each round by its kind and day", () => {
    expect(capTableItemLines(t)).toEqual({
      cap_table: "From Ledgerly: 10,000,000 fully diluted, 4 share classes. Add Ledgerly's export as the file.",
      option_pool: "From Ledgerly: 1,000,000 reserved, 420,000 left.",
      earlier_rounds: "From Ledgerly: SAFEs or notes, 3 Mar 2026, $500,000 raised in USD. Priced round, 1 May 2023, $8,000,000 post money. 2 SAFEs, $750,000 in SAFEs and notes.",
    });
    // When the latest round is the priced one, its valuation joins it.
    if (t.state !== "read") throw new Error(t.state);
    const priced: CapTable = { ...t, figures: { ...t.figures, latestRound: { kind: "priced", closed: "2023-05-01", cashRaised: 1_500_000, currency: "USD" } } };
    expect(capTableItemLines(priced).earlier_rounds).toBe("From Ledgerly: Priced round, 1 May 2023, $1,500,000 raised in USD, $8,000,000 post money. 2 SAFEs, $750,000 in SAFEs and notes.");
    // Money given with no currency: the Room says so after the rounds, and shows no older post money as the valuation.
    const unpriced = { ...READS.rounds!, rows: [...READS.rounds!.rows, { keys: { day: "2025-09-09", kind: "share_class", currency: null }, m: { capCashRaised: null } }], unpriced: true } as UseRead;
    const values = { ...READS.round_values!, rows: [{ keys: { day: "2025-09-09", kind: "share_class", currency: null }, m: { capPostMoney: null } }, ...READS.round_values!.rows], unpriced: true } as UseRead;
    const room: CapTable = { ...t, figures: capTableFigures({ rounds: unpriced, values }, "2026-12-01"), unpriced: true, whole: false };
    expect(capTableItemLines(room).earlier_rounds).toBe(
      "From Ledgerly: SAFEs or notes, 3 Mar 2026, $500,000 raised in USD. Ledgerly gives some amounts with no currency, such as a round's cash or post money, and YouGrow leaves those out.",
    );
    expect(capTableItemLines({ ...room, figures: { ...room.figures, latestRound: null } }).earlier_rounds).toBe(`From Ledgerly: ${CAP_TABLE_COPY.unpricedRoom("Ledgerly")}`);
    // With no figures to show, a refusal's line comes before the money left out: the tool's role lasts until someone changes it.
    const none = { ...room.figures, latestRound: null, valuation: null, convertibles: null };
    const refused = { rounds: "role_refused", values: "role_refused", convertibles: "role_refused" } as const;
    expect(capTableItemLines({ ...room, figures: none, refused }).earlier_rounds).toBe(roleRefusedMessage("Ledgerly"));
    expect(capTableItemLines({ ...room, figures: none, refused: { convertibles: "role_refused" } }).earlier_rounds).toBe(roleRefusedMessage("Ledgerly"));
    // Figures read still come first, with the money left out after them.
    expect(capTableItemLines({ ...room, refused: { convertibles: "role_refused" } }).earlier_rounds).toBe(
      "From Ledgerly: SAFEs or notes, 3 Mar 2026, $500,000 raised in USD. Ledgerly gives some amounts with no currency, such as a round's cash or post money, and YouGrow leaves those out.",
    );
    expect(dashesIn(CAP_TABLE_COPY.unpricedRoom(""))).toEqual([]);
    // Round 7: a list cut short, one in a form the connector can't read, and a round's cash in more
    // than one entry each say so after the item's figures, or alone when the item has none.
    const left: CapTable = { ...t, whole: false, missing: { pool: "cut", values: "shape" }, split: true };
    expect(capTableItemLines(left).option_pool).toBe(`From Ledgerly: 1,000,000 reserved, 420,000 left. ${CAP_TABLE_COPY.cutRoom("Ledgerly")}`);
    expect(capTableItemLines(left).earlier_rounds).toBe(
      `From Ledgerly: SAFEs or notes, 3 Mar 2026, $500,000 raised in USD. Priced round, 1 May 2023, $8,000,000 post money. 2 SAFEs, $750,000 in SAFEs and notes. ${CAP_TABLE_COPY.shapeRoom("Ledgerly")} ${CAP_TABLE_COPY.splitRoom("Ledgerly")}`,
    );
    expect(capTableItemLines({ ...left, figures: { ...t.figures, pool: null } }).option_pool).toBe(`From Ledgerly: ${CAP_TABLE_COPY.cutRoom("Ledgerly")}`);
    expect(capTableItemLines(left).cap_table).not.toContain("YouGrow");
    for (const line of [CAP_TABLE_COPY.shape(""), CAP_TABLE_COPY.cut(""), CAP_TABLE_COPY.shapeRoom(""), CAP_TABLE_COPY.cutRoom(""), CAP_TABLE_COPY.splitRoom("")]) expect(dashesIn(line)).toEqual([]);
    expect(capRoundWords({ kind: "priced", closed: "2026-03-03" })).toBe("Priced round, 3 Mar 2026");
    expect(capRoundWords({ kind: null, closed: null })).toBe("Latest round");
  });

  it("names only starter items the data room has", () => {
    for (const k of Object.keys(CAP_TABLE_ITEMS)) expect(starterItem(`s_${k}`), k).toBeDefined();
  });

  it("says what to do with no cap table, and when it was read a moment ago, under the Cap table item only", () => {
    expect(capTableItemLines({ state: "none" })).toEqual({ cap_table: CAP_TABLE_COPY.none });
    expect(capTableItemLines({ state: "busy" })).toEqual({ cap_table: CAP_TABLE_COPY.busy });
    expect(capTableItemLines({ state: "off" })).toEqual({});
    expect(capUnpickedWords("Ledgerly", "company")).toBe("Choose which company this connection reads first. Only the person who signed in to Ledgerly can choose the company.");
  });

  it("offers figures labelled with the tool and the day, in the company's currency", () => {
    const lines = capTableFigureLines(t);
    expect(lines).toContain("Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)");
    expect(lines).toContain("Cash raised in USD in the SAFEs or notes of 3 Mar 2026: $500,000 (from Ledgerly, as of 25 Nov)");
    expect(lines).toContain("Post money valuation after the priced round of 1 May 2023: $8,000,000 (from Ledgerly, as of 25 Nov)");
    expect(lines).toContain("Notes outstanding: $100,000 (from Ledgerly, as of 25 Nov)");
    expect(capTableFigureLines({ state: "none" })).toEqual([]);
    // A round's cash is in the first currency the tool lists, so it names that currency and is never called the round's total.
    if (t.state !== "read") throw new Error(t.state);
    const euro: CapTable = { ...t, figures: { ...t.figures, latestRound: { kind: "priced", closed: "2023-05-01", cashRaised: 2_000_000, currency: "EUR" } } };
    expect(capTableFigureLines(euro)).toContain("Cash raised in EUR in the priced round of 1 May 2023: €2,000,000 (from Ledgerly, as of 25 Nov)");
    expect(capTableItemLines(euro).earlier_rounds).toContain("Priced round, 1 May 2023, €2,000,000 raised in EUR, $8,000,000 post money.");
    expect(capTableFigureLines(euro).join(" ")).not.toMatch(/total/i);
  });

  it("writes money in the currency the tool names, and a code for one the kit doesn't know", () => {
    expect(capMoney(500_000, "USD")).toBe("$500,000");
    expect(capMoney(2_000_000, "eur")).toBe("€2,000,000");
    expect(capMoney(750_000, "CHF")).toBe("CHF 750,000");
    expect(capMoney(1_250, null)).toBe("1,250");
    // Never the tool's own string when it isn't a three letter code.
    expect(capMoney(750_000, "<b>not a code</b>")).toBe("750,000");
    if (t.state !== "read") throw new Error(t.state);
    const odd: CapTable = { ...t, figures: { ...t.figures, latestRound: { kind: "priced", closed: "2023-05-01", cashRaised: 2_000_000, currency: "dollars of the realm" } } };
    expect(capTableFigureLines(odd)).toContain("Cash raised in the priced round of 1 May 2023: 2,000,000 (from Ledgerly, as of 25 Nov)");
    expect(capTableItemLines(odd).earlier_rounds).toContain("2,000,000 raised, $8,000,000 post money");
    expect(capDay("2026-03-03")).toBe("3 Mar 2026");
    expect(capDay("soon")).toBe("");
  });

  it("uses no dashes", () => {
    const all = [...Object.values(capTableItemLines(t)), ...capTableFigureLines(t), CAP_TABLE_COPY.none, CAP_TABLE_COPY.busy, CAP_TABLE_COPY.failed("Ledgerly"), capUnpickedWords("Ledgerly", "company")];
    for (const line of all) expect(dashesIn(line), line).toEqual([]);
  });
});

async function seedConnection(ctx: TenantContext, id: string, connectorId: string, over: Partial<{ account: string; grants: typeof PLANNING }> = {}) {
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
      ...over,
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
