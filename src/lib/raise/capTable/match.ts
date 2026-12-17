import type { UseRead } from "@/lib/connectors/byUse";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { CAP_MEANINGS_MATCHED, capFiguresIn, capValuesOf, type CapValue } from "@/lib/raise/capFigures";

/**
 * The one place the cap table in application drafts uses the shared cap figure matcher
 * (src/lib/raise/capFigures.ts: currency, precision, number words), so a change to its signatures is
 * fixed here only. Application answers are where the cap table's figures are offered on purpose, so
 * they match every money figure the read gives, money raised among them, besides the figures the
 * matcher's own list holds. Pure, and reads nothing.
 */

export type { CapValue };

/** The figures an application answer's figures are matched against, from one read of the cap table across its lists. */
export function capAnswerValues(reads: ReadonlyArray<Pick<UseRead, "connector" | "rows">>, meanings: readonly MeaningKey[]): CapValue[] {
  const matched: readonly MeaningKey[] = CAP_MEANINGS_MATCHED;
  // Money the shared list leaves out on purpose for decks, such as money raised: offered here.
  const more = meanings.filter((m) => !matched.includes(m) && MEANINGS[m].unit === "money");
  const own = reads.flatMap((read) =>
    read.rows.flatMap((row) =>
      more.flatMap((meaning): CapValue[] => {
        const value = row.m[meaning];
        return typeof value === "number" && Number.isFinite(value) ? [{ meaning, connector: read.connector, money: true, currency: row.keys.currency ?? null, value }] : [];
      }),
    ),
  );
  return [...capValuesOf(reads), ...own];
}

/** Whether some words hold any figure at all: a digit, or a number in words ("ten million"). */
export function hasFigure(text: string): boolean {
  return /\p{N}|\b(?:hundred|thousand|million|billion|trillion|lakhs?|crores?)\b/iu.test(text);
}

/** Where some words hold one of those figures, in order. */
export function capSpansIn(text: string, values: readonly CapValue[]): Array<{ at: number; end: number }> {
  return capFiguresIn(text, values).map(({ at, end }) => ({ at, end }));
}
