import { trimEndOf } from "@/lib/text/trimEndOf";
import { OTHER_DATE_LINES } from "./labels";
/**
 * Figures — the numbers a blog article states. An answer engine will only quote a
 * statistic it can trace, and a reader should never meet one the brand cannot back, so
 * every figure in the copy is checked against the text the writer was given (the
 * brand's own knowledge, the operator's proof, the checked sources). The same check
 * decides whether a researched source really says what search claimed it says.
 *
 * It is a tripwire, not a proof: it catches a number that appears from nowhere; it does
 * not know that "40 customers" and "40%" are different claims. Pure + client-safe.
 */

/** A number, with its thousands separators and decimals. */
const NUMBER = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
const UNIT_AFTER = /^\s?(%|percent\b|per\s+cent\b|x\b|×|k\b|m\b|bn\b|b\b|million\b|billion\b|trillion\b|thousand\b)/i;
const CURRENCY_BEFORE = /[$€£¥]\s?$/;

/** "2,300" → "2300"; "2.0" → "2"; "14.20" → "14.2". */
export function normalizeFigure(raw: string): string {
  let s = raw.replace(/,/g, "");
  if (s.includes(".")) s = trimEndOf(s, "0").replace(/\.$/, "");
  return s.replace(/^0+(?=\d)/, "");
}

/** Every number in a text, normalized — the set a claimed figure must be found in. */
export function figureSet(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of (text ?? "").matchAll(NUMBER)) out.add(normalizeFigure(m[0]));
  return out;
}

/**
 * The figures in competitors' words, read as figureSet reads a reference (so they match the text
 * they are taken out of the same way: "10min", "24/7" and "GA4" hold numbers there too): once each,
 * in the order first met. Left out, as written: a year (a bare 1900 to 2099, which dates a thing;
 * "2,000" and "$2,000" stay) and a bare single digit (an article never states one as a claim; "5%",
 * "3x" and "$9" stay). Callers never pass a competitor's name.
 */
export function theirFiguresIn(texts: Iterable<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const t of texts) {
    const text = t ?? "";
    for (const m of text.matchAll(NUMBER)) {
      const raw = m[0];
      const start = m.index ?? 0;
      const end = start + raw.length;
      const marked = UNIT_AFTER.test(text.slice(end, end + 12)) || CURRENCY_BEFORE.test(text.slice(Math.max(0, start - 2), start));
      if (!marked && (/^\d$/.test(raw) || /^(19|20)\d\d$/.test(raw))) continue;
      out.add(normalizeFigure(raw));
    }
  }
  return [...out];
}

/**
 * What a figure in the copy may be traced to (CONTENT_THEIR_FIGURES_ENABLED). `trusted` is the
 * brand's own material, the checked sources and what a person typed: any number in it is support.
 * `derived` is what a model or a competitor wrote on the way (research's questions, a competitor's
 * question in What buyers ask, a suggested Spark, the node's brief): a number in it is support only
 * when it is not one of `theirs`. With none of theirs, it reads exactly as one reference did.
 */
export interface FigureReference {
  trusted: string;
  derived: string;
  theirs: Iterable<string>;
}

/** The numbers a reference supports. */
export function knownFigures(reference: string | FigureReference): Set<string> {
  if (typeof reference === "string") return figureSet(reference);
  const theirs = new Set(reference.theirs);
  const known = figureSet(reference.trusted);
  for (const f of figureSet(reference.derived)) if (!theirs.has(f)) known.add(f);
  return known;
}

export interface Figure {
  /** As written, with its unit ("$1.2 billion", "45%", "4x"). */
  display: string;
  /** The normalized number alone. */
  core: string;
}

/** Take out what holds digits but states nothing: code, link targets, the "Last
 *  updated" line, list numbering and ISO dates. */
function stripNonClaims(markdown: string): string {
  return (markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*(```|~~~)[^\n]*\n[\s\S]*?^\s*\1[^\n]*$/gm, " ") // fenced code
    .replace(/`[^`\n]+`/g, " ") // inline code
    .replace(/\]\(\s*<?(?:[^()\s<>]|\([^()\s]*\))+>?(?:\s+"[^"]*")?\s*\)/g, "]") // [text](url) → [text]
    .replace(/https?:\/\/[^\s)>\]]+/gi, " ")
    .replace(/^.*\blast\s+updated\b.*$/gim, " ")
    .replace(OTHER_DATE_LINES, " ")
    .replace(/^\s*(?:>\s*)*\d{1,3}[.)]\s+/gm, " ") // "1. " list numbering
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
}

/** "tools like Gemini 2.5" — a number straight after a name, mid-sentence, is part of
 *  the name (a version, a model, a month's year), not a claim. */
function followsAName(text: string, start: number): boolean {
  const m = /(^|[^.!?\n]\s)([A-Z][\w.'-]*)\s$/.exec(text.slice(Math.max(0, start - 48), start));
  return Boolean(m && /[a-z,;:)\]]\s$/.test(m[1] ?? ""));
}

/**
 * The figures an article states as facts: anything with a currency or a unit (%, x,
 * million…), any decimal or thousands-separated number, and any whole number from 10 up.
 * Bare single digits ("3 steps") are left alone — they are almost always counting, not
 * claiming — and so is a number that is part of a word or a name ("B2B", "24/7", "2nd",
 * "Gemini 2.5"). `ignoreYears` are years the article may use freely (the current year).
 */
export function articleFigures(markdown: string, opts: { ignoreYears?: number[] } = {}): Figure[] {
  const text = stripNonClaims(markdown);
  const ignore = new Set((opts.ignoreYears ?? []).map(String));
  const seen = new Set<string>();
  const out: Figure[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const raw = m[0];
    const start = m.index ?? 0;
    const end = start + raw.length;
    const prev = text[start - 1] ?? "";
    const next = text[end] ?? "";
    if (/[A-Za-z_]/.test(prev)) continue; // B2B, H2, v1.2
    if (prev === "/" || (next === "/" && /\d/.test(text[end + 1] ?? ""))) continue; // 24/7
    const unit = UNIT_AFTER.exec(text.slice(end, end + 12))?.[0] ?? "";
    if (!unit && /[A-Za-z_]/.test(next)) continue; // 2nd, 3D
    const currency = CURRENCY_BEFORE.exec(text.slice(Math.max(0, start - 2), start))?.[0] ?? "";
    const core = normalizeFigure(raw);
    const whole = /^\d+$/.test(raw);
    if (!unit && !currency) {
      if (whole && Number(raw) < 10) continue;
      if (whole && ignore.has(core)) continue;
      if (followsAName(text, start)) continue;
    }
    const display = `${currency.trim()}${raw}${unit}`.trim();
    if (seen.has(display)) continue;
    seen.add(display);
    out.push({ display, core });
  }
  return out;
}

/** The figures in `markdown` that `reference` does not support, as written. */
export function unsupportedFigures(
  markdown: string,
  reference: string | FigureReference,
  opts: { ignoreYears?: number[] } = {},
): string[] {
  const known = knownFigures(reference);
  return articleFigures(markdown, opts)
    .filter((f) => !known.has(f.core))
    .map((f) => f.display);
}

/**
 * Does `pageText` hold every figure `fact` states? False when the fact states no figure
 * at all — a claim with nothing to check is not a verified claim.
 *
 * The fact's figures are read as an article's are, so a digit that is part of a word or
 * a name is not one: "three-quarters of B2B buyers, on call 24/7" states no figure, and must
 * not pass for checked because some page somewhere has a 2 on it.
 */
export function factFiguresOnPage(fact: string, pageText: string): boolean {
  const cores = articleFigures(fact).map((f) => f.core);
  if (cores.length === 0) return false;
  const page = figureSet(pageText);
  return cores.every((c) => page.has(c));
}

/**
 * The words that carry a text's meaning — runs of letters or digits, four characters or
 * more — each cut to its first five, so "survey" and "surveyed", "buyer" and "buyers"
 * are one word. Crude on purpose: this is for telling a claim from a different claim,
 * not for telling two spellings apart.
 */
export function wordsOf(text: string): Set<string> {
  return new Set(((text ?? "").toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).map((w) => w.slice(0, 5)));
}

/** A fact must be worded as its page words it: this much of it, at least. */
const MIN_WORDING_SHARED = 0.6;

/**
 * Is `fact` worded as the page words it? The right figures in a sentence the page never
 * said ("63% of buyers trust AI answers", of a page where 63% of buyers asked an
 * assistant for a shortlist) are not that page's fact. Most of the fact's words must be
 * the page's own. A fact too short to judge by its words — or written in a script that
 * does not space them — is judged by its figures alone.
 */
export function factWordedAs(fact: string, pageWords: Set<string>): boolean {
  return wordingShared(fact, pageWords) >= MIN_WORDING_SHARED;
}

/** How much of a fact's wording is the page's own, from 0 to 1. */
export function wordingShared(fact: string, pageWords: Set<string>): number {
  const words = [...wordsOf(fact)];
  if (words.length < 4) return 1;
  return words.filter((w) => pageWords.has(w)).length / words.length;
}
