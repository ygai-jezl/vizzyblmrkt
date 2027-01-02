import { currencyDigits } from "@/lib/types/recordField";
import { moneyInEnglish } from "@/lib/raise/docs/english";
import { RAISE_CURRENCIES } from "@/lib/raise/pipeline/presets";
import type { Verdict } from "./phrases";

/**
 * The cheques an investor's list says a firm writes (RAISE_BRIEF_ENABLED): "£25k to £150k", "$1M",
 * "€100K–€500K", "up to £500k", in one column or in a smallest and a largest one. Code only, no AI.
 * An amount is compared only with a round in the same currency, and one with no currency, in the
 * column or its heading, is shown and never compared. Pure.
 */

/** Whole pounds, dollars and so on. `min` 0: "up to". Null: the list doesn't say that end. */
export interface Cheque {
  min: number | null;
  max: number | null;
  /** ISO 4217, or null when the list doesn't say. */
  currency: string | null;
}

/** Signs and codes, the longest first: "$" alone is US dollars, as lists of investors write it. */
const SIGNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/US\$|\$US/i, "USD"],
  [/CA\$|C\$/i, "CAD"],
  [/AU\$|A\$/i, "AUD"],
  [/NZ\$/i, "NZD"],
  [/HK\$/i, "HKD"],
  [/S\$/i, "SGD"],
  [/R\$/i, "BRL"],
  [/£/, "GBP"],
  [/€/, "EUR"],
  [/₹/, "INR"],
  [/₪/, "ILS"],
  [/\$/, "USD"],
];
const NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(pounds?|sterling)\b/i, "GBP"],
  [/\beuros?\b/i, "EUR"],
  [/\bdollars?\b/i, "USD"],
];

let codes: ReadonlySet<string> | null = null;
const isCode = (c: string) => (codes ??= new Set(Intl.supportedValuesOf("currency"))).has(c);

/** Currencies written with a "$" of their own, whose code says which it is: "$250k CAD". */
export const DOLLARS: ReadonlySet<string> = new Set(["CAD", "AUD", "NZD", "SGD", "HKD", "TWD", "MXN", "ARS", "CLP", "COP"]);
/** Codes that are everyday words in capitals: "ALL stages". */
const WORDS = new Set(["ALL", "TOP"]);

/** The currency a text names, by its sign, its code ("USD 250k") or its name, or null. A code counts in capitals only. */
export function currencyIn(text: string): string | null {
  const sign = SIGNS.find(([re]) => re.test(text))?.[1];
  const code = text.match(/(?<![A-Za-z])[A-Z]{3}(?![A-Za-z])/g)?.find((c) => isCode(c) && !WORDS.has(c));
  if (sign && !(sign === "USD" && code && DOLLARS.has(code))) return sign;
  return code ?? NAMES.find(([re]) => re.test(text))?.[1] ?? null;
}

const UNITS: Readonly<Record<string, number>> = {
  k: 1e3, thousand: 1e3, thousands: 1e3,
  m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, mio: 1e6, mil: 1e6, mill: 1e6, million: 1e6, millions: 1e6,
  b: 1e9, bn: 1e9, billion: 1e9,
  l: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7,
};
const UNIT = Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|");
/** A figure with its unit: "25,000", "1.5m", "0,5 M", "250 000". Never part of a word or a date's year alone. */
const FIGURE = new RegExp(`(?<![\\w.,])\\d(?:[\\d.,'\\u2019]|[ \\u00a0\\u202f](?=\\d{3}(?!\\d)))*(?:\\s?(?:${UNIT})(?![a-z]))?`, "gi");
/** A figure that isn't an amount: a share, a count of deals or a year on. */
const NOT_MONEY = /^\s*(%|per\s?cent|x\b|deals?\b|investments?\b|cheques?\b|checks?\b|companies\b|a year\b|per year\b|years?\b)/i;

/** More than any cheque a list gives. */
const BIGGEST = 100_000_000;
/** A figure's digits as a number. The last mark is a decimal point unless three digits follow it: "1,000k" is a million, and "1.250m" is one and a quarter, as 1,250 million is no cheque. */
function numberOf(digits: string, unit: number | null): number {
  const d = digits.replace(/[ \u00a0\u202f'\u2019]/g, "").replace(/[.,]+$/, "");
  const marks = d.match(/[.,]/g) ?? [];
  const last = Math.max(d.lastIndexOf("."), d.lastIndexOf(","));
  const whole = Number(d.replace(/[.,]/g, ""));
  const grouped = marks.length > 1 ? marks.every((m) => m === marks[0]) : d.length - last === 4 && !d.startsWith("0") && whole * (unit ?? 1) <= BIGGEST;
  if (!marks.length || grouped) return whole;
  return Number(`${d.slice(0, last).replace(/[.,]/g, "")}.${d.slice(last + 1)}`);
}

interface Amount {
  value: number;
  unit: number | null;
  from: number;
  to: number;
}

const THROUGH = /^[\s$£€₹]*(?:[A-Z]{3})?\s*(?:-|\u2013|\u2014|~|to|and|until|up to|\/|\.\.+)\s*(?:[A-Z]{3}|[A-Z]{1,2}(?=\$))?[\s$£€₹]*$/i;

/** What a heading says every figure under it is in: "Check size ($k)" is thousands. */
function unitOf(heading: string): number | null {
  const m = /(?:[$£€₹]|\b[A-Z]{3})\s*(k|mm?|mn|bn)\b|\((k|mm?|mn|bn)\)|([$£€₹(]\s*'?000\b|'?000s|\bthousands?\b)|\b(millions?)\b/i.exec(heading);
  if (!m) return null;
  if (m[3]) return 1e3;
  if (m[4]) return 1e6;
  return UNITS[(m[1] ?? m[2])!.toLowerCase()] ?? null;
}

/** An amount smaller than this isn't a cheque anyone writes: a figure whose unit nobody gave. */
const SMALLEST = 1_000;
/** Under a heading in thousands, a figure this big was typed in full: 25000 is no 25 million. */
const IN_FULL = 10_000;
const YEAR = /^(19|20)\d\d$/;
/** Whether a figure has its currency right before it: "£2000", "USD 2000". "Fund III 2021" has none. */
const signBefore = (before: string) => /[$£€₹₪]\s?$/.test(before) || isCode(/(?<![A-Za-z])([A-Z]{3})\s?$/.exec(before)?.[1] ?? "");

/** The amounts in a text, in whole units, in order: "25-100k" is two amounts in thousands. 0 is one too, in a range that starts there. */
export function amountsIn(text: string, heading = ""): number[] {
  const all: Amount[] = [];
  for (const m of text.matchAll(FIGURE)) {
    const to = m.index + m[0].length;
    if (NOT_MONEY.test(text.slice(to))) continue;
    const name = /[a-z]+$/i.exec(m[0])?.[0].toLowerCase() ?? null;
    const unit = name ? UNITS[name]! : null;
    const digits = name ? m[0].slice(0, -name.length).trim() : m[0];
    const value = numberOf(digits, unit);
    if (Number.isFinite(value)) all.push({ value, unit, from: m.index, to });
  }
  // "2024 fund: £500k to £1m": a year beside amounts is no amount.
  const isYear = (a: Amount) => !a.unit && YEAR.test(text.slice(a.from, a.to).replace(/\D+$/, "")) && !signBefore(text.slice(0, a.from));
  const found = all.some((a) => a.unit || a.value >= IN_FULL) ? all.filter((a) => !isYear(a)) : all;
  const under = found.some((a) => a.unit) ? null : unitOf(heading);
  return found
    .map((a, i) => {
      if (a.unit) return a.value * a.unit;
      if (a.value >= (under === 1e3 ? IN_FULL : SMALLEST)) return a.value;
      // The two ends of a range share the unit one of them has, where that keeps them in order: "100-1M" is a hundred thousand to a million.
      const next = found[i + 1];
      const before = found[i - 1];
      if (next?.unit && THROUGH.test(text.slice(a.to, next.from))) return a.value * (a.value * next.unit <= next.value * next.unit ? next.unit : 1e3);
      if (before?.unit && THROUGH.test(text.slice(before.to, a.from))) return a.value * before.unit;
      return a.value * (under ?? 1);
    })
    .filter((v, i, vs) => v >= SMALLEST || (v === 0 && i === 0 && vs.length > 1));
}

const AT_MOST = /(?:^|[\s(])(?:up\s?to|max(?:imum)?\.?|under|below|less than|no more than|at most|not over|or less|or under)\b|[<≤]/i;
const AT_LEAST = /(?:^|[\s(])(?:from|min(?:imum)?\.?|over|above|more than|at least|starting (?:at|from))\b|[>≥]|\d\s?[a-z]*\s?\+|\b(?:or more|and up|and above|upwards|onwards|minimum)\b/i;

/** What one column says: a range, one amount, "up to" or "from". Null when it gives no amount. */
export function readCheque(text: string, heading = ""): Cheque | null {
  const amounts = amountsIn(text, heading);
  const [min, max] = [Math.min(...amounts), Math.max(...amounts)];
  if (!amounts.length || !max) return null;
  const currency = currencyIn(text) ?? currencyIn(heading);
  const [most, least] = [AT_MOST.test(text), AT_LEAST.test(text)];
  if (amounts.length === 1 && (most || least)) return most ? { min: 0, max, currency } : { min, max: null, currency };
  // "Up to £250k (SEIS), up to £2m (EIS)" starts at nothing, and "£25k up to £250k" doesn't.
  return { min: most && !least && AT_MOST.test(text.slice(0, text.search(/\d/))) ? 0 : min, max, currency };
}

/** An amount kept as money on a field, in its currency's minor units. */
export const chequeOfMinor = (minor: number, currency: string | null | undefined): Cheque | null => {
  const value = minor / 10 ** currencyDigits(currency);
  return Number.isFinite(value) && value >= SMALLEST ? { min: value, max: value, currency: currency ?? null } : null;
};

/**
 * One firm's cheques, from a smallest, a largest and a range, each where the list has it. Two
 * currencies are two facts, so only the first counts. A smallest that says "up to", or a largest that
 * says "from", is taken as it reads.
 */
export function chequeOf(c: { smallest?: Cheque | null; largest?: Cheque | null; size?: Cheque | null }): Cheque | null {
  const said = [c.smallest, c.largest, c.size].filter((x): x is Cheque => !!x);
  if (!said.length) return null;
  const currency = said.find((x) => x.currency)?.currency ?? null;
  const same = (x: Cheque | null | undefined) => (x && (x.currency ?? currency) === currency ? x : null);
  const [smallest, largest, size] = [same(c.smallest), same(c.largest), same(c.size)];
  const [min, max] = [smallest?.min ?? size?.min ?? null, largest?.max ?? size?.max ?? null];
  if (!min && max === null) return { ...said.find(same)!, currency };
  // The two columns the wrong way round.
  return min !== null && max !== null && min > max ? { min: max, max: min, currency } : { min, max, currency };
}

/**
 * Whether a firm's cheques suit a round. They do when its smallest is no more than the round, and
 * don't when its smallest is bigger than all of it. Known only by its largest: they do when even that
 * is no more than the round.
 */
export function chequeVerdict(cheque: Cheque | null, round: { amount: number; currency: string }): Verdict {
  if (!cheque || cheque.currency !== round.currency) return "unknown";
  if (cheque.min !== null) return cheque.min <= round.amount ? "fits" : "out";
  return cheque.max !== null && cheque.max <= round.amount ? "fits" : "unknown";
}

const isOffered = (c: string): c is (typeof RAISE_CURRENCIES)[number] => (RAISE_CURRENCIES as readonly string[]).includes(c);

/** An amount in words: "£25,000", "CHF 100,000", or the figure alone when nobody said the currency. */
export function moneyWords(n: number, currency: string | null): string {
  if (currency && isOffered(currency)) return moneyInEnglish(n, currency);
  const figure = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 }).format(n);
  return currency ? `${currency} ${figure}` : figure;
}

/** A firm's cheques in words: "£25,000 to £150,000", "£100,000", "Up to £500,000", "From £50,000". */
export function chequeWords(c: Cheque): string {
  const say = (n: number) => moneyWords(n, c.currency);
  if (c.min && c.max && c.min < c.max) return `${say(c.min)} to ${say(c.max)}`;
  if (c.min && c.max) return say(c.max);
  return c.min ? `From ${say(c.min)}` : `Up to ${say(c.max!)}`;
}
