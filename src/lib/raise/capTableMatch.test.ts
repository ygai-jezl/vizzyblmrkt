import { describe, expect, it, vi } from "vitest";
import type { UseRead, UseResult } from "@/lib/connectors/byUse";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { ACME } from "@/lib/raise/docs/testing/fixtures";
import { capTableIssueLines, capTableIssues, capTableWords, type CapPlace } from "./capTableMatch";

// A made up company's cap table, as readByUse gives it.
function read(stream: string, rows: Array<{ keys?: Record<string, string | null>; m: Partial<Record<MeaningKey, number | null>> }>): UseRead {
  return { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream, from: "live", period: null, rows: rows.map((r) => ({ keys: r.keys ?? {}, m: r.m })), more: false, notes: [], meanings: {} };
}
const CAP: UseResult = {
  reads: [
    read("cap_totals", [{ m: { capFullyDiluted: 10_000_000 } }]),
    read("rounds", [{ keys: { currency: "USD" }, m: { capCashRaised: 1_500_000 } }]),
    read("round_values", [{ keys: { currency: "USD" }, m: { capPostMoney: 19_850_000 } }]),
    read("convertibles", [{ keys: { currency: "USD" }, m: { capConvertiblesInvested: 1_750_000, capNotesOutstanding: 400_000, capSafeCount: 12 } }]),
  ],
  failed: [],
};

const ctx = () => ({ ...ACME });
const check = (places: CapPlace[], before: CapPlace[] = [], result: UseResult = CAP) => capTableIssues(ctx(), { places, before }, { read: async () => result });
const text = (t: string): CapPlace => ({ where: "answer", text: t });
const WORDS = "That number matches a figure in your cap table from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers.";

describe("the cap table check on a write", () => {
  it("names each place that holds a new cap figure, in the same words whichever figure it is, and never the figure", async () => {
    const issues = await check([
      { where: "slides.3.headline", text: "Valued at $19.9M" },
      { where: "slides.3.notes", text: "Fully diluted, 10,000,000 shares." },
      { where: "slides.4.blocks.1", values: [{ value: 1_750_000, unit: "money", currency: "USD" }] },
      { where: "slides.4.blocks.2", values: [{ value: 1, unit: "count" }, { value: 400_000, unit: "money", currency: "USD" }] },
      { where: "slides.5.points.1", text: "We raised $1.5M from 12 SAFEs." },
    ]);
    expect(issues).toEqual([
      { where: "slides.3.headline", words: WORDS },
      { where: "slides.3.notes", words: WORDS },
      { where: "slides.4.blocks.1", words: WORDS },
      { where: "slides.4.blocks.2", words: WORDS },
    ]);
    expect(capTableWords("Carta")).toBe(WORDS);
    expect(capTableIssueLines(issues.slice(0, 1))).toEqual([`slides.3.headline: ${WORDS}`]);
    expect(JSON.stringify(issues.map((i) => i.words))).not.toMatch(/\d|post money|diluted|SAFE|notes outstanding/i);
  });

  it("never blocks a figure that was there before the write", async () => {
    expect(await check([text("Post money was $20M.")], [{ where: "answer", text: "We closed at $20M." }])).toEqual([]);
  });

  it("matches nothing when no connection gives a cap table, or the read fails, and says so in one line of host and code", async () => {
    expect(await check([text("$20M")], [], { reads: [], failed: [] })).toEqual([]);
    const log = vi.fn();
    expect(await capTableIssues(ctx(), { places: [text("$20M")] }, { read: async () => ({ reads: [], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "rate_limited" }] }), log })).toEqual([]);
    expect(log).toHaveBeenCalledWith(expect.any(String), { host: "mcp.app.carta.com", code: "rate_limited" });
    const thrown = vi.fn();
    expect(await capTableIssues(ctx(), { places: [text("$20M")] }, { read: async () => Promise.reject(new Error("down")), log: thrown })).toEqual([]);
    expect(thrown).toHaveBeenCalledWith(expect.any(String), { host: "unknown", code: "failed" });
  });

  it("still matches what was read when one stream of the cap table failed, and logs the one that failed", async () => {
    const log = vi.fn();
    const partial: UseResult = { reads: CAP.reads.filter((r) => r.stream === "round_values"), failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "rate_limited", stream: "valuations" }] };
    expect(await capTableIssues(ctx(), { places: [text("$20M")] }, { read: async () => partial, log })).toEqual([{ where: "answer", words: WORDS }]);
    expect(log).toHaveBeenCalledWith(expect.any(String), { host: "mcp.app.carta.com", code: "rate_limited" });
  });

  it("reads once for one request, and never for a write with no figures to check", async () => {
    const reader = vi.fn(async () => CAP);
    const one = ctx();
    await capTableIssues(one, { places: [text("$20M")] }, { read: reader });
    await capTableIssues(one, { places: [text("$19.9M")] }, { read: reader });
    await capTableIssues(ctx(), { places: [text("   ")] }, { read: reader });
    expect(reader).toHaveBeenCalledTimes(1);
  });
});
