import { measureOf } from "@/lib/metrics/measures";
import { onlyLabel } from "@/lib/raise/docs/checks";
import { deckLanguage, isEnglishDeck, joinInLanguage, sentencesOf } from "@/lib/raise/docs/language";
import { blockName } from "@/lib/raise/docs/numberWords";
import { asOfWords, countWords, dayWords, renderText, segmentsOf } from "@/lib/raise/docs/text";
import type { DeckAudience, MetricBlock, SectionKey, Slide } from "@/lib/raise/docs/types";
import type { RoomKit } from "../types";
import { STORY_LIMITS as L, STORY_PARTS, cleanStoryPart, type StoryNumber, type StoryPartKey, type StoryParts } from "./types";
import { STORY_NUMBER_NAMES, STORY_PAGE_WORDS as W } from "./words";

/**
 * Your story from a deck (RAISE_ROOM_STORY_ENABLED): each part is the deck's own headline for that
 * section, or its first point when the headline only names the section. Nothing is written here and
 * no AI is asked, so the story says what the deck says until a person changes it. This is the
 * `room_story_fill` rule in src/lib/loops/registry.ts. Pure and client safe.
 *
 * A line that names a number, or a number's dates, the deck couldn't fill is never used, as it would
 * read with a hole in it. Numbers are the deck's own blocks, as they stood in that version, the traction slide's first
 * (a lender pack's sales slide), so nothing here reads a tool or works a figure out.
 */

/** The kind of deck a story starts from, by the room's list. */
export const STORY_AUDIENCE: Readonly<Record<RoomKit, DeckAudience>> = { investor: "investor", funding: "lender" };

/** The slide each part comes from. What you do comes from the cover, below. */
const SECTION_OF: Readonly<Record<Exclude<StoryPartKey, "what">, SectionKey>> = {
  problem: "problem",
  solution: "solution",
  ask: "ask",
  money_for: "use_of_funds",
  repays: "repayment",
};

/** The slide whose numbers are offered first. */
const NUMBERS_FROM: Readonly<Record<RoomKit, SectionKey>> = { investor: "traction", funding: "sales" };

/** Fewer words than this is a label ("Our ask"), not a line, as a deck's own check has it. */
const FEWEST_WORDS = 3;

export interface StoryDeck {
  title: string;
  slides: readonly Slide[];
  /** The deck's language; left out, English. */
  language?: string;
}

export interface StoryFill {
  parts: StoryParts;
  /** The parts this deck has nothing to use for. */
  missing: StoryPartKey[];
  /** The deck's numbers to choose from, best first. */
  offered: StoryNumber[];
}

/** A block with a figure to show: not one still to be filled, nor one with no data. */
const hasFigure = (b: MetricBlock) => b.value !== null && !!b.display.trim() && !!b.asOf;

const normal = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();

/** Words that fit a part: whole sentences up to its length, or null when not even the first one fits. */
function fits(text: string, lang: string): string | null {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= L.part) return line || null;
  let out = "";
  for (const s of sentencesOf(line, lang)) {
    if ((out + s).trim().length > L.part) break;
    out += s;
  }
  return out.trim() || null;
}

/** Some of a slide's text with its numbers filled in, or null when it names one, or its dates, that the deck couldn't fill. */
function lineOf(text: string, slide: Slide, lang: string): string | null {
  const have = new Map(slide.blocks.filter(hasFigure).map((b) => [b.id, b]));
  if (segmentsOf(text).some((s) => s.kind === "block" && (s.part === "period" ? !have.get(s.id)?.periodWords?.trim() : !have.has(s.id)))) return null;
  const line = fits(renderText(text, slide.blocks), lang);
  return line ? cleanStoryPart(line) || null : null;
}

const says = (line: string, lang: string) => countWords(line, lang) >= FEWEST_WORDS;

/** A section's line: the first of its slides that says something, headline before points. */
function sectionLine(slides: readonly Slide[], section: SectionKey, lang: string): string | null {
  for (const slide of slides) {
    if (slide.section !== section) continue;
    for (const text of [...(onlyLabel(slide, lang) ? [] : [slide.headline]), ...slide.points]) {
      const line = lineOf(text, slide, lang);
      if (line && says(line, lang)) return line;
    }
  }
  return null;
}

/**
 * What you do: the cover's fullest line that isn't just the name, as its headline or the line under it
 * can say it and the other is then the stage or a date. Else the brand map's own statement, which is in
 * English, so only an English deck takes it.
 */
function whatLine(deck: StoryDeck, lang: string, who: { brand: string; statement: string }): string | null {
  const names = [deck.title, who.brand].map(normal).filter(Boolean);
  for (const slide of deck.slides) {
    if (slide.section !== "cover") continue;
    let fullest: { line: string; words: number } | null = null;
    for (const text of [slide.headline, ...slide.points]) {
      const line = lineOf(text, slide, lang);
      if (!line || !says(line, lang) || names.includes(normal(line))) continue;
      const words = countWords(line, lang);
      if (!fullest || words > fullest.words) fullest = { line, words };
    }
    if (fullest) return fullest.line;
  }
  const statement = isEnglishDeck(lang) ? fits(who.statement, lang) : null;
  return statement ? cleanStoryPart(statement) || null : null;
}

/**
 * A number's name as one figure on the page. A chart that adds up over its weeks or months keeps its
 * total as its figure, so it takes the total's name ("Sign-ups to our launches", never "Sign-ups a
 * week" beside twelve weeks of them); in another language its name was written for the chart, so
 * there it isn't offered. YouGrow's own names speak to the team ("your website"), so the page's say
 * "our". A name a person typed stays as they typed it, without an email address or a link, as every
 * other word of the story is. Null: not offered.
 */
function numberName(b: MetricBlock, lang: string): string | null {
  const own = cleanStoryPart(b.name) || null;
  if (b.meaning === "typed") return own;
  const adds = (b.series?.length ?? 0) > 0 && measureOf(b.meaning).kind === "flow";
  if (!isEnglishDeck(lang)) return adds ? null : own;
  return STORY_NUMBER_NAMES[b.meaning] ?? (adds ? blockName(b.meaning, "total") : own);
}

function storyNumber(b: MetricBlock, lang: string): StoryNumber | null {
  if (!hasFigure(b)) return null;
  const name = numberName(b, lang);
  if (!name) return null;
  // "as of 26 Nov" says no more than the day beside where it came from.
  const period = b.periodWords?.trim();
  const sameDay = period === asOfWords(b.asOf, new Date(b.asOf), lang);
  return {
    id: b.id,
    display: b.display,
    name,
    ...(period && !sameDay ? { period } : {}),
    source: { kind: b.source.kind, ...(b.source.kind === "connected" && b.source.connector ? { connector: b.source.connector } : {}) },
    asOf: b.asOf,
  };
}

/** The deck's numbers a story can show, the traction (or sales) slide's first, then deck order, each once. */
export function storyNumbers(slides: readonly Slide[], kit: RoomKit, language?: string): StoryNumber[] {
  const lang = deckLanguage(language);
  const first = NUMBERS_FROM[kit];
  const out: StoryNumber[] = [];
  const seen = new Set<string>();
  for (const s of [...slides.filter((x) => x.section === first), ...slides.filter((x) => x.section !== first)]) {
    for (const b of s.blocks) {
      const n = storyNumber(b, lang);
      const key = n && `${normal(n.name)}|${n.display}`;
      if (!n || !key || seen.has(key) || out.some((x) => x.id === n.id)) continue;
      seen.add(key);
      out.push(n);
      if (out.length === L.offered) return out;
    }
  }
  return out;
}

/** The story a deck starts: its parts for this kit, the ones it has nothing for, and its numbers. */
export function storyFromDeck(deck: StoryDeck, kit: RoomKit, who: { brand: string; statement: string }): StoryFill {
  const lang = deckLanguage(deck.language);
  const parts: StoryParts = {};
  const missing: StoryPartKey[] = [];
  for (const key of STORY_PARTS[kit]) {
    const line = key === "what" ? whatLine(deck, lang, who) : sectionLine(deck.slides, SECTION_OF[key], lang);
    if (line) parts[key] = line;
    else missing.push(key);
  }
  return { parts, missing, offered: storyNumbers(deck.slides, kit, lang) };
}

/** "Monthly recurring revenue, Nov 2026": what a number is and when it is for. */
export function storyNumberWords(n: Pick<StoryNumber, "name" | "period">, language?: string): string {
  if (!isEnglishDeck(language)) return joinInLanguage([n.name, n.period ?? ""], language!);
  return [n.name, n.period].filter(Boolean).join(", ");
}

/**
 * Where a number came from, with its day: "From Stripe, 2 Dec", "Seen by YouGrow, 20 Dec", "Acme's own
 * figure, 2 Dec". Made as it is shown, so a day from another year says its year. In another language
 * there are no English words: the tool, YouGrow or the brand, then the day.
 */
export function storySourceWords(n: Pick<StoryNumber, "source" | "asOf">, brand: string, now: Date, language?: string): string {
  const tool = n.source.kind === "connected" ? n.source.connector : undefined;
  const day = dayWords(n.asOf, now, language);
  if (!isEnglishDeck(language)) return joinInLanguage([tool ?? (n.source.kind === "typed" ? brand : "YouGrow"), day], language!);
  return [tool ? W.from(tool) : n.source.kind === "typed" ? W.own(brand) : W.seen, day].filter(Boolean).join(", ");
}
