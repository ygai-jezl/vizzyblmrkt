import { describe, expect, it, vi } from "vitest";
import type { UseRead, UseResult } from "@/lib/connectors/byUse";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { ACME } from "@/lib/raise/docs/testing/fixtures";
import { capTableIssueLines, capTableIssues, type CapPlace } from "./capTableMatch";

// A made up company's cap table, as readByUse gives it.
function read(stream: string, rows: Array<{ keys?: Record<string, string | null>; m: Partial<Record<MeaningKey, number | null>> }>): UseRead {
  return { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream, from: "live", period: null, rows: rows.map((r) => ({ keys: r.keys ?? {}, m: r.m })), more: false, notes: [], meanings: {} };
}
const CAP: UseResult = {
  reads: [
    read("cap_totals", [{ m: { capFullyDiluted: 10_000_000 } }]),
    read("share_classes", [{ m: { capAuthorizedShares: 8_000 } }]),
    read("option_pool", [{ m: { capPoolReserved: 1_200_000, capPoolAvailable: 40_000 } }, { m: { capPoolReserved: 260_000, capPoolAvailable: 10_000 } }]),
    read("valuations", [{ keys: { currency: "USD" }, m: { capFmvPerShare: 0.5012 } }]),
    read("rounds", [{ keys: { currency: "USD" }, m: { capCashRaised: 1_500_000 } }]),
    read("round_values", [{ keys: { currency: "USD" }, m: { capPostMoney: 19_850_000 } }]),
    read("convertibles", [{ keys: { currency: "GBP" }, m: { capNotesOutstanding: 250_000, capSafeCount: 12 } }]),
  ],
  failed: [],
};

const ctx = () => ({ ...ACME });
const check = (places: CapPlace[], before: CapPlace[] = [], result: UseResult = CAP) => capTableIssues(ctx(), { places, before }, { read: async () => result });
const text = (t: string): CapPlace => ({ where: "answer", text: t });
const kinds = async (t: string) => (await check([text(t)])).map((i) => i.meaning);

describe("matching the brand's own cap table figures", () => {
  it("matches a figure at the precision it is written, never a coarser guess", async () => {
    expect(await kinds("We closed at $20M post.")).toEqual(["capPostMoney"]);
    expect(await kinds("Valued at $19.9M.")).toEqual(["capPostMoney"]);
    expect(await kinds("We were valued at $19,850,000.")).toEqual(["capPostMoney"]);
    expect(await kinds("twenty million")).toEqual(["capPostMoney"]);
    expect(await kinds("Valued at $19M.")).toEqual([]);
    expect(await kinds("Valued at $20,000,000.")).toEqual([]);
    expect(await kinds("$20MM, as a banker writes it")).toEqual(["capPostMoney"]);
    expect(await kinds("2e7")).toEqual(["capPostMoney"]);
  });

  it("reads a figure however it is written: suffixes, words, separators and scientific notation", async () => {
    for (const t of ["$20mn", "$20mln", "USD 19.85m", "$19,850k", "1.985e7 dollars", "nineteen point eight five million", "$0.02bn"]) expect(await kinds(t), t).toEqual(["capPostMoney"]);
    expect(await kinds("ten million shares")).toEqual(["capFullyDiluted"]);
    expect(await kinds("one point four six million shares in the pool")).toEqual(["capPoolReserved"]);
  });

  it("still matches what was read when one stream of the cap table failed, and logs the one that failed", async () => {
    const log = vi.fn();
    const partial: UseResult = { reads: CAP.reads.filter((r) => r.stream === "round_values"), failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "rate_limited", stream: "valuations" }] };
    expect((await capTableIssues(ctx(), { places: [text("$20M")] }, { read: async () => partial, log })).map((i) => i.meaning)).toEqual(["capPostMoney"]);
    expect(log).toHaveBeenCalledWith(expect.any(String), { host: "mcp.app.carta.com", code: "rate_limited" });
  });

  it("matches money only in its own currency or with none shown, and a count only with none", async () => {
    expect(await kinds("£20M")).toEqual([]);
    expect(await kinds("C$20M")).toEqual([]);
    expect(await kinds("USD 20M")).toEqual(["capPostMoney"]);
    expect(await kinds("Notes of £250k")).toEqual(["capNotesOutstanding"]);
    expect(await kinds("Notes of 250,000")).toEqual(["capNotesOutstanding"]);
    expect(await kinds("Notes of $250k")).toEqual([]);
    expect(await kinds("10 million shares")).toEqual(["capFullyDiluted"]);
    expect(await kinds("$10M")).toEqual([]);
  });

  it("matches a price per share only exactly, with a currency", async () => {
    expect(await kinds("Our last price was $0.5012 a share.")).toEqual(["capFmvPerShare"]);
    expect(await kinds("Our last price was $0.50 a share.")).toEqual([]);
    expect(await kinds("Our last price was 0.5012 a share.")).toEqual([]);
  });

  it("leaves out money raised, the count of SAFEs, small counts, percents, years and dates", async () => {
    expect(await kinds("We raised $1.5M.")).toEqual([]);
    expect(await kinds("We have 12 SAFEs and 8,000 authorized shares.")).toEqual([]);
    expect(await kinds("Founders hold 62%, sixty two percent.")).toEqual([]);
    expect(await kinds("Since 2019, and on 26 Nov 2025, a million shops.")).toEqual([]);
  });

  it("matches the pool as each plan and as its total", async () => {
    expect(await kinds("A pool of 1,200,000 shares")).toEqual(["capPoolReserved"]);
    expect(await kinds("A pool of 1.46 million shares")).toEqual(["capPoolReserved"]);
    expect(await kinds("50,000 options left")).toEqual(["capPoolAvailable"]);
  });

  it("checks numbers typed or charted exactly, with their unit and currency", async () => {
    const issues = await check([
      { where: "slides.2.blocks.1", values: [{ value: 19_850_000, unit: "money", currency: "USD" }] },
      { where: "slides.2.blocks.2", values: [{ value: 20_000_000, unit: "money", currency: "USD" }] },
      { where: "slides.3.blocks.1.series", values: [{ value: 9 }, { value: 10_000_000, unit: "count" }] },
      { where: "slides.4.blocks.1", values: [{ value: 19_850_000, unit: "money", currency: "GBP" }] },
      { where: "slides.5.blocks.1", values: [{ value: 10_000_000, unit: "percent" }, { value: null }] },
    ]);
    expect(issues.map((i) => [i.where, i.meaning])).toEqual([
      ["slides.2.blocks.1", "capPostMoney"],
      ["slides.3.blocks.1.series", "capFullyDiluted"],
    ]);
  });

  it("never blocks a figure that was there before the write", async () => {
    expect(await check([text("Post money was $20M.")], [{ where: "answer", text: "We closed at $20M." }])).toEqual([]);
    expect(await check([{ where: "slides.1.blocks.1", values: [{ value: 19_850_000, unit: "money", currency: "USD" }] }], [{ where: "slides.1.blocks.1", values: [{ value: 19_850_000 }] }])).toEqual([]);
    expect(await check([text("Post money was $20M and the pool 1.46 million.")], [text("We closed at $20M.")]).then((i) => i.map((x) => x.meaning))).toEqual(["capPoolReserved"]);
  });

  it("names the place and the kind of figure in plain words, and never a figure", async () => {
    const issues = await check([{ where: "slides.3.headline", text: "Valued at $19.9M" }, { where: "slides.3.notes", text: "Fully diluted, 10,000,000 shares." }]);
    expect(capTableIssueLines(issues)).toEqual([
      "slides.3.headline: That's your post money valuation from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers.",
      "slides.3.notes: That's your fully diluted shares from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers.",
    ]);
    expect(JSON.stringify(issues.map((i) => [i.meaning, i.words]))).not.toMatch(/\d/);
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

  it("reads once for one request, and never for a write with no figures to check", async () => {
    const reader = vi.fn(async () => CAP);
    const one = ctx();
    await capTableIssues(one, { places: [text("$20M")] }, { read: reader });
    await capTableIssues(one, { places: [text("$19.9M")] }, { read: reader });
    await capTableIssues(ctx(), { places: [text("   ")] }, { read: reader });
    expect(reader).toHaveBeenCalledTimes(1);
  });
});
