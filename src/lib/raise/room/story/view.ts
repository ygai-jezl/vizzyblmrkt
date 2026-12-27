import { deckDir, isEnglishDeck } from "@/lib/raise/docs/language";
import { storyNumberWords, storySourceWords } from "./fill";
import { STORY_NUMBERS_BEFORE, STORY_PARTS, type RoomStory, type StoryNumber } from "./types";
import { STORY_PAGE_HEADS, STORY_PAGE_WORDS as W } from "./words";

/**
 * Your story as an investor's page shows it (RAISE_ROOM_STORY_ENABLED): the opening line, then each
 * part under its heading, with the numbers before the ask (or before what the money is for). Its
 * words are the brand's own, whichever language they are in; the headings are the page's, which is
 * in English. Pure and client safe.
 */

export interface StoryNumberView {
  id: string;
  /** "£31,400". */
  display: string;
  /** "Monthly recurring revenue, Nov 2026". */
  words: string;
  /** "From Stripe, 2 Dec". */
  from: string;
}

export type StoryBlockView = { head: string; text: string } | { head: string; numbers: StoryNumberView[] };

export interface RoomStoryView {
  /** "About Acme". */
  title: string;
  /** The opening line, or null. */
  what: string | null;
  blocks: StoryBlockView[];
  /** Its words' language and direction, when that isn't the page's own English. */
  lang?: string;
  dir?: "ltr" | "rtl";
}

export function storyNumberView(n: StoryNumber, brand: string, now: Date, language?: string): StoryNumberView {
  return { id: n.id, display: n.display, words: storyNumberWords(n, language), from: storySourceWords(n, brand, now, language) };
}

export function storyPageView(s: RoomStory, brand: string, now: Date): RoomStoryView {
  const blocks: StoryBlockView[] = [];
  const numbers = s.numbers.map((n) => storyNumberView(n, brand, now, s.language));
  for (const key of STORY_PARTS[s.kit]) {
    if (key === STORY_NUMBERS_BEFORE[s.kit] && numbers.length) blocks.push({ head: W.numbers, numbers });
    const text = s.parts[key];
    if (key !== "what" && text) blocks.push({ head: STORY_PAGE_HEADS[key], text });
  }
  return { title: W.about(brand), what: s.parts.what ?? null, blocks, ...(isEnglishDeck(s.language) ? {} : { lang: s.language, dir: deckDir(s.language) }) };
}
