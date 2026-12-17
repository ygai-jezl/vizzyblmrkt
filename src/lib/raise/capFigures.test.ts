import { describe, expect, it } from "vitest";
import type { UseRead } from "@/lib/connectors/byUse";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { CAP_MEANINGS_MATCHED, capFiguresIn, capPlaceMatches, capValueMatch, capValuesOf, type CapPlace } from "./capFigures";

// A made up company's cap table, as readByUse gives it.
function read(stream: string, rows: Array<{ keys?: Record<string, string | null>; m: Partial<Record<MeaningKey, number | null>> }>): UseRead {
  return { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream, from: "live", period: null, rows: rows.map((r) => ({ keys: r.keys ?? {}, m: r.m })), more: false, notes: [], meanings: {} };
}
const READS: UseRead[] = [
  read("cap_totals", [{ m: { capFullyDiluted: 10_000_000 } }]),
  read("share_classes", [{ m: { capAuthorizedShares: 8_000 } }]),
  read("option_pool", [{ m: { capPoolReserved: 1_200_000, capPoolAvailable: 40_000 } }, { m: { capPoolReserved: 260_000, capPoolAvailable: 10_000 } }]),
  read("valuations", [{ keys: { currency: "USD" }, m: { capFmvPerShare: 0.5012 } }]),
  read("rounds", [{ keys: { currency: "USD" }, m: { capCashRaised: 1_500_000 } }]),
  read("round_values", [{ keys: { currency: "USD" }, m: { capPostMoney: 19_850_000 } }]),
  read("convertibles", [
    { keys: { currency: "GBP" }, m: { capNotesOutstanding: 250_000, capSafeCount: 12 } },
    { keys: { currency: "USD" }, m: { capConvertiblesInvested: 1_750_000 } },
  ]),
];
const VALUES = capValuesOf(READS);

const text = (t: string): CapPlace => ({ where: "answer", text: t });
const kinds = (t: string) => capPlaceMatches([text(t)], [], VALUES).map((m) => m.meaning);

describe("the cap figures matched", () => {
  it("are every cap figure but money raised and the count of SAFEs, with small counts left out and the pool's totals added", () => {
    expect(CAP_MEANINGS_MATCHED).not.toContain("capCashRaised");
    expect(CAP_MEANINGS_MATCHED).not.toContain("capSafeCount");
    expect(CAP_MEANINGS_MATCHED).toEqual(expect.arrayContaining(["capConvertiblesInvested", "capNotesOutstanding", "capPostMoney", "capFmvPerShare"]));
    const kept = VALUES.map((v) => `${v.meaning}:${v.value}`);
    expect(kept).not.toContain("capAuthorizedShares:8000");
    expect(kept).not.toContain("capCashRaised:1500000");
    expect(kept).not.toContain("capSafeCount:12");
    expect(kept).toEqual(expect.arrayContaining(["capPoolReserved:1460000", "capPoolAvailable:50000", "capConvertiblesInvested:1750000", "capNotesOutstanding:250000"]));
  });
});

describe("matching figures against the cap figures", () => {
  it("matches a figure at the precision it is written, never a coarser guess", () => {
    expect(kinds("We closed at $20M post.")).toEqual(["capPostMoney"]);
    expect(kinds("Valued at $19.9M.")).toEqual(["capPostMoney"]);
    expect(kinds("We were valued at $19,850,000.")).toEqual(["capPostMoney"]);
    expect(kinds("twenty million")).toEqual(["capPostMoney"]);
    expect(kinds("Valued at $19M.")).toEqual([]);
    expect(kinds("Valued at $20,000,000.")).toEqual([]);
    expect(kinds("$20MM, as a banker writes it")).toEqual(["capPostMoney"]);
    expect(kinds("2e7")).toEqual(["capPostMoney"]);
  });

  it("reads a figure however it is written: suffixes, words, separators and scientific notation", () => {
    for (const t of ["$20mn", "$20mln", "USD 19.85m", "$19,850k", "1.985e7 dollars", "nineteen point eight five million", "$0.02bn"]) expect(kinds(t), t).toEqual(["capPostMoney"]);
    expect(kinds("ten million shares")).toEqual(["capFullyDiluted"]);
    expect(kinds("one point four six million shares in the pool")).toEqual(["capPoolReserved"]);
  });

  it("matches money only in its own currency or with none shown, and a count only with none", () => {
    expect(kinds("£20M")).toEqual([]);
    expect(kinds("C$20M")).toEqual([]);
    expect(kinds("USD 20M")).toEqual(["capPostMoney"]);
    expect(kinds("Notes of £250k")).toEqual(["capNotesOutstanding"]);
    expect(kinds("Notes of 250,000")).toEqual(["capNotesOutstanding"]);
    expect(kinds("Notes of $250k")).toEqual([]);
    expect(kinds("10 million shares")).toEqual(["capFullyDiluted"]);
    expect(kinds("$10M")).toEqual([]);
  });

  it("matches the terms: money in SAFEs and notes, and notes outstanding", () => {
    expect(kinds("We hold $1.75M in SAFEs.")).toEqual(["capConvertiblesInvested"]);
    expect(kinds("one point seven five million in convertibles")).toEqual(["capConvertiblesInvested"]);
    expect(kinds("£0.25M of notes")).toEqual(["capNotesOutstanding"]);
  });

  it("matches a price per share only exactly, with a currency", () => {
    expect(kinds("Our last price was $0.5012 a share.")).toEqual(["capFmvPerShare"]);
    expect(kinds("Our last price was $0.50 a share.")).toEqual([]);
    expect(kinds("Our last price was 0.5012 a share.")).toEqual([]);
  });

  it("leaves out money raised, the count of SAFEs, small counts, percents, years and dates", () => {
    expect(kinds("We raised $1.5M.")).toEqual([]);
    expect(kinds("We have 12 SAFEs and 8,000 authorized shares.")).toEqual([]);
    expect(kinds("Founders hold 62%, sixty two percent.")).toEqual([]);
    expect(kinds("Since 2019, and on 26 Nov 2025, a million shops.")).toEqual([]);
  });

  it("matches the pool as each plan and as its total", () => {
    expect(kinds("A pool of 1,200,000 shares")).toEqual(["capPoolReserved"]);
    expect(kinds("A pool of 1.46 million shares")).toEqual(["capPoolReserved"]);
    expect(kinds("50,000 options left")).toEqual(["capPoolAvailable"]);
  });

  it("checks numbers typed, in a series or charted exactly, with their unit and currency, the terms among them", () => {
    const m = capPlaceMatches(
      [
        { where: "slides.2.blocks.1", values: [{ value: 19_850_000, unit: "money", currency: "USD" }] },
        { where: "slides.2.blocks.2", values: [{ value: 20_000_000, unit: "money", currency: "USD" }] },
        { where: "slides.3.blocks.1.series", values: [{ value: 9 }, { value: 10_000_000, unit: "count" }] },
        { where: "slides.4.blocks.1", values: [{ value: 19_850_000, unit: "money", currency: "GBP" }] },
        { where: "slides.5.blocks.1", values: [{ value: 10_000_000, unit: "percent" }, { value: null }] },
        { where: "slides.6.blocks.1", values: [{ value: 1_750_000, unit: "money", currency: "USD" }] },
        { where: "slides.6.blocks.2", values: [{ value: 3, unit: "count" }, { value: 250_000, unit: "money", currency: "GBP" }] },
        { where: "slides.7.blocks.1", values: [{ value: 1_500_000, unit: "money", currency: "USD" }, { value: 12, unit: "count" }] },
      ],
      [],
      VALUES,
    );
    expect(m.map((x) => [x.where, x.meaning])).toEqual([
      ["slides.2.blocks.1", "capPostMoney"],
      ["slides.3.blocks.1.series", "capFullyDiluted"],
      ["slides.6.blocks.1", "capConvertiblesInvested"],
      ["slides.6.blocks.2", "capNotesOutstanding"],
    ]);
    expect(capValueMatch({ value: 250_000, unit: "money", currency: "GBP" }, VALUES)?.meaning).toBe("capNotesOutstanding");
    expect(capValueMatch({ value: 1_500_000, unit: "money", currency: "USD" }, VALUES)).toBeNull();
  });

  it("never matches a figure that was there before the write", () => {
    expect(capPlaceMatches([text("Post money was $20M.")], [{ where: "answer", text: "We closed at $20M." }], VALUES)).toEqual([]);
    expect(capPlaceMatches([{ where: "slides.1.blocks.1", values: [{ value: 19_850_000, unit: "money", currency: "USD" }] }], [{ where: "slides.1.blocks.1", values: [{ value: 19_850_000 }] }], VALUES)).toEqual([]);
    expect(capPlaceMatches([text("Post money was $20M and the pool 1.46 million.")], [text("We closed at $20M.")], VALUES).map((x) => x.meaning)).toEqual(["capPoolReserved"]);
  });

  it("finds where each matching figure is in some words, for a caller that shows them", () => {
    const t = "Post money $19.9M, $1.5M raised, a pool of 1.46 million and twenty million again.";
    const found = capFiguresIn(t, VALUES);
    expect(found.map((f) => [t.slice(f.at, f.end), f.meaning, f.connector])).toEqual([
      ["$19.9M", "capPostMoney", "Carta"],
      ["1.46 million", "capPoolReserved", "Carta"],
      ["twenty million", "capPostMoney", "Carta"],
    ]);
    expect(capFiguresIn(t, [])).toEqual([]);
  });
});
