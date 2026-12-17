import type { UseRead } from "@/lib/connectors/byUse";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { CAP_MEANINGS_MATCHED, capCouldMatch, capFiguresIn, capValuesOf, type CapValue } from "@/lib/raise/capFigures";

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

/** Spans in the matches' copy of some words, back where they are in the words. */
const spansBack = (from: readonly number[], spans: ReadonlyArray<{ at: number; end: number }>) => spans.map(({ at, end }) => ({ at: from[at]!, end: from[end]! }));

/** Where some words hold one of those figures, in order. */
export function capSpansIn(text: string, values: readonly CapValue[]): Array<{ at: number; end: number }> {
  const read = capMatchText(text);
  return spansBack(read.from, capFiguresIn(read.text, values));
}

const SPACE = /[\s\u00a0\u202f]+/gu;

/** Directly before a figure, part of it: a currency sign, a letter, a digit, a digit and a grouping or decimal mark, or a sign and a space. */
const PART_BEFORE = /(?:[\p{Sc}\p{L}\p{N}]|\p{N}[.,'\u2019]|\p{Sc}[\s\u00a0\u202f])$/u;
/** Three letters on their own and a space directly before a figure: a currency code or not (codeBy). */
const THREE_BEFORE = /(?<!\p{L})(\p{L}{3})[\s\u00a0\u202f]$/u;
/** Directly after a figure, part of it: a letter (a scale, a unit or x), a digit, more groups or decimals, a percent sign, a currency sign or ¢. */
const PART_AFTER = /^(?:[\p{L}\p{N}%\p{Sc}]|[.,'\u2019]\p{N})/u;
/**
 * After a space or a hyphen: a scale, a unit or a currency word ("2 million", "12-million-dollar",
 * "12.4 Mio.", "4 x", "2 percent", "10,000,000 US dollars"), a percent sign or a currency sign.
 */
const WORD_AFTER =
  /^[\s\u00a0\u202f-]+(?:(?:k|thousand|mm|mn|mln|mio|millions?|m|bn|billions?|b|lakhs?|crores?|(?:u\.?\s?s\.?\s?)?cents?|(?:u\.?\s?s\.?\s?)?dollars?|euros?|pounds?|percent|per\s?cent|pc|x)(?!\p{L})|[%\p{Sc}])/iu;
/** Three letters on their own after a space: a currency code or not (codeBy). */
const THREE_AFTER = /^[\s\u00a0\u202f]+(\p{L}{3})(?!\p{L})/u;
/** A plain count the shared matcher reads, to ask it whether three letters by a number name a currency. */
const PROBE: CapValue = { meaning: CAP_MEANINGS_MATCHED.find((m) => MEANINGS[m].unit !== "money")!, connector: "", connectionId: "", money: false, currency: null, value: 12 };
/**
 * Whether three letters by a figure are its currency code: any three capitals ("CHF", "ALL"), or a
 * code the shared matcher reads in lower case too ("chf", "usd", but not "all" or "top"), asked of
 * the matcher itself so the two never disagree.
 */
const codeBy = (word: string, side: "before" | "after") => /^\p{Lu}{3}$/u.test(word) || !capFiguresIn(side === "before" ? `${word} 12` : `12 ${word}`, [PROBE]).length;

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
      if (PART_BEFORE.test(before) || PART_AFTER.test(after) || WORD_AFTER.test(after)) continue;
      if ((codeBefore && codeBy(codeBefore, "before")) || (codeAfter && codeBy(codeAfter, "after"))) continue;
      out.push({ at, end });
    }
  }
  return spansBack(read.from, out).sort((a, b) => a.at - b.at);
}

/** A count among the shared matcher's meanings, to match a number in words as a count. */
const COUNT: MeaningKey = PROBE.meaning;

/** Two values equal within floating point, as the shared matcher compares them. */
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** The fewest significant digits a figure shows to hold, as the shared matcher asks to match. */
const MIN_DIGITS = 2;

/** Scale words and cents after a number, after a space or a hyphen: "12.4M", "12.4 million", "12.4 Mio.", "12-million-euro", "15 lakh", "21 US cents". */
const SCALE: Record<string, number> = {
  k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, mio: 1e6, million: 1e6, millions: 1e6, b: 1e9, bn: 1e9, billion: 1e9, billions: 1e9,
  lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7, cent: 0.01, cents: 0.01, "¢": 0.01,
};
const SCALE_AFTER = /^[\s\u00a0\u202f-]?(?:u\.?\s?s\.?\s?(?=cents?))?(k|thousand|mm|mn|mln|mio|millions?|m|bn|billions?|b|lakhs?|crores?|cents?|¢)(?![\p{L}])/iu;
/** A percentage or a multiple is never a cap table figure: "12%", "12 percent", "12-percent", "12 pc", "4x". */
const NOT_A_FIGURE = /^[\s\u00a0\u202f-]?(?:%|per\s?cent|percent|pc(?![\p{L}])|x(?![\p{L}]))/iu;
/** A run of digits with grouping or decimal marks between them; a space only before a group of three. */
const RUN = /(?<![\p{N}])\d+(?:(?:[,.'\u2019]|[ \u00a0\u202f](?=\d{3}(?!\d)))\d+)*/gu;
const GAP = /[ \u00a0\u202f]/;

/** Whether marks group a number's digits: by threes ("12,400,000", "12'400'000", "12 400 000"), or India's way ("1,24,00,000"). */
function grouped(parts: readonly string[], marks: readonly string[]): boolean {
  if (!marks.length) return true;
  if (new Set(marks).size !== 1) return false;
  if (parts[0]!.length <= 3 && parts.slice(1).every((p) => p.length === 3)) return true;
  return marks[0] === "," && parts.length >= 3 && parts[0]!.length <= 2 && parts.slice(1, -1).every((p) => p.length === 2) && parts.at(-1)!.length === 3;
}

/** Every way a run of digits reads: grouped as a whole number, with its last mark as a decimal point, and each part alone where a space could sit between two numbers. */
function readingsOf(run: string): Array<{ value: number; decimals: number }> {
  const marks = run.match(/\D/g) ?? [];
  const parts = run.split(/\D/);
  const out: Array<{ value: number; decimals: number }> = [];
  if (grouped(parts, marks)) out.push({ value: Number(parts.join("")), decimals: 0 });
  const last = marks.at(-1);
  if ((last === "." || last === ",") && !marks.slice(0, -1).includes(last) && grouped(parts.slice(0, -1), marks.slice(0, -1))) {
    out.push({ value: Number(`${parts.slice(0, -1).join("")}.${parts.at(-1)}`), decimals: parts.at(-1)!.length });
  }
  if (marks.some((m) => GAP.test(m))) for (const piece of run.split(GAP)) out.push(...readingsOf(piece));
  return out.filter((r) => Number.isFinite(r.value));
}

/**
 * Every figure in digits in some words, each way it could read, with the precision it shows: never a
 * percentage or a multiple, and only with two significant digits or more. The currency written with
 * it, if any, is never read: the hold doesn't need it.
 */
function holdFiguresIn(text: string): Array<{ value: number; precision: number; year: boolean }> {
  const out: Array<{ value: number; precision: number; year: boolean }> = [];
  for (const m of text.matchAll(RUN)) {
    const after = text.slice(m.index! + m[0].length);
    if (NOT_A_FIGURE.test(after)) continue;
    const unit = after.match(SCALE_AFTER)?.[1]?.toLowerCase();
    const scales = unit ? [1, SCALE[unit] ?? 1] : [1];
    const year = /^(?:19|20)\d\d$/.test(m[0]);
    for (const r of readingsOf(m[0])) {
      for (const scale of scales) {
        const value = r.value * scale;
        const precision = 10 ** -r.decimals * scale;
        const digits = String(Math.round(value / precision)).replace(/^0+/, "").length;
        if (value > 0 && digits >= MIN_DIGITS) out.push({ value, precision, year: year && scale === 1 });
      }
    }
  }
  return out;
}

/**
 * The hold's own match, deliberately lenient, since a hold costs an answer only its place in brand
 * search: some words hold a cap table figure when a number in them is one the cap table gave, at the
 * precision it shows, with any currency written or none ("12,400,000 CHF", "CHF 12.4M", "12.4
 * million francs", "$12,400,000", "19,850,000"), and a count at any size ("7,450 shares", "950
 * shares"); a figure in words too, with no currency or the cap figure's own. Two significant digits
 * at least, never a percentage or a multiple. Whether a figure is flagged as made up keeps the
 * shared matcher's rules (capSpansIn). Pure.
 */
export function capHoldsIn(words: string, numbers: readonly number[], values: readonly CapValue[] = []): boolean {
  const text = capMatchText(words).text;
  const caps = numbers.filter((n) => Number.isFinite(n) && n > 0);
  if (holdFiguresIn(text).some((f) => caps.some((n) => near(Math.round(n / f.precision) * f.precision, f.value)))) return true;
  // Figures in words: by the shared matcher, as counts (no currency) and as each figure read.
  const counts = caps.map((value): CapValue => ({ meaning: COUNT, connector: "", connectionId: "", money: false, currency: null, value }));
  return capFiguresIn(text, [...counts, ...values]).length > 0;
}

/**
 * Whether some words hold a figure that could be a cap table figure, with none read to tell: kept
 * out of brand search while the cap table can't be read whole. Any figure the hold's match could
 * hold (two significant digits, at any size, with any currency or none, never a percentage or a
 * multiple) other than a year on its own ("2023"), and any figure the shared matcher could match. So
 * a read that fails never holds less than one that answers.
 */
export function couldHoldCapFigure(words: string): boolean {
  const text = capMatchText(words).text;
  return holdFiguresIn(text).some((f) => !f.year) || capCouldMatch([{ where: "answer", text }]);
}
