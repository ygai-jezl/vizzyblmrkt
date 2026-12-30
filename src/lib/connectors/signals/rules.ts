import { stillShown } from "@/lib/loops/picks/cutoff";
import type { DataSignal, DataSignalRule } from "@/lib/types/dataSignal";
import type { RuleNumbers } from "@/lib/types/ruleNumbers";

/**
 * The numbers the rules in ./detect.ts use, and the one of each that a brand may change from its
 * team's own answers (SIGNAL_CUTOFF_LEARNING_ENABLED, Work task 53): the impressions a search needs,
 * or the clicks a page lost. The rest are the same for every brand. Pure and client safe.
 */
export const RULES = {
  rising: { days: 14, minImpressions: 50, factor: 2, newImpressions: 80, minDaysSeen: 4 },
  losing: { days: 28, minClicks: 40, dropShare: 0.4, minDrop: 20 },
  reach: { minPosition: 5, maxPosition: 20, minImpressions: 100 },
} as const;

/** YouGrow's own number for the one a brand may change. */
export const OWN_CUTOFF: Record<DataSignalRule, number> = {
  rising_search: RULES.rising.minImpressions,
  losing_page: RULES.losing.minDrop,
  within_reach: RULES.reach.minImpressions,
};

/** The number in use: the one an admin accepted, never lower than YouGrow's own. */
export function cutoffNow(rule: DataSignalRule, numbers: RuleNumbers["signals"] | null): number {
  return Math.max(OWN_CUTOFF[rule], numbers?.[rule] ?? 0);
}

/** A suggestion's number to hold beside it, or null when it has none: impressions, or the clicks a page lost. */
export function comparedNumber(s: Pick<DataSignal, "rule"> & { numbers: Partial<Record<string, number>> | null; before?: Partial<Record<string, number>> | null }): number | null {
  if (s.rule !== "losing_page") return s.numbers?.searchImpressions ?? null;
  const now = s.numbers?.searchClicks;
  const before = s.before?.searchClicks;
  return now === undefined || before === undefined ? null : before - now;
}

/**
 * Whether a suggestion stays back: it is under the number this brand accepted, isn't one of the few
 * that still show (stillShown, so the number can come back down), and isn't already waiting for
 * someone: accepting a number takes away nothing a person can see.
 */
export function heldBack(s: { id: string; rule: DataSignalRule; at: number }, numbers: RuleNumbers["signals"] | null, waiting: ReadonlySet<string>): boolean {
  return s.at < cutoffNow(s.rule, numbers) && !stillShown(s.id) && !waiting.has(s.id);
}
