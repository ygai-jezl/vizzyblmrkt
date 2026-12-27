import { LABEL_WORDS, PERIOD_WORDS, SECTION_LABEL, STUDIO_WORDS } from "./words";
import type { Currency, DeckWords, MetricBlock, Slide } from "./types";
import {
  dayInLanguage,
  joinInLanguage,
  isEnglishDeck,
  monthInLanguage,
  monthLabelInLanguage,
  moneyInLanguage,
  numberInLanguage,
  percentInLanguage,
  perInLanguage,
  shareShown,
  spanInLanguage,
  wordsInLanguage,
} from "./language";

/**
 * How a number sits inside a slide's words: stored text holds {{mb_xxxxxxxx}} (the block's display)
 * and {{mb_xxxxxxxx:period}} (its period words), so the figure always comes from its block and
 * never from the words around it. Rendering, word counts, talk time and number formatting. Pure and
 * client safe.
 *
 * Every function that writes words or counts them takes the deck's language last (`lang`). Left out
 * or English, it gives exactly what it always gave; another language goes to language.ts.
 */

const TOKEN = "\\{\\{(mb_[a-z0-9]{8})(?::(period))?\\}\\}";
/** A fresh global regex each call, so no caller shares lastIndex. */
export const tokenRe = () => new RegExp(TOKEN, "g");

export type Segment = { kind: "text"; text: string } | { kind: "block"; id: string; part: "display" | "period" };

/** The text as plain runs and number tokens, in order. */
export function segmentsOf(text: string): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const m of text.matchAll(tokenRe())) {
    const i = m.index ?? 0;
    if (i > at) out.push({ kind: "text", text: text.slice(at, i) });
    out.push({ kind: "block", id: m[1]!, part: m[2] === "period" ? "period" : "display" });
    at = i + m[0].length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}

/** Segments back to stored text. */
export function textOf(segments: readonly Segment[]): string {
  return segments.map((s) => (s.kind === "text" ? s.text : s.part === "period" ? `{{${s.id}:period}}` : `{{${s.id}}}`)).join("");
}

/** The block ids a text names, each once, in order. */
export function tokenIdsIn(text: string): string[] {
  return [...new Set([...text.matchAll(tokenRe())].map((m) => m[1]!))];
}

/**
 * What one of each counted thing is called. A block keeps one noun ("people") whatever its figure, as
 * the figure can change under the same words, so the words agree when they are read, not when they
 * are written. text.test.ts fails when a counted noun in the measure registry is missing here.
 */
export const ONE_OF: Readonly<Record<string, string>> = {
  people: "person",
  customers: "customer",
  users: "user",
  "sign-ups": "sign-up",
  signups: "signup",
  visits: "visit",
  sessions: "session",
  clicks: "click",
  "key actions": "key action",
  actions: "action",
  months: "month",
};
const ONE_VERB: Readonly<Record<string, string>> = { are: "is", were: "was", have: "has" };
const ONE_RE = new RegExp(
  `\\{\\{(mb_[a-z0-9]{8})\\}\\}(\\s+(?:(?:new|more|other|different|active|paying|verified|returning)\\s+)?)(${Object.keys(ONE_OF)
    .sort((a, b) => b.length - a.length)
    .join("|")})(?![\\w-])(?:(\\s+)(${Object.keys(ONE_VERB).join("|")})(?![\\w'’-]))?`,
  "gi",
);

/**
 * The text with the noun after a figure of exactly 1 in the singular ("1 person", not "1 people"),
 * and are, were or have straight after it to match. Tokens stay as they are. Only a counted figure
 * shows as a bare "1" (an amount has its sign, a share its %), and only these English nouns change.
 */
export function agreeWithOne(text: string, blocks: readonly Pick<MetricBlock, "id" | "display">[]): string {
  const ones = new Set(blocks.filter((b) => b.display === "1").map((b) => b.id));
  if (!ones.size) return text;
  return text.replace(ONE_RE, (all, id: string, gap: string, noun: string, verbGap?: string, verb?: string) => {
    if (!ones.has(id)) return all;
    const one = ONE_OF[noun.toLowerCase()]!;
    const cased = /^\p{Lu}/u.test(noun) ? one[0]!.toUpperCase() + one.slice(1) : one;
    return `{{${id}}}${gap}${cased}${verb ? `${verbGap}${ONE_VERB[verb.toLowerCase()]}` : ""}`;
  });
}

/**
 * The text with every token replaced by its block's words; a token for a removed block renders as
 * nothing. The noun after a figure of 1 is singular (agreeWithOne).
 */
export function renderText(text: string, blocks: readonly Pick<MetricBlock, "id" | "display" | "periodWords">[]): string {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  return agreeWithOne(text, blocks)
    .replace(tokenRe(), (_m, id: string, part?: string) => {
      const b = byId.get(id);
      if (!b) return "";
      return part === "period" ? (b.periodWords ?? "") : b.display;
    })
    .replace(/ {2,}/g, " ");
}

/** The text without the tokens for blocks not in `ids` (a removed block's token goes on save). */
export function keepTokens(text: string, ids: ReadonlySet<string>): string {
  return text.replace(tokenRe(), (m, id: string) => (ids.has(id) ? m : "")).replace(/ {2,}/g, " ");
}

/** The text with every token taken out, for finding numbers typed by hand. */
export function stripTokens(text: string): string {
  return text.replace(tokenRe(), " ");
}

export function countWords(text: string, lang?: string): number {
  if (!isEnglishDeck(lang)) return wordsInLanguage(text, lang!);
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** What a viewer reads on the slide, rendered: headline, points, compare cells and people lines. */
export function slideTextParts(slide: Pick<Slide, "headline" | "points" | "compare" | "people" | "blocks">): string[] {
  const r = (t: string) => renderText(t, slide.blocks);
  const out = [r(slide.headline), ...slide.points.map(r)];
  if (slide.compare) out.push(slide.compare.leftTitle, slide.compare.rightTitle, ...slide.compare.rows.flatMap((row) => [r(row.left), r(row.right)]));
  for (const p of slide.people ?? []) out.push(p.name, p.role, p.line);
  return out.filter((t) => t.trim());
}

/** Words in the speaker notes: the talk track. */
export function wordsOf(slide: Pick<Slide, "notes" | "blocks">, lang?: string): number {
  return countWords(renderText(slide.notes, slide.blocks), lang);
}

/** Words on the slide itself (not its notes). */
export function slideWordsOf(slide: Pick<Slide, "headline" | "points" | "compare" | "people" | "blocks">, lang?: string): number {
  return slideTextParts(slide).reduce((n, t) => n + countWords(t, lang), 0);
}

/** Talk words a minute, our estimate. */
export const WORDS_A_MINUTE = 150;

/** How long the words take to say, in whole seconds. */
export function talkSeconds(words: number): number {
  return Math.round((words / WORDS_A_MINUTE) * 60);
}

/** "40 seconds", "1 minute", "3 minutes". */
export function talkTime(seconds: number): string {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  const m = Math.round(seconds / 60);
  return `${m} ${m === 1 ? "minute" : "minutes"}`;
}

/** "m:ss", for the Present timer. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ----- Numbers ---------------------------------------------------------------------------------

/** The sign before an amount: dollars other than US ones say whose they are. */
const SIGN: Record<Currency, string> = { GBP: "£", USD: "$", EUR: "€", CAD: "C$", AUD: "A$", NZD: "NZ$", INR: "₹", SGD: "S$" };
/** Where an amount's digits group: rupees in lakhs and crores (₹12,34,567), the rest in thousands. */
const MONEY_LOCALE: Partial<Record<Currency, string>> = { INR: "en-IN" };

/** A figure with no sign; given an amount's currency, grouped as that currency's figures are (a rupee chart's axis). */
export function formatNumber(n: number, currency?: Currency, lang?: string): string {
  if (!isEnglishDeck(lang)) return numberInLanguage(n, lang!);
  const digits = Number.isInteger(n) || Math.abs(n) >= 100 ? 0 : 2;
  return new Intl.NumberFormat((currency && MONEY_LOCALE[currency]) ?? "en-GB", { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
}

/**
 * An amount with its currency's sign: "£14,200", "C$14,200", "₹12,34,567". Decimals as formatNumber
 * gives them, never more than the currency has; for pounds, dollars and euros exactly as before.
 */
export function formatMoney(n: number, currency: Currency = "GBP", lang?: string): string {
  if (!isEnglishDeck(lang)) return moneyInLanguage(n, currency, lang!);
  const locale = MONEY_LOCALE[currency] ?? "en-GB";
  const own = new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const digits = Math.min(own, Number.isInteger(n) || Math.abs(n) >= 100 ? 0 : 2);
  const parts = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: digits, minimumFractionDigits: 0 }).formatToParts(Math.abs(n));
  const figure = parts.filter((p) => p.type === "integer" || p.type === "group" || p.type === "decimal" || p.type === "fraction").map((p) => p.value).join("");
  return `${n < 0 ? "-" : ""}${SIGN[currency]}${figure}`;
}

/**
 * A block's figure as a slide shows it: "4,310", "£14,200 a month", "+18%" for a change and "41%"
 * for a share, which has no sign because it is a part of a whole, never a rise; a share under 10%
 * keeps one decimal ("3.1%"). "None" for a typed loan repayment of none. In another language:
 * "+18 %", "1.500.000 €", "14 200 £/mois", and 0 for none.
 */
export function formatValue(b: Pick<MetricBlock, "value" | "unit" | "currency" | "per"> & { none?: true }, lang?: string): string {
  if (b.value === null) return "";
  if (!isEnglishDeck(lang)) return valueInLanguage(b.value, b, lang!);
  // "We have no loans": a typed repayment of none.
  if (b.none) return PERIOD_WORDS.none;
  let out: string;
  if (b.unit === "percent") {
    const v = Math.round(b.value);
    out = `${v > 0 ? "+" : ""}${formatNumber(v)}%`;
  } else if (b.unit === "share") {
    out = `${formatNumber(shareShown(b.value))}%`;
  } else if (b.unit === "money") {
    out = formatMoney(b.value, b.currency ?? "GBP");
  } else {
    out = formatNumber(b.value);
  }
  if (b.per) out += b.per === "month" ? " a month" : " a year";
  return out;
}

function valueInLanguage(value: number, b: Pick<MetricBlock, "unit" | "currency" | "per"> & { none?: true }, lang: string): string {
  if (b.none) return numberInLanguage(0, lang);
  let out: string;
  if (b.unit === "percent") out = percentInLanguage(value, lang, true);
  else if (b.unit === "share") out = percentInLanguage(value, lang, false);
  else if (b.unit === "money") out = moneyInLanguage(value, b.currency ?? "GBP", lang);
  else out = numberInLanguage(value, lang);
  const per = b.per ? perInLanguage(b.per, lang) : "";
  return per ? `${out}/${per}` : out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "26 Nov", or "26 Nov 2025" outside the year of `now` (UTC). */
export function dayWords(iso: string, now: Date = new Date(), lang?: string): string {
  if (!isEnglishDeck(lang)) return dayInLanguage(iso, lang!, now);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return d.getUTCFullYear() === now.getUTCFullYear() ? base : `${base} ${d.getUTCFullYear()}`;
}

/** "12 weeks to 26 Nov"; in another language, the span then the day: "12 semaines, 26 nov.". */
export function periodWordsFor(weeks: number, endIso: string, now: Date = new Date(), lang?: string): string {
  if (!isEnglishDeck(lang)) return joinInLanguage([spanInLanguage(weeks, "week", lang!), dayInLanguage(endIso, lang!, now)], lang!);
  return PERIOD_WORDS.weeks(weeks, dayWords(endIso, now));
}

/** "Oct 2026", from a month ("2026-10") or any ISO day in it. */
export function monthWords(month: string, lang?: string): string {
  if (!isEnglishDeck(lang)) return monthInLanguage(month, lang!);
  const m = /^(\d{4})-(\d{2})/.exec(month);
  const i = m ? Number(m[2]) - 1 : -1;
  return m && i >= 0 && i < 12 ? `${MONTHS[i]} ${m[1]}` : "";
}

/**
 * The month a label names, as "2026-10": "Oct 2026", "October 2026", "Oct. 2026", "2026-10" or
 * "10/2026". Null for anything else, such as "Oct" with no year or "Week 3".
 */
export function monthOfLabel(label: string): string | null {
  const t = label.trim();
  const at = (year: string, month: number) => (month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, "0")}` : null);
  const iso = /^(\d{4})-(\d{1,2})$/.exec(t);
  if (iso) return at(iso[1]!, Number(iso[2]));
  const slash = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (slash) return at(slash[2]!, Number(slash[1]));
  const words = /^([A-Za-z]{3,9})\.?\s+(\d{4})$/.exec(t);
  if (!words) return null;
  const w = words[1]!.toLowerCase();
  const i = MONTH_NAMES.findIndex((full) => w === full || w === full.slice(0, 3) || (full === "september" && w === "sept"));
  return i >= 0 ? at(words[2]!, i + 1) : null;
}

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** A chart's month: "Oct", or "Oct 2025" outside the year of `now` (UTC). */
export function monthLabel(iso: string, now: Date = new Date(), lang?: string): string {
  if (!isEnglishDeck(lang)) return monthLabelInLanguage(iso, lang!, now);
  const words = monthWords(iso);
  return words.endsWith(` ${now.getUTCFullYear()}`) ? words.slice(0, 3) : words;
}

/** "3 months to Oct 2026": whole calendar months, ending with the month `lastDay` is in. */
export function monthsWordsFor(months: number, lastDay: string, lang?: string): string {
  if (!isEnglishDeck(lang)) return joinInLanguage([spanInLanguage(months, "month", lang!), monthInLanguage(lastDay, lang!)], lang!);
  return PERIOD_WORDS.months(months, monthWords(lastDay));
}

/** "28 days to 24 Nov". */
export function daysWordsFor(days: number, endIso: string, now: Date = new Date(), lang?: string): string {
  if (!isEnglishDeck(lang)) return joinInLanguage([spanInLanguage(days, "day", lang!), dayInLanguage(endIso, lang!, now)], lang!);
  return PERIOD_WORDS.days(days, dayWords(endIso, now));
}

/** A typed number's month: "Oct 2026", or "12 months to Oct 2026" for a figure over a year (profit). */
export function typedPeriodWords(period: string, yearly: boolean, lang?: string): string {
  if (!isEnglishDeck(lang)) return yearly ? monthsWordsFor(12, period, lang) : monthInLanguage(period, lang!);
  const month = monthWords(period);
  return yearly ? PERIOD_WORDS.months(12, month) : month;
}

/** "as of 26 Nov": a count of how things stand on one day, such as the people on a launch. Another language: the day alone. */
export function asOfWords(iso: string, now: Date = new Date(), lang?: string): string {
  if (!isEnglishDeck(lang)) return dayInLanguage(iso, lang!, now);
  return `as of ${dayWords(iso, now)}`;
}

/**
 * Where a number came from, with its date: "Seen by YouGrow, 26 Nov", "Seen by YouGrow, from
 * Search Console, 26 Nov" for a tool's number, "Typed by you, from your till, 26 Nov". Another
 * language has no English words: "YouGrow, 26 nov.", "Search Console, 26 nov.", "votre caisse, 26 nov.".
 */
export function labelWords(b: Pick<MetricBlock, "source" | "asOf">, now: Date = new Date(), lang?: string): string {
  if (!isEnglishDeck(lang)) {
    const day = dayInLanguage(b.asOf, lang!, now);
    if (b.source.kind === "connected" && b.source.connector) return joinInLanguage([b.source.connector, day], lang!);
    if (b.source.kind !== "typed") return joinInLanguage(["YouGrow", day], lang!);
    return joinInLanguage([b.source.from ?? "", day], lang!);
  }
  const day = dayWords(b.asOf, now);
  if (b.source.kind === "connected" && b.source.connector) return `${LABEL_WORDS.seen}, ${LABEL_WORDS.from(b.source.connector)}, ${day}`;
  if (b.source.kind !== "typed") return `${LABEL_WORDS.seen}, ${day}`;
  return b.source.from ? `${LABEL_WORDS.typed}, from ${b.source.from}, ${day}` : `${LABEL_WORDS.typed}, ${day}`;
}

/** A big number's caption: its name and period ("Sign-ups a week, 12 weeks to 26 Nov"). Another language leaves an empty part out and joins with its own comma. */
export function captionWords(b: Pick<MetricBlock, "name" | "periodWords">, lang?: string): string {
  if (!isEnglishDeck(lang)) return joinInLanguage([b.name, b.periodWords ?? ""], lang!);
  return b.periodWords ? `${b.name}, ${b.periodWords}` : b.name;
}

/** The last slide's footer: "Version 4, 26 Nov"; another language, no English: "v4, 26 nov.". */
export function footerWords(n: number, at: string, now: Date = new Date(), lang?: string): string {
  if (!isEnglishDeck(lang)) return joinInLanguage([`v${n}`, dayInLanguage(at, lang!, now)], lang!);
  return STUDIO_WORDS.footer(n, dayWords(at, now));
}

/**
 * A lender pack's two headings on the ask slide. In another language they are the ones the draft
 * wrote in it (DeckWords), and a heading it left out is empty, so the slide doesn't show it.
 */
export function lenderHeads(lang?: string, words?: DeckWords | null): { useOfFunds: string; repayment: string } {
  if (isEnglishDeck(lang)) return { useOfFunds: SECTION_LABEL.use_of_funds, repayment: SECTION_LABEL.repayment };
  return { useOfFunds: words?.useOfFunds ?? "", repayment: words?.repayment ?? "" };
}

/** The last full calendar month before `now`, in UTC: "2026-10" on 26 Nov 2026. */
export function lastFullMonth(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The 12 whole months before `now`, oldest first, in UTC: "2025-11" to "2026-10" on 26 Nov 2026. */
export function lastMonths(now: Date, n = 12): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}
