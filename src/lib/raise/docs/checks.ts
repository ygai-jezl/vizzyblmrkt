import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { capFigureReadingsIn } from "@/lib/raise/capFigures";
import { CLAIMS_SHOWN, claimsIn, onlyRises } from "./claims";
import { DASH_IS_GRAMMAR, deckLanguage, deckLanguageName, readsNotesNumbers, shareShown } from "./language";
import { MAX_WORDS } from "./layouts";
import { CORE_SECTIONS } from "./outlines";
import { countWords, renderText, slideTextParts, slideWordsOf, stripTokens } from "./text";
import type { DeckAudience, MetricBlock, SectionKey, Slide } from "./types";
import { CHECK_WORDS, SECTION_IN_SENTENCE, SECTION_LABEL } from "./words";

/**
 * A deck's checks: hints on a slide or the whole deck. None blocks a save, Present or Save as PDF.
 * Pure: the same deck always gives the same checks, so the studio, Vizzy and a version's view agree.
 *
 * A deck in another language (RAISE_DECK_LANGUAGES_ENABLED, language.ts) is checked in it: its
 * figures read by D1's figure reader (capFigures.ts) in any script, its words counted by Intl, and
 * the checks that read English words (claims beyond a number, terms on the ask) left out, as
 * `uncheckedNotes` says. An English deck is checked exactly as before.
 */

export const CHECK_CODES = [
  "number_no_source",
  "number_in_notes",
  "headline_label",
  "too_many_words",
  "missing_why_now",
  "missing_ask",
  "missing_repayment",
  "missing_section",
  "terms_on_ask",
  "cumulative_chart",
  "chart_no_source",
  "too_many_in_section",
  "house_style",
  "claim_beyond_number",
  "two_tools",
] as const;
export type CheckCode = (typeof CHECK_CODES)[number];

export interface Check {
  code: CheckCode;
  /** The slide it is about, or null for the whole deck. */
  slideId: string | null;
  message: string;
}

export interface CheckedDeck {
  audience: DeckAudience;
  slides: readonly Slide[];
  /** The deck's language; left out, English. */
  language?: string;
}

/** Numbers typed into text: digits, with commas, a decimal part, a currency sign or a percent. Not part of a word (Q3, B2B). */
const NUMBER_RE = /(?<![\p{L}\p{N}_])[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?%?(?![\p{L}\p{N}_])/gu;

const valueOf = (raw: string): number => Number(raw.replace(/[£$€,%]/g, ""));
const isYear = (raw: string) => /^\d{4}$/.test(raw) && Number(raw) >= 1900 && Number(raw) <= 2100;

/** The numbers in some text outside tokens, each once, without years. */
export function numbersIn(text: string): string[] {
  const found = [...stripTokens(text).matchAll(NUMBER_RE)].map((m) => m[0]).filter((n) => !isYear(n));
  return [...new Set(found)];
}

/** A figure as written in a deck in another language: its words and every value it may be. */
interface WrittenFigure {
  text: string;
  values: number[];
}

/**
 * The figures in some text in another language outside tokens, each once, without years: D1's
 * reader reads any script's digits and a language's own marks ("1,5 Mio. €", "1億円", "١٢٣"), and
 * gives both readings when the marks could be either ("4.310").
 */
export function figuresInLanguage(text: string, lang: string): WrittenFigure[] {
  const plain = stripTokens(text);
  const out: WrittenFigure[] = [];
  for (const f of capFigureReadingsIn(plain)) {
    const written = plain.slice(f.at, f.end).trim();
    const year = f.readings.length === 1 && isYearReading(f.readings[0]!, written, lang);
    if (!written || year || insideAWord(plain, f.at, f.end) || out.some((x) => x.text === written)) continue;
    out.push({ text: written, values: f.readings.map((r) => r.value) });
  }
  return out;
}

/** Letters of the scripts that write words with spaces between them, where a digit inside a word is part of a name. */
const SPACED_LETTER = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}_]/u;

/**
 * A figure that is part of a word or a ratio, not a figure: "B2B", "Q3", "COVID19", "24/7", as
 * English's NUMBER_RE leaves them. Only spaced scripts count as a word around it: Japanese and
 * Chinese write a figure straight after a word ("毎週6時間").
 */
function insideAWord(text: string, at: number, end: number): boolean {
  let s = at;
  let e = end;
  while (s < e && /\s/u.test(text[s]!)) s += 1;
  while (e > s && /\s/u.test(text[e - 1]!)) e -= 1;
  const before = text[s - 1] ?? "";
  const after = text[e] ?? "";
  if (SPACED_LETTER.test(before) || SPACED_LETTER.test(after)) return true;
  return (before === "/" && /\p{N}/u.test(text[s - 2] ?? "")) || (after === "/" && /\p{N}/u.test(text[e + 1] ?? ""));
}

/** A year, not a figure: four digits on their own, from 1900 to 2100, or a Thai year (2443 to 2643). */
function isYearReading(r: { value: number; currency: string | null; percent: boolean; decimals?: number }, written: string, lang: string): boolean {
  if (r.currency || r.percent || !Number.isInteger(r.value)) return false;
  const digits = written.replace(/\D/gu, "");
  if (digits.length !== 4 && !/^\d{4}$/u.test(String(r.value))) return false;
  return (r.value >= 1900 && r.value <= 2100) || (lang === "th" && r.value >= 2443 && r.value <= 2643);
}

/** Every figure the deck's blocks show, as numbers: their values and each point of their series. */
function blockFigures(slides: readonly Slide[], lang = "en"): Set<number> {
  const out = new Set<number>();
  for (const s of slides) {
    for (const b of s.blocks) {
      if (b.value !== null) {
        out.add(b.value);
        out.add(Math.round(b.value));
        out.add(Math.abs(b.value));
        // A share under 10% shows one decimal: saying it so is saying the number, in any language's words.
        if (b.unit === "share") out.add(shareShown(b.value));
      }
      for (const p of b.series ?? []) out.add(p.value);
      if (lang === "en") for (const n of numbersIn(b.display)) out.add(valueOf(n));
      else for (const f of figuresInLanguage(b.display, lang)) for (const v of f.values) out.add(v);
    }
  }
  return out;
}

/** A subscription business's numbers that are read together: each tool counts the same customers and revenue its own way. */
const SUBSCRIPTION_NUMBERS: ReadonlySet<string> = new Set(["mrr", "arr", "payingCustomers", "customerChurn", "netRevenueRetention"]);

/**
 * The tools that give the subscription numbers shown, when there are two or more: their figures can
 * be right and still not agree. Payments taken are another thing, so they never count. Pure.
 */
export function mixedTools(blocks: readonly Pick<MetricBlock, "meaning" | "value" | "source">[]): string[] {
  const tools = blocks.flatMap((b) => (b.value !== null && SUBSCRIPTION_NUMBERS.has(b.meaning) && b.source.kind === "connected" && b.source.connector ? [b.source.connector] : []));
  const each = [...new Set(tools)];
  return each.length > 1 ? each : [];
}

const normal = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();

/** The headline only names its section, or says too little to make a point. Another language: too few words, by Intl's count. */
export function onlyLabel(slide: Slide, lang = "en"): boolean {
  if (slide.section === "cover") return false;
  if (lang !== "en") return countWords(renderText(slide.headline, slide.blocks), lang) < 3;
  const h = normal(renderText(slide.headline, slide.blocks));
  if (h.split(" ").filter(Boolean).length < 3) return true;
  const names = [SECTION_LABEL[slide.section], SECTION_IN_SENTENCE[slide.section]].map(normal);
  return names.includes(h) || names.some((n) => h === `the ${n}` || h === `our ${n}`);
}

export const TERMS_RE = /\b(valuation|pre[\s-]?money|post[\s-]?money|discount|term sheet|safe terms)\b/i;

const isSeries = (b: MetricBlock) => (b.grain === "week" || b.grain === "month") && (b.series?.length ?? 0) > 0;

export function deckChecks(deck: CheckedDeck): Check[] {
  const out: Check[] = [];
  const lang = deckLanguage(deck.language);
  const english = lang === "en";
  const figures = blockFigures(deck.slides, lang);
  const sections = new Map<SectionKey, number>();
  for (const s of deck.slides) sections.set(s.section, (sections.get(s.section) ?? 0) + 1);

  for (const s of deck.slides) {
    const on = (code: CheckCode, message: string) => out.push({ code, slideId: s.id, message });

    // Numbers typed into the slide's words, rather than inserted as a block.
    const shown = [s.headline, ...s.points, ...(s.compare ? s.compare.rows.flatMap((r) => [r.left, r.right]) : [])].join("\n");
    if (english) {
      for (const n of numbersIn(shown).slice(0, 3)) on("number_no_source", CHECK_WORDS.number_no_source(n));
      for (const n of numbersIn(s.notes).slice(0, 3)) {
        if (!figures.has(valueOf(n))) on("number_in_notes", CHECK_WORDS.number_in_notes(n));
      }
    } else {
      // A figure typed into the slide is seen in any language; the notes are compared only where every
      // way of saying a figure is read (a lakh read as its digits alone would never match).
      for (const f of figuresInLanguage(shown, lang).slice(0, 3)) on("number_no_source", CHECK_WORDS.number_no_source(f.text));
      if (readsNotesNumbers(lang)) {
        const said = figuresInLanguage(s.notes, lang).filter((f) => !f.values.some((v) => figures.has(v)));
        for (const f of said.slice(0, 3)) on("number_in_notes", CHECK_WORDS.number_in_notes(f.text));
      }
    }

    if (onlyLabel(s, lang)) on("headline_label", CHECK_WORDS.headline_label);

    const words = slideWordsOf(s, lang);
    if (words > MAX_WORDS) on("too_many_words", CHECK_WORDS.too_many_words(words));

    // Terms on the ask read English words: English decks only (uncheckedNotes says so).
    if (english && deck.audience === "investor" && s.section === "ask") {
      const text = [...slideTextParts(s), ...s.blocks.map((b) => b.name)].join("\n");
      if (TERMS_RE.test(text)) on("terms_on_ask", CHECK_WORDS.terms_on_ask);
    }

    for (const b of s.blocks) {
      if (b.meaning === "typed" && onlyRises(b)) on("cumulative_chart", CHECK_WORDS.cumulative_chart);
      if (isSeries(b) && b.source.kind === "typed" && !b.source.from?.trim()) on("chart_no_source", CHECK_WORDS.chart_no_source);
    }

    const said = [...slideTextParts(s), renderText(s.notes, s.blocks)].join("\n");
    // A spaced dash is grammar in Russian and Ukrainian, so only the stock phrases are looked for there.
    const found = [...(DASH_IS_GRAMMAR.has(lang) ? [] : dashesIn(said)), ...aiTellsIn(said)][0];
    if (found) on("house_style", CHECK_WORDS.house_style(found));

    // Words that say more than the numbers behind them: the first two by rule order, so the tab stays
    // short. They read English words, so an English deck only (uncheckedNotes says so).
    if (english) for (const c of claimsIn(s).slice(0, CLAIMS_SHOWN)) on("claim_beyond_number", c.message);
  }

  const deckCheck = (code: CheckCode, message: string) => out.push({ code, slideId: null, message });
  const tools = mixedTools(deck.slides.flatMap((s) => s.blocks));
  if (tools.length) deckCheck("two_tools", CHECK_WORDS.two_tools(tools));
  if (deck.audience === "investor") {
    if (!sections.has("why_now")) deckCheck("missing_why_now", CHECK_WORDS.missing_why_now);
    if (!sections.has("ask")) deckCheck("missing_ask", CHECK_WORDS.missing_ask);
  } else if (!sections.has("repayment")) {
    deckCheck("missing_repayment", CHECK_WORDS.missing_repayment);
  }
  const ownCheck = new Set<SectionKey>(["why_now", "ask", "repayment"]);
  for (const section of CORE_SECTIONS[deck.audience]) {
    if (ownCheck.has(section) || sections.has(section)) continue;
    const words = deck.audience === "lender" ? CHECK_WORDS.missing_section_lender : CHECK_WORDS.missing_section;
    deckCheck("missing_section", words(SECTION_IN_SENTENCE[section]));
  }
  for (const [section, n] of sections) if (n > 3) deckCheck("too_many_in_section", CHECK_WORDS.too_many_in_section(n, SECTION_IN_SENTENCE[section]));
  return out;
}

/**
 * What the checks couldn't read on a deck in another language, in words a person can act on: the
 * checks that read English, and, where a language's number words aren't read, that the notes weren't
 * compared with the slides. None for an English deck.
 */
export function uncheckedNotes(deck: Pick<CheckedDeck, "audience" | "language">): string[] {
  const lang = deckLanguage(deck.language);
  if (lang === "en") return [];
  const out: string[] = [deck.audience === "investor" ? CHECK_WORDS.englishOnly : CHECK_WORDS.englishOnlyLender];
  if (!readsNotesNumbers(lang)) out.push(CHECK_WORDS.notesNumbersUnread(deckLanguageName(lang)));
  return out;
}

/** A slide's own checks. */
export function checksFor(checks: readonly Check[], slideId: string): Check[] {
  return checks.filter((c) => c.slideId === slideId);
}
