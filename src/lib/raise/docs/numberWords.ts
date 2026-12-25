import type { AvailableMeasure, MeasureValue } from "@/lib/metrics/measureReader";
import { measureOf, monthOnly, type MeasureEntry, type MeasureKey } from "@/lib/metrics/measures";
import { isEnglishDeck, joinInLanguage, spanInLanguage } from "./language";
import { asOfWords, daysWordsFor, formatNumber, formatValue, monthWords, monthsWordsFor, periodWordsFor } from "./text";
import type { MetricBlock } from "./types";
import { BASE_WHO, BLOCK_NAME, EVIDENCE_WORDS, PERIOD_WORDS } from "./words";

/**
 * A number in words: its name on a slide, its period, and a held number as New deck and the Needs
 * say it. Pure and client safe (types only from the measure reader), so screens can use it.
 */

/** A number's name on its slide: a launch's or a product's carries its name. */
export function blockName(key: MeasureKey, grain: "total" | "week" | "month", subject?: string): string {
  if (key === "waitlistSignups") return grain === "week" ? BLOCK_NAME.waitlistWeekly : grain === "month" ? BLOCK_NAME.waitlistMonthly : BLOCK_NAME.waitlistSignups;
  if (key === "launchSignups") return BLOCK_NAME.launchSignups(subject ?? "a launch");
  if (key === "activeProductUsers" || key === "productUsers" || key === "activationRate") return BLOCK_NAME[key](subject ?? "your product");
  return BLOCK_NAME[key];
}


/**
 * "12 weeks to 26 Nov", "3 months to Oct 2026", "28 days to 24 Nov, Cloudflare estimate", "in the
 * last 14 days", "as of 26 Nov"; a share says what it is out of first: "of 312 people, as of 26 Nov".
 * A level read by month (recurring revenue, paying customers) stands where it was at its last
 * month, so its words are that month's ("Oct 2026"), as a typed level's are; its chart says the
 * months it spans (chartPeriodWords). A month's churn is that month's too, out of the customers it
 * started with ("of 72 customers, Oct 2026"), and net revenue retention covers the 12 months to it.
 *
 * In a deck's language other than English (`lang`) there are no English words: a span and a day
 * ("12 semaines, 26 nov."), a share's base as "n = 312", nothing for all time, and Cloudflare's
 * estimate shown by its figure's ≈ (formatValue's caller adds it, metrics.ts).
 */
export function measurePeriodWords(e: MeasureEntry, v: MeasureValue, now: Date, lang?: string): string {
  const words = periodOnly(e, v, now, lang);
  const who = BASE_WHO[e.key];
  if (!(e.unit === "share" && v.value !== null && v.base !== undefined && who)) return words;
  if (!isEnglishDeck(lang)) return joinInLanguage([`n = ${formatNumber(v.base, undefined, lang)}`, words], lang!);
  return `${PERIOD_WORDS.ofBase(formatNumber(v.base), who)}, ${words}`;
}

function periodOnly(e: MeasureEntry, v: MeasureValue, now: Date, lang?: string): string {
  const to = v.period?.to;
  const english = isEnglishDeck(lang);
  if (monthOnly(e) && to) return e.key === "netRevenueRetention" ? monthsWordsFor(12, to, lang) : monthWords(to, lang);
  if (v.weeks !== undefined && to) return periodWordsFor(v.weeks, to, now, lang);
  if (v.months !== undefined && to) return e.kind === "level" ? monthWords(to, lang) : monthsWordsFor(v.months, to, lang);
  if (v.days !== undefined && to) return e.key === "cfVisits" && english ? `${daysWordsFor(v.days, to, now)}, ${PERIOD_WORDS.estimate}` : daysWordsFor(v.days, to, now, lang);
  if (e.key === "activeProductUsers" && v.clockDays) return english ? PERIOD_WORDS.lastDays(v.clockDays) : spanInLanguage(v.clockDays, "day", lang!);
  if (e.key === "productUsers") return english ? PERIOD_WORDS.allTime : "";
  return asOfWords(to ?? v.asOf, now, lang);
}


/**
 * A chart's period, for the line under it: for a level read by month, the months its series spans
 * ("12 months to Oct 2026"), as its own words name only its last month; any other block's own words.
 */
export function chartPeriodWords(b: Pick<MetricBlock, "periodWords"> & Partial<Pick<MetricBlock, "meaning" | "grain" | "months" | "series">>, lang?: string): string | undefined {
  const last = b.series?.at(-1)?.start;
  if (b.meaning === undefined || b.meaning === "typed" || b.grain !== "month" || b.months === undefined || !last || measureOf(b.meaning).kind !== "level") return b.periodWords;
  return monthsWordsFor(b.months, last, lang);
}

/**
 * A number the brand holds, in words, for New deck and the Needs: "Active people on Acme app: 188,
 * in the last 14 days", "Clicks from Google Search: 2,140, 28 days to 26 Nov, from Search Console".
 * A shared tool with nothing kept yet says it's read once it's on the deck, new or already made.
 */
export function heldWords(a: AvailableMeasure, now: Date): string {
  const e = measureOf(a.key);
  const v = a.value;
  const name = blockName(a.key, "total", v.subject?.name);
  const tool = v.source.kind === "connected" ? v.source.connector : a.coverage?.state === "measured" ? a.coverage.connector : null;
  if (v.value === null) return tool ? `${name}, ${EVIDENCE_WORDS.readLive(tool)}` : name;
  const unit = e.unit === "change" ? ("percent" as const) : e.unit;
  const period = measurePeriodWords(e, v, now);
  const from = tool && !period.includes(tool) ? `, ${EVIDENCE_WORDS.from(tool)}` : "";
  return `${name}: ${formatValue({ value: v.value, unit })}, ${period}${from}`;
}
