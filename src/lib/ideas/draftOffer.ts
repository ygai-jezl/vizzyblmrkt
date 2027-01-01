import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { quoteKey } from "@/lib/agents/grounding";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { PROFILE_CHOICES, type ProfileRun } from "@/lib/types/businessProfile";
import { OFFER_LIMITS, type IdeaOffer } from "@/lib/types/campaign";
import { claimsSaid, withoutClaims } from "./claimWords";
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
    more: { type: "string" },
    audience: { type: "string" },
    price: { type: "string" },
    yes_count: { type: "integer" },
    yes_words: { type: "string" },
    claims: { type: "array", items: { type: "string" } },
  },
  required: ["run", "what", "more", "audience", "price", "yes_count", "yes_words", "claims"],
};

/** Lenient on each line, so one bad line never drops the rest. Not on `claims`: without them nobody has looked. */
const Answer = z.object({
  run: z.string().catch(""),
  what: z.string().catch(""),
  more: z.string().catch(""),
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

/** Less the marks around it. A bracket at the end stays with the one that opens it: "£12 (a box)". */
const trimmed = (s: string) => {
  const text = oneLine(s).replace(/^[\s,;:.'"‘’“”()，。、；：]+|[\s,;:.'"‘’“”(，。、；：]+$/g, "");
  return text.includes("(") ? text : text.replace(/[\s,;:.'"‘’“”)，。、；：]+$/g, "");
};
/** A line starts with a capital, but a name written "iPhone" or "eBike" stays as it is. */
const capital = (s: string) => s.replace(/^\p{Ll}(?!\p{Lu})/u, (c) => c.toUpperCase());
/** As many of its whole words as a claim has room for: they are still the founder's, and still found. */
const roomFor = (claim: string) => (claim.length <= OFFER_LIMITS.claimWord ? claim : trimmed(claim.slice(0, OFFER_LIMITS.claimWord + 1).replace(/\s+\S*$/, "")).slice(0, OFFER_LIMITS.claimWord));

/** A word or a few in a row, and where in the founder's line they stand. */
interface Said {
  text: string;
  from: number;
  to: number;
}
/** Some of the founder's words in a row, cut from their line, with the word on either side. */
interface Slice extends Said {
  before?: Said;
  after?: Said;
}

/** The words of a line. A script with no spaces has each letter as one, and each full-width mark stands alone. */
const ONE_WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u30fc\u3001\u3002\uff01-\uff0f\uff1a-\uff20\uffe5]\p{M}*/u;
const WORDS = new RegExp(`${ONE_WORD.source}|(?:(?!${ONE_WORD.source})\\S)+`, "gu");

/**
 * Everywhere a line says `text`, in the founder's own letters. The model may write "£42" for their
 * "€42", or "1200" for "1,200", so what is kept is cut from their words, never copied from its answer.
 */
function ownSlices(line: string, text: string): Slice[] {
  const key = quoteKey(text);
  const words = [...line.matchAll(WORDS)].map((m): Said => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
  const found: Slice[] = [];
  if (!key) return found;
  for (const [last, { to }] of words.entries()) {
    // The latest start is the shortest slice, so no loose mark comes along.
    for (let first = last; first >= 0; first--) {
      const { from } = words[first]!;
      const own = line.slice(from, to);
      const here = quoteKey(own);
      if (here.length > key.length) break;
      if (here !== key) continue;
      found.push({ text: own, from, to, before: words[first - 1], after: words[last + 1] });
      break;
    }
  }
  return found;
}

const CURRENCY = /\p{Sc}/u;
const signAlone = (word?: Said) => (word && CURRENCY.test(word.text) && !quoteKey(word.text) ? word : undefined);

/** The founder's own price, with a sign that stands alone beside it: "12 €", "£ 12". */
function ownPrice(sentence: string, text: string): string | null {
  const own = ownSlices(sentence, text).map((s) => sentence.slice((signAlone(s.before) ?? s).from, (signAlone(s.after) ?? s).to));
  const priced = own.find((p) => CURRENCY.test(p));
  if (priced) return priced;
  // A bare number they gave no currency isn't their price because the answer put a sign on it.
  if (own[0] && (/\p{L}/u.test(own[0]) || !CURRENCY.test(text))) return own[0];
  // Written without spaces, or run into another word: only the very same letters are theirs.
  return !own.length && text && sentence.includes(text) ? text : null;
}

/** A plain number as they wrote it, or null. */
function numberOf(word: string): number | null {
  const number = word.replace(/^[("'‘“]+/, "");
  return /^(?:\d+|\d{1,3}(?:[.,]\d{3})+)$/.test(number) ? Number(number.replace(/[.,]/g, "")) : null;
}

/**
 * A yes only as they said it: a plain number, "1,200" but never "£1,200" or "2.5", and its words
 * straight after. `words` is what the sentence says of it, given even when its number can't be kept
 * ("50+", "thirty"), as it stays out of What it is all the same.
 */
function ownYes(sentence: string, count: number, answer: string): { yes: NonNullable<IdeaOffer["yes"]> | null; words: string | null } {
  // The number may come with its words: "30 people order a box".
  const [, number = "", rest = ""] = /^([\d.,]+)\s*(\D.*)$/su.exec(answer) ?? [];
  const slicesOf = (text: string) => (count >= 1 ? ownSlices(sentence, text) : []);
  const after = (s: Slice) => numberOf(s.before?.text ?? "") === count;
  const whole = slicesOf(answer);
  const slices = whole.some(after) || numberOf(number) !== count ? whole : slicesOf(rest);
  const said = slices.find(after);
  const words = trimmed(said?.text ?? "");
  if (words && words.length <= OFFER_LIMITS.yesWords && count <= OFFER_LIMITS.yesCount) return { yes: { count, words }, words };
  // One word on its own, after no number, may be any word of theirs.
  const near = slices.find((s) => /\p{N}/u.test(s.before?.text ?? "") || quoteKey(s.text).includes(" "));
  return { yes: null, words: near ? trimmed(near.text) : null };
}

/** The marks and spaces a line ends with, which stand between its last word and the next. */
const BETWEEN = /[^\p{L}\p{M}\p{N}\p{Pe}\p{Pf}"'%]*$/u;

/** What stands between two marks, its own mark included. A comma inside a number is no mark. */
const PART = /.+?(?:[.,;:!?]+\s+|[，。、；：！？]\s*|$)/gsu;

/**
 * What it is, less the parts of the sentence that say a yes, which stays inside the team, and a part
 * that is nothing but the price, which has a line of its own. A price in the middle of a part stays,
 * as the rest of that part says what it is: "Dog biscuits at £12 a box, made with peas".
 */
function lessTheRest(line: string, yes: string | null, price: string | null): string {
  const parts = [...line.matchAll(PART)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
  const small = line.toLowerCase();
  const says = (what: string | null, { from, to }: Said) => {
    const words = what?.toLowerCase();
    for (let at = words ? small.indexOf(words) : -1; words && at >= 0; at = small.indexOf(words, at + 1)) if (from < at + words.length && to > at) return true;
    return false;
  };
  const priced = ` ${quoteKey(price ?? "")} `;
  const left = parts.filter((p) => !says(yes, p));
  const unpriced = left.filter((p) => !says(price, p) || !priced.includes(` ${quoteKey(p.text)} `));
  return (unpriced.length ? unpriced : left).map((p) => p.text).join("");
}

/**
 * The model's answer, checked against what the founder typed. Null when nobody looked for claims, so
 * the answer can't be used. Pure.
 */
export function checkOfferDraft(raw: unknown, words: FoundersWords): OfferDraft | null {
  const answer = Answer.safeParse(raw);
  if (!answer.success) return null;
  const a = answer.data;
  const said = LABELS.flatMap(([key]) => (words[key] ? [oneLine(words[key]!)] : []));

  // One more than an idea has room for tells whoever asked that some would go unasked (changeOf).
  const claims: string[] = [];
  for (const c of a.claims) {
    // The word itself, "organic" for their "Organically grown": what finds it finds its longer forms.
    const word = roomFor(trimmed(c));
    if (quoteKey(word) && said.some((line) => claimsSaid(line, [word]).length) && claims.length <= OFFER_LIMITS.claims && !claims.some((k) => quoteKey(k) === quoteKey(word))) claims.push(word);
  }

  const sentence = oneLine(words.sentence ?? "");
  // A line may leave out a word that needs proof, and nothing else: "Milkshakes in glass bottles".
  const without = oneLine(withoutClaims(sentence, claims));
  const fits = (line: string | null | undefined, max: number): string | null => {
    const text = trimmed(line ?? "");
    return text && text.length <= max ? capital(text) : null;
  };
  const own = (line: string, max: number) => fits((ownSlices(sentence, line)[0] ?? ownSlices(without, line)[0])?.text, max);
  const run = (PROFILE_CHOICES.run as readonly string[]).includes(a.run) ? (a.run as ProfileRun) : null;
  const price = fits(ownPrice(sentence, trimmed(a.price)), OFFER_LIMITS.price);
  const { yes, words: yesWords } = ownYes(sentence, a.yes_count, trimmed(a.yes_words));
  const asWhat = (text: string) => fits(lessTheRest(text, yesWords, price), OFFER_LIMITS.what);
  // "Biscuits for dogs that can't eat meat, baked with peas" says what it is either side of who it's
  // for, which has a line of its own: "Biscuits, baked with peas".
  const inTwo = (line: string): string | null => {
    const what = ownSlices(line, a.what)[0];
    const first = what && asWhat(what.text);
    if (!first) return null;
    const audience = ownSlices(line, a.audience);
    for (const more of ownSlices(line, a.more)) {
      if (!more.before || more.from < what.to) continue;
      const between = BETWEEN.exec(line.slice(0, more.from))![0];
      // It starts where a part of their sentence does, so a "not" that stood before it is never lost.
      if (!/\p{P}/u.test(between) && ![what, ...audience].some((s) => s.to === more.before!.to)) continue;
      const both = asWhat(`${first}${between}${more.text}`);
      if (both?.startsWith(first)) return both;
    }
    return null;
  };
  return {
    run,
    // Whatever went wrong with this one, their sentence is what it is.
    what: inTwo(sentence) ?? inTwo(without) ?? asWhat(own(a.what, OFFER_LIMITS.what) ?? sentence),
    audience: own(a.audience, OFFER_LIMITS.audience),
    price,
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
