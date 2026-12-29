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
  "kind" | "event" | "step" | "label" | "thing" | "value" | "unit" | "part" | "base" | "people" | "clockDays" | "period" | "productName"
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

const LETTER = "[\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}]";
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MONTH_WORDS = new Map<string, RegExp[]>();
/** Languages that give a noun its case with an ending, so "в мае" and "Ekimde" are months too. */
const CASES = new Set(["pl", "ru", "uk", "be", "sk", "cs", "sl", "sr", "hr", "bs", "mk", "tr", "az", "et", "fi", "lt", "lv", "hu"]);
/** A short month's name with its endings. "Maj" and "май" are given theirs: more would find other words. */
const withEndings = (name: string): string =>
  /^m[aá]j$/i.test(name) ? `${name}(?:a|i|u|em|om|owi)?` : /^ма[йј]$/iu.test(name) ? `${name.slice(0, 2)}(?:й|ј|я|е|ю|ем|ја|ју)` : name.length === 4 ? `${name.replace(/[ьy]$/u, "")}\\p{L}{0,3}` : name;

/**
 * A language's twelve months as a text may write them: whole, short, with another ending, in small
 * letters or with a capital where a sentence starts, so a long name is known by its first 4 letters,
 * or by 3 on their own. It may find a month in a word that isn't one, never the other way round for
 * a name written in full: whoever asks then leaves the change to a person.
 */
function monthWords(language: string | null | undefined): RegExp[] {
  const locale = formatLocale(language);
  const known = MONTH_WORDS.get(locale);
  if (known) return known;
  const all = Array.from({ length: 12 }, (_, i) => {
    const day = `2026-${String(i + 1).padStart(2, "0")}-15`;
    const names = new Set(
      (["long", "short"] as const).flatMap((month) =>
        [{ month }, { month, day: "numeric" } as const].flatMap((o) => new Intl.DateTimeFormat(locale, { ...o, timeZone: "UTC", numberingSystem: "latn" }).formatToParts(dayAt(day)).filter((p) => p.type === "month").map((p) => p.value.replace(/\.$/, ""))),
      ),
    );
    const cased = [...names].filter(Boolean).flatMap((name) => [
      name,
      name.charAt(0).toLocaleUpperCase(locale) + name.slice(1),
      name.toLocaleUpperCase(locale),
      // Turkish writes a month alone in small letters. English never does, and "may" and "march" are other words.
      ...(CASES.has(locale.split("-")[0]!) ? [name.toLocaleLowerCase(locale)] : []),
    ]);
    const forms = [...new Set(cased)].map((name) => {
      // "11月" is a number and a letter: never the end of a longer number.
      if (/\p{N}/u.test(name)) return `(?<!\\p{N})${literal(name)}${/\p{N}$/u.test(name) ? "(?=\\s?[월月])" : ""}`;
      if (!new RegExp(LETTER, "u").test(name)) return literal(name);
      const inflected = CASES.has(locale.split("-")[0]!) && name.length > 2 ? withEndings(name) : name;
      const exact = (n: string) => `(?<!${LETTER})${n === inflected ? n : literal(n)}(?!${LETTER})`;
      return name.length > 4 ? `(?<!${LETTER})${literal(name.slice(0, 4))}|${exact(name.slice(0, 3))}` : exact(inflected);
    });
    return new RegExp(forms.join("|"), "u");
  });
  MONTH_WORDS.set(locale, all);
  return all;
}

/** Whether a text names a month: any of them, or one the period starts or ends in. */
export function namesMonth(text: string, language?: string | null, period?: FigurePeriod): boolean {
  const only = period ? [period.from, period.to].map((day) => Number(day.slice(5, 7)) - 1) : null;
  return monthWords(language).some((m, i) => (!only || only.includes(i)) && m.test(text));
}

/** The period's days for the admin's screens: "1 to 30 November 2026". Whose clock they are by is said beside them. */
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
    .map((l) => literal(getMessage(l, "figures.ownData", { name: "\u0000" })).replace("\u0000", "[^()]{1,120}"))
    .join("|")})[^()]*\\)`,
  "gu",
);

/** Whether a text still has a note like the ones code adds, whatever number stands before it. */
export const hasOwnDataNote = (text: string): boolean => text.search(NOTES) >= 0;

/** The article without the notes code adds after a brand's figure, for a check that counts how often it is named. */
export const withoutOwnDataNotes = (markdown: string, brand: string): string => markdown.replace(NOTES, (note) => (brand.trim() && note.toLowerCase().includes(brand.trim().toLowerCase()) ? "" : note));

/** How an article could state it, as the approve box shows: the number, the admin's words and the note. */
export function exampleSentence(f: FigureFacts, o: { words: string; brand: string; language?: string | null }): string {
  return `${figureNumber(f, o.language)} ${o.words} (${ownDataNote(f, { brand: o.brand, language: o.language, sayPeriod: true })}).`;
}

const n = (value: number) => numberWords(value, "count");

/** signed_up and active are the counts decks read, so unlike the other kinds they count staff too. */
const COUNTS_ALL = "Staff and test accounts count too, and deleted accounts don't.";
const NOT_DELETED = "Deleted accounts aren't counted.";

/** How it was counted, in one plain line for the admin's screens and Vizzy. */
export function countedLine(f: FigureFacts): string {
  const days = daysWords(f.period);
  switch (f.kind) {
    case "who":
      return `Different ${f.thing ?? "people"} with a ${f.event} event, ${days} (UTC). ${NOT_DELETED}`;
    case "often":
      return `Times ${f.event} happened, ${days} (UTC), across ${n(f.people)} people. ${NOT_DELETED}`;
    case "first_week": {
      const did = f.step ? `finished the step “${f.label}”` : `had a ${f.event} event`;
      return `${n(f.part ?? 0)} of the ${n(f.base ?? 0)} people who signed up in ${periodWords(f.period)} (UTC) ${did} within 7 days. ${NOT_DELETED}`;
    }
    case "signed_up":
      return `Everyone ${f.productName} has sent YouGrow, read on ${days}. ${COUNTS_ALL} People it never sent are missing.`;
    case "active":
      return `People active in ${f.productName}${f.clockDays ? ` in the last ${f.clockDays} days` : ""}, read on ${days}. ${COUNTS_ALL}`;
  }
}

/** The figure in one line: "140 clinics took a booking in November 2026". */
export function figureLine(f: FigureFacts, words: string): string {
  const line = `${figureNumber(f)} ${words}`;
  if (f.kind === "first_week") return line;
  return f.kind === "signed_up" || f.kind === "active" ? `${line}, ${periodWords(f.period)}` : `${line} in ${periodWords(f.period)}`;
}

/** A long name from the Catalog, cut so the words around it still fit. */
const shortLabel = (label: string): string => (label.length > 80 ? `${label.slice(0, 79).trimEnd()}…` : label);

/** The words an admin starts from, made of the Catalog's own names. They say it their way before approving. */
export function defaultWords(f: { kind: BrandFigureKind; step: string | null; label: string; thing: string | null; productName: string }): string {
  const label = shortLabel(f.label);
  switch (f.kind) {
    case "who":
      return `${f.thing ?? "people"} did “${label}”`;
    case "often":
      return `times “${label}” happened`;
    case "first_week":
      return f.step ? `of new people finished “${label}” in their first week` : `of new people did “${label}” in their first week`;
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
