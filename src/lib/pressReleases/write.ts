import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { brandVoiceSection, composePrompt } from "@/lib/agents/prompts/compose";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { fence } from "@/lib/brandMap/lineChecks";
import { newId } from "@/lib/carousel/edit";
import { inBrandLanguage } from "@/lib/i18n/writingLanguage";
import { cleanText } from "@/lib/sites/blocks/schema";
import { eachAddress, knownNumbers, quotesSomeone, undash } from "@/lib/sites/vizzy/floor";
import { numbersNotGiven } from "./checks";
import { addressesIn, givesDay, isNamed, isPlaceGiven } from "./given";
import { LINK, plainAddress } from "./links";
import { dayWords, unmarked } from "./text";
import { RELEASE_LIMITS as L, ReleaseWordsSchema, type Release, type ReleaseQuote, type ReleaseWords } from "./types";
import { RELEASE_GAPS } from "./words";

/**
 * The AI that writes a press release (PRESS_RELEASES_ENABLED, Work task 116). It gives the release in
 * parts, and each part is held to what it was written from, so nothing rests on the AI keeping to
 * its prompt:
 * - a quote is always a suggestion, and one somebody has agreed to comes back word for word;
 * - somebody it quotes who isn't named in what it read is taken off the quote, which then asks who said it;
 * - a place that isn't in there goes, and so does a day the news doesn't give;
 * - an address nobody gave becomes a gap to fill in;
 * - a number nobody gave stays, and is listed for somebody to look at.
 * It saves nothing: fill.ts gathers what it reads and keeps what comes back.
 */

export const RELEASE_PROMPT_ID = "content.press_release";

/** What a release is written from. The press contact is never in it. */
export interface ReleaseMaterial {
  company: string;
  language: string;
  /** What the release is about, in somebody's own words. */
  news: string;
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

export interface WriteDeps {
  usage: AiUsage;
  timeoutMs: number;
  /** The model (tests give a stand-in). */
  generate?: typeof generateJsonWithSchema;
}

const THINKING_BUDGET = 2048;
/** New quotes at most: journalists seldom use more than one. */
const QUOTES = 2;

const agreedIn = (stored: Release | null): ReleaseQuote[] => (stored?.blocks ?? []).filter((b): b is ReleaseQuote => b.kind === "quote" && Boolean(b.agreed));
const asText = (q: Pick<ReleaseQuote, "words" | "person" | "role">) => `${q.person}${q.role ? `, ${q.role}` : ""}: ${q.words}`;

/** Its skills are written for articles, which have sections and endings a release doesn't. */
const SKILL_KEEPS_THE_PARTS =
  "A press release keeps the parts below, and their order, whatever the skill says about sections, headings, links or a closing question. Follow the skill for everything else.";

/** Everything the writer is told. */
export function releasePrompt(m: ReleaseMaterial): string {
  const agreed = agreedIn(m.stored);
  const block = (text: string) => (text ? `\n\n${text}` : "");
  return composePrompt({
    identity: brandVoiceSection(m.brandVoice),
    task: renderPrompt(RELEASE_PROMPT_ID, {
      company: m.company,
      today: dayWords(m.today, "en"),
      news: fence("news", m.news).trim(),
      background: block(m.background),
      about: block(m.about && `What ends every release of ${m.company}'s is already written. Take facts from it, don't say it again, and leave about empty:\n<about>\n${fence("about", m.about)}\n</about>`),
      agreed_quotes: block(
        agreed.length
          ? `The people named have agreed to these quotes, word for word. Put each one in once, where it fits best, as {"kind":"kept","ref":"Q1"}, and write no other quote:\n<agreed_quotes>\n${agreed.map((q, i) => `Q${i + 1}. ${fence("agreed_quotes", asText(q))}`).join("\n")}\n</agreed_quotes>`
          : "",
      ),
      brand_skills: block(m.skills && `${m.skills}\n${SKILL_KEEPS_THE_PARTS}`),
    }),
  });
}

/** The answer's shape. Counts stay out of it, as Google has turned down schemas with them. */
const text = { type: "string" } as const;
const releaseSchema = {
  type: "object",
  properties: {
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
  required: ["headline", "place", "date", "opening", "blocks", "about"],
};
const Said = z.string().catch("");
const Answer = z.object({ headline: Said, place: Said, date: Said, opening: Said, about: Said, blocks: z.array(z.unknown()).catch([]) });
const AnswerBlock = z.object({ kind: z.enum(["words", "quote", "kept"]), text: Said, person: Said, role: Said, ref: Said });

/** Square brackets in a wide script are square brackets, and Markdown nobody asked for comes off. */
const withoutMarkup = (said: string) =>
  cleanText(said)
    .replace(/［/g, "[")
    .replace(/］/g, "]")
    .replace(/^(?:#{1,6}|>|[-*+]) +/gm, "")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2");
const onOneLine = (said: string) => said.replace(/\s*\n\s*/g, " ").trim();

/** The release in the AI's answer, with everything held to what it was written from. Null when it has no headline or no first paragraph. */
export function releaseFromAnswer(raw: unknown, m: ReleaseMaterial): WrittenRelease | null {
  const read = Answer.safeParse(raw);
  if (!read.success) return null;
  const { stored } = m;
  const agreed = agreedIn(stored);
  const facts = [m.news, m.facts, m.company].join("\n");
  const given = [facts, m.about, ...agreed.map(asText)].join("\n");
  const addresses = addressesIn(given);
  const isGiven = (address: string) => addresses.has(plainAddress(address));

  const plain = (said: string, max: number): string =>
    undash(eachAddress(withoutMarkup(said).replace(LINK, (link, on: string, to: string) => (isGiven(to) ? link : on)), (address) => (isGiven(address) ? address : address.includes("@") ? RELEASE_GAPS.email : RELEASE_GAPS.web)))
      .slice(0, max)
      .trim();
  /** What the company says in its own voice. Somebody's words belong in a quote, where they are asked to agree to them. */
  const told = (said: string, max: number): string => {
    const words = plain(said, max - RELEASE_GAPS.said.length - 1);
    return quotesSomeone(words, given) ? `${words} ${RELEASE_GAPS.said}` : words;
  };

  const headline = onOneLine(told(read.data.headline, L.headlineMost)).replace(/(?<![.…])[.。]$/, "");
  const opening = told(read.data.opening, L.opening);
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
      const words = told(block.data.text, L.words);
      if (words) blocks.push({ kind, id: newId(), text: words });
    } else if (!agreed.length && quotes < QUOTES) {
      const words = unmarked(onOneLine(plain(block.data.text, L.quote)));
      if (!words) continue;
      quotes += 1;
      const person = onOneLine(block.data.person).slice(0, L.person).trim();
      const named = isNamed(person, given);
      blocks.push({ kind, id: newId(), words, person: named ? person : "", role: named ? onOneLine(plain(block.data.role, L.role)) : "", agreed: false });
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
    about: m.about || told(read.data.about, L.about),
  });
  if (!words.success) return null;

  // One nobody has looked at yet stays on the list: a part that stays may say it, and Undo can bring the others back.
  const known = knownNumbers(facts);
  const before = (stored?.unsure ?? []).filter((n) => !known.has(n));
  return { words: words.data, unsure: [...new Set([...numbersNotGiven({ ...words.data, language: m.language }, given), ...before])].slice(0, L.unsure) };
}

/** Asks the AI for a release. Null when it didn't answer in time, or gave nothing that could be used. */
export async function writeRelease(m: ReleaseMaterial, deps: WriteDeps): Promise<WrittenRelease | null> {
  const raw = await (deps.generate ?? generateJsonWithSchema)(await inBrandLanguage(releasePrompt(m), deps.usage), {
    schema: releaseSchema,
    timeoutMs: deps.timeoutMs,
    temperature: 0.4,
    thinkingBudget: THINKING_BUDGET,
    usage: deps.usage,
  }).catch(() => null);
  return raw ? releaseFromAnswer(parseFirstJson(raw), m) : null;
}
