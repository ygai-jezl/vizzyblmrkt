import type { UseRead } from "@/lib/connectors/byUse";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { CAP_MEANINGS_MATCHED, NOT_A_FIGURE, NOT_A_FIGURE_BEFORE, capFiguresIn, capValuesOf, normaliseFigureText, type CapValue } from "@/lib/raise/capFigures";

/**
 * The one place the cap table in application drafts uses the shared cap figure matcher
 * (src/lib/raise/capFigures.ts: currency, precision, number words), so a change to its signatures is
 * fixed here only. Application answers are where the cap table's figures are offered on purpose, so
 * they match every figure the read gives: every row (`all`), not only today's, since an application
 * asks about past rounds too, and money raised in each round, which the matcher's own list leaves
 * out. Whether an answer is held out of brand search has its own, more lenient match (capHoldsIn,
 * couldHoldCapFigure); whether a figure is flagged as made up keeps the shared matcher's rules.
 * Pure, and reads nothing.
 */

export type { CapValue };

/** The figures an application answer's figures are matched against, from one read of the cap table across its lists. */
export function capAnswerValues(reads: ReadonlyArray<Pick<UseRead, "connectionId" | "connector" | "rows">>, meanings: readonly MeaningKey[]): CapValue[] {
  const matched: readonly MeaningKey[] = CAP_MEANINGS_MATCHED;
  // Money the shared list leaves out on purpose for decks, such as money raised: offered here.
  const more = meanings.filter((m) => !matched.includes(m) && MEANINGS[m].unit === "money");
  const own = reads.flatMap((read) =>
    read.rows.flatMap((row) =>
      more.flatMap((meaning): CapValue[] => {
        const value = row.m[meaning];
        return typeof value === "number" && Number.isFinite(value) ? [{ meaning, connector: read.connector, connectionId: read.connectionId, money: true, currency: row.keys.currency ?? null, value }] : [];
      }),
    ),
  );
  const out = capValuesOf(reads, { all: true });
  for (const v of own) if (!out.some((o) => o.meaning === v.meaning && o.value === v.value && o.currency === v.currency)) out.push(v);
  return out;
}

/** Characters that never show, dropped inside a number: zero width space and joiners, the word joiner, a soft hyphen. */
const INVISIBLE = /^[\u200b-\u200d\u2060\u00ad]$/u;
/** Arabic's own thousands and decimal marks. */
const ARABIC_MARKS: Record<string, string> = { "\u066c": ",", "\u066b": "." };
/** A digit or a number's mark, on either side of a character that never shows. */
const NUMBER_PART = /^[\d,.'\u2019 ]$/u;

/** A digit's value in any script: digits come in runs of ten from zero, so it is how many digits sit just below it. */
function digitOf(c: string): string {
  let cp = c.codePointAt(0)!;
  let below = 0;
  while (below < 60 && /\p{Nd}/u.test(String.fromCodePoint(cp - 1))) {
    below += 1;
    cp -= 1;
  }
  return String(below % 10);
}

/**
 * Some words as the matches read them, never as stored: each character in compatibility form (NFKC:
 * full width digits and commas, thin, figure and narrow spaces as spaces), a digit of any script
 * ("١٩", "۱۹", "१२") as its ASCII digit, Arabic's marks as a comma and a point, a character that
 * never shows dropped inside a number, and a number broken across lines ("12,400,\n000") joined.
 * Other number signs ("²", "½") stay as they are, so "2²" is never 22. Each character maps back to
 * the one it came from (`from`, with the words' length last), so a match is blanked where it was
 * written. The one place the matches normalise words, until the shared cap figure reader
 * (capFigures.ts) gives its own.
 */
export function capMatchText(text: string): { text: string; from: number[] } {
  const chars = [...text];
  let out = "";
  const from: number[] = [];
  let at = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    let piece: string;
    if (/\p{Nd}/u.test(c)) piece = digitOf(c);
    else if (c in ARABIC_MARKS) piece = ARABIC_MARKS[c]!;
    else if (INVISIBLE.test(c) && NUMBER_PART.test(out.at(-1) ?? "") && /^[\p{Nd},.'\u2019\u066b\u066c]$/u.test(chars[i + 1] ?? "")) piece = "";
    else if (/\p{No}/u.test(c)) piece = c;
    else piece = c.normalize("NFKC");
    for (let k = 0; k < piece.length; k++) {
      out += piece[k];
      from.push(at);
    }
    at += c.length;
  }
  from.push(text.length);
  // A number broken across lines after a grouping mark is one number.
  let joined = "";
  const map: number[] = [];
  let last = 0;
  for (const m of out.matchAll(/(?<=\d[,.'\u2019])[ \t]*\r?\n[ \t]*(?=\d)/gu)) {
    joined += out.slice(last, m.index);
    map.push(...from.slice(last, m.index));
    last = m.index! + m[0].length;
  }
  joined += out.slice(last);
  map.push(...from.slice(last));
  return { text: joined, from: map };
}

/** Spans in the copy guard's copy of some words, back where they are in the words. */
const spansBack = (from: readonly number[], spans: ReadonlyArray<{ at: number; end: number }>) => spans.map(({ at, end }) => ({ at: from[at]!, end: from[end]! }));

/**
 * Where some words hold one of those figures, in order, as the shared matcher reads them: it reads
 * digits of any script and places each span where it was written, and never reads a percentage, a
 * multiple or an ordinal as a figure (its own lists, NOT_A_FIGURE).
 */
export function capSpansIn(text: string, values: readonly CapValue[]): Array<{ at: number; end: number }> {
  return capFiguresIn(text, values).map(({ at, end }) => ({ at, end }));
}

/** Horizontal white space, as the shared reader reads a word on its number's own line. */
const H = "[^\\S\\r\\n\\u2028\\u2029]";
/** A letter of a script that puts spaces between words: a word from the lists ends where such a word does. */
const LETTER = "[\\p{sc=Latin}\\p{sc=Cyrillic}\\p{sc=Greek}\\p{sc=Arabic}]";
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Words from the shared lists as one pattern, longest first: a space in one may be any horizontal space or none. */
const anyOf = (words: readonly string[]) => [...new Set(words)].sort((a, b) => b.length - a.length).map((w) => escapeRe(w).replace(/ /g, `${H}?`)).join("|");
const listed = (kind: keyof typeof NOT_A_FIGURE) => Object.values(NOT_A_FIGURE[kind]).flat();
const OF_LETTERS = /^\p{L}{3,}$/u;
/**
 * What makes a number never a cap table figure, from the shared reader's own lists in every brand
 * language (NOT_A_FIGURE): a percent word or sign after a space, a hyphen or nothing ("12,4
 * Prozent", "12-percent", "12 %"), a multiple in letters the same way ("12-fach", "12 times"), and a
 * multiple's sign or an ordinal right after it ("12×", "12x", "12倍", "12th", "12º").
 */
const NOT_AFTER = new RegExp(`^(?:${H}?-?${H}?(?:${anyOf([...listed("percent"), ...listed("multiple").filter((w) => OF_LETTERS.test(w))])})|(?:${anyOf([...listed("multiple").filter((w) => !OF_LETTERS.test(w)), ...listed("ordinal")])}))(?!${LETTER}|\\d)`, "iu");
/** The same written before it: "%12,4", "第12位", "제12" (NOT_A_FIGURE_BEFORE). */
const NOT_BEFORE = new RegExp(`(?:${anyOf(NOT_A_FIGURE_BEFORE)})$`, "u");
/** Whether a number between these words is never a figure: a percentage, a multiple or an ordinal, by the shared lists. */
const notAFigure = (before: string, after: string) => NOT_AFTER.test(after) || NOT_BEFORE.test(before);

/**
 * Scale words after a number, after a space, a hyphen or none: "12.4M", "12.4 million", "12.4 Mio.",
 * "12-million-euro", "₹1.24 Cr", "124 lacs", "$1.5 mil", "19,85 Millionen", "1,985万", "21 US cents".
 * The hold's own list, until the shared cap figure reader gives its own.
 */
const SCALE: Record<string, number> = {
  k: 1e3, thousand: 1e3, thousands: 1e3, tsd: 1e3,
  m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, mio: 1e6, mil: 1e6, mill: 1e6, million: 1e6, millions: 1e6, millones: 1e6, millón: 1e6, millon: 1e6,
  millionen: 1e6, milioni: 1e6, milione: 1e6, milhão: 1e6, milhões: 1e6, millió: 1e6, miljoen: 1e6, miljon: 1e6, miljoner: 1e6,
  b: 1e9, bn: 1e9, bil: 1e9, bln: 1e9, billion: 1e9, billions: 1e9, mrd: 1e9, milliarde: 1e9, milliarden: 1e9,
  lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7,
  cent: 0.01, cents: 0.01, "¢": 0.01,
};
/** Scales written in Han characters, read with no space or word boundary: 1,985万, 1.5億, 1億2千万. */
const HAN_SCALE: Record<string, number> = { 千万: 1e7, 万: 1e4, 億: 1e8, 亿: 1e8 };
const SCALE_WORDS = Object.keys(SCALE).filter((w) => w !== "¢").sort((a, b) => b.length - a.length).join("|");

const SPACE = /[\s\u00a0\u202f]+/gu;

/** Directly before a figure, part of it: a currency sign, a letter, a digit, a digit and a grouping, decimal or fraction mark, or a sign and a space. */
const PART_BEFORE = /(?:[\p{Sc}\p{L}\p{N}]|\p{N}[.,'\u2019/]|\p{Sc}[\s\u00a0\u202f])$/u;
/** A currency's word or sign in letters directly before a figure: "Rs 2", "Rs. 2", "Fr. 2", "SFr 2", "kr 2", and "R 2" in a capital. */
const MONEY_BEFORE = /(?<![\p{L}])(?:[Rr][Ss]\.?|[Ss][Ff][Rr]\.?|[Ff][Rr]\.|[Kk][Rr]\.?|R)[\s  ]*$/u;
/** Three letters on their own and a space directly before a figure: a currency code or not (codeBy). */
const THREE_BEFORE = /(?<!\p{L})(\p{L}{3})[\s\u00a0\u202f]$/u;
/** Directly after a figure, part of it: a letter (a scale, a unit or x), a digit, more groups, decimals or a fraction, a percent sign, a currency sign or ¢. */
const PART_AFTER = /^(?:[\p{L}\p{N}%\p{Sc}]|[.,'\u2019/]\p{N})/u;
/** Currency words after a figure: "2 francs", "2 rupees", "10,000,000 US dollars", "2 kr". */
const CURRENCY_WORDS = "(?:u\\.?\\s?s\\.?\\s?)?dollars?|euros?|pounds?|francs?|rupees?|yen|yuan|renminbi|kr|kronor|kroner|krona|krone|won|pesos?|reais|real|rand|lira|bucks|(?:u\\.?\\s?s\\.?\\s?)?cents?";
/**
 * After a space, a hyphen or a dash: a scale (the hold's own list, "2 Cr", "2 mil", "2 lacs", "2
 * Mrd"), a currency word, a percent sign or a currency sign. A Han scale ("2万") sits directly after, a letter.
 */
const WORD_AFTER = new RegExp(`^[\\s\\u00a0\\u202f\\u2013-]+(?:(?:${SCALE_WORDS}|${CURRENCY_WORDS}|L)(?![\\p{L}])|[%\\p{Sc}])`, "iu");
/**
 * A percentage, a multiple or an ordinal from the shared lists on either side, after any spaces, a
 * hyphen or a dash ("4 Prozent", "12 pour cent", "12-fach", "12× return", "4 th", "%12").
 */
const LISTED_AFTER = new RegExp(`^[\\s\\u00a0\\u202f\\u2013-]*(?:${anyOf([...listed("percent"), ...listed("multiple"), ...listed("ordinal")])})(?!${LETTER}|\\d)`, "iu");
const LISTED_BEFORE = new RegExp(`(?:${anyOf(NOT_A_FIGURE_BEFORE)})[\\s\\u00a0\\u202f]*$`, "u");
/** A minus sign right before a figure: "-$1,500,000", "−420,000" is another figure. */
const MINUS_BEFORE = /[-\u2212\u2012\u2013\u2014\ufe63\uff0d]$/u;
/** A unit after a figure: "12 km", "4 kg", "950 m²". A copy counts things, never measures them. */
const UNIT_AFTER = /^[\s\u00a0\u202f]*(?:km|cm|mm|kg|mg|g|mi|ft|lbs?|oz|ml|l|kwh|kw|mw|gw|tb|gb|mb|kb|ms|sec|min|hrs?|h|m²|km²|m2|km2|㎡|°[cf]?)(?![\p{L}\p{N}])/iu;
/** Another group of three digits after a space, or one before a copy that starts with three: "7 450 000" is never "7 450". */
const GROUP_AFTER = /^[\s\u00a0\u202f]\d{3}(?!\d)/u;
const GROUP_BEFORE = /(?<!\d)\d{1,3}[\s\u00a0\u202f]$/u;
/** Three letters on their own after a space: a currency code or not (codeBy). */
const THREE_AFTER = /^[\s\u00a0\u202f]+(\p{L}{3})(?!\p{L})/u;
/** A plain count the shared matcher reads, to ask it whether three letters by a number name a currency. */
const PROBE: CapValue = { meaning: CAP_MEANINGS_MATCHED.find((m) => MEANINGS[m].unit !== "money")!, connector: "", connectionId: "", money: false, currency: null, value: 12 };
/** Every ISO 4217 code this runtime knows. */
const ISO_CODES: ReadonlySet<string> = new Set(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : []);
/**
 * Whether three letters by a figure are its currency code: a code in capitals ("CHF", "ALL", never
 * "NEW" or "CEO"), or one the shared matcher reads in lower case too ("chf", "usd", but not "all" or
 * "top"), asked of the matcher itself so the two never disagree.
 */
const codeBy = (word: string, side: "before" | "after") =>
  /^\p{Lu}{3}$/u.test(word) ? ISO_CODES.has(word) : !capFiguresIn(side === "before" ? `${word} 12` : `12 ${word}`, [PROBE]).length;

/**
 * Where some words hold a figure exactly as the application's list printed it ("CHF 1,500,000",
 * "₹15,00,000", "4"), any run of spaces matching any other, as the whole figure: nothing that would
 * make it another figure sits directly before or after it, such as a sign or a code ("$2" isn't
 * "2", nor "€10,000,000" "10,000,000"), a scale or a unit ("$2M", "2 million", "2%", "4x"), or more
 * digits ("1,500,000,000"). So a figure copied from the list is always known, in any currency or
 * grouping, whatever the shared matcher reads, and a made up one around it is still flagged.
 */
export function capShownSpansIn(words: string, shown: readonly string[]): Array<{ at: number; end: number }> {
  const read = capMatchText(words);
  const text = read.text;
  const out: Array<{ at: number; end: number }> = [];
  for (const s of new Set(shown.map((x) => capMatchText(x.trim()).text).filter(Boolean))) {
    const body = s
      .split(SPACE)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[\\s\\u00a0\\u202f]+");
    for (const m of text.matchAll(new RegExp(body, "gu"))) {
      const at = m.index!;
      const end = at + m[0].length;
      const before = text.slice(0, at);
      const after = text.slice(end);
      const codeBefore = before.match(THREE_BEFORE)?.[1];
      const codeAfter = after.match(THREE_AFTER)?.[1];
      if (PART_BEFORE.test(before) || MONEY_BEFORE.test(before) || PART_AFTER.test(after) || WORD_AFTER.test(after)) continue;
      if (LISTED_AFTER.test(after) || LISTED_BEFORE.test(before) || MINUS_BEFORE.test(before) || UNIT_AFTER.test(after)) continue;
      if (GROUP_AFTER.test(after) || (/^\d{3}(?!\d)/u.test(m[0]) && GROUP_BEFORE.test(before))) continue;
      if ((codeBefore && codeBy(codeBefore, "before")) || (codeAfter && codeBy(codeAfter, "after"))) continue;
      out.push({ at, end });
    }
  }
  return spansBack(read.from, out).sort((a, b) => a.at - b.at);
}

/**
 * A count read as an answer may copy it, at face value: grouped by thousands with a comma, a space (a
 * narrow or no break space too, as the copy guard reads any space as one), a point or an apostrophe,
 * and not ("7,450", "7 450", "7.450", "7'450", "7450").
 */
export function capCountForms(counts: readonly number[]): string[] {
  return [...new Set(counts.filter((n) => Number.isInteger(n) && n > 0).flatMap((n) => {
    const grouped = n.toLocaleString("en-US");
    return [grouped, String(n), grouped.replace(/,/g, " "), grouped.replace(/,/g, "."), grouped.replace(/,/g, "'")];
  }))];
}

/** Two values equal within floating point, as the shared matcher compares them. */
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** The fewest significant digits a figure shows to hold, as the shared matcher asks to match. */
const MIN_DIGITS = 2;
/** The fewest significant digits a number with a decimal mark shows to hold by its leading digits, whatever follows it. */
const LEADING_DIGITS = 3;
/** How far below a whole step a quotient may fall in floating point and still be that step, when a figure's digits are cut short. */
const CUT_SLACK = 1e-9;

const LATIN_SCALE = new RegExp(`^[\\s\\u2013-]?(?:u\\.?\\s?s\\.?\\s?(?=cents?))?(${SCALE_WORDS})\\.?(?![\\p{L}])|^\\s?(¢)`, "iu");
/** "L" for lakh only as a capital ("₹124 L", "124L"): a small l is a litre. */
const LAKH_L = /^\s?(L)(?![\p{L}])/u;
const HAN = /^\s?(千万|万|億|亿)/u;

/** The scale word directly after a number, and how long it is. */
function scaleAt(rest: string): { factor: number; length: number } | null {
  const latin = rest.match(LATIN_SCALE);
  if (latin) return { factor: SCALE[(latin[1] ?? latin[2])!.toLowerCase()] ?? 1, length: latin[0].length };
  const l = rest.match(LAKH_L);
  if (l) return { factor: 1e5, length: l[0].length };
  const han = rest.match(HAN);
  return han ? { factor: HAN_SCALE[han[1]!]!, length: han[0].length } : null;
}

/** A run of digits with grouping or decimal marks between them; a space only before a group of three. */
const RUN = /(?<![\p{N}])\d+(?:(?:[,.'’]|[   ](?=\d{3}(?!\d)))\d+)*/gu;
const GAP = /[   ]/;
/** The other end of a range, to give its scale to both ends: "1.5-2M", "1.5 to 2 million", "$1.5–2M". */
const RANGE_TO = /^\s*(?:-|–|—|to|or)\s*\p{Sc}?\s*\d+(?:[.,]\d+)?/iu;
/** A smaller part after a scaled number, summed with it: "$19 million 850 thousand", "1億2千万". */
const NEXT_PART = /^[\s,]*(?:and\s+)?(\d+(?:[.,]\d{1,2})?)/iu;
/** The months, as a date names them before a year: "May 2023", "Sept. 3, 2023". */
const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
/** What makes four digits from 1900 to 2099 a year: in, since, by, from, until, a month, a day, a quarter or a half, FY. */
const DATE_WORDS = `(?:(?<![\\p{L}])(?:in|since|by|from|until|till|through)\\s+|(?<![\\p{L}])(?:${MONTHS})\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?|(?<![\\p{L}])[qh][1-4]\\s*'?|(?<![\\p{L}])fy\\s*'?|(?<!\\d)\\d{1,2}[/.-])`;
/** A year in a date: that context before it, or the year before it in a range ("from 2019 to 2021"). */
const DATE_BEFORE = new RegExp(`(?:${DATE_WORDS}|${DATE_WORDS}(?:19|20)\\d\\d\\s*(?:-|\\u2013|to|and)\\s*)$`, "iu");
/**
 * What a cap table or an application counts, right after a number: then it is a count, never a year,
 * whatever comes before ("grew by 2023 users", "from 1950 to 2023 options").
 */
const COUNT_AFTER = /^[\s\u00a0\u202f]+(?:(?:share|option|unit|user|customer|client|member|employee|hire|founder|investor|subscriber|patient|student|account|order|store|site|location|clinic|download|install|seat|licen[cs]e|warrant|note|safe|grant|holder|shareholder|stockholder|round)s?|people|staff)(?![\p{L}])/iu;
/** Four digits from 1900 to 2099 in a date ("in 2023", "May 2023", "Q3 2023", "by 2023."), and no count noun after them. */
const yearIn = (digits: string, before: string, after: string) => /^(?:19|20)\d\d$/.test(digits) && DATE_BEFORE.test(before) && !COUNT_AFTER.test(after);
/** An exponent after a number: "1.5e6". */
const EXPONENT = /^[eE]\+?(\d{1,2})(?![\p{L}\p{N}])/u;

/** A figure the hold reads: its value, the precision it shows, its significant digits as written, and what it is. */
interface HoldFigure {
  value: number;
  precision: number;
  /** The digits as written with leading and trailing zeros left out, for a number with a decimal mark. */
  sig: string;
  /** Written with a decimal mark: "19.85", "12,4". */
  decimal: boolean;
  /**
   * How many significant digits it shows: at its precision ("4,000" four, "$2.0M" two), but a number
   * with a decimal mark and no scale shows its digits without trailing zeros ("2.000" one, as it may
   * be two thousand).
   */
  digits: number;
  /** Four digits from 1900 to 2099 in a date ("in 2023", "May 2023", "FY2023"): a year, never a figure. A bare one is a number. */
  year: boolean;
}

/** How many significant digits a value shows at a precision: "$20M" two, "$19,850,000" eight. */
const shownDigits = (value: number, precision: number) => String(Math.round(value / precision)).replace(/^0+/, "").length;

/** Whether marks group a number's digits: by threes ("12,400,000", "12'400'000", "12 400 000"), or India's way ("1,24,00,000"). */
function grouped(parts: readonly string[], marks: readonly string[]): boolean {
  if (!marks.length) return true;
  if (new Set(marks).size !== 1) return false;
  if (parts[0]!.length <= 3 && parts.slice(1).every((p) => p.length === 3)) return true;
  return marks[0] === "," && parts.length >= 3 && parts[0]!.length <= 2 && parts.slice(1, -1).every((p) => p.length === 2) && parts.at(-1)!.length === 3;
}

/**
 * Every way a run of digits reads: grouped as a whole number; with its last mark as a decimal mark (a
 * point, or a comma followed by one or two digits, so "4,000" is only four thousand); and each part
 * alone where a space could sit between two numbers ("In 2019 950 options").
 */
function readingsOf(run: string): Array<{ value: number; decimals: number; sig: string }> {
  const marks = run.match(/\D/g) ?? [];
  const parts = run.split(/\D/);
  const out: Array<{ value: number; decimals: number; sig: string }> = [];
  const digits = parts.join("");
  if (grouped(parts, marks)) out.push({ value: Number(digits), decimals: 0, sig: digits.replace(/^0+/, "") });
  const last = marks.at(-1);
  const tail = parts.at(-1)!;
  const decimalMark = last === "." || (last === "," && tail.length <= 2);
  if (decimalMark && !marks.slice(0, -1).includes(last!) && grouped(parts.slice(0, -1), marks.slice(0, -1))) {
    out.push({ value: Number(`${parts.slice(0, -1).join("")}.${tail}`), decimals: tail.length, sig: digits.replace(/^0+/, "").replace(/0+$/, "") });
  }
  if (marks.some((m) => GAP.test(m))) for (const piece of run.split(GAP)) out.push(...readingsOf(piece));
  return out.filter((r) => Number.isFinite(r.value));
}

/** Every figure in digits, each way it could read, with a scale written after it or after the other end of its range. */
function digitFigures(text: string): HoldFigure[] {
  const out: HoldFigure[] = [];
  for (const m of text.matchAll(RUN)) {
    let rest = text.slice(m.index! + m[0].length);
    const exp = rest.match(EXPONENT);
    const tens = exp ? 10 ** Number(exp[1]) : 1;
    if (exp) rest = rest.slice(exp[0].length);
    if (notAFigure(text.slice(0, m.index), rest)) continue;
    const range = scaleAt(rest) ? null : rest.match(RANGE_TO);
    const scale = scaleAt(range ? rest.slice(range[0].length) : rest);
    // Smaller parts after the scale add to it.
    let extra = 0;
    let smallest: number | null = null;
    if (scale && !range) {
      let after = rest.slice(scale.length);
      let current = scale.factor;
      for (let part = after.match(NEXT_PART); part; part = after.match(NEXT_PART)) {
        const next = scaleAt(after.slice(part[0].length));
        if (!next || next.factor >= current) break;
        const n = Number(part[1]!.replace(",", "."));
        const decimals = part[1]!.split(/[.,]/)[1]?.length ?? 0;
        extra += n * next.factor;
        smallest = next.factor * 10 ** -decimals;
        current = next.factor;
        after = after.slice(part[0].length + next.length);
      }
    }
    const year = !exp && yearIn(m[0], text.slice(0, m.index), rest);
    for (const r of readingsOf(m[0])) {
      const value = r.value * tens;
      const precision = 10 ** -r.decimals * tens;
      out.push({ value, precision, sig: r.sig, decimal: r.decimals > 0, digits: r.decimals > 0 ? r.sig.length : shownDigits(value, precision), year: year && !scale });
      if (scale) {
        const scaled = { value: value * scale.factor + extra, precision: smallest ?? precision * scale.factor };
        out.push({ ...scaled, sig: r.sig, decimal: r.decimals > 0 && smallest === null, digits: shownDigits(scaled.value, scaled.precision), year: false });
      }
    }
  }
  return out;
}

const SMALL_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const WORD_SCALES: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7, cent: 0.01, cents: 0.01 };
/** What may sit between two words of one number: spaces, a hyphen, or a comma ("nineteen million, eight hundred"). */
const WORD_GAP = /^(?:[\s-]+|,\s*)$/u;

/**
 * Every figure in words, summed across its parts with the precision its smallest part shows:
 * "seven thousand four hundred and fifty" (1), "nineteen million, eight hundred and fifty thousand"
 * (1,000), "twelve point four million" (100,000), "one and a half million", "twenty-one cents".
 */
function wordFigures(text: string): HoldFigure[] {
  const words = [...text.toLowerCase().matchAll(/\p{L}+/gu)];
  const out: HoldFigure[] = [];
  const word = (j: number) => words[j]?.[0] ?? "";
  const joined = (j: number) => j > 0 && j < words.length && WORD_GAP.test(text.slice(words[j - 1]!.index! + words[j - 1]![0].length, words[j]!.index!));
  for (let i = 0; i < words.length; i++) {
    if (!(word(i) in SMALL_WORDS) || (i > 0 && joined(i) && (word(i - 1) in SMALL_WORDS || word(i - 1) in WORD_SCALES || word(i - 1) === "hundred"))) continue;
    let total = 0;
    let group = 0;
    let decimals = 0;
    let seen = false;
    let smallest = 1;
    let smallestDecimals = 0;
    let end = i;
    for (let j = i; j < words.length && (j === i || joined(j)); j++) {
      const w = word(j);
      if (w in SMALL_WORDS) {
        group += SMALL_WORDS[w]!;
        seen = true;
      } else if (w === "hundred" && seen) group *= 100;
      else if (w in WORD_SCALES && seen) {
        total += group * WORD_SCALES[w]!;
        smallest = WORD_SCALES[w]!;
        smallestDecimals = decimals;
        group = 0;
        decimals = 0;
        seen = false;
      } else if (w === "point" && seen && word(j + 1) in SMALL_WORDS && SMALL_WORDS[word(j + 1)]! < 10) {
        for (; SMALL_WORDS[word(j + 1)] !== undefined && SMALL_WORDS[word(j + 1)]! < 10 && joined(j + 1); j++) group += SMALL_WORDS[word(j + 1)]! * 10 ** -++decimals;
      } else if (w === "and" && word(j + 1) === "a" && word(j + 2) === "half" && seen) {
        group += 0.5;
        decimals = Math.max(decimals, 1);
        j += 2;
      } else if (w !== "and") break;
      end = j;
    }
    if (seen) {
      total += group;
      smallest = 1;
      smallestDecimals = decimals;
    }
    const rest = text.slice(words[end]!.index! + words[end]![0].length);
    if (notAFigure(text.slice(0, words[i]!.index), rest)) continue;
    const precision = smallest * 10 ** -smallestDecimals;
    out.push({ value: total, precision, sig: "", decimal: false, digits: shownDigits(total, precision), year: false });
    i = end;
  }
  return out;
}

/** Every figure the hold reads in the matches' copy of some words, in digits and in words, other than a year in a date. */
function holdFiguresIn(text: string): HoldFigure[] {
  return [...digitFigures(text), ...wordFigures(text)].filter((f) => f.value > 0 && !f.year);
}

/** Whether a figure shows enough to hold: two significant digits. */
const shows = (f: HoldFigure) => f.digits >= MIN_DIGITS;

/**
 * Whether a figure holds one number: by its leading digits, for a decimal with three or more ("19.85",
 * "12.4"), rounded or cut short ("$19.9M" and "$19.8M" for 19,850,000, "$1.235M" for 1,235,999);
 * else at the precision it shows.
 */
function holdsNumber(f: HoldFigure, n: number): boolean {
  if (f.decimal && f.sig.length >= LEADING_DIGITS) {
    const step = 10 ** (Math.floor(Math.log10(n)) - f.sig.length + 1);
    if (Math.round(n / step) === Number(f.sig)) return true;
    // Cut short, within floating point: 1,235,999 / 1,000 is 1,235.999, and 0.29 / 0.01 is 28.999999999999996.
    if (Math.floor(n / step + CUT_SLACK) === Number(f.sig)) return true;
  }
  return near(Math.round(n / f.precision) * f.precision, f.value);
}

/**
 * The hold's own match, deliberately lenient, since a hold costs an answer only its place in brand
 * search: some words hold a cap table figure when a number in them is one the cap table gave, with
 * any currency written or none. A number with a decimal mark and three or more significant digits
 * holds by its leading digits, whatever follows it ("19.85" against 19,850,000, "₹12.4 Cr" against
 * 124,000,000); any other at the precision it shows, at face value or with its scale word ("$12M",
 * "124 lacs", "1,985万", "$19 million 850 thousand"); a figure in words too. Two significant digits
 * at least, never a percentage or a multiple, and a comma before exactly three digits is a thousands
 * mark, so "4,000" never holds against 4. Whether a figure is flagged as made up keeps the shared
 * matcher's rules (capSpansIn). Pure.
 */
export function capHoldsIn(words: string, numbers: readonly number[]): boolean {
  const caps = numbers.filter((n) => Number.isFinite(n) && n > 0);
  return holdFiguresIn(normaliseFigureText(words)).some((f) => shows(f) && caps.some((n) => holdsNumber(f, n)));
}

/** A run of digits with any marks between them, however they group, and a space before three: "19,850000", "19.850,000", "12,3456". */
const ANY_RUN = /(?<![\p{N}])\d+(?:(?:[,.'’]|[\s\u00a0\u202f](?=\d{3}(?!\d)))\d+)*/gu;

/**
 * Whether some words have a run of two or more significant digits that could be a figure, however its
 * marks group it, other than a percentage, a multiple or an ordinal (the shared lists) or a year in a
 * date. With the cap table unread, a number written in a way no reader takes ("19,850000") holds too.
 */
function anyRunIn(text: string): boolean {
  for (const m of text.matchAll(ANY_RUN)) {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index! + m[0].length);
    if (notAFigure(before, after) || yearIn(m[0], before, after)) continue;
    if (m[0].replace(/\D/g, "").replace(/^0+/, "").length >= MIN_DIGITS) return true;
  }
  return false;
}

/**
 * Whether some words hold a figure that could be a cap table figure, with none read to tell: kept
 * out of brand search while the cap table can't be read whole. Any figure the hold's own match reads
 * (two significant digits, at any size, in figures or words, with any currency or none, never a
 * percentage, a multiple or a year in a date), so a read that fails never holds less than one that
 * answers: the two read the same figures.
 */
export function couldHoldCapFigure(words: string): boolean {
  const text = normaliseFigureText(words);
  return holdFiguresIn(text).some(shows) || anyRunIn(text);
}
