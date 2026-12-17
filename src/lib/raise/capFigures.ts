import type { UseRead } from "@/lib/connectors/byUse";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { figureSpans } from "@/lib/raise/said/figures";

/**
 * Matching figures against a brand's own cap table figures, given figures already read: pure, with
 * no reader (src/lib/raise/capTableStaysOut.test.ts holds that). The raise check
 * (capTableMatch.ts) uses it for what Vizzy writes, and an application answer can use it for what
 * it shows, with the cap figures its own read gave.
 *
 * - Matched: every cap figure but money raised (capCashRaised, left out on purpose, as decks show
 *   it) and the count of SAFEs, and no count under 10,000, which would match anything. Counts that
 *   add up across rows (each share class, each plan) are matched as their total too.
 * - A figure in words matches when the cap figure, rounded to the precision the words show, is it:
 *   $19,850,000 is "$20M" and "$19.9M", never "$19M". Digits with separators and decimals,
 *   currencies, k, m, mm, mn, mln, bn and b, scientific notation, and numbers in words ("twenty
 *   million", "nineteen point eight five million") are read; a percent, a year or a date never matches.
 * - Money matches only in its own currency or with none shown ("$" for any dollar); a count only
 *   with no currency shown. A price per share matches only exactly, with a currency.
 * - A number typed or charted matches only exactly, with its unit and currency when known.
 */

/** The cap figures matched: every one but money raised and the count of SAFEs. */
export const CAP_MEANINGS_MATCHED = ["capFullyDiluted", "capAuthorizedShares", "capPoolReserved", "capPoolAvailable", "capFmvPerShare", "capPostMoney", "capConvertiblesInvested", "capNotesOutstanding"] as const satisfies readonly MeaningKey[];
/** Counts below this would match ordinary numbers. */
const SMALL_COUNT = 10_000;
/** Counts that add up across rows (each share class, each plan), matched as a total too. */
const ADDS_UP: ReadonlySet<string> = new Set(["capAuthorizedShares", "capPoolReserved", "capPoolAvailable"]);

/** One of the brand's cap figures to match against: its meaning, the tool it came from, and its currency when it is money. */
export interface CapValue {
  meaning: MeaningKey;
  connector: string;
  money: boolean;
  currency: string | null;
  value: number;
}

/** What one place of a write holds. */
export interface CapPlace {
  /** Where it goes, as the refusal names it: "slides.3.points.2", "answer", "wins.1". */
  where: string;
  /** Its words. */
  text?: string;
  /** Its numbers as typed or charted, with their unit and currency when known. */
  values?: ReadonlyArray<{ value: number | null; unit?: string; currency?: string | null }>;
}

/** A figure in some words that matches a cap figure: where it is in the words, and which figure. */
export interface CapFigure {
  at: number;
  end: number;
  meaning: MeaningKey;
  connector: string;
}

type Figure = { value: number; precision: number; currency: string | null; percent: boolean };

/**
 * The cap figures to match against, from the reads of a cap table (readByUse with
 * equity.cap_table, across): the matched meanings only, each money figure with its row's currency,
 * the totals of counts that add up, and no count under 10,000.
 */
export function capValuesOf(reads: ReadonlyArray<Pick<UseRead, "connector" | "rows">>): CapValue[] {
  const out: CapValue[] = [];
  for (const read of reads) {
    const totals = new Map<string, CapValue>();
    for (const row of read.rows) {
      for (const meaning of CAP_MEANINGS_MATCHED) {
        const value = row.m[meaning];
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        const money = MEANINGS[meaning].unit === "money";
        const currency = money ? (row.keys.currency ?? null) : null;
        out.push({ meaning, connector: read.connector, money, currency, value });
        if (ADDS_UP.has(meaning)) {
          const t = totals.get(meaning);
          totals.set(meaning, { meaning, connector: read.connector, money, currency, value: (t?.value ?? 0) + value });
        }
      }
    }
    for (const t of totals.values()) if (!out.some((v) => v.meaning === t.meaning && v.value === t.value)) out.push(t);
  }
  return out.filter((v) => v.money || v.value >= SMALL_COUNT);
}

const SIGNS: Record<string, string> = { $: "$", us$: "USD", usd: "USD", c$: "CAD", ca$: "CAD", cad: "CAD", a$: "AUD", au$: "AUD", aud: "AUD", nz$: "NZD", nzd: "NZD", s$: "SGD", sgd: "SGD", "£": "GBP", gbp: "GBP", "€": "EUR", eur: "EUR", "₹": "INR", inr: "INR" };
const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7 };
const RAW = /^(us\$|ca\$|au\$|nz\$|[cas]\$|[£$€₹]|usd|gbp|eur|cad|aud|nzd|inr|sgd)?(\d+)(?:\.(\d+))?(?:e\+?(\d{1,2}))?(%|percent|pc|x|k|thousand|mln|mm|mn|m|million|bn|b|billion|lakhs?|crores?)?$/;

/** One figure as written, with the precision it shows: "$19.9M" is 19,900,000 to the nearest 100,000. */
function figureOf(raw: string): Figure | null {
  const m = RAW.exec(raw.toLowerCase().replace(/[\s,]/g, ""));
  if (!m) return null;
  const [, sign, whole, frac = "", exp = "0", unit] = m;
  if (unit === "x") return null;
  const scale = (unit && SCALES[unit]) || 1;
  const precision = 10 ** (Number(exp) - frac.length) * scale;
  const value = Number(`${whole}.${frac || "0"}`) * 10 ** Number(exp) * scale;
  return { value, precision, currency: sign ? (SIGNS[sign] ?? null) : null, percent: unit === "%" || unit === "percent" || unit === "pc" };
}

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const BIG: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
const WORD = `(?:${[...Object.keys(SMALL), ...Object.keys(BIG), "point"].join("|")})`;
/** Starting with a number, never a bare scale word: "a million shops" is no figure, "one million" is. */
const WORDS = new RegExp(`\\b(?:${Object.keys(SMALL).join("|")})(?:(?:[\\s-]+(?:and[\\s-]+)?)${WORD})*\\b(?:\\s*(?:per\\s?cent|percent|pc)\\b)?`, "gi");

/**
 * A number in words, with the precision its last scale word shows: "twenty million" to the nearest
 * million, "nineteen point eight five million" to the nearest ten thousand, "sixty two percent".
 */
function wordFigure(raw: string): Figure | null {
  const percent = /(?:per\s?cent|percent|pc)$/i.test(raw);
  let total = 0;
  let current = 0;
  let precision = 1;
  // The digits said after "point", one word each, until a scale word or the end.
  let decimals: string | null = null;
  const fraction = () => (decimals ? Number(`0.${decimals}`) : 0);
  for (const w of raw.toLowerCase().replace(/(?:per\s?cent|percent|pc)$/, "").split(/[\s-]+/).filter((x) => x && x !== "and")) {
    if (w === "point") {
      decimals = "";
    } else if (decimals !== null && w in SMALL && SMALL[w]! < 10) {
      decimals += String(SMALL[w]);
    } else if (decimals !== null && w in BIG) {
      total += (current + fraction()) * BIG[w]!;
      precision = 10 ** -decimals.length * BIG[w]!;
      current = 0;
      decimals = null;
    } else if (decimals !== null) {
      break;
    } else if (w in SMALL) {
      current += SMALL[w]!;
      precision = 1;
    } else if (w === "hundred") {
      current = (current || 1) * 100;
      precision = 100;
    } else if (w in BIG) {
      total += (current || 1) * BIG[w]!;
      current = 0;
      precision = BIG[w]!;
    }
  }
  if (decimals !== null) {
    current += fraction();
    precision = 10 ** -decimals.length;
  }
  const value = total + current;
  return value > 0 ? { value, precision, currency: null, percent } : null;
}

/** Every figure in some words, where it is: digits as the figure rule reads them (never a year or a date), and numbers in words. */
function figuresIn(text: string): Array<Figure & { at: number; end: number }> {
  const out: Array<Figure & { at: number; end: number }> = [];
  let rest = text;
  for (const s of figureSpans(text, true)) {
    const f = figureOf(text.slice(s.at, s.end));
    if (f) out.push({ ...f, at: s.at, end: s.end });
    // A scale word that belongs to a figure in digits ("2 million") is no figure of its own.
    rest = rest.slice(0, s.at) + " ".repeat(s.end - s.at) + rest.slice(s.end);
  }
  for (const m of rest.matchAll(WORDS)) {
    const f = wordFigure(m[0]);
    const at = m.index ?? 0;
    if (f) out.push({ ...f, at, end: at + m[0].length });
  }
  return out.sort((a, b) => a.at - b.at);
}

const sameCurrency = (shown: string | null, cap: string | null) => shown === null || (shown === "$" ? cap !== null && /^(?:USD|CAD|AUD|NZD|SGD)$/.test(cap) : shown === cap);
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function textMatches(f: Figure, c: CapValue): boolean {
  if (f.percent || f.value <= 0) return false;
  if (c.meaning === "capFmvPerShare") return f.currency !== null && sameCurrency(f.currency, c.currency) && near(f.value, c.value);
  if (c.money ? !sameCurrency(f.currency, c.currency) : f.currency !== null) return false;
  return near(Math.round(c.value / f.precision) * f.precision, f.value);
}

function valueMatches(v: { value: number; unit?: string; currency?: string | null }, c: CapValue): boolean {
  if (v.unit === "percent" || !near(v.value, c.value)) return false;
  if (c.money) return v.unit !== "count" && sameCurrency(v.currency ?? null, c.currency);
  return v.unit !== "money";
}

/** Each figure in some words that matches one of the cap figures, in order: where it is, and which figure it matched first. */
export function capFiguresIn(text: string, values: readonly CapValue[]): CapFigure[] {
  if (!values.length || !text.trim()) return [];
  return figuresIn(text).flatMap((f) => {
    const c = values.find((v) => textMatches(f, v));
    return c ? [{ at: f.at, end: f.end, meaning: c.meaning, connector: c.connector }] : [];
  });
}

/** The cap figure a number typed or charted matches exactly, or null. */
export function capValueMatch(v: { value: number; unit?: string; currency?: string | null }, values: readonly CapValue[]): CapValue | null {
  return values.find((c) => valueMatches(v, c)) ?? null;
}

/**
 * For each place of a write, the first cap figure it holds that wasn't there before: its words,
 * then its numbers. A figure in `before` (its words or numbers) never matches, so one already there
 * (a figure the founder typed) never blocks a change that keeps it.
 */
export function capPlaceMatches(places: readonly CapPlace[], before: readonly CapPlace[], values: readonly CapValue[]): Array<{ where: string; meaning: MeaningKey; connector: string }> {
  if (!values.length) return [];
  const had: number[] = [];
  for (const p of before) {
    if (p.text) had.push(...figuresIn(p.text).map((f) => f.value));
    for (const v of p.values ?? []) if (typeof v.value === "number") had.push(v.value);
  }
  const isNew = (value: number) => !had.some((h) => near(h, value));
  const out: Array<{ where: string; meaning: MeaningKey; connector: string }> = [];
  for (const p of places) {
    const hit =
      (p.text ? figuresIn(p.text).filter((f) => isNew(f.value)).flatMap((f) => values.filter((c) => textMatches(f, c))) : [])[0] ??
      (p.values ?? []).flatMap((v) => (typeof v.value === "number" && isNew(v.value) ? values.filter((c) => valueMatches({ ...v, value: v.value! }, c)) : []))[0];
    if (hit) out.push({ where: p.where, meaning: hit.meaning, connector: hit.connector });
  }
  return out;
}
