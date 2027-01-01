import { z } from "zod";
import { brandVoiceSection, composePrompt } from "@/lib/agents/prompts/compose";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { fence } from "@/lib/brandMap/lineChecks";
import { newId } from "@/lib/carousel/edit";
import { inBrandLanguage } from "@/lib/i18n/writingLanguage";
import { askForRelease, type AskDeps } from "./ask";
import { numbersNotGiven } from "./checks";
import { givesDay, isPlaceGiven } from "./given";
import { holdTo, onOneLine, suggestedQuote } from "./hold";
import { numbersGiven } from "./numbers";
import { dayWords } from "./text";
import { RELEASE_LIMITS as L, ReleaseWordsSchema, type Release, type ReleaseQuote, type ReleaseWords } from "./types";

/**
 * The AI that writes a press release (PRESS_RELEASES_ENABLED, Work task 116). It gives the release in
 * parts, and each part is held to what it was written from (hold.ts). On top of that:
 * - a quote somebody has agreed to comes back word for word;
 * - a place that isn't in what it read goes, and so does a day the news doesn't give;
 * - a number nobody gave stays, and is listed for somebody to look at.
 * It saves nothing: fill.ts gathers what it reads and keeps what comes back.
 */

export const RELEASE_PROMPT_ID = "content.press_release";

/** What a release is written from, or changed from (change.ts). The press contact is never in it. */
export interface ReleaseMaterial {
  company: string;
  language: string;
  /** What the release is about, in somebody's own words. */
  news: string;
  /** Vizzy put those words down from a chat. It may have got a number or a quote wrong, or thought of one, so both are still somebody's to look at. */
  passedOn?: boolean;
  /** What else the writer may use, fenced for its prompt: proof, the brand's ideas and its knowledge. */
  background: string;
  /** The same as plain facts, to hold what comes back to. */
  facts: string;
  /** The About the release keeps, or "" when it needs one. */
  about: string;
  /** The brand's voice and the skills it keeps for articles, as their prompts say them. */
  brandVoice: string | null;
  skills: string;
  /** The day it is for the brand, as 2027-02-03. */
  today: string;
  /** The release it takes the place of. */
  stored: Release | null;
}

export interface WrittenRelease {
  words: ReleaseWords;
  /** Numbers in it that nobody gave. */
  unsure: string[];
}

/** New quotes at most: journalists seldom use more than one. */
export const MOST_QUOTES = 2;

const agreedIn = (stored: Release | null): ReleaseQuote[] => (stored?.blocks ?? []).filter((b): b is ReleaseQuote => b.kind === "quote" && Boolean(b.agreed));
const asText = (q: Pick<ReleaseQuote, "words" | "person" | "role">) => `${q.person}${q.role ? `, ${q.role}` : ""}: ${q.words}`;
/** What already stands: the company's own facts, its About and what people have agreed to. */
const standing = (m: ReleaseMaterial) => [m.facts, m.company, m.about, ...agreedIn(m.stored).map(asText)].join("\n");

/** Its skills are written for articles, which have sections and endings a release doesn't. */
const SKILL_KEEPS_THE_PARTS =
  "A press release keeps the parts below, and their order, whatever the skill says about sections, headings, links or a closing question. Follow the skill for everything else.";
/** A part of a prompt that is there only when it has something to say. */
export const section = (text: string): string => (text ? `\n\n${text}` : "");
export const skillsSection = (skills: string): string => section(skills && `${skills}\n${SKILL_KEEPS_THE_PARTS}`);

/** Everything the writer is told. */
export function releasePrompt(m: ReleaseMaterial): string {
  const agreed = agreedIn(m.stored);
  return composePrompt({
    identity: brandVoiceSection(m.brandVoice),
    task: renderPrompt(RELEASE_PROMPT_ID, {
      company: m.company,
      today: dayWords(m.today, "en"),
      news: fence("news", m.news).trim(),
      background: section(m.background),
      about: section(m.about && `What ends every release of ${m.company}'s is already written. It is printed under this one, so never say any of it again in a paragraph, and leave about empty:\n<about>\n${fence("about", m.about)}\n</about>`),
      agreed_quotes: section(
        agreed.length
          ? `The people named have agreed to these quotes, word for word. Put each one in once, where it fits best, as {"kind":"kept","ref":"Q1"}, and write no other quote:\n<agreed_quotes>\n${agreed.map((q, i) => `Q${i + 1}. ${fence("agreed_quotes", asText(q))}`).join("\n")}\n</agreed_quotes>`
          : "",
      ),
      brand_skills: skillsSection(m.skills),
    }),
  });
}

/** The answer's shape. Counts stay out of it, as Google has turned down schemas with them. */
const text = { type: "string" } as const;
const releaseSchema = {
  type: "object",
  properties: {
    /** For the AI to think in. Nobody reads it. */
    plan: text,
    headline: text,
    place: text,
    date: text,
    opening: text,
    blocks: {
      type: "array",
      items: { type: "object", properties: { kind: { type: "string", enum: ["words", "quote", "kept"] }, text, person: text, role: text, ref: text }, required: ["kind"] },
    },
    about: text,
  },
  required: ["plan", "headline", "place", "date", "opening", "blocks", "about"],
};
/** Text in an AI's answer, or none. */
export const Said = z.string().catch("");
const Answer = z.object({ headline: Said, place: Said, date: Said, opening: Said, about: Said, blocks: z.array(z.unknown()).catch([]) });
const AnswerBlock = z.object({ kind: z.enum(["words", "quote", "kept"]), text: Said, person: Said, role: Said, ref: Said });

/** The numbers in `words` for somebody to look at: each one `given` doesn't have, and each still waiting from before that `known` doesn't settle. Undo can bring back one the words no longer say. */
export function numbersToCheck(words: ReleaseWords, { language, given, known, before }: { language: string; given: string; known: string; before: readonly string[] }): string[] {
  const settled = numbersGiven(known, language);
  return [...new Set([...numbersNotGiven({ ...words, language }, given), ...before.filter((n) => !settled.has(n))])].slice(0, L.unsure);
}

/** The release in the AI's answer, with everything held to what it was written from. Null when it has no headline or no first paragraph. */
export function releaseFromAnswer(raw: unknown, m: ReleaseMaterial): WrittenRelease | null {
  const read = Answer.safeParse(raw);
  if (!read.success) return null;
  const { stored } = m;
  const agreed = agreedIn(stored);
  const stands = standing(m);
  const given = [m.news, stands].join("\n");
  /** What a person gave, as numbers and quotes are only as good as who wrote them down. */
  const counted = [m.passedOn ? "" : m.news, stands].join("\n");
  const hold = holdTo(given, { said: counted });

  const headline = hold.headline(read.data.headline);
  const opening = hold.told(read.data.opening, L.opening);
  if (!headline || !opening) return null;

  const blocks: ReleaseWords["blocks"] = [];
  const waiting = new Map(agreed.map((q, i) => [`Q${i + 1}`, q]));
  let quotes = 0;
  for (const one of read.data.blocks.slice(0, L.blocks - agreed.length)) {
    const block = AnswerBlock.safeParse(one);
    if (!block.success) continue;
    const { kind, ref } = block.data;
    if (kind === "kept") {
      const quote = waiting.get(ref.trim());
      if (quote) blocks.push({ ...quote, agreed: true });
      waiting.delete(ref.trim());
    } else if (kind === "words") {
      const words = hold.told(block.data.text, L.words);
      if (words) blocks.push({ kind, id: newId(), text: words });
    } else if (!agreed.length && quotes < MOST_QUOTES) {
      const quote = suggestedQuote(hold, block.data);
      if (!quote) continue;
      quotes += 1;
      blocks.push(quote);
    }
  }
  // An agreed quote it forgot goes after the first paragraph, where a journalist looks for one.
  blocks.splice(blocks.findIndex((b) => b.kind === "words") + 1, 0, ...[...waiting.values()].map((quote) => ({ ...quote, agreed: true })));

  // A place or a day in the news goes in the first line. Without one, what was there stays.
  const place = onOneLine(read.data.place).slice(0, L.place).trim();
  const date = ReleaseWordsSchema.shape.date.safeParse(read.data.date.trim());
  const words = ReleaseWordsSchema.safeParse({
    headline,
    place: isPlaceGiven(place, m.news) ? place : stored?.place || (isPlaceGiven(place, given) ? place : ""),
    date: date.success && date.data && givesDay(date.data, m.news, m.language) ? date.data : (stored?.date ?? ""),
    opening,
    blocks,
    about: m.about || hold.told(read.data.about, L.about),
  });
  if (!words.success) return null;
  return {
    words: words.data,
    unsure: numbersToCheck(words.data, { language: m.language, given: counted, known: [m.passedOn ? "" : m.news, m.facts, m.company].join("\n"), before: stored?.unsure ?? [] }),
  };
}

/** Asks the AI for a release. Null when it didn't answer in time, or gave nothing that could be used. */
export async function writeRelease(m: ReleaseMaterial, deps: AskDeps): Promise<WrittenRelease | null> {
  const given = [m.news, standing(m)].join("\n");
  return askForRelease(await inBrandLanguage(releasePrompt(m), deps.usage), { schema: releaseSchema, given, read: (answer) => releaseFromAnswer(answer, m) }, deps);
}
