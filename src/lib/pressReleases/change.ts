import { z } from "zod";
import { brandVoiceSection, composePrompt } from "@/lib/agents/prompts/compose";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { fence } from "@/lib/brandMap/lineChecks";
import { newId } from "@/lib/carousel/edit";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import { askForRelease, type AskDeps } from "./ask";
import { givesDay, isNamed, isPlaceGiven } from "./given";
import { agreedIn, holdTo, onOneLine, seenTo, suggestedQuote } from "./hold";
import { dayWords, releaseDraft } from "./text";
import { RELEASE_LIMITS as L, ReleaseWordsSchema, releaseWordsOf, type Release, type ReleaseWords } from "./types";
import { MOST_QUOTES, numbersToCheck, Said, section, skillsSection, type ReleaseMaterial, type WrittenRelease } from "./write";

/**
 * The AI that changes a press release the way somebody asks Vizzy to in the chat (PRESS_RELEASES_ENABLED,
 * Work task 116). It gives a list of what changes. Whatever isn't on the list stays word for word, by
 * construction and not by trust, and each new word is held to what was given (hold.ts). Two things
 * never change here, whatever the list says: a quote somebody has agreed to, and the lines about the
 * company. Somebody changes those on the release's own page. It saves nothing: fill.ts does.
 */

export const RELEASE_CHANGE_PROMPT_ID = "content.press_release_change";

/** What a change is made from. */
export interface ChangeMaterial extends Omit<ReleaseMaterial, "language" | "about" | "stored"> {
  stored: Release;
  /** What somebody asked for, as Vizzy passed it on. */
  change: string;
}

export interface ChangedRelease extends WrittenRelease {
  /** It was about a quote somebody has agreed to, or the lines about the company, and those stay. */
  stays: boolean;
}

type Block = ReleaseWords["blocks"][number];
type Quote = Extract<Block, { kind: "quote" }>;
const nameOf = (i: number) => `B${i + 1}`;

/** The release as the AI reads it: a line for each part, by the name it has in the list. */
const asParts = ({ headline, place, date, opening, blocks, about }: Release): string =>
  [
    ...Object.entries({ headline, place, date, opening }).map(([part, text]) => ({ part, text })),
    ...blocks.map((b, i) => (b.kind === "words" ? { part: nameOf(i), kind: b.kind, text: b.text } : { part: nameOf(i), kind: b.kind, text: b.words, person: b.person, role: b.role, agreed: Boolean(b.agreed) })),
    { part: "about", text: about },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n");

/** Everything the AI is told. */
export function changePrompt(m: ChangeMaterial): string {
  return composePrompt({
    identity: brandVoiceSection(m.brandVoice),
    task: renderPrompt(RELEASE_CHANGE_PROMPT_ID, {
      company: m.company,
      today: dayWords(m.today, "en"),
      release: fence("release", asParts(m.stored)),
      change: fence("change", m.change).trim(),
      news: fence("news", m.news).trim(),
      background: section(m.background),
      brand_skills: skillsSection(m.skills),
    }),
  });
}

const text = { type: "string" } as const;
const editsSchema = {
  type: "object",
  properties: {
    /** For the AI to think in. Nobody reads it. */
    plan: text,
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: { do: { type: "string", enum: ["change", "add", "move", "remove"] }, part: text, after: text, kind: { type: "string", enum: ["words", "quote"] }, text, person: text, role: text },
        required: ["do"],
      },
    },
  },
  required: ["plan", "edits"],
};
const Answer = z.object({ edits: z.array(z.unknown()) });
const Edit = z.object({ do: z.enum(["change", "add", "move", "remove"]), part: Said, after: Said, kind: z.enum(["words", "quote"]).catch("words"), text: Said, person: Said, role: Said });
/** More than a release has parts. */
const MOST_EDITS = 2 * L.blocks;

/** The release with the AI's list put in. Null when it gave no list. */
export function releaseFromEdits(raw: unknown, m: ChangeMaterial): ChangedRelease | null {
  const read = Answer.safeParse(raw);
  if (!read.success) return null;
  const { stored } = m;
  /** What was asked and told, and what stands already: the company's own facts, and the release's words. */
  const facts = [m.facts, m.company].join("\n");
  const asked = [m.change, m.news].join("\n");
  const standing = releaseDraft(stored);
  const quoted = stored.blocks.flatMap((b) => (b.kind === "quote" ? [`${b.person}, ${b.role}`] : []));
  /** Vizzy wrote the change down, so nobody is known to have said what it quotes, or to have given its numbers. */
  const told = [m.own, facts].join("\n");
  const hold = holdTo({
    language: stored.language,
    company: m.company,
    given: [asked, facts, standing].join("\n"),
    people: [asked, facts, stored.about, ...quoted].join("\n"),
    said: [told, seenTo(stored)].join("\n"),
    agreed: agreedIn(stored),
  });

  const words = releaseWordsOf(stored);
  const named = new Map(stored.blocks.map((b, i) => [nameOf(i), b.id]));
  const where = (part: string) => words.blocks.findIndex((b) => b.id === named.get(part.trim().toUpperCase()));
  /** Blocks this list has put in their places: a second one after the same paragraph goes after the first. */
  const placed = new Set<string>();
  /** Taken out once the whole list is in, so that what takes one's place can go where it stood. */
  const gone = new Set<string>();
  const put = (block: Block, after: string): void => {
    const first = after.trim().toLowerCase() === "opening";
    const beside = where(after);
    let at = first ? 0 : beside < 0 ? words.blocks.length : beside + 1;
    while (at < words.blocks.length && placed.has(words.blocks[at]!.id)) at += 1;
    words.blocks.splice(at, 0, block);
    placed.add(block.id);
  };
  /** Who says a quote from now on. What they do stays while they are the same person, however much of their name the AI gives. */
  const saidBy = (quote: Quote, { person, role }: Pick<Quote, "person" | "role">): Partial<Quote> => {
    if (!person && !(role && quote.person)) return {};
    const same = !person || !quote.person || isNamed(person, quote.person) || isNamed(quote.person, person);
    const by = hold.speaker({ person: person || quote.person, role });
    return { ...by, role: by.role || (by.person && same ? quote.role : "") };
  };
  let stays = false;
  let quotes = 0;

  for (const one of read.data.edits.slice(0, MOST_EDITS)) {
    const edit = Edit.safeParse(one);
    if (!edit.success) continue;
    const { do: what, part, after, kind } = edit.data;
    if (what === "add") {
      if (words.blocks.length - gone.size >= L.blocks) continue;
      const text = kind === "words" ? hold.told(edit.data.text, L.words) : "";
      const block = kind === "quote" && quotes < MOST_QUOTES ? suggestedQuote(hold, edit.data) : text ? { kind: "words" as const, id: newId(), text } : null;
      if (!block) continue;
      if (block.kind === "quote") quotes += 1;
      put(block, after);
      continue;
    }
    const at = where(part);
    const block = words.blocks[at];
    if (!block) {
      if (what === "change") changeHead(part.trim().toLowerCase(), edit.data.text);
      continue;
    }
    if (what === "move") {
      words.blocks.splice(at, 1);
      put(block, after);
    } else if (block.kind === "quote" && block.agreed) stays = true;
    else if (what === "remove") gone.add(block.id);
    else if (block.kind === "words") words.blocks[at] = { ...block, text: hold.told(edit.data.text, L.words) || block.text };
    else words.blocks[at] = { ...block, words: hold.spoken(edit.data.text) || block.words, ...saidBy(block, edit.data) };
  }

  /** A part that isn't a paragraph or a quote. One given no words, or words nobody gave, stays as it is. */
  function changeHead(part: string, text: string): void {
    if (part === "headline") words.headline = hold.headline(text) || words.headline;
    else if (part === "opening") words.opening = hold.told(text, L.opening) || words.opening;
    else if (part === "place") {
      const place = onOneLine(text).slice(0, L.place).trim();
      if (isPlaceGiven(place, [asked, facts].join("\n"))) words.place = place;
    } else if (part === "date") {
      const date = ReleaseWordsSchema.shape.date.safeParse(text.trim());
      if (date.success && date.data && givesDay(date.data, asked, stored.language)) words.date = date.data;
    } else if (part === "about") {
      if (stored.about) stays = true;
      else words.about = hold.told(text, L.about);
    }
  }

  const after = ReleaseWordsSchema.safeParse({ ...words, blocks: words.blocks.filter((b) => !gone.has(b.id)) });
  if (!after.success) return null;
  return {
    words: after.data,
    unsure: numbersToCheck(after.data, { language: stored.language, given: told, stands: standing, before: stored.unsure }),
    stays,
  };
}

/** Asks the AI for a change, in the language the release is written in. Null when it didn't answer in time, or gave nothing that could be used. */
export async function changeRelease(m: ChangeMaterial, deps: AskDeps): Promise<ChangedRelease | null> {
  const given = [m.change, m.news, m.facts, m.company, releaseDraft(m.stored)].join("\n");
  return askForRelease(withWritingLanguage(changePrompt(m), m.stored.language), { schema: editsSchema, given, read: (answer) => releaseFromEdits(answer, m) }, deps);
}
