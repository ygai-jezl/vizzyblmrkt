/**
 * The words that name a cap table figure: a company's shares, their classes, the option pool, what
 * the company is worth and who owns it. One list for every place Vizzy writes into raise materials
 * and for Ask the room's answers, so a cap table tool's numbers (read in the chat through a
 * connection that gives equity.cap_table or vizzy.read) never reach a deck, an update, an FAQ answer
 * or an answer to an investor from Vizzy, whatever it was told. A person still types their own
 * figures on a slide or an update's page. Pure and client safe.
 *
 * - `capTableWordIn` for a number Vizzy places (typed_number): any of the words in its name or
 *   quote refuses it.
 * - `capTableFigureIn` for free text (an FAQ answer, an update's lines, the brand's sentences Ask the
 *   room may show): a sentence that names one of the words and holds a figure. A word alone carries
 *   no number, and "ownership" or "valuation" are everyday words for some businesses ("ownership of
 *   your data", "property valuations").
 */

export const CAP_TABLE_WORDS = [
  "valuation",
  "post money",
  "pre money",
  "fully diluted",
  "option pool",
  "fair market value",
  "409A",
  "authorized shares",
  "cap table",
  "share class",
  "ownership",
] as const;
export type CapTableWord = (typeof CAP_TABLE_WORDS)[number];

const WORD_RULES: ReadonlyArray<readonly [CapTableWord, RegExp]> = [
  ["valuation", /\bvaluations?\b/i],
  ["post money", /\bpost[\s-]?money\b/i],
  ["pre money", /\bpre[\s-]?money\b/i],
  ["fully diluted", /\bfully[\s-]?diluted\b/i],
  ["option pool", /\b(?:option|esop|equity)[\s-]?pools?\b/i],
  ["fair market value", /\bfair[\s-]market[\s-]values?\b|\bfmv\b/i],
  ["409A", /\b409[\s-]?a\b/i],
  ["authorized shares", /\bauthori[sz]ed[\s-](?:shares?|stock|capital)\b|\bshares? authori[sz]ed\b/i],
  ["cap table", /\bcap[\s-]?tables?\b|\bcapitali[sz]ation tables?\b/i],
  ["share class", /\bshare[\s-]class(?:es)?\b|\bclass(?:es)? of (?:shares?|stock)\b/i],
  ["ownership", /\bownership\b/i],
];

/** A figure: a digit, a % sign, or a scale or per cent in words ("ten million", "twelve per cent"). */
const FIGURE = /\p{N}|%|\b(?:hundred|thousand|million|billion|trillion|percent|per cent|lakhs?|crores?)\b/iu;

const normal = (text: string) => text.normalize("NFKC");

/** The first cap table word in some text, or null. Pure. */
export function capTableWordIn(text: string): CapTableWord | null {
  const t = normal(text);
  for (const [word, re] of WORD_RULES) if (re.test(t)) return word;
  return null;
}

/** The sentences of some text: split after . ! or ? before a space, and at each line break. */
const sentencesOf = (text: string) =>
  normal(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * The cap table word of the first sentence that names one and holds a figure besides the word
 * itself (409A's digits never count), or null. Pure.
 */
export function capTableFigureIn(text: string): CapTableWord | null {
  for (const sentence of sentencesOf(text)) {
    const word = capTableWordIn(sentence);
    if (!word) continue;
    const rest = WORD_RULES.reduce((s, [, re]) => s.replace(new RegExp(re.source, "giu"), " "), sentence);
    if (FIGURE.test(rest)) return word;
  }
  return null;
}

/** The lines of some text that capTableFigureIn refuses, as written. Pure. */
export function capTableLines(lines: readonly string[]): string[] {
  return [...new Set(lines.map((l) => l.trim()).filter((l) => l && capTableFigureIn(l) !== null))];
}
