import { withoutGaps } from "@/lib/raise/gaps";
import { figureSpans } from "@/lib/raise/said/figures";

/**
 * The words that name a cap table figure about what a company is worth, its terms or who owns it:
 * the cap table meanings' own names (src/lib/metrics/meanings.ts) and the words people use for
 * them. One list for every place Vizzy writes into raise materials and for Ask the room's answers,
 * so a cap table tool's numbers (read in the chat from a connected cap table tool) never reach a
 * deck, an update, an FAQ answer or an answer to an investor from Vizzy, whatever it was told. A
 * person still types their own figures on a slide or an update's page. Pure and client safe.
 *
 * Money raised is left out on purpose: "Raised $1.5M" is ordinary deck traction, and the deck's
 * outline refuses only valuation, terms and ownership. "Ownership" and "valuation" count only with
 * the words that make them a company's ("founder ownership", "post money valuation", "our
 * valuation", "Valuation: $20M"), never "total cost of ownership", "home ownership" or "property
 * valuations".
 *
 * - `capTableWordIn` for a number Vizzy places (typed_number): any of the words in its name or quote.
 * - `capTableFigureIn` for free text: one of the words with a figure near it (within a dozen words)
 *   in the same sentence and clause. A figure is one madeUpFigures reads (never a year or a date),
 *   or a number in words ("twelve", "a fifth", "half"). Abbreviations ("approx.", "vs.") don't end a
 *   sentence, a heading ending in ":" is read with the list under it, a short question with its
 *   answer ("Valuation? $20M."), and a sentence starting "It" or "This" with the one before.
 *   Closed gaps ("[Add: ...]") are the founder's and are never read.
 *
 * Text is folded before it is read: dashes of every kind become "-", invisible format characters
 * (a soft hyphen, a zero width space) go, and Cyrillic and Greek letters that look like Latin ones
 * read as those (foldForMatch).
 */

type Rule = readonly [string, RegExp];

/** Valuation, terms and ownership, each by the word the refusal names. Case doesn't matter, except for SAFE. */
const RULES: readonly Rule[] = [
  // What the company is worth.
  ["post money", /\bpost-?\s?money\b/i],
  ["pre money", /\bpre-?\s?money\b/i],
  [
    "valuation",
    /\b(?:company|business|startup|our|its|their|the company'?s|current|latest|implied|headline|round|seed|series [a-e])\s+valuations?\b(?!\s+(?:reports?|services?|fees?|teams?|process|work|surveys?|tools?|software|requests?|appointments?))|\bvaluations?\s+(?:caps?|of (?:the|our) (?:company|business|startup))\b|\b(?:company|business|startup|we|we're|we are|we were)\s+(?:is |was |are |were )?valued at\b/i,
  ],
  // A label: "Valuation? $20M", "Valuation: $20M", a number named "Valuation".
  ["valuation", /^\s*valuations?\s*(?:[?:=]|$)/i],
  ["409A", /\b409-?\s?a\b/i],
  ["fair market value", /\bfair[\s-]market[\s-]values?\b|\bfmv\b/i],
  ["price per share", /\b(?:price|value|cost)\s+(?:per|a)\s+share\b|\bshare\s+prices?\b|(?<=[£$€]\s?\d[\d,.]*\s?(?:k|m)?\s+)(?:per|a)\s+share\b/i],
  ["strike price", /\b(?:strike|exercise)\s+prices?\b/i],
  // Terms.
  ["SAFE", /\bSAFEs?\b/],
  ["SAFE", /\bsafe\s+(?:notes?|agreements?|caps?|discounts?)\b|\b(?:post|pre)-money\s+safes?\b/i],
  ["convertible note", /\bconvertible\s+(?:notes?|loans?|debt)\b/i],
  ["notes outstanding", /\bnotes\s+outstanding\b|\boutstanding\s+notes\b/i],
  ["valuation cap", /\bvaluation\s+caps?\b|\bcap\s+(?:on|of)\s+(?:the|a|our)\s+(?:safe|note)s?\b/i],
  ["discount", /\bdiscount\s+(?:on|to|at)\s+(?:the|a|our)\s+(?:safe|note|conversion|round)s?\b|\b(?:safe|note|conversion)\s+discount\b/i],
  ["term sheet", /\bterm[\s-]?sheets?\b/i],
  ["liquidation preference", /\bliquidation\s+preferences?\b/i],
  // Who owns it.
  [
    "ownership",
    /\b(?:founders?'?|investors?'?|equity|our|employee|team|diluted|company|shareholders?'?|their|your)\s+ownership\b|\bownership\s+(?:stakes?|percent(?:age)?s?|shares?|split|after|before|post|pre|of the company|in the company|structure)\b|(?:%|\bper\s?cent)\s*ownership\b/i,
  ],
  ["founder stake", /\b(?:founders?'?|equity|investors?'?|ownership)\s+stakes?\b|\bstakes?\s+in\s+the\s+company\b/i],
  ["founders' equity", /\b(?:founders?'?|founding\s+team)\s+equity\b|\bequity\s+(?:split|holdings?)\b/i],
  ["fully diluted", /\bfully-?\s?diluted\b|\bdiluted\s+shares\b/i],
  ["dilution", /\bdilution\b(?!\s+(?:ratio|rate|factor))/i],
  ["shares outstanding", /\bshares\s+outstanding\b|\boutstanding\s+shares\b|\bissued\s+shares\b/i],
  ["authorized shares", /\bauthori[sz]ed\s+(?:shares?|stock|share capital|capital)\b|\bshares?\s+authori[sz]ed\b/i],
  ["share class", /\bshare\s+class(?:es)?\b|\bclass(?:es)?\s+of\s+(?:shares?|stock)\b|\b(?:preferred|ordinary|common)\s+(?:shares?|stock)\b/i],
  ["option pool", /\b(?:option|options|equity)\s+pools?\b|\besops?\b|\b(?:stock|share)\s+options?\b/i],
  ["cap table", /\bcap\s?tables?\b|\bcapitali[sz]ation\s+tables?\b/i],
];

/** Every word the rules name, for docs, prompts and tests. */
export const CAP_TABLE_WORDS: readonly string[] = [...new Set(RULES.map(([word]) => word))];

/** Cyrillic and Greek letters that look like Latin ones. */
const LOOKALIKES: Readonly<Record<string, string>> = {
  а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ї: "i", ј: "j", ѕ: "s", ԁ: "d", ԛ: "q", ԝ: "w", һ: "h",
  А: "A", В: "B", Е: "E", Ё: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", У: "Y", Х: "X", І: "I", Ї: "I", Ј: "J", Ѕ: "S",
  α: "a", β: "b", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
};
const LOOKALIKE = new RegExp(`[${Object.keys(LOOKALIKES).join("")}]`, "gu");

/** Text as rules read it: NFKC, every dash as "-", no invisible format characters, look-alike letters as Latin. Pure. */
export function foldForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\p{Pd}\u2212]/gu, "-")
    .replace(LOOKALIKE, (c) => LOOKALIKES[c] ?? c);
}

/** The first cap table word in some text, or null: for a number Vizzy places, by its name or quote. Pure. */
export function capTableWordIn(text: string): string | null {
  const t = foldForMatch(text);
  for (const [word, re] of RULES) if (re.test(t)) return word;
  return null;
}

/** Words that don't end a sentence before their full stop. */
const ABBREVIATIONS = new Set(["approx", "appx", "vs", "v", "e.g", "i.e", "eg", "ie", "etc", "inc", "ltd", "co", "corp", "no", "nos", "mr", "mrs", "ms", "dr", "st", "est", "fig", "avg", "min", "max", "incl", "excl", "ca", "cf", "u.s", "u.k", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"]);
const LIST_ITEM = /^\s*(?:[-*•·]|\d{1,2}[.)])\s+/;
const PRONOUN_START = /^(?:it|it's|its|this|that|that's|which|these|those)\b/i;
/** A number in words: "twelve", "ten million", "a fifth", "half" (never "the first half"), "three quarters of". */
const NUMBER_WORD =
  /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|dozen)\b|\b(?:a|one|two|three|four)\s+(?:thirds?|fifths?|sixths?|sevenths?|eighths?|ninths?|tenths?|quarters?\s+of)\b|(?<!\b(?:first|second|last|next|back)\s)\bhalf\b|\bone\s+(?:hundred|thousand|million|billion)\b/gi;
/** A ratio or a time ("1:10", "10:30"): no figure of the cap table. */
const RATIO = /\b\d{1,4}\s?:\s?\d{1,4}\b/g;
const NEAR_WORDS = 12;

/** Sentences of one line or block, never split after an abbreviation or a single letter. */
function sentencesOf(block: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const m of block.matchAll(/[.!?]+(?=\s|$)/g)) {
    const at = m.index ?? 0;
    if (m[0] === ".") {
      const word = (block.slice(start, at).split(/\s+/).pop() ?? "").toLowerCase().replace(/^[("']+/, "");
      if (ABBREVIATIONS.has(word) || /^[a-z]$/.test(word)) continue;
    }
    out.push(block.slice(start, at + m[0].length).trim());
    start = at + m[0].length;
  }
  const rest = block.slice(start).trim();
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

const hasCapWord = (t: string) => RULES.some(([, re]) => re.test(t));
const isShortQuestion = (t: string) => t.endsWith("?") && t.split(/\s+/).filter(Boolean).length <= 4;

/** The units read together: a heading with its list, sentences, a short question with its answer, a sentence with an "It ..." after it. */
function unitsOf(text: string): string[] {
  const lines = foldForMatch(withoutGaps(text))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!.replace(LIST_ITEM, "");
    if (/:\s*$/.test(line)) {
      const items: string[] = [];
      while (i + 1 < lines.length && LIST_ITEM.test(lines[i + 1]!)) items.push(lines[++i]!.replace(LIST_ITEM, ""));
      if (!items.length && i + 1 < lines.length) items.push(lines[++i]!);
      line = `${line} ${items.join(", ")}`;
    }
    blocks.push(line);
  }
  const units: string[] = [];
  for (const sentence of blocks.flatMap(sentencesOf)) {
    const prev = units.at(-1);
    if (prev !== undefined && (isShortQuestion(prev) || (PRONOUN_START.test(sentence) && hasCapWord(prev)))) units[units.length - 1] = `${prev} ${sentence}`;
    else units.push(sentence);
  }
  return units;
}

/** A unit's clauses: split at ";" and at ", and", ", but" and the like, with a clause starting "it" or "which" kept with the one before. */
function clausesOf(unit: string): string[] {
  const out: string[] = [];
  for (const part of unit.split(/;\s+|,\s+(?=(?:and|but|while|whereas|so|yet)\b)/i)) {
    const t = part.trim();
    if (!t) continue;
    if (out.length && PRONOUN_START.test(t)) out[out.length - 1] = `${out[out.length - 1]} ${t}`;
    else out.push(t);
  }
  return out;
}

type Span = { at: number; end: number };
const wordsBetween = (text: string, a: Span, b: Span) => {
  const [first, second] = a.at <= b.at ? [a, b] : [b, a];
  if (second.at < first.end) return 0;
  return text.slice(first.end, second.at).split(/\s+/).filter(Boolean).length;
};

/** The cap table word in one clause with a figure near it, or null. */
function wordWithFigure(clause: string): string | null {
  const words: Array<Span & { word: string }> = [];
  for (const [word, re] of RULES) {
    const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    for (const m of clause.matchAll(global)) words.push({ word, at: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  if (!words.length) return null;
  // Figures, never the digits inside a cap table word (409A) or a ratio or time.
  const blanked = words.reduce((t, w) => t.slice(0, w.at) + " ".repeat(w.end - w.at) + t.slice(w.end), clause).replace(RATIO, (m) => " ".repeat(m.length));
  const figures: Span[] = [...figureSpans(blanked, true), ...[...blanked.matchAll(NUMBER_WORD)].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))];
  for (const w of words) if (figures.some((f) => wordsBetween(clause, w, f) <= NEAR_WORDS)) return w.word;
  return null;
}

/** The cap table word of the first unit that names one with a figure near it, or null: for free text. Pure. */
export function capTableFigureIn(text: string): string | null {
  for (const unit of unitsOf(text)) {
    for (const clause of clausesOf(unit)) {
      const word = wordWithFigure(clause);
      if (word) return word;
    }
  }
  return null;
}

/** The lines capTableFigureIn refuses, as written, each read alone. Pure. */
export function capTableLines(lines: readonly string[]): string[] {
  return [...new Set(lines.map((l) => l.trim()).filter((l) => l && capTableFigureIn(l) !== null))];
}

/** Every unit of some text, as the check reads it: for tests. */
export const capTableUnitsOf = (text: string): string[] => unitsOf(text).flatMap(clausesOf);
