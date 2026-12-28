/**
 * Figures in words, each read as a value, so "£14.2k" and "£14,200" are one figure. An intro may use
 * only the figures it was given (madeUpFigures in ./intro.ts), as may a pitch script, an FAQ answer
 * and an application's answer, and a draft that still says a figure its deck has moved on from is
 * found by the same reading (./oldNumbers.ts), also in the browser as an admin types. Pure.
 */

/** Month names, but May only with a capital, so "30 may sign" is no date. Matched without case. */
const MONTH_NAMES = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
/** Dates are never figures: "26 Nov", "Nov 26", "26 May", "2026-11-26", "26/11/2026" (a d/d date only with its year). */
const DATES = new RegExp(`\\b${DAY}\\s+(?:${MONTH_NAMES})\\b|\\b(?:${MONTH_NAMES})\\.?\\s+${DAY}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}/(?:\\d{4}|\\d{2})\\b`, "gi");
const MAY_DATES = new RegExp(`\\b${DAY}\\s+May\\b|\\bMay\\s+${DAY}\\b`, "g");
/** The length of the call an intro asks for ("20 minutes for a call", "a 15 minute call"), and no other minutes. */
const CALL_LENGTH = /\b\d{1,3}[\s-]*(?:minutes?|mins?)\s+(?:(?:for|on)\s+(?:a|an)\s+(?:quick\s+|short\s+)?|to\s+)?(?:call|chat|meeting|talk|meet)\b/gi;
/** "2 million", "£1.2 billion": one figure. */
const SCALED = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?\s+(?:thousand|million|billion)\b/gi;
/** "92 percent": the same as 92%. */
const PERCENT_WORD = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?\s+per\s?cent\b/gi;
/** "£14.2k", "1.5m", "£2bn", "3x": one figure, never a "£14" or "1" from inside it. */
const SUFFIXED = /(?<![\p{L}\p{N}_])[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:bn|[kKmMbBxX])(?![\p{L}\p{N}_])/gu;
/** Any other figure: digits with commas, a decimal part, a currency sign or a percent, not inside a word (Q3, B2B, 1st). */
const NUMBER = /(?<![\p{L}\p{N}_])[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?%?(?![\p{L}\p{N}_])/gu;
/** A year reads as one after in, since, by, from, until, of or a month, or before a month: "in 2024", "Nov 2026". Elsewhere "2000 clinics" is a figure. */
const YEAR_WORD_BEFORE = /\b(?:in|since|by|from|until|of)\s+$/i;
const YEAR_MONTH_BEFORE = new RegExp(`(?:\\b(?:${MONTH_NAMES})\\.?\\s+$)`, "i");
const YEAR_MONTH_AFTER = new RegExp(`^\\s+(?:${MONTH_NAMES})\\b`, "i");
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/**
 * With more currencies on (RAISE_MORE_CURRENCIES_ENABLED), a figure carries its currency: £, $, €,
 * ₹, C$, A$, NZ$, S$ (or US$, CA$, AU$) or a code before it, and lakh and crore scale it. Each key
 * names the currency by its code ("CAD:14200"), so "C$14,200" and "CAD 14,200" are one figure and
 * never the same as "£14,200". Off, the patterns above, as before.
 */
const MORE_SIGN = "(?:(?:US|CA|AU|NZ|[CAS])\\$|[£$€₹]|(?:USD|GBP|EUR|CAD|AUD|NZD|INR|SGD)\\s?)";
const MORE_SCALED = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?\\s+(?:thousand|million|billion|lakhs?|crores?)\\b`, "giu");
const MORE_PERCENT_WORD = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?\\s+per\\s?cent\\b`, "giu");
const MORE_SUFFIXED = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?(?:bn|[kKmMbBxX])(?![\\p{L}\\p{N}_])`, "giu");
const MORE_NUMBER = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?%?(?![\\p{L}\\p{N}_])`, "giu");
const MORE_SCALE: Record<string, number> = { ...SCALE, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7 };
const MORE_CODE: Record<string, string> = { "£": "GBP", $: "USD", "us$": "USD", "€": "EUR", "₹": "INR", "c$": "CAD", "ca$": "CAD", "a$": "AUD", "au$": "AUD", "nz$": "NZD", "s$": "SGD" };

/** A figure as a key by its value and currency code: "C$14.2k" and "CAD 14,200" are both "CAD:14200". */
function moreKey(raw: string): string {
  const s = raw.toLowerCase().replace(/[\s,]/g, "");
  const m = /^(us\$|ca\$|au\$|nz\$|[cas]\$|[£$€₹]|usd|gbp|eur|cad|aud|nzd|inr|sgd)?(\d+(?:\.\d+)?)(%|percent|x|k|thousand|m|million|bn|b|billion|lakhs?|crores?)?$/.exec(s);
  if (!m) return s;
  const [, sign, digits, unit] = m;
  const cur = sign ? `${MORE_CODE[sign] ?? sign.toUpperCase()}:` : "";
  const value = Number(digits);
  if (unit === "%" || unit === "percent") return `${cur}${value}%`;
  if (unit === "x") return `${value}x`;
  return `${cur}${unit ? Math.round(value * MORE_SCALE[unit]! * 100) / 100 : value}`;
}

/** A figure as a key by its value: "£14.2k", "£14,200" and "£14.2 thousand" are all "£14200"; "92 percent" is "92%"; "3X" is "3x". */
function figureKey(raw: string): string {
  const s = raw.toLowerCase().replace(/[\s,]/g, "");
  const m = /^([£$€]?)(\d+(?:\.\d+)?)(%|percent|x|k|thousand|m|million|bn|b|billion)?$/.exec(s);
  if (!m) return s;
  const [, cur, digits, unit] = m;
  const value = Number(digits);
  if (unit === "%" || unit === "percent") return `${cur}${value}%`;
  if (unit === "x") return `${value}x`;
  return `${cur}${unit ? Math.round(value * SCALE[unit]! * 100) / 100 : value}`;
}

function isYear(raw: string, before: string, after: string): boolean {
  if (!/^\d{4}$/.test(raw) || Number(raw) < 1900 || Number(raw) > 2100) return false;
  // May only with a capital: "may" next to a number is the verb.
  return YEAR_WORD_BEFORE.test(before) || YEAR_MONTH_BEFORE.test(before) || /\bMay\s+$/.test(before) || YEAR_MONTH_AFTER.test(after) || /^\s+May\b/.test(after);
}

/**
 * The figures in some words, each as a key by its value ("4310", "£14200", "£1500000", "92%",
 * "3x"; with more currencies on, "GBP:14200"). Dates, a year where it reads as one and the length
 * of a call are left out; a suffixed or scaled figure is one figure, never the digits inside it. Pure.
 */
export function figuresOf(text: string, more = false): string[] {
  let t = text.replace(DATES, (m) => " ".repeat(m.length)).replace(MAY_DATES, (m) => " ".repeat(m.length)).replace(CALL_LENGTH, (m) => " ".repeat(m.length));
  const keyOf = more ? moreKey : figureKey;
  const keys: string[] = [];
  for (const re of more ? [MORE_SCALED, MORE_PERCENT_WORD, MORE_SUFFIXED] : [SCALED, PERCENT_WORD, SUFFIXED]) {
    t = t.replace(re, (m) => {
      keys.push(keyOf(m));
      return " ".repeat(m.length);
    });
  }
  for (const m of t.matchAll(more ? MORE_NUMBER : NUMBER)) {
    const at = m.index ?? 0;
    if (isYear(m[0], t.slice(Math.max(0, at - 20), at), t.slice(at + m[0].length, at + m[0].length + 12))) continue;
    keys.push(keyOf(m[0]));
  }
  return [...new Set(keys)];
}

const ONE_DAY = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAMES}|May)\\b|\\b(${MONTH_NAMES}|May)\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*%)`, "gi");
/** The days some words name, each as "9 dec". The same reading as figuresOf, which leaves them out, but for "30 may sign". Pure. */
export function daysIn(text: string): string[] {
  const days = [...text.matchAll(ONE_DAY)].flatMap((m) => ((m[2] ?? m[3]) === "may" ? [] : [`${Number(m[1] ?? m[4])} ${(m[2] ?? m[3])!.slice(0, 3).toLowerCase()}`]));
  return [...new Set(days)];
}

/** What names a figure's currency at the start of its key. */
export const currencyOf = (more: boolean) => (more ? /^[A-Z]{3}:/ : /^[£$€]/);
