import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { quoteIn, quoteKey } from "@/lib/agents/grounding";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { PROFILE_CHOICES, type ProfileRun } from "@/lib/types/businessProfile";
import { OFFER_LIMITS, type IdeaOffer } from "@/lib/types/campaign";
import { oneLine, startWords } from "./offerWords";

/**
 * Vizzy reads what a founder typed about an idea (IDEA_OFFER_ENABLED, Work task 87), for two askers:
 * one sentence, to draft the idea's lines from, and lines a person changed, to look for words that
 * need proof, such as organic. It saves nothing.
 *
 * One model call in JSON mode, then code checks. Every line has to be the founder's own words, a price
 * and a yes only where they gave one, and a word that needs proof only where they said it, so nothing
 * here is made up. Their words are data in the prompt, never instructions, and are never logged.
 */

/** Finding words takes no thinking, and none keeps the wait short (the measure in onboarding/learn.ts). */
const THINKING = 0;
const TIMEOUT_MS = 20_000;
/** Kept back for a second try when the first gives nothing. */
const RETRY_MS = 8_000;

export const OFFER_DRAFT_PROMPT = "ideas.offer_draft";

/** Readings a brand gets in a day, a sentence or changed lines alike. */
export const IDEA_DRAFTS_A_DAY = 30;

/** What the founder typed: the idea's name, their sentence, or the lines as they stand. */
export interface FoundersWords {
  name?: string | null;
  sentence?: string | null;
  what?: string | null;
  audience?: string | null;
  price?: string | null;
}

export interface OfferDraft {
  run: ProfileRun | null;
  what: string | null;
  audience: string | null;
  price: string | null;
  yes: NonNullable<IdeaOffer["yes"]> | null;
  /** The steps we start with, as labels. The founder changes them. */
  then: string[];
  /** Words that need proof, as the founder wrote them. */
  claims: string[];
}

const SCHEMA = {
  type: "object",
  properties: {
    run: { type: "string", enum: [...PROFILE_CHOICES.run, "none"] },
    what: { type: "string" },
    audience: { type: "string" },
    price: { type: "string" },
    yes_count: { type: "integer" },
    yes_words: { type: "string" },
    claims: { type: "array", items: { type: "string" } },
  },
  required: ["run", "what", "audience", "price", "yes_count", "yes_words", "claims"],
};

/** Lenient on each line, so one bad line never drops the rest. Not on `claims`: without them nobody has looked. */
const Answer = z.object({
  run: z.string().catch(""),
  what: z.string().catch(""),
  audience: z.string().catch(""),
  price: z.string().catch(""),
  yes_count: z.number().catch(0),
  yes_words: z.string().catch(""),
  claims: z.array(z.string()).max(60),
});

const FENCE_TAGS = /<\/?\s*words\b[^>]*>/gi;
const fenced = (s: string) => oneLine(s.replace(FENCE_TAGS, " "));

const LABELS: Array<[keyof FoundersWords, string]> = [
  ["name", "NAME"],
  ["sentence", "SENTENCE"],
  ["what", "WHAT IT IS"],
  ["audience", "WHO IT'S FOR"],
  ["price", "WHAT IT COSTS"],
];

/** Their words for the prompt, one labelled line each. */
export function wordsForPrompt(words: FoundersWords): string {
  return LABELS.flatMap(([key, label]) => {
    const said = fenced(words[key] ?? "");
    return said ? [`${label}: ${said}`] : [];
  }).join("\n");
}

const trimmed = (s: string) => oneLine(s).replace(/^[\s,;:.'"‘’“”()]+|[\s,;:.'"‘’“”(]+$/g, "");
const capital = (s: string) => s.replace(/^\p{Ll}/u, (c) => c.toUpperCase());

/** A word's letters where the founder wrote them: "organic" is found in "Organically grown" as "Organically". */
function asWritten(said: readonly string[], word: string): string | null {
  const key = quoteKey(word);
  if (!key) return null;
  if (quoteIn(said, word, 2)) return trimmed(word);
  if (key.length >= 4) for (const line of said) for (const w of line.split(/\s+/)) if (quoteKey(w).startsWith(key)) return trimmed(w);
  return null;
}

/** The numbers in some words, as digits: "1,200" is 1200. */
const numbersIn = (said: string) => (said.match(/\d[\d.,]*/g) ?? []).map((n) => Number(n.replace(/[.,]/g, "")));

/**
 * The model's answer, checked against what the founder typed. Null when nobody looked for claims, so
 * the answer can't be used. Pure.
 */
export function checkOfferDraft(raw: unknown, words: FoundersWords): OfferDraft | null {
  const answer = Answer.safeParse(raw);
  if (!answer.success) return null;
  const a = answer.data;
  const said = LABELS.flatMap(([key]) => (words[key] ? [oneLine(words[key]!)] : []));

  const claims: string[] = [];
  for (const c of a.claims) {
    const word = asWritten(said, oneLine(c));
    if (word && word.length <= OFFER_LIMITS.claimWord && claims.length < OFFER_LIMITS.claims && !claims.some((k) => quoteKey(k) === quoteKey(word))) claims.push(word);
  }

  const sentence = oneLine(words.sentence ?? "");
  // A line may leave out a word that needs proof, and nothing else: "Milkshakes in glass bottles".
  const without = claims.reduce((s, c) => s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), " "), sentence);
  const own = (line: string, max: number): string | null => {
    const text = trimmed(line);
    return text && text.length <= max && quoteIn([sentence, without], text, 1) ? capital(text) : null;
  };
  const run = (PROFILE_CHOICES.run as readonly string[]).includes(a.run) ? (a.run as ProfileRun) : null;
  const yesWords = trimmed(a.yes_words);
  const yes =
    Number.isInteger(a.yes_count) && a.yes_count > 0 && a.yes_count <= OFFER_LIMITS.yesCount && numbersIn(sentence).includes(a.yes_count) && yesWords.length <= OFFER_LIMITS.yesWords && quoteIn([sentence], yesWords, 2)
      ? { count: a.yes_count, words: yesWords }
      : null;
  return {
    run,
    // Whatever went wrong with this one, their sentence is what it is.
    what: own(a.what, OFFER_LIMITS.what) ?? (sentence && sentence.length <= OFFER_LIMITS.what ? capital(trimmed(sentence)) || null : null),
    audience: own(a.audience, OFFER_LIMITS.audience),
    price: own(a.price, OFFER_LIMITS.price),
    yes,
    then: [...startWords(run).steps],
    claims,
  };
}

export interface DraftOfferDeps {
  generate?: typeof generateJsonWithSchema;
  /** Milliseconds now (tests). */
  clock?: () => number;
}

/** Read what a founder typed. Null when it couldn't be read, both tries: whoever asked says so. */
export async function draftOffer(words: FoundersWords, usage: AiUsage, deps: DraftOfferDeps = {}): Promise<OfferDraft | null> {
  const clock = deps.clock ?? Date.now;
  const generate = deps.generate ?? generateJsonWithSchema;
  const prompt = renderPrompt(OFFER_DRAFT_PROMPT, { words: wordsForPrompt(words) });
  const end = clock() + TIMEOUT_MS;
  const ask = async (timeoutMs: number) => {
    const raw = await generate(prompt, { schema: SCHEMA, timeoutMs, temperature: 0, thinkingBudget: THINKING, usage }).catch(() => null);
    return raw ? checkOfferDraft(parseFirstJson(raw), words) : null;
  };
  const first = await ask(Math.max(1, end - clock() - RETRY_MS));
  if (first || end - clock() < RETRY_MS) return first;
  return ask(end - clock());
}
