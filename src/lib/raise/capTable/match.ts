import type { UseRead } from "@/lib/connectors/byUse";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { CAP_MEANINGS_MATCHED, capCouldMatch, capFiguresIn, capValuesOf, type CapValue } from "@/lib/raise/capFigures";

/**
 * The one place the cap table in application drafts uses the shared cap figure matcher
 * (src/lib/raise/capFigures.ts: currency, precision, number words), so a change to its signatures is
 * fixed here only. Application answers are where the cap table's figures are offered on purpose, so
 * they match every figure the read gives: every row (`all`), not only today's, since an application
 * asks about past rounds too, and money raised in each round, which the matcher's own list leaves
 * out. Pure, and reads nothing.
 */

export type { CapValue };

/** The figures an application answer's figures are matched against, from one read of the cap table across its lists. */
export function capAnswerValues(reads: ReadonlyArray<Pick<UseRead, "connectionId" | "connector" | "rows">>, meanings: readonly MeaningKey[]): CapValue[] {
  const matched: readonly MeaningKey[] = CAP_MEANINGS_MATCHED;
  // Money the shared list leaves out on purpose for decks, such as money raised: offered here.
  const more = meanings.filter((m) => !matched.includes(m) && MEANINGS[m].unit === "money");
  const own = reads.flatMap((read) =>
    read.rows.flatMap((row) =>
      more.flatMap((meaning): CapValue[] => {
        const value = row.m[meaning];
        return typeof value === "number" && Number.isFinite(value) ? [{ meaning, connector: read.connector, connectionId: read.connectionId, money: true, currency: row.keys.currency ?? null, value }] : [];
      }),
    ),
  );
  const out = capValuesOf(reads, { all: true });
  for (const v of own) if (!out.some((o) => o.meaning === v.meaning && o.value === v.value && o.currency === v.currency)) out.push(v);
  return out;
}

/** Whether some words hold a figure that could match a cap figure, with none read: kept out of search when the cap table couldn't be read. */
export function couldHoldCapFigure(text: string): boolean {
  return capCouldMatch([{ where: "answer", text }]);
}

/** Where some words hold one of those figures, in order. */
export function capSpansIn(text: string, values: readonly CapValue[]): Array<{ at: number; end: number }> {
  return capFiguresIn(text, values).map(({ at, end }) => ({ at, end }));
}

const SPACE = /[\s\u00a0\u202f]+/gu;

/**
 * Where some words hold a figure exactly as the application's list printed it ("CHF 1,500,000",
 * "₹15,00,000", "4"), any run of spaces matching any other, and never inside a longer number. So a
 * figure copied from the list is always known, in any currency or grouping, whatever the shared
 * matcher reads.
 */
export function capShownSpansIn(text: string, shown: readonly string[]): Array<{ at: number; end: number }> {
  const out: Array<{ at: number; end: number }> = [];
  for (const s of new Set(shown.map((x) => x.trim()).filter(Boolean))) {
    const body = s
      .split(SPACE)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[\\s\\u00a0\\u202f]+");
    const re = new RegExp(`(?<![\\p{N}])(?<![\\p{N}][.,])${body}(?![\\p{N}])(?![.,]\\p{N})`, "gu");
    for (const m of text.matchAll(re)) out.push({ at: m.index!, end: m.index! + m[0].length });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Whether a figure the list printed is one that holds an answer out of brand search when copied:
 * by the shared matcher's own rules (two significant digits, money with a currency, or a count of
 * 10,000 or more), read from the figure as printed or from its value. "4" share classes never holds
 * "4 clinics"; "$0" never holds.
 */
export function capShownHolds(o: { shown: string; value: number; money: boolean; currency: string | null }): boolean {
  if (!(o.value > 0)) return false;
  return couldHoldCapFigure(o.shown) || capCouldMatch([{ where: "figure", values: [{ value: o.value, ...(o.money ? { unit: "money", currency: o.currency } : {}) }] }]);
}
