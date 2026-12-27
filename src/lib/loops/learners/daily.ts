/** The least time between two runs, so one late in the evening and one early the next morning don't both happen. */
const GAP_MS = 12 * 3_600_000;

/**
 * Whether something the loops lane does for a brand once a day is due: once a UTC day, at least
 * GAP_MS after the last. It goes by the day, not by 24 hours, so it stays daily however often the
 * page of brands comes round. Pure.
 */
export function dueToday(last: string | undefined, now: Date): boolean {
  if (!last) return true;
  const at = Date.parse(last);
  if (!Number.isFinite(at)) return true;
  return last.slice(0, 10) !== now.toISOString().slice(0, 10) && now.getTime() - at >= GAP_MS;
}
