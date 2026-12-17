import { describe, expect, it, vi } from "vitest";
import type { UseRead, UseResult } from "@/lib/connectors/byUse";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { healthyAt } from "@/lib/connectors/health";
import { ACME, ACME_MEMBER, FERNHILL } from "@/lib/raise/docs/testing/fixtures";
import { createDataConnection } from "@/lib/tenant";
import { DATA_CONNECTION_ACTIVITY } from "@/lib/tenant/dataConnections";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { freshCollect } from "@/lib/types/dataConnection";
import { CAP_HELD_WORDS, CAP_UNCHECKED_WORDS, capTableHiddenWords, capTableIssueLines, capTableIssues, capTableWords, type CapMatchDeps, type CapPlace } from "./capTableMatch";

// A made up company's cap table, as readByUse gives it.
function read(stream: string, rows: Array<{ keys?: Record<string, string | null>; m: Partial<Record<MeaningKey, number | null>> }>): UseRead {
  return { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream, from: "live", period: null, rows: rows.map((r) => ({ keys: r.keys ?? {}, m: r.m })), more: false, notes: [], meanings: {} };
}
const CAP: UseResult = {
  reads: [
    read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_240_000 } }]),
    read("rounds", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capCashRaised: 3_000_000 } }]),
    read("round_values", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capPostMoney: 19_850_000 } }]),
    read("convertibles", [{ keys: { currency: "USD" }, m: { capConvertiblesInvested: 1_750_000, capNotesOutstanding: 450_000, capSafeCount: 12 } }]),
  ],
  failed: [],
};

const text = (t: string): CapPlace => ({ where: "answer", text: t });
const WORDS = capTableWords("Carta");
/** Deps for one test: its own read, refusal count and activity rows, so no test shares another's memory. */
function deps(result: UseResult | (() => Promise<UseResult>) = CAP, over: Partial<CapMatchDeps> = {}) {
  const used = new Map<string, number>();
  const rows: Array<{ tenantId: string; connectionId: string; by: string | undefined }> = [];
  const reader = vi.fn(typeof result === "function" ? result : async () => result);
  const d: CapMatchDeps = {
    read: reader,
    canRead: async () => false,
    refusals: { used: async (s) => (used.get(s) ?? 0) >= 3, add: async (s) => void used.set(s, (used.get(s) ?? 0) + 1) },
    record: async (ctx, connectionId) => void rows.push({ tenantId: ctx.tenantId, connectionId, by: ctx.userId }),
    log: vi.fn(),
    ...over,
  };
  return { d, reader, rows, used };
}

describe("the cap table check on a write, for a person who can read the cap table", () => {
  it("names each place that holds a new cap figure, in the same words whichever figure it is, and never the figure", async () => {
    const { d } = deps();
    const issues = await capTableIssues(ACME, {
      places: [
        { where: "slides.3.headline", text: "Valued at $19.9M" },
        { where: "slides.3.notes", text: "Fully diluted, 10,240,000 shares." },
        { where: "slides.4.blocks.1", values: [{ value: 1_750_000, unit: "money", currency: "USD" }] },
        { where: "slides.4.blocks.2", values: [{ value: 450_000, unit: "money", currency: "USD" }] },
        { where: "slides.5.points.1", text: "We raised $3M from 12 SAFEs." },
      ],
    }, d);
    expect(issues).toEqual([
      { where: "slides.3.headline", words: WORDS },
      { where: "slides.3.notes", words: WORDS },
      { where: "slides.4.blocks.1", words: WORDS },
      { where: "slides.4.blocks.2", words: WORDS },
    ]);
    expect(WORDS).toBe("That number matches a figure in your cap table from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers.");
    expect(capTableIssueLines(issues.slice(0, 1))).toEqual([`slides.3.headline: ${WORDS}`]);
    expect(JSON.stringify(issues.map((i) => i.words))).not.toMatch(/\d|post money|diluted|SAFE|notes outstanding/i);
  });

  it("gives a member who may read the cap table the places too", async () => {
    const { d, rows } = deps(CAP, { canRead: async () => true });
    expect(await capTableIssues(ACME_MEMBER, { places: [text("Valued at $19.9M")] }, d)).toEqual([{ where: "answer", words: WORDS }]);
    expect(rows).toEqual([]);
  });

  it("never blocks a figure that was there before the write", async () => {
    const { d, reader } = deps();
    expect(await capTableIssues(ACME, { places: [text("Post money was $20M.")], before: [{ where: "answer", text: "We closed at $20M." }] }, d)).toEqual([]);
    expect(reader).not.toHaveBeenCalled();
  });
});

describe("for a person who can't read the cap table", () => {
  it("names no place, counts the refusal and writes an activity row; after 3 in an hour, a write with a new figure waits without a read", async () => {
    const { d, reader, rows, used } = deps();
    const write = { places: [{ where: "wins.1", text: "Nothing here" }, { where: "wins.2", text: "nineteen point nine million dollars" }] };
    for (let i = 0; i < 3; i++) expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([{ where: null, words: capTableHiddenWords("Carta") }]);
    expect(capTableIssueLines([{ where: null, words: CAP_HELD_WORDS }])).toEqual([CAP_HELD_WORDS]);
    expect(used.get("ten_acme:usr_member")).toBe(3);
    expect(rows).toEqual(Array(3).fill({ tenantId: "ten_acme", connectionId: "dcn_cap", by: "usr_member" }));
    const reads = reader.mock.calls.length;
    expect(await capTableIssues(ACME_MEMBER, { places: [text("$12.5M")] }, d)).toEqual([{ where: null, words: CAP_HELD_WORDS }]);
    expect(reader.mock.calls.length).toBe(reads);
    // A write with no figure that could match still goes through, and an admin is never held.
    expect(await capTableIssues(ACME_MEMBER, { places: [text("We passed $1M ARR")] }, d)).toEqual([]);
    expect(await capTableIssues(ACME, { places: [text("$12.5M")] }, d)).toEqual([]);
    expect(CAP_HELD_WORDS).toBe("These numbers can't be checked just now. Try again later, or ask an admin.");
    expect(capTableHiddenWords("Carta")).toBe("A number here matches a figure in your cap table from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers.");
  });

  it("counts with the shared limit and writes the row on the connection by default, with no figure on it", async () => {
    const db = new FakeFirestore();
    const ID = "dcn_cartacartacartacarta";
    const at = "2026-12-01T10:00:00.000Z";
    await createDataConnection(
      ACME,
      { id: ID, connectorId: "carta", method: "mcp_oauth", label: "Carta", account: "company.example", ownerUid: "usr_admin", grants: [], secrets: {}, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null, collect: freshCollect(at) },
      [{ kind: "connected", by: "usr_admin", at }],
      db,
    );
    const reader = vi.fn(async (): Promise<UseResult> => ({ reads: CAP.reads.map((r) => ({ ...r, connectionId: ID })), failed: [] }));
    const d: CapMatchDeps = { db, read: reader, log: vi.fn() };
    const write = { places: [text("Revenue is nineteen point nine million dollars")] };
    for (let i = 0; i < 3; i++) expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([{ where: null, words: capTableHiddenWords("Carta") }]);
    expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([{ where: null, words: CAP_HELD_WORDS }]);
    expect(reader).toHaveBeenCalledTimes(1);
    const rows = db.dump(DATA_CONNECTION_ACTIVITY).filter((r) => r.code === "cap_match");
    expect(rows.map((r) => ({ kind: r.kind, by: r.by, connectionId: r.connectionId }))).toEqual(Array(3).fill({ kind: "read", by: "usr_member", connectionId: ID }));
    expect(JSON.stringify(rows)).not.toMatch(/19|nineteen|million/);
    // An admin is still told the place.
    expect(await capTableIssues(ACME, write, d)).toEqual([{ where: "answer", words: WORDS }]);
  });

  it("counts nothing when nothing matches", async () => {
    const { d, rows, used } = deps();
    expect(await capTableIssues(ACME_MEMBER, { places: [text("$12.5M in bookings")] }, d)).toEqual([]);
    expect(used.size).toBe(0);
    expect(rows).toEqual([]);
  });
});

describe("the check's budget", () => {
  it("reads only when a place holds a new figure that could match", async () => {
    const { d, reader } = deps();
    await capTableIssues(ACME, { places: [{ where: "slides.1.headline", text: "Our traction" }, { where: "slides.1.blocks.1", values: [{ value: 5, unit: "count" }] }] }, d);
    await capTableIssues(ACME, { places: [text("We passed $1M ARR, 2 million bookings and 1,200 clinics.")] }, d);
    await capTableIssues(ACME, { places: [text("   ")] }, d);
    expect(reader).not.toHaveBeenCalled();
    await capTableIssues(ACME, { places: [text("$12.5M")] }, d);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("keeps a brand's figures in memory for a minute, for that brand only", async () => {
    let now = 1_000_000;
    const { d, reader } = deps(CAP, { now: () => now });
    for (let i = 0; i < 15; i++) expect(await capTableIssues({ ...ACME }, { places: [text(`Valued at $19.9M, take ${i}`)] }, d)).toEqual([{ where: "answer", words: WORDS }]);
    expect(reader).toHaveBeenCalledTimes(1);
    await capTableIssues(FERNHILL, { places: [text("$19.9M")] }, d);
    expect(reader).toHaveBeenCalledTimes(2);
    now += 60_000;
    await capTableIssues(ACME, { places: [text("$19.9M")] }, d);
    expect(reader).toHaveBeenCalledTimes(3);
  });

  it("checks or refuses each of 15 FAQ answers in a minute while YouGrow's own limit says busy, never letting one through unchecked", async () => {
    const busy: UseResult = { reads: [read("cap_totals", [{ m: { capFullyDiluted: 10_240_000 } }])], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "busy", stream: "round_values" }] };
    const { d, reader } = deps(busy);
    for (let i = 0; i < 15; i++) expect(await capTableIssues(ACME, { places: [{ where: "answer", text: `Our post money is $19.9M (${i})` }] }, d)).toEqual([{ where: null, words: CAP_UNCHECKED_WORDS }]);
    // Nothing partial is kept, so each write asks again.
    expect(reader).toHaveBeenCalledTimes(15);
    expect(CAP_UNCHECKED_WORDS).toBe("Cap table figures couldn't be checked just now. Try again in a minute.");
  });

  it("refuses when our own read fails, and lets the write through, with a log line of host and code, when the tool itself fails", async () => {
    const thrown = deps(async () => Promise.reject(new Error("firestore down")));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, thrown.d)).toEqual([{ where: null, words: CAP_UNCHECKED_WORDS }]);
    expect(thrown.d.log).toHaveBeenCalledWith(expect.any(String), { host: "unknown", code: "failed" });
    const down = deps({ reads: [], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "provider_error" }] });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, down.d)).toEqual([]);
    expect(down.d.log).toHaveBeenCalledWith(expect.any(String), { host: "mcp.app.carta.com", code: "provider_error" });
    // A stream the tool refuses leaves only its own figures unmatched: the rest still match.
    const partial = deps({ reads: CAP.reads, failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "role_refused", stream: "option_pool" }] });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, partial.d)).toEqual([{ where: "answer", words: WORDS }]);
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, partial.d)).toEqual([{ where: "answer", words: WORDS }]);
    expect(partial.reader).toHaveBeenCalledTimes(2);
    // No cap table connected: nothing to match.
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, deps({ reads: [], failed: [] }).d)).toEqual([]);
  });
});
