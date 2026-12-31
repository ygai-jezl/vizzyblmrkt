import { mondayOfWeek } from "@/lib/brandStrategy/monthRules";
import { addDays, dayStartInstant, isTimeZone, isoWeekOf, todayIn } from "@/lib/connectors/period";

/**
 * The weeks One number, one week counts (BRAND_RESULT_ENABLED): whole weeks, Monday to Sunday, in the
 * brand's own time zone. A week the clocks change is an hour shorter or longer, and is still one week.
 * Each is counted in the time zone the brand has then, so when it moves to another, the hours between
 * the two Mondays are in both weeks or in neither, once. Pure: the moment is always given.
 */
export interface ResultWeek {
  /** The ISO week: "2026-W52". */
  week: string;
  /** Its Monday and its Sunday, as days (YYYY-MM-DD). */
  from: string;
  to: string;
  /** The moment its Monday starts there and the moment the next one does, as toISOString writes them. `end` isn't in the week. */
  start: string;
  end: string;
  timeZone: string;
}

/**
 * A week is ready on the Wednesday after its Sunday: a tool that takes a day to finish its last day
 * has had it by then. Nine days before that Wednesday is the week's own Monday.
 */
const READY_AFTER_ITS_MONDAY = 9;

/** The brand's own time zone, or UTC while it has none that is known. */
export const zoneOf = (timeZone: string | null | undefined): string => (isTimeZone(timeZone) ? timeZone : "UTC");

export function weekOf(week: string, timeZone: string): ResultWeek {
  const from = mondayOfWeek(week);
  const startOf = (day: string) => new Date(dayStartInstant(day, timeZone)).toISOString();
  return { week, from, to: addDays(from, 6), start: startOf(from), end: startOf(addDays(from, 7)), timeZone };
}

/** The newest week that is ready to be counted. */
export function readyWeek(now: Date, timeZone: string): ResultWeek {
  return weekOf(isoWeekOf(addDays(todayIn(now, timeZone), -READY_AFTER_ITS_MONDAY)), timeZone);
}

/** The day a week can first be counted: the Wednesday after it. */
export const readyOn = (week: Pick<ResultWeek, "from">): string => addDays(week.from, READY_AFTER_ITS_MONDAY);

/** The last whole week, ready or not: "14 last week", beside something a brand could pick. */
export function lastWeek(now: Date, timeZone: string): ResultWeek {
  return weekOf(isoWeekOf(addDays(todayIn(now, timeZone), -7)), timeZone);
}

/** How many weeks a card looks back over. Older ones are kept. */
export const WEEKS_SHOWN = 12;

/** This many weeks up to one, oldest first, as ISO weeks. */
export function weeksTo(week: string, count: number): string[] {
  const monday = mondayOfWeek(week);
  return Array.from({ length: count }, (_, i) => isoWeekOf(addDays(monday, -7 * (count - 1 - i))));
}
