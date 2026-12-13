/**
 * The days a live read covers, worked out the way each provider's own report does (Connectors 1
 * follow-ups). Vizzy and people ask for a named period; the connector's hook turns it into days in
 * the provider's time zone, ending on the provider's last complete day, and every answer says
 * which days it read in plain words. Pure: no clock, no network.
 *
 * - A day is YYYY-MM-DD in the stream's time zone (Search Console: Pacific time; Cloudflare: UTC;
 *   Google Analytics: the property's own zone, which Google names in each answer).
 * - "today" in a zone comes from Intl.DateTimeFormat, never from the server's own zone.
 * - Words are built without dashes (house style): "24 Oct to 20 Nov 2026, Pacific time".
 */

export const LIVE_PERIODS = ["yesterday", "last_7_days", "last_28_days", "last_90_days"] as const;
export type LivePeriod = (typeof LIVE_PERIODS)[number];

/** How many days each named period covers. */
export const PERIOD_DAYS: Readonly<Record<LivePeriod, number>> = { yesterday: 1, last_7_days: 7, last_28_days: 28, last_90_days: 90 };

/** What a read asks for: a named period, or explicit inclusive days. */
export interface ReadAsk {
  period?: LivePeriod;
  from?: string;
  to?: string;
}

/** The days a read covered, as a hook reports them. */
export interface ReadPeriod {
  from: string;
  to: string;
  /** An IANA time zone ("America/Los_Angeles", "UTC"), or null when the provider didn't name one. */
  timeZone: string | null;
  /** The last day whose numbers are final, by the provider's usual delay; null when unknown. */
  finalThrough: string | null;
}

/** ReadPeriod with the days in words, as answers carry it. */
export interface PeriodAnswer extends ReadPeriod {
  words: string;
}

const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** True for a real calendar day written YYYY-MM-DD. */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** The day n days after (or before, for negative n) a day. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** How many days from `from` to `to`, both included. */
export function daysIn(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** "2026-W47": the ISO week a day falls in (weeks start on Monday; week 1 holds the year's first Thursday). */
export function isoWeekOf(day: string): string {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** How many calendar months from `from`'s month to `to`'s, both included. */
export function monthsIn(from: string, to: string): number {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + (Number(to.slice(5, 7)) - Number(from.slice(5, 7))) + 1;
}

/** The first day of a day's month. */
export const monthStart = (day: string): string => `${day.slice(0, 7)}-01`;

/** The last day of a day's month. */
export function monthEnd(day: string): string {
  const d = new Date(`${monthStart(day)}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

/**
 * The whole calendar months a read by month covers, since a provider counts a month as a whole
 * (Stripe snaps a month read to its months): from the first day of `from`'s month to the last day
 * of `to`'s month when that month is over by `lastComplete`, else to the end of the month before.
 * `changed` when the days differ from those given; `empty` when no whole month is left.
 */
export function wholeMonths(from: string, to: string, lastComplete: string): { from: string; to: string; changed: boolean; empty: boolean } {
  const start = monthStart(from);
  const end = monthEnd(to) <= lastComplete ? monthEnd(to) : addDays(monthStart(to), -1);
  return { from: start, to: end, changed: start !== from || end !== to, empty: start > end };
}

/** A read by month moved to whole months, as a note: "Stripe counts whole months, so this read covers 1 Dec 2025 to 30 Nov 2026." */
export function wholeMonthsNote(provider: string, from: string, to: string): string {
  return `${provider} counts whole months, so this read covers ${rangeWords(from, to)}.`;
}

/** The later of two days. */
export const laterDay = (a: string, b: string) => (a > b ? a : b);
/** The earlier of two days. */
export const earlierDay = (a: string, b: string) => (a < b ? a : b);

/** True when Intl knows the zone. */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The day it is now in a time zone, YYYY-MM-DD. */
export function todayIn(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const QUARTER_HOUR = 15 * 60_000;

/**
 * The moment a day starts in a zone, as a UTC instant with no fraction (2026-11-01T00:00:00Z in
 * UTC): the first quarter hour whose day there is that day. Every zone's offset and clock change
 * falls on a quarter hour, so this holds where a day starts at 01:00 after clocks go forward.
 */
export function dayStartInstant(day: string, timeZone: string): string {
  // No zone is more than 14 hours ahead of UTC, so the day can't start earlier than this.
  const earliest = Date.parse(`${day}T00:00:00Z`) - 14 * 3_600_000;
  for (let t = earliest; t < earliest + 40 * 3_600_000; t += QUARTER_HOUR) {
    if (todayIn(new Date(t), timeZone) >= day) return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
  }
  return `${day}T00:00:00Z`;
}

/** The last second of a day in a zone, as a UTC instant (2026-11-30T23:59:59Z in UTC). */
export function dayEndInstant(day: string, timeZone: string): string {
  return new Date(Date.parse(dayStartInstant(addDays(day, 1), timeZone)) - 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

const UTC_ZONES: ReadonlySet<string> = new Set(["UTC", "Etc/UTC", "Etc/GMT", "GMT", "Etc/UCT", "UCT", "Etc/Universal", "Universal", "Etc/Zulu", "Zulu"]);

/** A time zone as people say it: "Pacific time", "UTC", "Central European time". */
export function zoneWords(timeZone: string | null): string {
  if (!timeZone || !isTimeZone(timeZone)) return "the property's time zone";
  if (UTC_ZONES.has(timeZone)) return "UTC";
  if (timeZone === "America/Los_Angeles") return "Pacific time";
  const name =
    new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "longGeneric" })
      .formatToParts(new Date(Date.UTC(2026, 0, 15)))
      .find((p) => p.type === "timeZoneName")?.value ?? "";
  if (!name || /^GMT/.test(name)) return `${timeZone.replace(/_/g, " ")} time`;
  return name.replace(/ Standard Time$/, " time").replace(/ Time$/, " time");
}

/** "20 Nov", or "20 Nov 2026" with the year. */
export function dayWords(day: string, withYear = false): string {
  const [y, m, d] = day.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${withYear ? ` ${y}` : ""}`;
}

/** "24 Oct to 20 Nov 2026", "20 Nov 2026", or "28 Dec 2025 to 3 Jan 2026". */
export function rangeWords(from: string, to: string): string {
  if (from === to) return dayWords(to, true);
  return from.slice(0, 4) === to.slice(0, 4) ? `${dayWords(from)} to ${dayWords(to, true)}` : `${dayWords(from, true)} to ${dayWords(to, true)}`;
}

/** Days for a note, without the year: "21 Nov", "20 and 21 Nov", "18 to 21 Nov", "30 Nov and 1 Dec". */
export function daysWords(from: string, to: string): string {
  if (from >= to) return dayWords(to);
  const joiner = daysIn(from, to) === 2 ? "and" : "to";
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  return sameMonth ? `${Number(from.slice(8))} ${joiner} ${dayWords(to)}` : `${dayWords(from)} ${joiner} ${dayWords(to)}`;
}

/** The days a read covered, in words: "24 Oct to 20 Nov 2026, Pacific time". */
export function periodWords(p: Pick<ReadPeriod, "from" | "to" | "timeZone">): string {
  return `${rangeWords(p.from, p.to)}, ${zoneWords(p.timeZone)}`;
}

/** A read's period with its words. */
export function periodAnswer(p: ReadPeriod): PeriodAnswer {
  return { ...p, words: periodWords(p) };
}

/**
 * The days a hook reads, given the provider's last complete day:
 * - a named period: that many days, ending on the last complete day, as the provider's own report;
 * - explicit days: as asked, with `to` capped at the last complete day (capped), or nothing to
 *   read when every day asked is after it (empty).
 */
export function resolveWindow(ask: ReadAsk, lastComplete: string): { from: string; to: string; capped: boolean; empty: boolean } {
  if (ask.period) {
    const to = lastComplete;
    return { from: addDays(to, -(PERIOD_DAYS[ask.period] - 1)), to, capped: false, empty: false };
  }
  const from = ask.from ?? lastComplete;
  const asked = ask.to ?? lastComplete;
  if (asked <= lastComplete) return { from, to: asked, capped: false, empty: false };
  if (from > lastComplete) return { from, to: asked, capped: true, empty: true };
  return { from, to: lastComplete, capped: true, empty: false };
}

/** Days still being collected, as a dated note: "Cloudflare hasn't finished 23 Nov yet, so there is nothing to read for it." */
export function nothingYetNote(provider: string, from: string, to: string, lastComplete: string): string {
  return `${provider} hasn't finished ${daysWords(from, to)} yet, so there is nothing to read for ${from === to ? "it" : "those days"}. Its last complete day is ${dayWords(lastComplete)}.`;
}

/** A capped read, as a dated note: "The last complete day in Cloudflare is 22 Nov, so this read ends there." */
export function cappedNote(provider: string, lastComplete: string): string {
  return `The last complete day in ${provider} is ${dayWords(lastComplete)}, so this read ends there.`;
}
