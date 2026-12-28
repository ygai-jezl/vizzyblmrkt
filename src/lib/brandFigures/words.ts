import { normalizeLocale } from "@/lib/i18n/locale";
import { catalogLocales, getMessage } from "@/lib/i18n/messages";
import type { BrandFigure, BrandFigureKind, FigurePeriod } from "@/lib/types/brandFigure";

/**
 * Every word around a figure: its number and period in a language, the note an article carries
 * after it, how it was counted (for the admin's screens and Vizzy, in English), its rough size for
 * the writer, and the words an admin starts from. Pure and client safe.
 */

/** What the words need of a figure. */
export type FigureFacts = Pick<
  BrandFigure,
  "kind" | "event" | "step" | "label" | "thing" | "value" | "unit" | "part" | "base" | "people" | "atLeast" | "clockDays" | "period" | "productName"
>;

/** The locale numbers and dates are written in: British dates for English, as everywhere in YouGrow. */
function formatLocale(language: string | null | undefined): string {
  const norm = normalizeLocale(language) ?? "en";
  return norm === "en" ? "en-GB" : norm;
}

const dayAt = (day: string) => new Date(`${day}T12:00:00Z`);

function dateWords(day: string, locale: string, parts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...parts, timeZone: "UTC", numberingSystem: "latn" }).format(dayAt(day));
}

/** A count or a percent as the language writes it, always in the digits the figure check reads. */
export function numberWords(value: number, unit: BrandFigure["unit"], language?: string | null): string {
  const locale = formatLocale(language);
  return unit === "percent"
    ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0, numberingSystem: "latn" }).format(value / 100)
    : new Intl.NumberFormat(locale, { maximumFractionDigits: 0, numberingSystem: "latn" }).format(value);
}

/** The figure's number: "140", "1,204" or "38%". */
export const figureNumber = (f: Pick<FigureFacts, "value" | "unit">, language?: string | null): string => numberWords(f.value, f.unit, language);

const wholeMonth = (p: FigurePeriod): boolean => {
  if (!p.from.endsWith("-01")) return false;
  const next = new Date(dayAt(p.to).getTime() + 24 * 60 * 60 * 1000);
  return next.getUTCDate() === 1;
};

/** "November 2026", "October and November 2026" or "28 December 2026", in the language. */
export function periodWords(period: FigurePeriod, language?: string | null): string {
  const locale = formatLocale(language);
  if (!wholeMonth(period)) return dateWords(period.to, locale, { day: "numeric", month: "long", year: "numeric" });
  const month = (day: string) => dateWords(day, locale, { month: "long" });
  const monthYear = (day: string) => dateWords(day, locale, { month: "long", year: "numeric" });
  if (period.from.slice(0, 7) === period.to.slice(0, 7)) return monthYear(period.to);
  // The year is said once, on whichever side the language puts it.
  const sameYear = period.from.slice(0, 4) === period.to.slice(0, 4);
  const order = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).formatToParts(dayAt(period.to)).map((p) => p.type);
  const yearFirst = order.indexOf("year") < order.indexOf("month");
  const pair = !sameYear ? [monthYear(period.from), monthYear(period.to)] : yearFirst ? [monthYear(period.from), month(period.to)] : [month(period.from), monthYear(period.to)];
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(pair);
}

/** The names of the months a period starts and ends in. */
export const monthNames = (p: FigurePeriod, language?: string | null): string[] => [...new Set([p.from, p.to].map((day) => dateWords(day, formatLocale(language), { month: "long" })))];

/** The period's days for the admin's screens: "1 to 30 November 2026". */
function daysWords(p: FigurePeriod): string {
  const long = (day: string) => dateWords(day, "en-GB", { day: "numeric", month: "long", year: "numeric" });
  if (p.from === p.to) return long(p.to);
  if (p.from.slice(0, 7) === p.to.slice(0, 7)) return `${Number(p.from.slice(8))} to ${long(p.to)}`;
  return `${long(p.from)} to ${long(p.to)}`;
}

/** Everything a language says about a figure between its brackets, without the period when the sentence already says it. */
export const ownDataNote = (f: NoteFacts, o: { brand: string; language?: string | null; sayPeriod: boolean }): string => ownDataNotes([{ figure: f, sayPeriod: o.sayPeriod }], o);

type NoteFacts = Pick<FigureFacts, "kind" | "base" | "period">;

/** One note for every figure a sentence states: whose data it is once, then each base and period once. */
export function ownDataNotes(said: readonly { figure: NoteFacts; sayPeriod: boolean }[], o: { brand: string; language?: string | null }): string {
  const lang = normalizeLocale(o.language) ?? "en";
  // A language with no words of ours gets the name, the base the way surveys give it, and the dates.
  const known = catalogLocales().includes(lang);
  const shares = said.filter(({ figure: f }) => f.kind === "first_week" && f.base !== null);
  // A share says who it is out of, and when they signed up, whatever its sentence says.
  const bases = shares.flatMap(({ figure: f, sayPeriod }) => {
    const count = numberWords(f.base!, "count", lang);
    const period = periodWords(f.period, lang);
    return known ? [getMessage(lang, "figures.signUps", { count, period })] : [`n = ${count}`, ...(sayPeriod ? [period] : [])];
  });
  const covered = new Set(shares.map(({ figure: f }) => periodWords(f.period, lang)));
  const periods = said.map(({ figure: f, sayPeriod }) => (sayPeriod ? periodWords(f.period, lang) : "")).filter((p) => p && !covered.has(p));
  const extras = [...new Set([...periods, ...bases])];
  if (!known) return [o.brand, ...extras].join(", ");
  return extras.reduce((a, b) => getMessage(lang, "figures.joined", { a, b }), getMessage(lang, "figures.ownData", { name: o.brand }));
}

/** What stands between a note's brackets, whosever data it is, in every language with words of ours. */
const NOTES = new RegExp(
  ` ?\\((?:[^()]{1,20}: )?(?:${catalogLocales()
    .map((l) => getMessage(l, "figures.ownData", { name: "\u0000" }).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("\u0000", "[^()]{1,120}"))
    .join("|")})[^()]*\\)`,
  "gu",
);

/** The article without the notes code adds after a figure, for a check that reads how it was written. */
export const withoutOwnDataNotes = (markdown: string): string => markdown.replace(NOTES, "");

/** How an article could state it, as the approve box shows: the number, the admin's words and the note. */
export function exampleSentence(f: FigureFacts, o: { words: string; brand: string; language?: string | null }): string {
  return `${figureNumber(f, o.language)} ${o.words} (${ownDataNote(f, { brand: o.brand, language: o.language, sayPeriod: true })}).`;
}

const n = (value: number) => numberWords(value, "count");

/** How it was counted, in one plain line for the admin's screens and Vizzy. */
export function countedLine(f: FigureFacts): string {
  const days = daysWords(f.period);
  switch (f.kind) {
    case "who":
      return `Different ${f.thing ?? "people"} with a ${f.event} event, ${days}.`;
    case "often":
      return `Times ${f.event} happened, ${days}, across ${f.atLeast ? "at least " : ""}${n(f.people)} people.`;
    case "first_week": {
      const did = f.step ? `finished the step “${f.label}”` : `had a ${f.event} event`;
      return `${n(f.part ?? 0)} of the ${n(f.base ?? 0)} people who signed up in ${periodWords(f.period)} ${did} within 7 days.`;
    }
    case "signed_up":
      return `Everyone who has signed up to ${f.productName}, read on ${days}.`;
    case "active":
      return `People active in ${f.productName}${f.clockDays ? ` in the last ${f.clockDays} days` : ""}, read on ${days}.`;
  }
}

/** The figure in one line: "140 clinics took a booking in November 2026". */
export function figureLine(f: FigureFacts, words: string): string {
  const line = `${figureNumber(f)} ${words}`;
  if (f.kind === "first_week") return line;
  return f.kind === "signed_up" || f.kind === "active" ? `${line}, ${periodWords(f.period)}` : `${line} in ${periodWords(f.period)}`;
}

/** The words an admin starts from, made of the Catalog's own names. They say it their way before approving. */
export function defaultWords(f: { kind: BrandFigureKind; step: string | null; label: string; thing: string | null; productName: string }): string {
  switch (f.kind) {
    case "who":
      return `${f.thing ?? "people"} did “${f.label}”`;
    case "often":
      return `times “${f.label}” happened`;
    case "first_week":
      return f.step ? `of new people finished “${f.label}” in their first week` : `of new people did “${f.label}” in their first week`;
    case "signed_up":
      return `people signed up to ${f.productName}`;
    case "active":
      return `people use ${f.productName}`;
  }
}

/**
 * Roughly how big it is, for the writer to argue from. Never close enough to type a number: the
 * number goes in afterwards (render.ts).
 */
export function roughSize(f: Pick<FigureFacts, "value" | "unit">): string {
  if (f.unit === "percent") {
    if (f.value < 20) return "a small share";
    if (f.value < 45) return "less than half";
    if (f.value <= 55) return "about half";
    return f.value < 80 ? "more than half" : "most of them";
  }
  if (f.value < 100) return "tens";
  if (f.value < 1000) return "hundreds";
  if (f.value < 10_000) return "thousands";
  if (f.value < 100_000) return "tens of thousands";
  return f.value < 1_000_000 ? "hundreds of thousands" : "millions";
}

/** How it was counted, with no number of its own in it, for the writer: "different clinics, November 2026". */
function countsWhat(f: FigureFacts): string {
  const period = periodWords(f.period);
  switch (f.kind) {
    case "who":
      return `how many different ${f.thing ?? "people"} did it in ${period}`;
    case "often":
      return `how many times it happened in ${period}`;
    case "first_week":
      return `the share of the people who signed up in ${period} who did it in their first week`;
    case "signed_up":
      return `everyone who had signed up by ${period}`;
    case "active":
      return `the people active on ${period}`;
  }
}

/** A figure as a writer is told it: the brand's words, what they count, and roughly how big it is. Never its number. */
export const figureForWriter = (f: FigureFacts, words: string): string => `“${words}”, ${countsWhat(f)}: ${roughSize(f)}`;
