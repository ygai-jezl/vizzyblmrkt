import type { WeekTrace } from "@/lib/results/cameFrom";
import type { WeekCount, WeekMissing } from "@/lib/results/count";
import type { ResultNumber } from "./brandResult";

/**
 * A brand's one number in one week, as it was counted (BRAND_RESULT_ENABLED, `result_weeks`), with
 * what went out that week and what came from it. One row for each number in each week: a new pick
 * starts rows of its own, and the old ones keep what they counted.
 *
 * Counts, and the titles of the brand's own work: never who signed up, paid, clicked or picked it.
 */
export interface ResultWeekDoc extends WeekTrace {
  /** resultWeekId (src/lib/tenant/resultWeeks.ts). */
  id: string;
  tenantId: string;
  /** The ISO week, its Monday and its Sunday, and the time zone it was counted in. */
  week: string;
  from: string;
  to: string;
  timeZone: string;
  /** The number, and what screens called it and said it came from at the time. */
  number: ResultNumber;
  name: string;
  source: string;
  /**
   * For a number from a tool: which of the accounts its connection has read this is from
   * (CollectState.gen), so that Change property deletes the weeks of the one before.
   */
  gen?: number;
  /** `waiting` until it is counted, or its tool has had its chances. `kept` is for good: it never changes again. */
  state: "waiting" | "kept";
  /** How many times it has waited a day for its tool. */
  waits: number;
  /** When it is looked at again, while it waits. */
  retryAt: string | null;
  /** Null while it waits, and for good when its tool couldn't be read. */
  value: number | null;
  /**
   * The number as its tool gave it, on a row that waits only for what brought it: what is kept if the
   * tool can't be read again. Null once it is kept.
   */
  held?: Omit<Extract<WeekCount, { state: "counted" }>, "state"> | null;
  /** For money. */
  currency?: string;
  /** The day counting could start, when that is part way through the week. */
  countedFrom?: string;
  /** The time zone of the tool's days, when they start at other moments than the brand's. */
  toolZone?: string;
  /** The tool says its own number isn't exact. */
  inexact?: true;
  /** For an action with none in the week: the day of the last one before it, or null for none in the 3 months before. */
  lastOn?: string | null;
  /** The tool that couldn't be read, and when it was looked at. Null on a row that only waits for YouGrow itself. */
  missing: (WeekMissing & { at: string }) | null;
  createdAt: string;
  updatedAt: string;
}
