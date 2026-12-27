import { DEFAULT_LOCALE, localeInfo, normalizeLocale } from "@/lib/i18n/locale";
import type { Currency } from "./types";

/**
 * A deck's language (RAISE_DECK_LANGUAGES_ENABLED): one of the brand's languages or English, picked
 * on New deck and kept for the deck's life. English is the deck as it always was: every function
 * here gives exactly what the English code gives, so the English path never changes. Any other
 * language gets its numbers, dates and periods from the browser's and Node's own Intl, with no
 * English joining words, and its words counted by Intl.Segmenter, since many languages don't put
 * spaces between words. Pure and client safe.
 */

/** A stored deck's language: its own when it has one, else English (every deck made before this). */
export function deckLanguage(raw: string | null | undefined): string {
  return normalizeLocale(raw) ?? DEFAULT_LOCALE;
}

/** True for an English deck, or one with no language: the code paths that read English run. */
export const isEnglishDeck = (lang: string | null | undefined) => deckLanguage(lang) === DEFAULT_LOCALE;

/** Which way the deck's words run: right to left for Arabic. On screen, parts side by side follow it; the Slides copy keeps its layout. */
export const deckDir = (lang: string | null | undefined): "ltr" | "rtl" => localeInfo(deckLanguage(lang)).dir;

/** The language's English name, as Settings › Languages lists it ("French"), for the admin screens. */
export const deckLanguageName = (lang: string | null | undefined) => localeInfo(deckLanguage(lang)).name;

// ----- Words ---------------------------------------------------------------------------------

const segmenters = new Map<string, Intl.Segmenter>();
function segmenter(lang: string): Intl.Segmenter {
  let s = segmenters.get(lang);
  if (!s) {
    s = new Intl.Segmenter(lang, { granularity: "word" });
    segmenters.set(lang, s);
  }
  return s;
}

/** Words in some text in a deck's language that isn't English: Intl's word segments (Japanese, Chinese and Thai have no spaces). */
export function wordsInLanguage(text: string, lang: string): number {
  let n = 0;
  for (const part of segmenter(lang).segment(text)) if (part.isWordLike) n++;
  return n;
}

const sentenceSegmenters = new Map<string, Intl.Segmenter>();
/** The text's sentences, each with the space after it, in the deck's language. */
export function sentencesOf(text: string, lang: string): string[] {
  let seg = sentenceSegmenters.get(lang);
  if (!seg) {
    seg = new Intl.Segmenter(lang, { granularity: "sentence" });
    sentenceSegmenters.set(lang, seg);
  }
  return [...seg.segment(text)].map((s) => s.segment).filter((s) => s.trim());
}

// ----- Checks --------------------------------------------------------------------------------

/**
 * Languages whose number words D1's figure reader (src/lib/raise/capFigures.ts) can't read yet: a
 * lakh, a crore or Thai's million reads as its digits alone ("15 लाख" as 15). Their figures are still
 * seen, so a number typed into a slide is still flagged, but notes aren't compared with the slides'
 * figures, since a figure said in words would never match. language.test.ts proves the reader reads
 * a million in every other deck language, so this list fails a test when that changes.
 */
export const NOTES_NUMBERS_UNREAD: ReadonlySet<string> = new Set(["hi", "mr", "bn", "ta", "te", "th"]);

/** Languages where a spaced dash is grammar (between subject and predicate, as in Russian), so the dash check leaves it. */
export const DASH_IS_GRAMMAR: ReadonlySet<string> = new Set(["ru", "uk"]);

/** Checks that read English words, so they run on English decks only. */
export const ENGLISH_ONLY_CHECKS = ["claim_beyond_number", "terms_on_ask"] as const;

/** Whether the deck's notes are compared with its figures in this language. */
export const readsNotesNumbers = (lang: string | null | undefined) => !NOTES_NUMBERS_UNREAD.has(deckLanguage(lang));

/** A label's parts joined with the language's own comma: "、" in Japanese and Chinese, "، " in Arabic, ", " elsewhere. Empty parts are left out. */
export function joinInLanguage(parts: readonly string[], lang: string): string {
  const base = deckLanguage(lang);
  const sep = base === "ja" || base === "zh" ? "、" : base === "ar" ? "، " : ", ";
  return parts.filter(Boolean).join(sep);
}

/**
 * Languages whose letters Inter (the chart pictures' font) and most brand fonts don't have, and the
 * Noto family Google Slides offers for each. Latin, Cyrillic and Vietnamese aren't listed: Inter has them.
 */
export const SCRIPT_FONT: Readonly<Record<string, string>> = {
  ja: "Noto Sans JP",
  ko: "Noto Sans KR",
  zh: "Noto Sans SC",
  ar: "Noto Sans Arabic",
  hi: "Noto Sans Devanagari",
  mr: "Noto Sans Devanagari",
  bn: "Noto Sans Bengali",
  ta: "Noto Sans Tamil",
  te: "Noto Sans Telugu",
  th: "Noto Sans Thai",
};

/** The Noto family a Slides copy uses for a deck in this language, or null when the brand's fonts serve. */
export const scriptFontFor = (lang: string | null | undefined): string | null => SCRIPT_FONT[deckLanguage(lang)] ?? null;

// ----- Numbers and dates ---------------------------------------------------------------------

/** A figure with no sign, grouped as the language groups figures. */
export function numberInLanguage(n: number, lang: string): string {
  const digits = Number.isInteger(n) || Math.abs(n) >= 100 ? 0 : 2;
  return new Intl.NumberFormat(lang, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
}

/** An amount as the language writes it, sign and all: "1.500.000 €" in German, "€1,500,000" in Japanese. */
export function moneyInLanguage(n: number, currency: Currency, lang: string): string {
  const own = new Intl.NumberFormat(lang, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const digits = Math.min(own, Number.isInteger(n) || Math.abs(n) >= 100 ? 0 : 2);
  return new Intl.NumberFormat(lang, { style: "currency", currency, maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
}

/** A share as decks show it, in any language: whole, or with one decimal under 10%, where a rounded one would say something else (3.1% isn't 3%, nor 0.4% nothing). */
export const shareShown = (v: number): number => (Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v));

/** A percent: "+18 %" for a change (signed, always whole), "41 %" or "3,1 %" for a share. */
export function percentInLanguage(v: number, lang: string, signed: boolean): string {
  const shown = signed ? Math.round(v) : shareShown(v);
  return new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: signed ? 0 : 1, ...(signed ? { signDisplay: "exceptZero" as const } : {}) }).format(shown / 100);
}

/** The language's word for a month or a year, after an amount: "14 200 £/mois". */
export function perInLanguage(per: "month" | "year", lang: string): string {
  try {
    return new Intl.DisplayNames(lang, { type: "dateTimeField" }).of(per) ?? "";
  } catch {
    return "";
  }
}

/** "12 semaines", "3 Monate", "28日間": a span as the language says it. */
export function spanInLanguage(n: number, unit: "day" | "week" | "month", lang: string): string {
  return new Intl.NumberFormat(lang, { style: "unit", unit, unitDisplay: "long" }).format(n);
}

/** "26 nov.", or "26 nov. 2025" outside the year of `now` (UTC). */
export function dayInLanguage(iso: string, lang: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const year = d.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: "numeric" as const };
  return new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", timeZone: "UTC", ...year }).format(d);
}

/** "oct. 2026", from a month ("2026-10") or any ISO day in it. */
export function monthInLanguage(month: string, lang: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(month);
  const i = m ? Number(m[2]) - 1 : -1;
  if (!m || i < 0 || i > 11) return "";
  return new Intl.DateTimeFormat(lang, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(Number(m[1]), i, 15)));
}

/** A chart's month: "oct.", or "oct. 2025" outside the year of `now` (UTC). */
export function monthLabelInLanguage(iso: string, lang: string, now: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  const i = m ? Number(m[2]) - 1 : -1;
  if (!m || i < 0 || i > 11) return "";
  const year = Number(m[1]) === now.getUTCFullYear() ? {} : { year: "numeric" as const };
  return new Intl.DateTimeFormat(lang, { month: "short", timeZone: "UTC", ...year }).format(new Date(Date.UTC(Number(m[1]), i, 15)));
}
