import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { canFill, liveProducts } from "@/lib/metrics/measureReader";
import { isConnectorMonthsEnabled } from "@/lib/connectors/flags";
import { MEASURE_KEYS, measureOf, monthOnly, readsOf, typedOnlyMeasure, windowsAt, type MeasureKey } from "@/lib/metrics/measures";
import { buildSlide, clip, named, namesOfWords, outlineSlide } from "./draft";
import { deckLanguage, isEnglishDeck } from "./language";
import { EVIDENCE_ITEMS, EVIDENCE_KEYS } from "./evidence";
import { allowedCurrencies, deckCurrencies } from "./currencies";
import { isRaiseNumbersEnabled } from "./flags";
import { LAYOUTS } from "./layouts";
import { aboutUnit, deckCurrency, deckTools, fillBlock, metricReader, refreshBlocks, typedAbouts, typedBlock, type BlockRequest, type MetricDeps, type MetricReader, type NumberChange } from "./metrics";
import { DEFAULT_LAYOUT, outlineFor } from "./outlines";
import { raiseContext, type RaisePackDeps } from "./pack";
import { REVISE_PROMPT, REVISE_PROMPT_TAG, REVISE_TIMEOUT_MS, answerOf, revisePrompt, reviseSchema, rewritten, settledNeeds, withNotes, type Task, type TextCtx } from "./rewrite";
import { saveRaiseVersion, type RaiseResult, type StoreDeps } from "./store";
import { capTableCheck, capTableIssueLines, type CapMatchDeps } from "@/lib/raise/capTableMatch";
import { deckPlaces } from "./capPlaces";
import { isLookKey, lookChoices, lookKeyOf, lookOf } from "./looks";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { logToolWanted, looksLikeKey, type WantedLog } from "./wanted";
import {
  BLOCK_UNITS,
  CURRENCIES,
  LAYOUT_KEYS,
  PERIOD_MONTH,
  RAISE_DOC_LIMITS as L,
  SECTION_KEYS,
  isServerMeaning,
  isTypedAbout,
  newId,
  type PackLine,
  type RaiseDoc,
  type Slide,
  type SlideNeed,
} from "./types";
import { BLOCK_SHORT, CHANGE_WARNINGS, NOTE_WORDS, OP_ISSUES, SECTION_LABEL } from "./words";

export { REVISE_PROMPT, REVISE_PROMPT_TAG, REVISE_TIMEOUT_MS, revisePrompt, reviseSchema, settledNeeds };

/**
 * Vizzy changing a saved deck (revise_raise_doc), one new version per request. Structural changes
 * (add a slide, remove, move, a layout, a number YouGrow fills, a number the person said in chat,
 * refresh the numbers) are done here in code and never reach the model. Text changes (rewrite a
 * slide, write its notes again, write a new slide) go to the model together in one call (prompt
 * raise.deck_revise, counted under raise_write), and code checks the answer as it checks a draft:
 * the model never writes a figure, a block already on a slide keeps its frozen value, and team
 * people come only from the brand's own list. Slides are named by their number in the version
 * Vizzy read; a deck that has moved on since is refused as stale. Always a draft: nothing is sent.
 */

const THINKING = 512;

// ----- The changes Vizzy can ask for -----------------------------------------------------------

const Pos = z.number().int().min(1);
const Ask = z.string().trim().min(1).max(600);
const Weeks = z.union([z.literal(4), z.literal(8), z.literal(12)]);
const Months = z.union([z.literal(3), z.literal(6), z.literal(12)]);
const Days = z.union([z.literal(28), z.literal(90)]);

export const ReviseOpSchema = z.discriminatedUnion("change", [
  z.object({ change: z.literal("rewrite"), slide: Pos, ask: Ask }),
  z.object({ change: z.literal("notes"), slide: Pos, ask: Ask }),
  z.object({ change: z.literal("add"), after: z.number().int().min(0), section: z.enum(SECTION_KEYS), layout: z.enum(LAYOUT_KEYS).optional(), ask: z.string().trim().max(600).optional() }),
  z.object({ change: z.literal("remove"), slide: Pos }),
  z.object({ change: z.literal("move"), slide: Pos, to: Pos }),
  z.object({ change: z.literal("layout"), slide: Pos, layout: z.enum(LAYOUT_KEYS) }),
  // Any registry number with RAISE_NUMBERS_ENABLED (S1's three without it): a launch's or a product's by name or id.
  z.object({
    change: z.literal("number"),
    slide: Pos,
    meaning: z.enum(MEASURE_KEYS),
    weeks: Weeks.optional(),
    months: Months.optional(),
    days: Days.optional(),
    launch: z.string().trim().max(80).optional(),
    product: z.string().trim().max(80).optional(),
    /** A deck in another language (RAISE_DECK_LANGUAGES_ENABLED): the number's name in it. Ignored in English. */
    name: z.string().trim().min(1).max(80).optional(),
  }),
  z.object({
    change: z.literal("typed_number"),
    slide: Pos,
    name: z.string().trim().min(1).max(L.typedName),
    value: z.number().finite().min(-L.maxValue).max(L.maxValue),
    unit: z.enum(BLOCK_UNITS),
    currency: z.enum(CURRENCIES).optional(),
    per: z.enum(["month", "year"]).optional(),
    from: z.string().trim().max(L.typedFrom).optional(),
    quote: z.string().trim().min(1).max(L.quote),
    // RAISE_NUMBERS_ENABLED: what it is, its month, and "we have no loans".
    about: z.enum(MEASURE_KEYS).optional(),
    period: z.string().regex(PERIOD_MONTH).optional(),
    none: z.boolean().optional(),
    // RAISE_NUMBERS_ENABLED: a run of months the person said, oldest first ("Aug 2026": 4100...);
    // the block shows the last one, and every figure must be in their words.
    series: z
      .array(z.object({ label: z.string().trim().min(1).max(24), value: z.number().finite().min(-L.maxValue).max(L.maxValue) }))
      .min(2)
      .max(L.series)
      .optional(),
  }),
  z.object({ change: z.literal("refresh_numbers") }),
  // RAISE_NUMBERS_ENABLED: the tool a person says a missing number lives in, kept on the slide's Need for it.
  z.object({ change: z.literal("tool_wanted"), slide: Pos, evidence: z.enum(EVIDENCE_KEYS), tool: z.string().trim().min(1).max(L.wanted) }),
  // RAISE_REASONS_ENABLED: the deck's look (looks.ts), done in code; the slides stay as they are.
  z.object({ change: z.literal("look"), look: z.string().trim().min(1).max(24) }),
]);
export type ReviseOp = z.infer<typeof ReviseOpSchema>;

/** Each change checked on its own, so every problem comes back at once for Vizzy to fix. */
export function parseOps(raw: readonly unknown[]): { ok: true; ops: ReviseOp[] } | { ok: false; issues: string[] } {
  const ops: ReviseOp[] = [];
  const issues: string[] = [];
  raw.forEach((r, i) => {
    const p = ReviseOpSchema.safeParse(r);
    if (p.success) ops.push(p.data);
    else for (const issue of p.error.issues.slice(0, 4)) issues.push(`ops.${i}${issue.path.length ? `.${issue.path.join(".")}` : ""}: ${issue.message}`);
  });
  return issues.length ? { ok: false, issues } : { ok: true, ops };
}

/** Whether a request only refreshes the numbers (it then counts under the numbers limit). Safe on ops not yet checked. */
export const onlyRefresh = (ops: readonly unknown[]) =>
  ops.length > 0 && ops.every((o) => typeof o === "object" && o !== null && (o as { change?: unknown }).change === "refresh_numbers");

/** A language this runtime formats numbers for, else English: never the machine's own language. */
function numberLocale(locale: string): string {
  try {
    return Intl.NumberFormat.supportedLocalesOf(locale).length ? locale : "en";
  } catch {
    return "en";
  }
}

/** The decimal mark a locale writes: "." in English, "," in French or German. "." when unknown. */
export function decimalMark(locale: string): "." | "," {
  return new Intl.NumberFormat(numberLocale(locale)).formatToParts(1.5).find((p) => p.type === "decimal")?.value === "," ? "," : ".";
}

/** Whether a locale puts a space between thousands, as French, Swedish and Polish do ("14 200"). */
function groupsWithSpace(locale: string): boolean {
  const group = new Intl.NumberFormat(numberLocale(locale)).formatToParts(1234567).find((p) => p.type === "group")?.value ?? "";
  return /^\s$/.test(group);
}

const DIGIT = /^\p{Nd}$/u;

/** A digit's value in any script. Unicode keeps digits in runs of ten from 0 to 9, so it is the digit's place in its run. */
function digitValue(cp: number): number {
  if (cp >= 0x30 && cp <= 0x39) return cp - 0x30;
  let start = cp;
  while (DIGIT.test(String.fromCodePoint(start - 1))) start--;
  return (cp - start) % 10;
}

/**
 * The quote with plain marks: full-width forms as ASCII, any script's digits as 0 to 9, Arabic marks
 * as "." and ",", an acute accent or prime between thousands as an apostrophe, every space as " ".
 */
function plainMarks(quote: string): string {
  return quote
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\p{Nd}/gu, (ch) => String(digitValue(ch.codePointAt(0)!)))
    .replace(/\u066b/g, ".")
    .replace(/[\u066c\u060c]/g, ",")
    .replace(/[\u00b4\u2032\u02bc]/g, "'")
    .replace(/\p{Zs}/gu, " ");
}

/** Scripts written without spaces between words, where a letter can sit right before a number ("月商12,500円"). */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Scripts that add endings to a scale word ("কোটির"), so the word needs no space after it. */
const SUFFIXED = /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Oriya}]/u;

/** Accents people often leave out (Latin and Greek accents, Arabic hamza and vowel marks, the Devanagari nukta): "milhoes", "الف", "करोड". */
const plainLetters = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f\u064b-\u065f\u0670\u093c]/g, "");

/**
 * Words for thousands or millions that people write in any language, beside the runtime's compact
 * numbers for the brand's language, English and Indian English: startup shorthand, finance codes
 * ("MEUR"), lakh and crore in Indian scripts, and the counting characters of Chinese, Japanese and Korean.
 */
const SCALE_WORDS_ANY = [
  "k", "mil", "mill", "bil", "bill", "tril", "mm", "bn", "bln", "tn", "trn", "hundred", "dozen", "thousand", "million", "billion", "trillion", "mille",
  "lakh", "lac", "crore", "cr", "tsd", "mrd", "mln", "mld", "mdd", "mdp", "mmdd", "mmdp", "milliers", "tkr", "mkr", "mnkr", "mdkr", "milj",
  "teur", "keur", "meur", "tusd", "kusd", "musd", "tgbp", "kgbp", "mgbp", "tchf", "kchf", "mchf", "tsek", "ksek", "msek", "knok", "mnok", "kdkk", "mdkk", "kpln", "mpln", "keuros", "meuros",
  "ngàn", "tỉ", "लाख", "करोड़", "লাখ", "লক্ষ", "কোটি", "லட்சம்", "கோடி", "లక్ష", "లక్షలు", "కోటి", "కోట్లు", "ಲಕ್ಷ", "ಕೋಟಿ", "ലക്ഷം", "കോടി", "લાખ", "કરોડ", "ਲੱਖ", "ਕਰੋੜ",
  "十", "百", "千", "万", "萬", "億", "亿", "兆", "백", "천", "만", "억", "조",
];
/** Scale letters only when glued to the digits: "50к" is 50 thousand, "6.2w" is 6.2 万, but Polish "300 w listopadzie" is "in November". */
const GLUED_ONLY = ["к", "w"];
/** Words that are a scale only with their dot: German "Bio." is a billion and "Bio" organic; Swiss "Mia." is a billion and "Mia" a name. */
const SCALE_WITH_DOT = new Set(["bio", "mia"]);
/** Scale words that are other words elsewhere, for one language only: French "grand" is big and "mn" minutes; Dutch "ton" is 100,000 euros. */
const SCALE_WORDS_OF: Record<string, string[]> = {
  en: ["grand", "mn", "thou"],
  nl: ["ton"],
  // Polish case endings the runtime's compact numbers don't give: "z 2 milionami", "w 3 milionach".
  pl: ["milionami", "milionach", "milionom", "miliardami", "miliardach", "tysiącami", "tysiącach", "tysiącom"],
};
/** Vulgar fractions: "2½" is never 2. */
const FRACTIONS = "¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞";

type Scale = { glued: RegExp; spaced: RegExp; letter: RegExp; header: RegExp };
const scales = new Map<string, Scale>();

/** The scale words of one brand language as patterns, built once from the runtime's compact numbers. */
function scaleFor(locale: string): Scale {
  const key = numberLocale(locale);
  const hit = scales.get(key);
  if (hit) return hit;
  const words = new Set([...SCALE_WORDS_ANY, ...(SCALE_WORDS_OF[key.split("-")[0]!.toLowerCase()] ?? []), "mia"].map(plainLetters));
  const letters = new Set(["K", "M", "B", "T", "L"]);
  for (const l of new Set([key, "en", "en-IN"])) {
    for (const compactDisplay of ["short", "long"] as const) {
      const nf = new Intl.NumberFormat(l, { notation: "compact", compactDisplay });
      // Up to trillions: the words past them are other words too (Hindi "नील" begins "नीले", blue).
      for (let e = 3; e <= 12; e++) {
        // 1, 2, 5, 1.5 and 21 reach each plural form: "1 milion", "2 miliony", "5 milionów", "1,5 miliona".
        for (const v of [1, 2, 5, 1.5, 21]) {
          if (v * 10 ** e >= 1e13) continue;
          const word = plainLetters(nf.formatToParts(v * 10 ** e).filter((p) => p.type === "compact").map((p) => p.value).join("").trim().replace(/\.+$/, ""));
          if (!word) continue;
          // One letter is a scale only as a capital ("1.2 M"), or glued to the digits ("6.2k").
          if ([...word.replace(/[^\p{L}]/gu, "")].length === 1 && !UNSPACED.test(word)) letters.add(word.toUpperCase());
          else words.add(word);
        }
      }
    }
  }
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sorted = [...words].sort((a, b) => b.length - a.length);
  const free = sorted.filter((w) => UNSPACED.test(w[0]!) || SUFFIXED.test(w[0]!)).map(esc);
  const plain = sorted.filter((w) => !(UNSPACED.test(w[0]!) || SUFFIXED.test(w[0]!)));
  const words2 = plain.filter((w) => !SCALE_WITH_DOT.has(w.toLowerCase())).map(esc);
  const dotted = plain.filter((w) => SCALE_WITH_DOT.has(w.toLowerCase())).map((w) => `${esc(w)}\\.`);
  const oneLetter = [...letters].map(esc);
  const any = [...free, ...words2, ...dotted, ...oneLetter].join("|");
  // A letter after a scale word ends it only in a script with spaces: "$1.2Mです" is 1.2 million.
  const notWord = "(?!(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}])[\\p{L}\\p{M}&'\u2019])";
  const scale: Scale = {
    // Glued to the digits: "6.2k", "10k-strong", "10K's", "2M5", "1,2Mio", "1万", "2½". Never "5Mbps", "12km" or "120m²".
    glued: new RegExp(`^(?!m[23\u00b2\u00b3](?!\\d))(?:(?:${[...words2, ...dotted, ...oneLetter, ...GLUED_ONLY].join("|")})(?:['\u2019]?s)?\\.?${notWord}|(?:${free.join("|")})|[${FRACTIONS}])`, "iu"),
    // After a space or a hyphen: "1.2 million", "2 millions", "$1.5-million-dollar", "2-Millionen-Euro-Runde", "1,2 Mio.", "6 and a half million".
    // Never "40 Bio Produkte", and never a lone letter (that is `letter`), so "200 K-12 schools" keeps 200.
    spaced: new RegExp(
      `^(?: {1,2}| ?\\p{Pd} ?)(?:and an? (?:half|quarter) )?(?:(?:${[...words2.filter((w) => [...w.replace(/[^\p{L}]/gu, "")].length > 1), ...dotted].join("|")})s?\\.?(?![\\p{L}\\p{M}\\p{N}&'\u2019])|(?:${free.join("|")}))`,
      "iu",
    ),
    // A capital letter on its own after a space: "1.2 M", "1.2 M+", "₹50 L". Never "2 t Kaffee", "800 l", "4 l'an" or "M/M".
    letter: new RegExp(`^ {1,2}(?:${oneLetter.join("|")})(?=$|[\\s.,;:!?)\\]%+\\p{Sc}])`, "u"),
    // One scale word on its own, for a header: "k", "millions", "Mio.", "千".
    header: new RegExp(`^(?:${any})s?\\.?$`, "iu"),
  };
  scales.set(key, scale);
  return scale;
}

/**
 * Whether a word for thousands or millions comes right after a number: glued, after a space or after a
 * hyphen. After money ("$1.5 m", "£1.2 m") a small letter counts too, which "85 m²" or "800 l" don't.
 */
function scaledAfter(scale: Scale, rest: string, afterMoney: boolean): boolean {
  const r = plainLetters(rest);
  if (scale.glued.test(r) || scale.spaced.test(r) || scale.letter.test(r)) return true;
  return afterMoney && /^ {1,2}[kmb](?=$|[\s.,;:!?)\]%+])/u.test(r);
}

/** Money: a currency sign, an ISO code such as "EUR" or "US$", or the yen, yuan or won character. */
const MONEY = /\p{Sc}|\b[A-Z]{2,3}\$?(?!\p{L})|[円元원]/u;

/**
 * Whether the words name a scale for every figure, as a table header does: "MRR ($k):", "(€m)",
 * "(EUR m)", "(in $ millions)", "(₹ in lakhs)", "(in thousands of dollars)", "(£000)", "(en k€)",
 * "(w tys. zł)", "（千円）", "figures in thousands:". Never a lettered list or a size: "(b)", "(M)".
 */
function scaleHeader(scale: Scale, text: string): boolean {
  for (const m of text.matchAll(/[([]([^()[\]\d]{1,48}|[^()[\]\d]{0,6}['\u2019]?000s?[^()[\]\d]{0,6})[)\]]/gu)) {
    const inside = m[1]!;
    const money = MONEY.test(inside);
    if (/000s?/.test(inside) && (money || /^\s*['\u2019]?000s?\s*$/.test(inside))) return true;
    for (const w of plainLetters(inside).split(/[\s:\uff1a,;/'\u2019]+|(?<=\p{Sc})|(?=\p{Sc})/u)) {
      // "千円", "百万円": a counting character before the currency.
      if (/^[十百千万萬億亿兆백천만억조]+[円元원]$/.test(w)) return true;
      if (!w || !scale.header.test(w)) continue;
      // A lone letter ("(b)", "(M)") is a scale only beside money: "($k)", "(EUR m)".
      if (money || [...w.replace(/[^\p{L}]/gu, "")].length > 1 || UNSPACED.test(w)) return true;
    }
  }
  return /\b(?:in|en|em|w)\s+(?:\p{Sc}\s*|[A-Z]{2,3}\$?\s+)?(?:thousands|millions|billions|lakhs|crores|k|m|bn|mn|mio\.?|tsd\.?|tys\.?|mln|milliers|miles|millones|milhares|migliaia)(?![\p{L}\p{N}])\s*(?:[:)]|$)/imu.test(text);
}

/**
 * Whether what comes right before a run ties its first digits to something that isn't a number of its
 * own: the minutes of "12:30", "14h30", "14 h 30", "14時30" or "2시 30분", the "11" of "27/11" or
 * "2025-11-27", the "12" of "K-12", the "5" of ".5", the rest of "1万2000", or a label's digits ("Q3",
 * "FY24", "Q3'25"). "Rs.6,200", "c.500", "doubled—1,200" and "in 24h 1,200 people" hold their numbers.
 */
function tiedBefore(text: string, at: number): boolean {
  const c = text[at - 1];
  if (c === undefined) return false;
  const c2 = text[at - 2] ?? "";
  if (c === ":" || c === "/") return /\d/.test(c2);
  if (c === "." || c === ",") return !/[\p{L}\p{M}]/u.test(c2);
  if (/[-\u2010\u2011]/.test(c)) return /[\p{L}\d]/u.test(c2);
  if (c === "\u2013") return /\d/.test(c2);
  if (/\p{L}/u.test(c) && !UNSPACED.test(c)) return true;
  const before = text.slice(Math.max(0, at - 4), at);
  if (/\d ?[時点시] ?$|[万萬億亿兆千百만억천조] ?$/.test(before)) return true;
  // "14 h 30": minutes after an hour, never a count ("en 48 h 1 200 inscrits" is 1200).
  return /\d ?h $/i.test(before) && /^[0-5]\d(?!\d|[.,'\u2019]\d| \d{3}(?!\d))/.test(text.slice(at));
}

type Found = { value: number; start: number; end: number };

/** What a quote holds: its numbers, and whether it names a figure in thousands or millions anywhere (then it holds none). */
export type QuoteNumbers = { numbers: number[]; scaled: boolean };

/**
 * Every number in someone's words, read in one pass with the brand language's marks. A number is
 * digits with a thousands mark between groups of three (the same mark all the way: the other of
 * "." and ",", an apostrophe, a space where the language writes one, or lakh), then a decimal part.
 * A decimal mark is the language's own, or the other of "." and "," before anything but three
 * digits when nothing or only apostrophes and spaces come before it ("1,5" in English, "CHF 1'234.50"
 * in German).
 *
 * Words that name a figure in thousands or millions anywhere ("$6.2k", "1,2 Millionen", "2, maybe 3
 * million", "MRR ($k):") hold no figure at all, so a figure beside them must be quoted on its own words.
 * Read nothing rather than a number the words don't mean: never a run glued to another by a mark
 * ("27.11.2026", "1,234,5"), a date's or a time's parts ("27/11", "12:30", "2025-11-27"), the first end
 * of a range ("5-6,000"), a label's digits ("Q3 250" holds 250, never 3250), a leading zero ("007") or,
 * in a language that doesn't put a space between thousands, a short group then three digits ("3 250").
 * A mark then a space ("2025, 1 200"), a line break and a space between numbers that can't be one ("in
 * 2025 250 brands") all separate numbers. Any script's digits and full-width forms are read. Pure.
 */
export function readQuote(quote: string, locale = "en"): QuoteNumbers {
  const text = plainMarks(quote);
  const dec = decimalMark(locale);
  const other = dec === "," ? "." : ",";
  const marks = new Set([other, " ", "'", "\u2019"]);
  const spaced = groupsWithSpace(locale);
  const scale = scaleFor(locale);
  const read = (raw: string) => readNumber(raw, dec, other, marks);
  const found: Found[] = [];
  let scaled = scaleHeader(scale, text);

  // One stretch of digits and marks that a mark then a space hasn't cut, starting at `at`.
  const segment = (at: number, raw: string): void => {
    const seg = raw.replace(/[.,'\u2019 ]+$/, "");
    if (!seg) return;
    if (tiedBefore(text, at)) {
      // The first end of a range or a date ("5-6,000", "27/11", "12:30") goes too.
      const last = found[found.length - 1];
      const mark = text[at - 1]!;
      if (last && last.end === at - 1) {
        const lead = Number(/^\d+/.exec(seg)?.[0] ?? NaN);
        const date = Number.isInteger(last.value) && last.value <= 31 && lead <= 31;
        if (/[-\u2010\u2011\u2013]/.test(mark) || (mark === "/" && date) || (mark === ":" && /^\d\d(?!\d)/.test(seg))) found.pop();
      }
      // Leave out the tied stretch, and read what follows it after a space as a run of its own.
      const lead = /^\S+ +/.exec(seg)?.[0];
      if (lead) segment(at + lead.length, seg.slice(lead.length));
      return;
    }
    const pieces = [...seg.matchAll(/[^ ]+/g)].map((p) => ({ raw: p[0], start: at + (p.index ?? 0) }));
    const keep = (i: number, j: number, value: number | null) => {
      if (value !== null) found.push({ value, start: pieces[i]!.start, end: pieces[j]!.start + pieces[j]!.raw.length });
    };
    if (pieces.length === 1) keep(0, 0, read(seg));
    else if (spaced) {
      // A language that writes a space between thousands: the longest stretch that reads as one number first.
      for (let i = 0; i < pieces.length; ) {
        let j = pieces.length;
        let value: number | null = null;
        for (; j > i; j--) {
          value = read(pieces.slice(i, j).map((p) => p.raw).join(" "));
          if (value !== null) break;
        }
        if (value === null) i++;
        else {
          keep(i, j - 1, value);
          i = j;
        }
      }
    }
    // "3 250" could be one number in a language that doesn't write it so: read neither.
    else if (!pieces.some((p, i) => /^\d{1,3}$/.test(p.raw) && /^\d{3}(?!\d)/.test(pieces[i + 1]?.raw ?? ""))) {
      pieces.forEach((p, i) => keep(i, i, read(p.raw)));
    }
  };

  for (const m of text.matchAll(/\d[\d.,'\u2019 ]*/g)) {
    const run = m[0];
    const start = m.index ?? 0;
    let from = 0;
    for (const cut of run.matchAll(/(?<=[.,'\u2019]) +/g)) {
      segment(start + from, run.slice(from, cut.index));
      from = (cut.index ?? 0) + cut[0].length;
    }
    segment(start + from, run.slice(from));
    if (scaled) continue;
    const end = start + run.replace(/[.,'\u2019 ]+$/, "").length;
    // A scale word after a number, or after the second end of a range ("$5-6k"), but not after a label's digits ("B2B").
    const last = found[found.length - 1];
    const digitsStart = end - (/\d[\d.,'\u2019]*$/.exec(text.slice(start, end))?.[0].length ?? 0);
    const ownNumber = last !== undefined && last.end === end;
    const afterMoney = MONEY.test(text.slice(Math.max(0, digitsStart - 4), digitsStart).trimEnd().slice(-3));
    if ((ownNumber || /[\p{Pd}~/]/u.test(text[digitsStart - 1] ?? "")) && scaledAfter(scale, text.slice(end, end + 40), afterMoney)) scaled = true;
  }
  return { numbers: scaled ? [] : found.map((f) => f.value), scaled };
}

/** The numbers in someone's words (see readQuote). */
export function numbersIn(quote: string, locale = "en"): number[] {
  return readQuote(quote, locale).numbers;
}

/** One run of digits and marks as a number, or null when it isn't one number. */
function readNumber(raw: string, dec: string, other: string, marks: ReadonlySet<string>): number | null {
  const parts = raw.split(/([^\d])/);
  const digits = parts.filter((_, k) => k % 2 === 0);
  const seps = parts.filter((_, k) => k % 2 === 1);
  if (digits.some((d) => d === "")) return null;
  if (!seps.length) return /^0\d/.test(raw) ? null : Number(raw);
  // The last mark is the decimal mark when it is the language's, or the other one before anything but
  // three digits with only apostrophes or spaces before it.
  const last = seps[seps.length - 1]!;
  const tail = digits[digits.length - 1]!;
  const decimal = last === dec || (last === other && tail.length !== 3 && seps.slice(0, -1).every((s) => s === " " || s === "'" || s === "\u2019"));
  const groups = decimal ? seps.slice(0, -1) : seps;
  const intParts = decimal ? digits.slice(0, -1) : digits;
  if (groups.length) {
    const mark = groups[0]!;
    if (!marks.has(mark) || groups.some((g) => g !== mark)) return null;
    const lakh = mark === "," && intParts.length >= 3 && intParts.slice(1, -1).every((d) => d.length === 2) && intParts[intParts.length - 1]!.length === 3;
    const three = intParts.slice(1).every((d) => d.length === 3);
    if (intParts[0]!.length > 3 || !(three || lakh)) return null;
  }
  const whole = intParts.join("");
  if (/^0\d/.test(whole)) return null;
  return Number(decimal ? `${whole}.${tail}` : whole);
}

/**
 * Whether the person's own words hold this number, read with the marks of the brand's language
 * (`locale`): one of readQuote's numbers is it exactly. In English "$6,200 a month" holds 6200 and
 * "0.125%" holds 0.125; in French or German "12,5 %" holds 12.5 (never 12 or 125) and "6.200 €"
 * holds 6200 (never 6.2). "about 6k" holds neither 6 nor 6000, so Vizzy asks for the figure rather
 * than turning words into a number.
 */
export function quoteHas(value: number, quote: string, locale = "en"): boolean {
  const want = Math.abs(value);
  if (!Number.isFinite(want)) return false;
  return numbersIn(quote, locale).some((n) => n === want);
}

// ----- Helpers ---------------------------------------------------------------------------------

const withNeed = (needs: SlideNeed[], text: string): SlideNeed[] =>
  needs.some((n) => n.text === text) || needs.length >= L.needs ? needs : [...needs, { id: newId("nd"), text: clip(text, L.need) }];

/**
 * The fresh pack's lines under the deck's own ids: a line the deck already holds keeps its id, so
 * older slides' sources still point at the right words, and a new one takes the next free id while
 * there is room (30 at most). `sources` is what the deck keeps.
 */
export function mergeLines(stored: readonly PackLine[], fresh: readonly PackLine[]): { lines: PackLine[]; sources: PackLine[] } {
  const key = (l: PackLine) => `${l.label}|${l.text}`;
  const byKey = new Map(stored.map((l) => [key(l), l]));
  const used = new Set(stored.map((l) => l.id));
  const sources = [...stored];
  const lines: PackLine[] = [];
  let next = 1;
  for (const l of fresh) {
    const have = byKey.get(key(l));
    if (have) {
      lines.push(have);
      continue;
    }
    if (sources.length >= L.sources) continue;
    while (used.has(`P${next}`)) next += 1;
    const line = { ...l, id: `P${next}` };
    used.add(line.id);
    byKey.set(key(line), line);
    sources.push(line);
    lines.push(line);
  }
  return { lines, sources };
}

// ----- Revise ----------------------------------------------------------------------------------

export interface ReviseInput {
  ops: ReviseOp[];
  /** The version Vizzy read: slides are named by their number in it. */
  baseVersion: number;
  /** Vizzy's change note; without one the server writes it from the difference. */
  note?: string;
}

export interface ReviseDeps extends StoreDeps {
  pack?: Omit<RaisePackDeps, "reader">;
  metrics?: MetricDeps;
  generate?: typeof generateJsonWithSchema;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** Where the raise_tool_wanted line goes (tests pass their own). */
  log?: WantedLog;
  /** The cap table match's read (tests pass their own). */
  capTable?: CapMatchDeps;
}

export interface Revised {
  doc: RaiseDoc;
  /** False when nothing changed: no new version was made. */
  saved: boolean;
  warnings: string[];
  /** The numbers a refresh moved. */
  changed: NumberChange[];
  /** The cap table tool couldn't be read, so the change went through unchecked in part: the words that tell the person (also in `warnings`). */
  capNotice?: string;
}

const fail = (status: number, error: string, extra: { issues?: string[]; version?: number } = {}): RaiseResult<never> => ({ ok: false, status, error, ...extra });

/** Numbers a lender pack never shows (RAISE_NUMBERS_ENABLED): sign-ups and their growth. */
const LENDER_NOT_SHOWN: ReadonlySet<string> = new Set(["waitlistSignups", "signupGrowth"]);

/**
 * Numbers a person types where this copy has no tool that gives them (canFill), so asking YouGrow
 * for one there is refused with what to do. Recurring revenue, customers and visits leave a Needs.
 */
const TYPED_WITHOUT_A_TOOL: ReadonlySet<MeasureKey> = new Set(["arr", "customerChurn", "netRevenueRetention"]);

/**
 * Apply Vizzy's changes to the deck as it is (version `baseVersion`) and save one new version, by
 * Vizzy. The caller has checked the switch, the role, brandCanUse and the limits.
 */
export async function reviseDeck(ctx: TenantContext, doc: RaiseDoc, input: ReviseInput, deps: ReviseDeps = {}): Promise<RaiseResult<Revised>> {
  if (doc.version !== input.baseVersion) return fail(409, "stale_version", { version: doc.version });
  const now = deps.now?.() ?? new Date();
  const reader: MetricReader = metricReader(ctx, { db: deps.db, ...deps.metrics, now: () => now, prefer: deckTools(doc.current.slides) });
  const numbersOn = isRaiseNumbersEnabled();
  const read = doc.current.slides;
  // The deck's own language, picked when it was made (language.ts): its new numbers, words and fills follow it.
  const lang = deckLanguage(doc.language);
  const langCtx = isEnglishDeck(lang) ? {} : { language: lang, names: namesOfWords(doc.languageWords) };
  const work: Slide[] = [...read];
  const issues: string[] = [];
  const warnings: string[] = [];
  const tasks: Task[] = [];
  const removed = new Set<string>();
  /** Tools a person named (tool_wanted), logged once the version is saved. */
  const wanted: Array<{ evidence: string; tool: string }> = [];
  let refresh = false;
  let look: string | undefined;
  // The brand, read once: its language sets how a typed number is read, and the pack needs it.
  // undefined when it couldn't be read, null when there is none.
  let tenantRead: Promise<Tenant | null | undefined> | null = null;
  const tenantOnce = () => (tenantRead ??= (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => undefined));

  const idAt = (pos: number, i: number): string | null => {
    const s = read[pos - 1];
    if (!s) issues.push(`ops.${i}: ${OP_ISSUES.noSlide(pos, read.length)}`);
    else if (removed.has(s.id)) issues.push(`ops.${i}: ${OP_ISSUES.removed(pos)}`);
    else return s.id;
    return null;
  };
  const at = (id: string) => work.findIndex((s) => s.id === id);
  const update = (id: string, f: (s: Slide) => Slide) => {
    const i = at(id);
    work[i] = f(work[i]!);
  };

  for (const [i, op] of input.ops.entries()) {
    switch (op.change) {
      case "rewrite":
      case "notes": {
        const id = idAt(op.slide, i);
        if (id) tasks.push({ ref: `T${tasks.length + 1}`, kind: op.change, id, ask: op.ask });
        break;
      }
      case "add": {
        let index = 0;
        if (op.after > 0) {
          const id = idAt(op.after, i);
          if (!id) break;
          index = at(id) + 1;
        }
        if (work.length >= L.slides) {
          issues.push(`ops.${i}: ${OP_ISSUES.tooMany}`);
          break;
        }
        const id = newId("sl");
        const layout = op.layout ?? DEFAULT_LAYOUT[op.section];
        work.splice(index, 0, { id, section: op.section, layout, headline: SECTION_LABEL[op.section], points: [], blocks: [], notes: "", needs: [], sources: [] });
        tasks.push({ ref: `T${tasks.length + 1}`, kind: "new", id, ask: op.ask ?? "", section: op.section, layout });
        break;
      }
      case "remove": {
        const id = idAt(op.slide, i);
        if (!id) break;
        if (work.length <= L.minSlides) issues.push(`ops.${i}: ${OP_ISSUES.tooFew}`);
        else if (tasks.some((t) => t.id === id)) issues.push(`ops.${i}: ${OP_ISSUES.removed(op.slide)}`);
        else {
          work.splice(at(id), 1);
          removed.add(id);
        }
        break;
      }
      case "move": {
        const id = idAt(op.slide, i);
        if (!id) break;
        if (op.to > work.length) {
          issues.push(`ops.${i}: ${OP_ISSUES.noPlace(op.to, work.length)}`);
          break;
        }
        const [s] = work.splice(at(id), 1);
        work.splice(op.to - 1, 0, s!);
        break;
      }
      case "layout": {
        const id = idAt(op.slide, i);
        if (id) update(id, (s) => ({ ...s, layout: op.layout }));
        break;
      }
      case "number":
      case "typed_number": {
        const id = idAt(op.slide, i);
        if (!id) break;
        const s = work[at(id)]!;
        if (s.blocks.length >= L.blocks) {
          issues.push(`ops.${i}: ${OP_ISSUES.full(op.slide)}`);
          break;
        }
        if (op.change === "typed_number") {
          // RAISE_NUMBERS_ENABLED: what it is, its month and none; off, these are left out, as in S1.
          const about = numbersOn ? op.about : undefined;
          const none = numbersOn && op.none === true;
          if (about !== undefined && !isTypedAbout(about)) {
            issues.push(`ops.${i}.about: ${OP_ISSUES.aboutNotTyped}`);
            break;
          }
          const unitOf = about ? aboutUnit(about) : null;
          if (unitOf && unitOf !== op.unit) {
            issues.push(`ops.${i}.unit: ${OP_ISSUES.aboutUnit(unitOf)}`);
            break;
          }
          if (none && about !== "debtRepayments") {
            issues.push(`ops.${i}.none: ${OP_ISSUES.noneOnlyDebts}`);
            break;
          }
          // An amount takes the deck's currency; with none on the deck, Vizzy asks which. Only an
          // offered currency, or one the deck already holds (RAISE_MORE_CURRENCIES_ENABLED).
          const allowed = allowedCurrencies(deckCurrencies(read));
          const currency = op.unit === "money" && !none && numbersOn ? (op.currency ?? deckCurrency(work) ?? null) : op.currency;
          if (currency === null) return fail(422, "currency_needed", { issues: [`ops.${i}.currency: ${OP_ISSUES.currencyNeededOf(allowed)}`] });
          if (currency && !allowed.includes(currency)) return fail(422, "currency_not_offered", { issues: [`ops.${i}.currency: ${OP_ISSUES.currencyNotOffered(currency, allowed)}`] });
          const brand = await tenantOnce();
          // Unread, the number must be held whichever way its marks are read. "We have no loans" holds no figure.
          const locales = brand === undefined ? ["en", "de"] : [brand?.defaultLocale ?? "en"];
          // A run of months (RAISE_NUMBERS_ENABLED): every figure in their words, and the block shows the last.
          const series = numbersOn && !none ? op.series : undefined;
          if (series) {
            const off = series.find((p) => !locales.every((l) => quoteHas(p.value, op.quote, l)));
            if (off) return fail(422, "quote_mismatch", { issues: [`ops.${i}.series: ${OP_ISSUES.seriesNotInQuote(String(Math.abs(off.value)))}`] });
          }
          const value = series ? series[series.length - 1]!.value : op.value;
          if (!none && !series && !locales.every((l) => quoteHas(op.value, op.quote, l))) {
            // Words that name a figure in thousands or millions hold none: Vizzy quotes only the words with this one.
            const digits = String(Math.abs(op.value));
            const issue = locales.some((l) => readQuote(op.quote, l).scaled) ? OP_ISSUES.scaledQuote(digits) : OP_ISSUES.notInQuote(digits);
            return fail(422, "quote_mismatch", { issues: [`ops.${i}.quote: ${issue}`] });
          }
          const b = typedBlock(
            {
              name: op.name,
              value,
              ...(series ? { series, grain: "month" as const } : {}),
              unit: op.unit,
              currency: currency ?? undefined,
              per: op.per ?? null,
              from: op.from,
              ...(about ? { about } : {}),
              ...(numbersOn && op.period ? { period: op.period } : {}),
              ...(none ? { none } : {}),
            },
            { typedBy: ctx.userId ?? "vizzy", saidInChat: true, quote: op.quote },
            now,
            lang,
          );
          const blocks = [...s.blocks, b];
          update(id, (x) => ({ ...x, blocks, needs: settledNeeds(x.section, blocks, x.needs, doc.outline.id) }));
          if (LAYOUTS[s.layout].blocks === 0) warnings.push(CHANGE_WARNINGS.layoutHidesNumbers(op.slide));
          break;
        }
        // Off, only S1's three numbers can be filled, as S1 fills them (no months, days or product);
        // on, any the registry reads (never a typed only one).
        const entry = measureOf(op.meaning);
        if ((!numbersOn && !isServerMeaning(op.meaning)) || typedOnlyMeasure(entry) || (TYPED_WITHOUT_A_TOOL.has(op.meaning) && !canFill(reader.measures, op.meaning))) {
          issues.push(`ops.${i}.meaning: ${OP_ISSUES.notFilled}`);
          break;
        }
        // On, a lender pack never shows sign-ups or their growth: lenders look at sales.
        if (numbersOn && doc.audience === "lender" && LENDER_NOT_SHOWN.has(op.meaning)) {
          issues.push(`ops.${i}.meaning: ${OP_ISSUES.notForLenders}`);
          break;
        }
        if (monthOnly(entry) && (op.weeks ?? op.months ?? op.days) !== undefined) {
          issues.push(`ops.${i}.months: ${OP_ISSUES.oneMonthOnly}`);
          break;
        }
        const months = numbersOn ? op.months : undefined;
        const days = numbersOn ? op.days : undefined;
        const product = numbersOn ? op.product : undefined;
        let req: BlockRequest;
        if (op.meaning === "launchSignups") {
          if (!op.launch) {
            issues.push(`ops.${i}.launch: ${OP_ISSUES.needsLaunch}`);
            break;
          }
          const launches = await reader.launches();
          if (!launches) {
            issues.push(`ops.${i}: ${OP_ISSUES.noPeopleList}`);
            break;
          }
          const want = op.launch.toLowerCase();
          const launch = launches.find((l) => l.id === op.launch) ?? launches.find((l) => l.name.trim().toLowerCase() === want);
          if (!launch) {
            issues.push(`ops.${i}.launch: ${OP_ISSUES.noLaunch(op.launch)}`);
            break;
          }
          req = { meaning: "launchSignups", grain: "total", launchId: launch.id };
        } else if (isServerMeaning(op.meaning) && months === undefined && days === undefined) {
          // On a chart slide with no chart yet, sign-ups come week by week.
          const weekly = op.meaning === "waitlistSignups" && s.layout === "chart" && !s.blocks.some((b) => b.series?.length);
          req = { meaning: op.meaning, grain: weekly ? "week" : "total", weeks: op.weeks ?? 12 };
        } else {
          let productId: string | undefined;
          if (entry.scope === "product" && product) {
            const want = product.toLowerCase();
            const products = (await liveProducts(reader.measures)) ?? [];
            const p = products.find((x) => x.id === product) ?? products.find((x) => x.name.trim().toLowerCase() === want);
            if (!p) {
              issues.push(`ops.${i}.product: ${OP_ISSUES.noProduct(product)}`);
              break;
            }
            productId = p.id;
          }
          // On a chart slide with no chart yet, a number with a series comes as a chart (by month when
          // months are asked for, or from a tool's month rows); anywhere else it is one figure over
          // its window. A level that charts by month (CONNECTOR_MONTHS_ENABLED) has months only as
          // that chart, so one figure of it over months is refused with where it can go; a level
          // that never charts takes the old path, as its months were never read.
          const chart = s.layout === "chart" && !s.blocks.some((b) => b.series?.length) && days === undefined;
          const monthRows = isConnectorMonthsEnabled();
          const { grains } = readsOf(entry, monthRows);
          const byMonth = grains.includes("month") && (months !== undefined || !grains.includes("week"));
          const grain = !chart ? "total" : byMonth ? "month" : months === undefined && grains.includes("week") ? "week" : "total";
          if (entry.kind === "level" && months !== undefined && grain !== "month" && windowsAt(entry, monthRows, "month")?.months?.length) {
            issues.push(`ops.${i}.months: ${OP_ISSUES.levelMonths}`);
            break;
          }
          req = { meaning: op.meaning, grain, ...(op.weeks ? { weeks: op.weeks } : {}), ...(months ? { months } : {}), ...(days ? { days } : {}), ...(productId ? { productId } : {}) };
        }
        const f = await fillBlock(reader, op.name && !isEnglishDeck(lang) ? { ...named(req, langCtx), name: op.name } : named(req, langCtx), { held: deckCurrencies(read), language: langCtx.language });
        if (f.block.value === null) {
          warnings.push(CHANGE_WARNINGS.noData(op.slide, BLOCK_SHORT[op.meaning]), ...(f.warning ? [f.warning] : []));
          if (f.need) update(id, (x) => ({ ...x, needs: withNeed(x.needs, f.need!) }));
          break;
        }
        const blocks = [...s.blocks, f.block];
        update(id, (x) => ({ ...x, blocks, needs: settledNeeds(x.section, blocks, x.needs, doc.outline.id) }));
        if (LAYOUTS[s.layout].blocks === 0) warnings.push(CHANGE_WARNINGS.layoutHidesNumbers(op.slide));
        break;
      }
      case "refresh_numbers":
        refresh = true;
        break;
      case "look": {
        if (!isRaiseReasonsEnabled()) issues.push(`ops.${i}: ${OP_ISSUES.numbersOff}`);
        else if (!isLookKey(op.look)) issues.push(`ops.${i}.look: ${OP_ISSUES.unknownLook(lookChoices().map((c) => c.key).join(" or "))}`);
        // Drawn the same already (a deck with none is Clean): nothing to change.
        else look = lookKeyOf(doc.look) === op.look ? undefined : op.look;
        break;
      }
      case "tool_wanted": {
        if (!numbersOn) {
          issues.push(`ops.${i}: ${OP_ISSUES.numbersOff}`);
          break;
        }
        const id = idAt(op.slide, i);
        if (!id) break;
        if (looksLikeKey(op.tool)) {
          issues.push(`ops.${i}.tool: ${OP_ISSUES.looksLikeKey}`);
          break;
        }
        const need = work[at(id)]!.needs.find((n) => n.evidence === op.evidence);
        if (!need) {
          issues.push(`ops.${i}.evidence: ${OP_ISSUES.noNeedFor(op.slide, EVIDENCE_ITEMS[op.evidence].label.any?.toLowerCase() ?? op.evidence)}`);
          break;
        }
        update(id, (x) => ({ ...x, needs: x.needs.map((n) => (n.id === need.id ? { ...n, wanted: op.tool } : n)) }));
        // Logged only when it changes, as a save from the pick card is.
        if (need.wanted !== op.tool) wanted.push({ evidence: op.evidence, tool: op.tool });
        break;
      }
    }
  }
  if (issues.length) return fail(422, "invalid_ops", { issues });

  // Text changes: one model call for all of them.
  let sources: PackLine[] | undefined;
  /** Whether a slide took the model's words, so the version is something raise_write made. */
  let wrote = false;
  /** New slides that fell back to their outline: a cover's headline is the deck's own title, which counts as there before. */
  const outlined: string[] = [];
  if (tasks.length) {
    const tenant = (await tenantOnce()) ?? null;
    const fresh = await raiseContext(ctx, { audience: doc.audience, stage: doc.stage, typed: typedAbouts(work) }, { db: deps.db, loadTenant: async () => tenant, ...deps.pack, reader });
    const merged = mergeLines(doc.sources, fresh.lines);
    if (merged.sources.length > doc.sources.length) sources = merged.sources;
    const c: TextCtx = { outline: outlineFor(doc.audience, doc.stage), pack: { ...fresh, lines: merged.lines }, reader, now, stage: doc.stage, held: deckCurrencies(read), ...langCtx };

    const generate = deps.generate ?? generateJsonWithSchema;
    const raw = await generate(revisePrompt(doc, work, tasks, c.pack, now, lang), {
      schema: reviseSchema(lang),
      timeoutMs: REVISE_TIMEOUT_MS,
      temperature: 0.4,
      thinkingBudget: THINKING,
      usage: aiUsage(ctx, "raise_write", { db: deps.db, tenant }),
    }).catch(() => null);
    const answer = raw ? answerOf(parseFirstJson(raw)) : null;
    // A rewrite with no answer at all saves nothing; a new slide falls back to its outline.
    if (!answer && tasks.some((t) => t.kind !== "new")) return fail(502, "revise_failed");

    for (const t of tasks) {
      const m = answer?.get(t.ref);
      const n = at(t.id) + 1;
      const s = work[n - 1]!;
      if (t.kind === "new") {
        const made = m
          ? await buildSlide(m, { section: t.section!, n, layout: t.layout, prompt: REVISE_PROMPT_TAG }, c, warnings)
          : (warnings.push(CHANGE_WARNINGS.addOutline(n)), outlined.push(t.id), await outlineSlide(t.section!, c, doc.title, warnings, t.layout));
        work[n - 1] = { ...made, id: t.id };
        if (m) wrote = true;
      } else if (t.kind === "rewrite") {
        if (m) {
          work[n - 1] = await rewritten(s, m, n, c, warnings);
          wrote = true;
        } else warnings.push(CHANGE_WARNINGS.notRewritten(n));
      } else {
        const next = m ? withNotes(s, m, n, c, warnings) : null;
        if (next) {
          work[n - 1] = next;
          wrote = true;
        } else warnings.push(CHANGE_WARNINGS.emptyNotes(n));
      }
    }
  }

  let changed: NumberChange[] = [];
  let slides = work;
  if (refresh) {
    const r = await refreshBlocks(reader, work, lang);
    slides = r.slides;
    changed = r.changed;
    warnings.push(...r.warnings);
  }

  const lookNote = look && input.ops.every((o) => o.change === "look") ? NOTE_WORDS.lookChanged(lookOf(look).label) : undefined;
  const note =
    clip(input.note, L.note) || lookNote || (onlyRefresh(input.ops) && changed.length ? NOTE_WORDS.refreshed(changed.map((x) => `slide ${x.slideN} ${x.name} ${x.from} to ${x.to}`)) : undefined);

  // Every change Vizzy makes, read as it would be saved: a figure new to the deck that is one of the
  // brand's own cap table figures is refused, whichever op or model answer put it there (capTableMatch.ts).
  // The version note is a place too, as members read it: what the deck already showed is its before.
  // The deck's own title copied onto a new slide's outline was there before too.
  const before = [...deckPlaces(read), { where: "title", key: "title", text: doc.title }];
  const check = await capTableCheck(
    ctx,
    {
      places: [...deckPlaces(slides), ...(note ? [{ where: "note", text: note }] : [])],
      before: [...before, ...before.map((p) => ({ ...p, where: "note", key: "note" })), ...outlined.map((id) => ({ where: "title", key: `${id}.headline`, text: doc.title }))],
    },
    { db: deps.db, ...deps.capTable },
  );
  const cap = check.issues;
  if (cap.length) return fail(422, cap[0]!.code, { issues: capTableIssueLines(cap) });
  // What made the words (LOOPS_ENABLED, learning loops step 5): raise_write by Vizzy, read where
  // the version is saved. Only a version with the model's words counts made, once as it is saved:
  // a move, a layout, a number or a refresh is code, and a version saved over nothing counts none.
  const made = wrote ? (await learnedFor(ctx, "raise_write", { promptId: REVISE_PROMPT.id, by: "vizzy" }, { now })).stamp : null;
  const saved = await saveRaiseVersion(ctx, doc.id, { baseVersion: input.baseVersion, title: doc.title, slides, note, by: "vizzy", keepAi: false, ...(sources ? { sources } : {}), ...(look ? { look } : {}) }, deps);
  if (!saved.ok) return saved;
  if (made && saved.value.saved) await countMade(ctx, "raise_write", made, { type: "raise_doc", db: deps.db, now });
  if (saved.value.saved) for (const w of wanted) logToolWanted(w.evidence, w.tool, deps.log);
  // The cap table tool couldn't be read: a version saved says its numbers went unchecked (nothing saved has nothing to tell).
  const capNotice = saved.value.saved ? check.notice : null;
  if (capNotice) warnings.push(capNotice);
  return { ok: true, value: { doc: saved.value.doc, saved: saved.value.saved, warnings: [...new Set(warnings)], changed, ...(capNotice ? { capNotice } : {}) } };
}
