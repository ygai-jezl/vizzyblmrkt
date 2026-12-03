import type { AvailableMeasure, MeasureValue } from "@/lib/metrics/measureReader";
import { measureOf, type MeasureEntry, type MeasureKey } from "@/lib/metrics/measures";
import { asOfWords, daysWordsFor, formatNumber, formatValue, monthsWordsFor, periodWordsFor } from "./text";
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
 */
export function measurePeriodWords(e: MeasureEntry, v: MeasureValue, now: Date): string {
  const words = periodOnly(e, v, now);
  const who = BASE_WHO[e.key];
  return e.unit === "share" && v.value !== null && v.base !== undefined && who ? `${PERIOD_WORDS.ofBase(formatNumber(v.base), who)}, ${words}` : words;
}

function periodOnly(e: MeasureEntry, v: MeasureValue, now: Date): string {
  const to = v.period?.to;
  if (v.weeks !== undefined && to) return periodWordsFor(v.weeks, to, now);
  if (v.months !== undefined && to) return monthsWordsFor(v.months, to);
  if (v.days !== undefined && to) return e.key === "cfVisits" ? `${daysWordsFor(v.days, to, now)}, ${PERIOD_WORDS.estimate}` : daysWordsFor(v.days, to, now);
  if (e.key === "activeProductUsers" && v.clockDays) return PERIOD_WORDS.lastDays(v.clockDays);
  if (e.key === "productUsers") return PERIOD_WORDS.allTime;
  return asOfWords(to ?? v.asOf, now);
}


/**
 * A number the brand holds, in words, for New deck and the Needs: "Active people on Acme app: 188,
 * in the last 14 days", "Clicks from Google Search: 2,140, 28 days to 26 Nov, from Search Console".
 * A shared tool with nothing kept yet says it gives it when the deck is made.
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
