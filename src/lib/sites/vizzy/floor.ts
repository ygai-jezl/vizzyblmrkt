import { aiTellsIn } from "@/lib/content/writingRules";
import { claimsSaid, standsOf, withoutClaims } from "@/lib/ideas/claimWords";
import type { PageLookKey } from "@/lib/looks/keys";
import { fit } from "../blocks/starting";
import { BLOCK_LIMITS, blockOf, cleanText, COUNT_TOKEN, findBlock, isVizzyBlockKind, PageDraftSchema, VIZZY_BLOCK_KINDS, type BlockKind, type PageDraft, type Quote } from "../blocks/schema";
import type { QuoteCandidate } from "./plan";
import type { PageSources } from "./sources";

/**
 * What Vizzy may put on an idea page (learning line page_draft_floor): one fixed floor, the same
 * for every brand, run in code on every word the model wrote, so it never rests on the model
 * keeping to its prompt.
 *
 * - Quotes: the model only picks quotes by their id; the words and the name are put in here as
 *   written in the brand's knowledge, and a quote not found word for word in the passages read
 *   for this page is dropped. A quote or name holding an address, an email or a phone number was
 *   never offered (plan.ts), and the page never says which file a quote came from. Vizzy never
 *   writes a quote, a name or a review: any other field with three words or more in quotation
 *   marks that the sources don't have (a button's words they do) falls back.
 * - Numbers: every number in a field, in any script and read as its value, must be in the sources. A field with any
 *   other number is written again once, then falls back to Make a page's words for that field.
 * - Dashes used as punctuation become commas.
 * - A field with an AI tell is written again once, then falls back.
 * - A claim its founder can't prove yet (IDEA_OFFER_ENABLED) is written again once, then falls back.
 *   The idea's own name may hold the word, and shows only as the Hero's heading or the line above it.
 * - Links come only from settings: any address in the model's words is taken out, a bare one
 *   (claim.example/join) too unless the brand map or the idea writes it, and the footer's contact
 *   is the reply address from settings.
 * - FAQ questions are the brand map's own words; the model picks them by number and answers.
 */

/** The page as the model writes it: words for each field, quotes by id, questions by number. */
export interface ModelPage {
  hero: { eyebrow: string; heading: string; lede: string; button: string };
  waitlist: { heading: string; line: string };
  count: { line: string };
  /** Ids of the quotes offered ("Q1"). */
  proof: string[];
  /** Each offered question by its number (1 for the first) with its answer. */
  faq: Array<{ q: number; answer: string }>;
}

/** One field the floor asks to be written again, and why. */
export interface RewriteAsk {
  key: string;
  text: string;
  max: number;
  problem: "number" | "ai_tell" | "claim";
}

/** Writes the fields again, once, in one call; null when it couldn't. */
export type Rewrite = (asks: RewriteAsk[]) => Promise<Record<string, string> | null>;

export interface FloorInput {
  page: ModelPage;
  sources: PageSources;
  quotes: readonly QuoteCandidate[];
  questions: readonly string[];
  look: PageLookKey;
  /** Make a page's words for this idea (firstDraft), for a field that can't be kept. */
  fallback: PageDraft;
  /** The page's block ids, in order: the page's own when it has one. */
  ids?: readonly string[];
  /**
   * The kinds on the person's page (SITES_FULL_EDITOR_ENABLED lets them take some off). A kind not
   * there is left to Make a page's words, spends no rewrite and reports nothing: fillDraft leaves it
   * off. Every kind when none is given.
   */
  kinds?: ReadonlySet<BlockKind>;
}

/** What the floor did, for the warnings and the tests. */
export interface FloorResult {
  draft: PageDraft;
  /** Fields written again, and fields that fell back to Make a page's words. */
  rewritten: string[];
  fellBack: string[];
  /** Quote ids dropped because they weren't found word for word. */
  droppedQuotes: string[];
}

// An address the model wrote: a web address, a bare www. address or an email address.
const LINKS = /\bhttps?:\/\/\S+|\bwww\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;
// A bare web address with no www., on a common ending: claim-now.example/join, GROWKIT.COM.
const BARE_DOMAIN = /\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|ai|app|dev|uk|us|eu|de|fr|es|it|nl|ie|ca|au|nz|in|info|biz|me|tv|shop|store|online|site|xyz|link|click|live|page|example|test)\b(?:\/\S*)?/gi;
// A number in words people read: digits in any script, with thousands or decimals in each page
// language's marks (1,000 and 1.000 and 1 000, 3.5 and 3,5, Arabic ٬ and ٫, full width ， and ．),
// and an optional percent (%, ٪ or ％), with the space French and German put before it.
const NUMBERS = /\p{Nd}+(?:(?:[.,٫٬，．]|[ \u00A0\u202F](?=\p{Nd}{3}(?!\p{Nd})))\p{Nd}+)*(?:[ \u00A0\u202F]?[%٪％])?/gu;
// A run of digits with spaces, dots, dashes, slashes or brackets between, as a phone number is
// written, Japanese full width marks and long dashes included.
const DIGIT_RUN = /\p{Nd}[\p{Nd}\s()（）./\-‐‑‒–—―－ー]{5,}\p{Nd}/gu;
// Runs of digits that are a date or two years, not a phone number: 12/03/2026, 2026-04-01, 2024-2026.
const DATE_RUN = /^(?:\p{Nd}{1,2}[./-]\p{Nd}{1,2}[./-]\p{Nd}{2,4}|\p{Nd}{4}[./-]\p{Nd}{1,2}[./-]\p{Nd}{1,2}|\p{Nd}{4}\s?[./\-–]\s?\p{Nd}{4})$/u;
// Words in double quotation marks, in the marks each page language uses: “…”, „…“, "…", «…», »…«,
// 「…」 and 『…』. One character counts too ("A", “+”). Single marks are read by singleQuoted.
const QUOTED_SPANS =
  /“(\S(?:[^“”\n]*?\S)?)”|„(\S(?:[^„“”\n]*?\S)?)[“”]|"(\S(?:[^"\n]*?\S)?)"|«\s?(\S(?:[^«»\n]*?\S)?)\s?»|»(\S(?:[^«»\n]*?\S)?)«|「([^「」\n]+)」|『([^『』\n]+)』/gu;
// Words in Japanese or Chinese script, counted by character as they have no spaces.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
// A quotation long enough to say something: three words, or six characters in Japanese.
const QUOTE_WORDS = 3;
const QUOTE_CHARS = 6;
const NONE: ReadonlySet<string> = new Set();
// Words as said, to find them in the sources: one space, lower case, one kind of apostrophe.
const said = (s: string) => s.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
const QUOTE_LOOK = 280;
const PUNCT_OR_SPACE = /[\s\p{P}]/u;
/** Punctuation and spaces around quoted words (¡…!, 「…！」), left out when they are looked for. */
function ends(s: string): string {
  const c = [...s];
  let a = 0;
  let b = c.length;
  while (a < b && PUNCT_OR_SPACE.test(c[a]!)) a++;
  while (b > a && PUNCT_OR_SPACE.test(c[b - 1]!)) b--;
  return c.slice(a, b).join("");
}
// An opening double quotation mark left open: the words after it are someone speaking too. A
// straight mark right after a digit is an inch mark (12" pots).
const OPENERS = /[“„«「『]|(?<!\p{Nd})"/gu;

// Single marks: what each opening mark closes with.
const SINGLE_CLOSE: Readonly<Record<string, string>> = { "‘": "’", "'": "'", "‚": "‘’" };
const LATIN_OR_DIGIT = /[\p{Script=Latin}\p{Nd}]/u;
// Words people shorten with a leading apostrophe ('26, '90s, 'til, 'em, a whole 'nother, German 'ne).
const SHORTENING = /^(?:\p{Nd}{2}(?!\p{Nd})|(?:til|em|cause|cos|cuz|bout|round|tis|twas|n|ne|nen|nem|ner|s|nother|burbs|ol|nuff|cept|kay|sup|fraid)(?![\p{L}\p{Nd}]))/iu;
const SINGLE_MARKS = new Set(["‘", "’", "'", "‚"]);
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;
// How far a single mark is read for its closing mark.
const SINGLE_LOOK = 1000;

// A verb of saying after a name, in the page languages written with capitals (Jane said, Anna sagt).
export const SAYS_WORDS: ReadonlySet<string> = new Set(
  "said says explains explained adds added recalls recalled writes wrote tells told notes noted shares shared laughs laughed admits admitted jokes joked agrees agreed sagt sagte erklärt erklärte erzählt erzählte meint meinte lacht dit explique raconte ajoute confie dice dijo explica cuenta añade comenta".split(" "),
);
// Verbs of saying that are nouns or adjectives too (our growers' notes, a noted grower, the kids'
// jokes): read as a verb only right before or after a name.
export const NOUN_TOO: ReadonlySet<string> = new Set(["notes", "noted", "shares", "shared", "jokes", "laughs"]);
const DETERMINER = /^(?:a|an|one|our|the|my|her|his|their|another)$/u;
/**
 * Whether words start with a verb of saying and then a name, someone (says one happy customer) or
 * the end of the sentence (seeds’ says Jane.).
 */
const sayingThenName = (s: string) => {
  const m = /^(\p{Ll}+)(?:\s+(\p{L}+)|[.!?,]|\s*$)/u.exec(s);
  if (!m || !SAYS_WORDS.has(m[1]!)) return false;
  const next = m[2];
  if (next !== undefined && /^\p{Lu}/u.test(next)) return true;
  return !NOUN_TOO.has(m[1]!) && (next === undefined || DETERMINER.test(next));
};

/**
 * Words in single quotation marks (‘…’, '…', ‚…‘), and the words after one left open, one at a time.
 * A single mark is often an apostrophe, so:
 * - a mark after a Latin letter or digit never opens (growers' picks), and a mark before one never
 *   closes (I’m, gibt’s); after anything else it is a new opening mark, which ends the look, as
 *   does another opening mark of the same kind, so two quotes on a line stay two;
 * - a mark after s and before a word may be a plural possessive (our growers’ tips): the quote runs
 *   on to a later closing mark, and with none closes at the first such mark ('Basics' box), or at
 *   the last when a name or a verb of saying follows it (‘…the plants’ Jane said);
 * - a mark before a shortening ('26, 'til, 'em) is an apostrophe unless a closing mark follows
 *   (‘24 hours later it grew’ says Jane), or a mark after s that a verb of saying follows (‘10 out
 *   of 10 for these seeds’ says Jane).
 */
function* singleQuoted(text: string): Generator<string> {
  const c = [...text];
  for (let i = 0; i < c.length; i++) {
    const closers = SINGLE_CLOSE[c[i]!];
    if (!closers || (i > 0 && LATIN_OR_DIGIT.test(c[i - 1]!))) continue;
    const shortening = SHORTENING.test(c.slice(i + 1, i + 8).join(""));
    let close = -1;
    let first = -1;
    let last = -1;
    for (let j = i + 1; j < c.length && j <= i + SINGLE_LOOK && c[j] !== "\n"; j++) {
      if (!SINGLE_MARKS.has(c[j]!)) continue;
      const before = c[j - 1] ?? "";
      const after = c[j + 1] ?? "";
      if (c[j] === c[i] && !closers.includes(c[j]!)) break;
      if (LATIN_OR_DIGIT.test(after)) {
        if (!LATIN_OR_DIGIT.test(before)) break;
        continue;
      }
      if (!closers.includes(c[j]!)) continue;
      if (/s/i.test(before) && /\s/.test(after) && LETTER_OR_DIGIT.test(c[j + 2] ?? "")) {
        if (first < 0) first = j;
        last = j;
        continue;
      }
      close = j;
      break;
    }
    if (close < 0 && first >= 0) {
      const next = c.slice(last + 2, last + 24).join("");
      if (sayingThenName(next)) close = last;
      else if (!shortening) close = /^\p{Lu}/u.test(next) ? last : first;
    }
    if (shortening && close < 0) continue;
    if (close < 0) {
      // Left open: the words after it, and no new look from a mark inside them.
      yield c.slice(i + 1, i + 1 + QUOTE_LOOK).join("");
      i += QUOTE_LOOK;
      continue;
    }
    yield c.slice(i + 1, close).join("");
    i = close;
  }
}
// How much of a field is read whole for a quote the limit cut off: far past any field's limit, so
// nothing past it is ever saved.
const UNCUT = 4000;

/** The bare web addresses a text holds, as written in lower case. */
export function bareDomainsIn(text: string): string[] {
  return (text.match(BARE_DOMAIN) ?? []).map((d) => d.toLowerCase());
}

/**
 * Whether a text holds a phone number: eight digits or more in one run, not a date or two years. It
 * keeps quotes off the page (plan.ts), where a false alarm only means one quote fewer; the lines
 * Vizzy writes are held by the numbers check instead.
 */
export function phoneIn(text: string): boolean {
  return (text.match(DIGIT_RUN) ?? []).some((run) => (run.match(/\p{Nd}/gu) ?? []).length >= 8 && !DATE_RUN.test(run.trim()));
}

/** Whether a text holds an address, an email address or a phone number. */
export function holdsContact(text: string): boolean {
  return text.includes("@") || new RegExp(LINKS.source, "i").test(text) || bareDomainsIn(text).length > 0 || phoneIn(text);
}

/**
 * Whether a text quotes words the sources don't have: three words or more (six characters in
 * Japanese) in quotation marks, in any page language's marks. A button's words the idea already
 * uses ("Join the list"), one or two words in quotes and inch marks (12" pots) don't count.
 * `sources` is everything the page may draw on (sourceText).
 */
export function quotesSomeone(whole: string, sources = ""): boolean {
  // Nothing past UNCUT is ever saved, and reading no further keeps every look below quick.
  const text = whole.slice(0, UNCUT);
  const known = said(sources);
  const unsourced = (words: string) => {
    const inner = said(ends(words));
    const long = CJK.test(inner) ? [...inner].length >= QUOTE_CHARS : inner.split(" ").length >= QUOTE_WORDS;
    return long && !known.includes(inner);
  };
  for (const m of text.matchAll(QUOTED_SPANS)) if (unsourced(m.slice(1).find((g) => g !== undefined) ?? "")) return true;
  for (const words of singleQuoted(text)) if (unsourced(words)) return true;
  // A mark the model opened and never closed, or one cut off at the field's limit.
  const rest = text.replace(QUOTED_SPANS, " ");
  for (const m of rest.matchAll(OPENERS)) if (unsourced(rest.slice(m.index! + 1, m.index! + 1 + QUOTE_LOOK))) return true;
  return false;
}

const ANY_ADDRESS = new RegExp(`${LINKS.source}|${BARE_DOMAIN.source}`, "gi");
/** Where an address stops: in a script with no spaces the next word follows straight on, and what ends a sentence isn't part of one. */
const AFTER_ADDRESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\u3000-\u303F\uFF00-\uFFEF].*$|[.,;:!?)\]}"'”’»*_]+$/gsu;

/** An address without what ran on after it. A bracket that opens in one closes in it too. */
export function addressAlone(found: string): string {
  const alone = found.replace(AFTER_ADDRESS, "").replace(AFTER_ADDRESS, "");
  return found[alone.length] === ")" && alone.lastIndexOf("(") > alone.lastIndexOf(")") ? `${alone})` : alone;
}

/** A text with every web and email address in it, a bare one too, as `to` gives it back. */
export function eachAddress(text: string, to: (address: string) => string): string {
  return text.replace(ANY_ADDRESS, (found) => {
    const address = addressAlone(found);
    // What ran on from it may hold another.
    return address ? to(address) + eachAddress(found.slice(address.length), to) : found;
  });
}

/** Takes out any address the model wrote, a bare one too unless `keep` has it, and tidies what's left. */
export function stripLinks(text: string, keep: ReadonlySet<string> = NONE): string {
  return text
    .replace(LINKS, "")
    .replace(BARE_DOMAIN, (d) => (keep.has(d.toLowerCase()) ? d : ""))
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

/**
 * Bare web addresses the page may keep: those the brand map and the idea write themselves (a brand
 * named Plantbox.co, a product built on ASP.NET). Never ones from knowledge, which other people write.
 */
export function ownDomains(s: Pick<PageSources, "brand" | "idea" | "offer">): ReadonlySet<string> {
  return new Set([s.brand.name, s.brand.category, s.brand.statement, s.idea.name, s.idea.product, s.idea.hypothesis, s.offer?.what].flatMap((n) => bareDomainsIn(n ?? "")));
}

/** Dashes used as punctuation become commas; a dash between digits (a range) stays. */
export function undash(text: string): string {
  const digit = (c: string | undefined) => !!c && /\p{Nd}/u.test(c);
  let out = text.replace(/ ?[—–] ?/g, (m, at: number, s: string) => (digit(s[at - 1]) && digit(s[at + m.length]) ? m : ", "));
  out = out.replace(/(?<=\S) - (?=\S)/g, (m, at: number, s: string) => (digit(s[at - 1]) && digit(s[at + m.length]) ? m : ", "));
  return out.replace(/,\s*,/g, ",").replace(/\s+,/g, ",").replace(/^,\s*/, "").replace(/,\s*$/, "");
}

/** A digit in any script as its ASCII digit: digits come in runs of ten, from zero, in every script. */
function asciiDigit(d: string): string {
  const cp = d.codePointAt(0)!;
  let start = cp;
  while (start > 0 && cp - start < 60 && /\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
  return String((cp - start) % 10);
}

/**
 * A number as its value, in ASCII digits: ٣٠ and ３０ are 30, ٢٠٪ and 20 % are 20%. A mark before
 * exactly three digits groups thousands (1,000 and 1.000 and 1 000 are 1000); any other is the
 * decimal point (3,5 and 3.5 are 3.5). The page's words and the sources are read the same way.
 */
const normNumber = (n: string) =>
  n
    .replace(/\p{Nd}/gu, (d) => (d >= "0" && d <= "9" ? d : asciiDigit(d)))
    .replace(/[ \u00A0\u202F]/g, "")
    .replace(/[٪％]/g, "%")
    .replace(/٬/g, "")
    .replace(/[.,，](?=\d{3}(?!\d))/g, "")
    .replace(/[,٫，．]/g, ".")
    .replace(/\.$/, "");

// A space between digits in a number: 1 000 is one thousand, or two numbers (6 330ml).
const DIGIT_SPACE = /[ \u00A0\u202F](?=\p{Nd})/u;

// A unit written after a number, on it or after one space: 330ml, 330 ml, 500g, 10%.
const UNIT_AFTER = /^(?:\p{L}|[ \u00A0\u202F](?:ml|cl|l|g|kg|mg|oz|lb|cm|mm|m|km)(?![\p{L}\p{Nd}]))/iu;

interface NumberReading {
  joined: string;
  parts: string[];
  /** Two numbers for sure: four digits or more before the space (2024 120), or one digit and a unit on the last (6 330ml). */
  sure: boolean;
  /** Two numbers is the likely reading: sure, or a unit on the last (6 330ml, 4 500 g, 10 100%). */
  likely: boolean;
}

/** A number as written, and the two numbers a space between digits may join; none after the first starts with a zero (5 000 is one number). */
function readings(raw: string, after: string): NumberReading {
  const joined = normNumber(raw);
  const pieces = raw.split(DIGIT_SPACE);
  const parts = pieces.map(normNumber);
  if (pieces.length < 2 || parts.slice(1).some((p) => /^0\d/.test(p))) return { joined, parts: [], sure: false, likely: false };
  const sure = /^\p{Nd}{4,}$/u.test(pieces[0]!) || (pieces.length === 2 && /^\p{Nd}$/u.test(pieces[0]!) && /^\p{L}/u.test(after));
  return { joined, parts, sure, likely: sure || /%$/.test(joined) || UNIT_AFTER.test(after) };
}

/** Each number in a text, as it may be read, with how it is written and where. */
function numberReadings(text: string): (NumberReading & { raw: string; at: number })[] {
  return [...text.matchAll(NUMBERS)].map((m) => ({ ...readings(m[0], text.slice(m.index! + m[0].length, m.index! + m[0].length + 4)), raw: m[0], at: m.index! }));
}

/** Every number the sources have, as two numbers too where that is the likely reading (6 330ml). */
export function knownNumbers(text: string): Set<string> {
  const out = new Set<string>();
  for (const r of numberReadings(text)) {
    out.add(r.joined);
    if (r.likely) for (const p of r.parts) out.add(p);
  }
  return out;
}

/** The numbers a text holds, as written without thousands commas. */
export function numbersIn(text: string): string[] {
  return (text.match(NUMBERS) ?? []).map(normNumber);
}

/** Everything the sources say, where a number on the page must come from. */
export function sourceText(s: PageSources): string {
  // Less the claims nothing proves yet, as the writer reads them: the 100% of "100% natural" is no number to write.
  const known = (text: string | null | undefined) => withoutClaims(text ?? "", s.offer?.unproven ?? [], standsOf(s.offer, [s.brand.name]));
  const said = s.offer ? [known(s.offer.what), known(s.offer.price), ...(s.offer.audience?.words ?? []).map(known), ...s.offer.proven.flatMap((c) => [c.word, c.proof])] : [];
  const brand = [s.brand.category, s.brand.statement, ...s.brand.isNot, ...s.brand.questions].map(known);
  return [s.idea.name, s.idea.product, known(s.idea.hypothesis), known(s.idea.joinWords), ...said, s.brand.name, ...brand, ...s.knowledge.map((k) => `${k.title} ${k.text}`)].join("\n");
}

/**
 * Numbers in a field that the sources don't have. A number the page writes with a space is read as
 * one (12 250g is 12250, even when the sources have 12 and 250), unless it is two for sure (2024 120,
 * 6 330ml).
 */
export function unsourcedNumbers(text: string, known: ReadonlySet<string>): string[] {
  return unsourcedAt(text, known).map((r) => r.joined);
}

/** The same numbers, each with how it is written and where it stands. */
export const unsourcedAt = (text: string, known: ReadonlySet<string>): { joined: string; raw: string; at: number }[] =>
  numberReadings(text).filter((r) => !known.has(r.joined) && !(r.sure && r.parts.every((p) => known.has(p))));

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Whether a quote is in the passages read, word for word (spacing aside). */
export function foundWordForWord(quote: string, sources: Pick<PageSources, "knowledge">): boolean {
  const q = squash(quote);
  return q.length > 0 && sources.knowledge.some((k) => squash(k.text).includes(q));
}

/** One field the model wrote, its limit, and what it falls back to (null drops it, as an FAQ answer). */
export interface FloorField {
  key: string;
  text: string;
  max: number;
  fallback: string | null;
  /** A count line must keep its {count}. */
  needsCount?: boolean;
  /** Where the idea's own name may show as it is, even with a word in it that nothing proves yet. */
  isTitle?: boolean;
  /** A person's own words here now. Left as they are, a claim in them is theirs, not Vizzy's. */
  before?: string;
}

/** Cleans a field the model wrote: no addresses but the brand's own, no dashes as punctuation, within its limit. */
export function tidyField(text: string, max: number, keep: ReadonlySet<string> = NONE): string {
  return fit(undash(stripLinks(cleanText(text ?? ""), keep)), max);
}

/**
 * The claims a text makes that nothing proves yet. The brand's own name never counts, nor the idea's
 * where it stands as a title.
 */
export function unprovenIn(text: string, s: Pick<PageSources, "brand" | "idea" | "offer">, isTitle = false): string[] {
  return claimsSaid(text, s.offer?.unproven ?? [], standsOf(s.offer, isTitle ? [s.brand.name, s.idea.name, s.idea.product] : [s.brand.name]));
}

function problemOf(text: string, known: ReadonlySet<string>, claims: readonly string[]): RewriteAsk["problem"] | null {
  if (unsourcedNumbers(text, known).length > 0) return "number";
  if (aiTellsIn(text).length > 0) return "ai_tell";
  if (claims.length > 0) return "claim";
  return null;
}

/**
 * The fields held to the floor: each tidied, then one rewrite call for every field with a number
 * the sources don't have, an AI tell or a claim nothing proves yet, and a field still failing after
 * it falls back.
 */
export async function floorFields(fields: FloorField[], sources: PageSources, rewrite: Rewrite | null): Promise<{ texts: Record<string, string>; rewritten: string[]; fellBack: string[] }> {
  const known = knownNumbers(sourceText(sources));
  const own = ownDomains(sources);
  const everything = sourceText(sources);
  const theirs = (text: string, f: FloorField) => f.before !== undefined && squash(text) === squash(tidyField(f.before, f.max, own));
  const problem = (text: string, f: FloorField) => problemOf(text, known, theirs(text, f) ? [] : unprovenIn(text, sources, f.isTitle));
  const texts: Record<string, string> = {};
  for (const f of fields) {
    texts[f.key] = tidyField(f.text, f.max, own);
    if (f.needsCount && !texts[f.key]!.includes(COUNT_TOKEN)) texts[f.key] = f.fallback ?? "";
  }
  const asks: RewriteAsk[] = [];
  const rewritten: string[] = [];
  const fellBack: string[] = [];
  for (const f of fields) {
    const text = texts[f.key];
    if (!text) continue;
    // Vizzy never quotes anyone outside Proof, whose quotes come from knowledge: a field quoting
    // words the sources don't have keeps its starting words. Read before the limit cuts it too, so
    // a quote cut off at its closing mark is still seen.
    if (quotesSomeone(text, everything) || quotesSomeone(tidyField(f.text, UNCUT, own), everything)) {
      texts[f.key] = f.fallback ?? "";
      fellBack.push(f.key);
      continue;
    }
    const wrong = problem(text, f);
    if (wrong) asks.push({ key: f.key, text, max: f.max, problem: wrong });
  }
  const again = asks.length && rewrite ? await rewrite(asks).catch(() => null) : null;
  for (const ask of asks) {
    const f = fields.find((x) => x.key === ask.key)!;
    const next = typeof again?.[ask.key] === "string" ? tidyField(again[ask.key]!, f.max, own) : null;
    const nextWhole = typeof again?.[ask.key] === "string" ? tidyField(again[ask.key]!, UNCUT, own) : "";
    if (next && !quotesSomeone(next, everything) && !quotesSomeone(nextWhole, everything) && !problem(next, f) && (!f.needsCount || next.includes(COUNT_TOKEN))) {
      texts[f.key] = next;
      rewritten.push(f.key);
    } else {
      texts[f.key] = f.fallback ?? "";
      fellBack.push(f.key);
    }
  }
  return { texts, rewritten, fellBack };
}

/** The quotes picked by id, put in from knowledge, each found word for word; the rest dropped. */
export function quotesFrom(ids: readonly string[], offered: readonly QuoteCandidate[], sources: Pick<PageSources, "knowledge">): { quotes: Quote[]; dropped: string[] } {
  const dropped: string[] = [];
  const quotes: Quote[] = [];
  for (const id of new Set(ids)) {
    const c = offered.find((q) => q.id === id);
    if (!c || !foundWordForWord(c.quote, sources)) dropped.push(id);
    // The words and who said them, as written there; never the file they came from.
    else if (quotes.length < BLOCK_LIMITS.quotes) quotes.push({ quote: c.quote, name: c.name, from: "" });
  }
  return { quotes, dropped };
}

/** The questions picked by number, at most the limit and each once. */
export function pickedQuestions(faq: ModelPage["faq"], offered: readonly string[]): ModelPage["faq"] {
  return faq.filter((f, i, all) => Number.isInteger(f.q) && f.q >= 1 && f.q <= offered.length && all.findIndex((g) => g.q === f.q) === i).slice(0, BLOCK_LIMITS.questions);
}

/**
 * The draft from the model's page, held to the floor. At most one rewrite call, for every field
 * with a number the sources don't have, an AI tell or a claim nothing proves yet; a field still
 * failing after it falls back.
 */
export async function applyFloor(input: FloorInput, rewrite: Rewrite | null): Promise<FloorResult> {
  const { page, sources, fallback } = input;
  const fbHero = blockOf(fallback, "hero");
  const fbWaitlist = blockOf(fallback, "waitlist");
  const fbCount = findBlock(fallback, "count");
  const on = (kind: BlockKind) => !input.kinds || input.kinds.has(kind);
  const faq = on("faq") ? pickedQuestions(page.faq, input.questions) : [];
  const fields: FloorField[] = [
    { key: "hero.eyebrow", text: page.hero.eyebrow, max: BLOCK_LIMITS.eyebrow, fallback: fbHero.eyebrow, isTitle: true },
    { key: "hero.heading", text: page.hero.heading, max: BLOCK_LIMITS.heading, fallback: fbHero.heading, isTitle: true },
    { key: "hero.lede", text: page.hero.lede, max: BLOCK_LIMITS.lede, fallback: fbHero.lede },
    { key: "hero.button", text: page.hero.button, max: BLOCK_LIMITS.button, fallback: fbHero.button },
    { key: "waitlist.heading", text: page.waitlist.heading, max: BLOCK_LIMITS.waitlistHeading, fallback: fbWaitlist.heading },
    { key: "waitlist.line", text: page.waitlist.line, max: BLOCK_LIMITS.waitlistLine, fallback: fbWaitlist.line },
    ...(on("count") ? [{ key: "count.line", text: page.count.line, max: BLOCK_LIMITS.countLine, fallback: fbCount?.line ?? null, needsCount: true }] : []),
    ...faq.map((f) => ({ key: `faq.${f.q}`, text: f.answer, max: BLOCK_LIMITS.answer, fallback: null })),
  ];
  const { texts, rewritten, fellBack } = await floorFields(fields, sources, rewrite);
  // The page's one main heading and its button are never left empty.
  if (!texts["hero.heading"]) texts["hero.heading"] = fbHero.heading;
  if (!texts["hero.button"]) texts["hero.button"] = fbHero.button;

  const text = (key: string) => texts[key] ?? "";
  const { quotes, dropped } = on("proof") ? quotesFrom(page.proof, input.quotes, sources) : { quotes: [], dropped: [] };
  const items = faq.map((f) => ({ question: fit(input.questions[f.q - 1]!, BLOCK_LIMITS.question), answer: text(`faq.${f.q}`) })).filter((i) => i.question && i.answer);

  const ids = input.ids && input.ids.length === VIZZY_BLOCK_KINDS.length ? input.ids : fallback.blocks.map((b) => b.id);
  const draft = PageDraftSchema.parse({
    look: input.look,
    blocks: [
      { id: ids[0], kind: "hero", eyebrow: text("hero.eyebrow"), heading: text("hero.heading"), lede: text("hero.lede"), button: text("hero.button") },
      { id: ids[1], kind: "waitlist", heading: text("waitlist.heading"), line: text("waitlist.line") },
      { id: ids[2], kind: "count", hidden: sources.idea.hideCounts, line: on("count") ? text("count.line") : (fbCount?.line ?? "") },
      { id: ids[3], kind: "proof", hidden: false, quotes },
      { id: ids[4], kind: "faq", hidden: false, items },
      { id: ids[5], kind: "footer", line: fit(sources.brand.name, BLOCK_LIMITS.footerLine), contact: sources.contact },
    ],
  });
  return { draft, rewritten, fellBack, droppedQuotes: dropped };
}

/**
 * Vizzy's six blocks put into the person's page (SITES_FULL_EDITOR_ENABLED lets them arrange it):
 * each of the six Vizzy wrote takes the place, and the id, of the person's block of that kind;
 * their order stays, every block Vizzy doesn't write stays as it is, any of the six they took off
 * stays off, and any they hid stays hidden, with Vizzy's words in it for when they show it. Vizzy
 * still hides Count when the idea hides counts. The Hero keeps the person's picture, which Vizzy
 * never chooses. A page with none
 * yet gets the six as Vizzy wrote them. On a page of the six in
 * their first order this is the written draft with the page's ids, as before. Pure.
 */
export function fillDraft(written: PageDraft, person: PageDraft | null | undefined): PageDraft {
  if (!person) return written;
  const byKind = new Map(written.blocks.map((b) => [b.kind, b]));
  return PageDraftSchema.parse({
    look: written.look,
    blocks: person.blocks.map((b) => {
      const mine = isVizzyBlockKind(b.kind) ? byKind.get(b.kind) : undefined;
      if (!mine) return b;
      // A block hidden on the page stays hidden: Vizzy never shows what is off the page now.
      const kept = "hidden" in b && b.hidden ? { hidden: true } : {};
      if (b.kind !== "hero" || mine.kind !== "hero") return { ...mine, id: b.id, ...kept };
      // Vizzy writes the Hero's words; its picture is the person's choice, and stays as it was.
      const { picture: _never, ...words } = mine;
      return b.picture ? { ...words, id: b.id, picture: b.picture } : { ...words, id: b.id };
    }),
  });
}
