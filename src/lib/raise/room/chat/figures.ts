import { quoteKey } from "@/lib/agents/grounding";

/**
 * How Ask the room ties a sentence to its quote (ROOM_CHAT_ENABLED). Pure.
 *
 * Words: every content word of the sentence must be one of its quote's words (as quoteKey compares
 * them, a plural "s" or "es" either way). Left out of that check: a short fixed list of linking words
 * (the, is, and, of...), the brand's own name, and the parts of figures, which the figure check holds.
 *
 * Figures: each figure keeps its currency (a sign or a code), its scale (k, m, bn, thousand, million,
 * billion), a per cent sign and an ordinal, and number words count as figures (one to twenty, the
 * tens, hundred, thousand, million, billion, dozen, half, first to tenth). Every figure in the
 * sentence must be one in its quote, currency and scale included: "$5m" matches "$5 million", never
 * "€5m" or "5m".
 */

/** Linking words a sentence may add to its quote's words. Never a negation, a number or a claim. */
export const LINKING_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "at",
  "for",
  "with",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "has",
  "have",
  "had",
  "it",
  "its",
  "they",
  "them",
  "their",
  "this",
  "that",
  "these",
  "those",
  "there",
  "which",
  "who",
  "does",
  "do",
]);

const UNITS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  half: 0.5,
};
const SCALE_WORDS: Readonly<Record<string, number>> = { dozen: 12, hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
/** Scale letters, only straight after a number: "5m", "12k", "1.2bn". */
const SCALE_LETTERS: Readonly<Record<string, number>> = { k: 1e3, m: 1e6, mn: 1e6, b: 1e9, bn: 1e9 };
const ORDINAL_WORDS: Readonly<Record<string, number>> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
const ORDINAL_ENDS = new Set(["st", "nd", "rd", "th"]);
const SIGNS: Readonly<Record<string, string>> = { "£": "GBP", $: "USD", "€": "EUR", "¥": "JPY", "us$": "USD", "a$": "AUD", "c$": "CAD" };
const CODES: Readonly<Record<string, string>> = { usd: "USD", gbp: "GBP", eur: "EUR", cad: "CAD", aud: "AUD", jpy: "JPY", chf: "CHF", inr: "INR", sgd: "SGD", nzd: "NZD" };
const CURRENCY_WORDS: Readonly<Record<string, string>> = { dollar: "USD", dollars: "USD", pound: "GBP", pounds: "GBP", euro: "EUR", euros: "EUR" };

const TOKEN = /us\$|a\$|c\$|[£$€¥]|\d+(?:,\d{3})*(?:\.\d+)?|%|\p{L}+/gu;

const canonical = (n: number) => String(Number(n.toPrecision(12)));
const isDigits = (t: string) => /^\d/.test(t);

/**
 * Every figure in some words, each as "<currency>|<value>" and then "|%", "|x" or "|th" when it is a
 * per cent, a multiple or an ordinal: "$2 million" is "USD|2000000", "40%" is "|40|%", "1st" is "|1|th".
 */
export function figuresIn(text: string): string[] {
  const t = [...text.normalize("NFKC").toLowerCase().matchAll(TOKEN)].map((m) => m[0]);
  const out: string[] = [];
  let currency = "";
  for (let i = 0; i < t.length; i += 1) {
    const tok = t[i]!;
    if (SIGNS[tok]) {
      currency = SIGNS[tok]!;
      continue;
    }
    if (CODES[tok] && i + 1 < t.length && isDigits(t[i + 1]!)) {
      currency = CODES[tok]!;
      continue;
    }
    let value: number | null = null;
    let ordinal = false;
    if (isDigits(tok)) {
      value = Number(tok.replace(/,/g, ""));
      const next = t[i + 1];
      if (next && SCALE_LETTERS[next] !== undefined) {
        value *= SCALE_LETTERS[next]!;
        i += 1;
      } else if (next && ORDINAL_ENDS.has(next)) {
        ordinal = true;
        i += 1;
      }
    } else if (UNITS[tok] !== undefined) {
      value = UNITS[tok]!;
      // "twenty five"
      if (value >= 20 && value % 10 === 0 && UNITS[t[i + 1] ?? ""] !== undefined && UNITS[t[i + 1]!]! < 10 && UNITS[t[i + 1]!]! >= 1) {
        value += UNITS[t[i + 1]!]!;
        i += 1;
      }
    } else if (ORDINAL_WORDS[tok] !== undefined) {
      value = ORDINAL_WORDS[tok]!;
      ordinal = true;
    } else if (SCALE_WORDS[tok] !== undefined) {
      value = 1;
      i -= 1; // the scale below reads this word
    }
    if (value === null) {
      currency = "";
      continue;
    }
    // Scale words after it: "two hundred thousand", "5 million", "two dozen".
    while (!ordinal && SCALE_WORDS[t[i + 1] ?? ""] !== undefined) {
      value *= SCALE_WORDS[t[i + 1]!]!;
      i += 1;
    }
    let kind = ordinal ? "|th" : "";
    const next = t[i + 1];
    if (!ordinal && next === "%") {
      kind = "|%";
      i += 1;
    } else if (!ordinal && next === "percent") {
      kind = "|%";
      i += 1;
    } else if (!ordinal && next === "per" && t[i + 2] === "cent") {
      kind = "|%";
      i += 2;
    } else if (!ordinal && next === "x") {
      kind = "|x";
      i += 1;
    } else if (!ordinal && next && (CODES[next] || CURRENCY_WORDS[next])) {
      currency = CODES[next] ?? CURRENCY_WORDS[next]!;
      i += 1;
    }
    out.push(`${currency}|${canonical(value)}${kind}`);
    currency = "";
  }
  return out;
}

/** Whether a word is part of a figure, which the figure check holds rather than the word check. */
function figureWord(w: string): boolean {
  return (
    isDigits(w) ||
    UNITS[w] !== undefined ||
    SCALE_WORDS[w] !== undefined ||
    ORDINAL_WORDS[w] !== undefined ||
    CODES[w] !== undefined ||
    CURRENCY_WORDS[w] !== undefined ||
    w === "percent" ||
    w === "per" ||
    w === "cent"
  );
}

/** Whether every content word of a sentence is one of its quote's words. */
export function wordsFromQuote(text: string, quote: string, brand: string): boolean {
  const have = new Set(quoteKey(quote).split(" ").filter(Boolean));
  const brandWords = new Set(quoteKey(brand).split(" ").filter(Boolean).flatMap((w) => [w, `${w}s`]));
  const known = (w: string) => have.has(w) || have.has(`${w}s`) || have.has(`${w}es`) || (w.endsWith("es") && have.has(w.slice(0, -2))) || (w.endsWith("s") && have.has(w.slice(0, -1)));
  return quoteKey(text)
    .split(" ")
    .filter(Boolean)
    .every((w) => LINKING_WORDS.has(w) || brandWords.has(w) || figureWord(w) || known(w));
}

/** Whether every figure in a sentence is one in its quote, currency and scale included. */
export function figuresFromQuote(text: string, quote: string): boolean {
  const have = new Set(figuresIn(quote));
  return figuresIn(text).every((f) => have.has(f));
}
