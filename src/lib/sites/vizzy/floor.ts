import { aiTellsIn } from "@/lib/content/writingRules";
import type { PageLookKey } from "@/lib/looks/keys";
import { fit } from "../blocks/firstDraft";
import { BLOCK_KINDS, BLOCK_LIMITS, blockOf, cleanText, COUNT_TOKEN, PageDraftSchema, type PageDraft } from "../blocks/schema";
import type { QuoteCandidate } from "./plan";
import type { PageSources } from "./sources";

/**
 * What Vizzy may put on an idea page (learning line page_draft_floor): one fixed floor, the same
 * for every brand, run in code on every word the model wrote, so it never rests on the model
 * keeping to its prompt.
 *
 * - Quotes: the model only picks quotes by their id; the words, the name and where it came from
 *   are put in here from the brand's knowledge, and a quote not found word for word in the
 *   passages read for this page is dropped. Vizzy never writes a quote, a name or a review.
 * - Numbers: every number in a field must be in the sources. A field with any other number is
 *   written again once, then falls back to Make a page's words for that field.
 * - Dashes used as punctuation become commas.
 * - A field with an AI tell is written again once, then falls back.
 * - Links come only from settings: any address in the model's words is taken out, and the
 *   footer's contact is the reply address from settings.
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
  problem: "number" | "ai_tell";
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
// A number in words people read: digits, with thousands or decimals, and an optional percent.
const NUMBERS = /\d+(?:[.,]\d+)*%?/g;

/** Takes out any address the model wrote, and tidies what's left. */
export function stripLinks(text: string): string {
  return text.replace(LINKS, "").replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim();
}

/** Dashes used as punctuation become commas; a dash between digits (a range) stays. */
export function undash(text: string): string {
  const digit = (c: string | undefined) => !!c && /\d/.test(c);
  let out = text.replace(/ ?[—–] ?/g, (m, at: number, s: string) => (digit(s[at - 1]) && digit(s[at + m.length]) ? m : ", "));
  out = out.replace(/(?<=\S) - (?=\S)/g, (m, at: number, s: string) => (digit(s[at - 1]) && digit(s[at + m.length]) ? m : ", "));
  return out.replace(/,\s*,/g, ",").replace(/\s+,/g, ",").replace(/^,\s*/, "").replace(/,\s*$/, "");
}

const normNumber = (n: string) => n.replace(/,/g, "").replace(/\.$/, "");

/** The numbers a text holds, as written without thousands commas. */
export function numbersIn(text: string): string[] {
  return (text.match(NUMBERS) ?? []).map(normNumber);
}

/** Everything the sources say, where a number on the page must come from. */
export function sourceText(s: PageSources): string {
  return [s.idea.name, s.idea.product, s.idea.hypothesis, s.idea.joinWords, s.brand.name, s.brand.category, s.brand.statement, ...s.brand.isNot, ...s.brand.questions, ...s.knowledge.map((k) => `${k.title} ${k.text}`)].join("\n");
}

/** Numbers in a field that the sources don't have. */
export function unsourcedNumbers(text: string, known: ReadonlySet<string>): string[] {
  return numbersIn(text).filter((n) => !known.has(n));
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Whether a quote is in the passages read, word for word (spacing aside). */
export function foundWordForWord(quote: string, sources: Pick<PageSources, "knowledge">): boolean {
  const q = squash(quote);
  return q.length > 0 && sources.knowledge.some((k) => squash(k.text).includes(q));
}

interface Field {
  key: string;
  text: string;
  max: number;
  /** What it falls back to; null drops it (an FAQ answer). */
  fallback: string | null;
}

/** Cleans a field the model wrote: no addresses, no dashes as punctuation, within its limit. */
function tidy(text: string, max: number): string {
  return fit(undash(stripLinks(cleanText(text ?? ""))), max);
}

function problemOf(text: string, known: ReadonlySet<string>): RewriteAsk["problem"] | null {
  if (unsourcedNumbers(text, known).length > 0) return "number";
  if (aiTellsIn(text).length > 0) return "ai_tell";
  return null;
}

/**
 * The draft from the model's page, held to the floor. At most one rewrite call, for every field
 * with a number the sources don't have or an AI tell; a field still failing after it falls back.
 */
export async function applyFloor(input: FloorInput, rewrite: Rewrite | null): Promise<FloorResult> {
  const { page, sources, fallback } = input;
  const known = new Set(numbersIn(sourceText(sources)));
  const fbHero = blockOf(fallback, "hero");
  const fbWaitlist = blockOf(fallback, "waitlist");
  const fbCount = blockOf(fallback, "count");

  const fields: Field[] = [
    { key: "hero.eyebrow", text: page.hero.eyebrow, max: BLOCK_LIMITS.eyebrow, fallback: fbHero.eyebrow },
    { key: "hero.heading", text: page.hero.heading, max: BLOCK_LIMITS.heading, fallback: fbHero.heading },
    { key: "hero.lede", text: page.hero.lede, max: BLOCK_LIMITS.lede, fallback: fbHero.lede },
    { key: "hero.button", text: page.hero.button, max: BLOCK_LIMITS.button, fallback: fbHero.button },
    { key: "waitlist.heading", text: page.waitlist.heading, max: BLOCK_LIMITS.waitlistHeading, fallback: fbWaitlist.heading },
    { key: "waitlist.line", text: page.waitlist.line, max: BLOCK_LIMITS.waitlistLine, fallback: fbWaitlist.line },
    { key: "count.line", text: page.count.line, max: BLOCK_LIMITS.countLine, fallback: fbCount.line },
  ];
  const faq = page.faq
    .filter((f, i, all) => Number.isInteger(f.q) && f.q >= 1 && f.q <= input.questions.length && all.findIndex((g) => g.q === f.q) === i)
    .slice(0, BLOCK_LIMITS.questions);
  faq.forEach((f) => fields.push({ key: `faq.${f.q}`, text: f.answer, max: BLOCK_LIMITS.answer, fallback: null }));

  for (const f of fields) f.text = tidy(f.text, f.max);
  // The count line must keep its {count}; without it, Make a page's line.
  const countField = fields.find((f) => f.key === "count.line")!;
  if (!countField.text.includes(COUNT_TOKEN)) countField.text = countField.fallback!;

  const rewritten: string[] = [];
  const fellBack: string[] = [];
  const asks: RewriteAsk[] = [];
  for (const f of fields) {
    const problem = f.text ? problemOf(f.text, known) : null;
    if (problem) asks.push({ key: f.key, text: f.text, max: f.max, problem });
  }
  const again = asks.length && rewrite ? await rewrite(asks).catch(() => null) : null;
  for (const ask of asks) {
    const f = fields.find((x) => x.key === ask.key)!;
    const next = again?.[ask.key] !== undefined ? tidy(again[ask.key]!, f.max) : null;
    const keeps = next !== null && next !== "" && !problemOf(next, known) && (f.key !== "count.line" || next.includes(COUNT_TOKEN));
    if (keeps) {
      f.text = next;
      rewritten.push(f.key);
    } else {
      f.text = f.fallback ?? "";
      fellBack.push(f.key);
    }
  }
  // The page's one main heading is never left empty.
  const heading = fields.find((f) => f.key === "hero.heading")!;
  if (!heading.text) heading.text = heading.fallback!;
  const button = fields.find((f) => f.key === "hero.button")!;
  if (!button.text) button.text = button.fallback!;

  const text = (key: string) => fields.find((f) => f.key === key)?.text ?? "";
  const droppedQuotes: string[] = [];
  const quotes = [...new Set(page.proof)]
    .map((id) => {
      const c = input.quotes.find((q) => q.id === id);
      if (!c || !foundWordForWord(c.quote, sources)) {
        droppedQuotes.push(id);
        return null;
      }
      return { quote: c.quote, name: c.name, from: c.from };
    })
    .filter((q): q is { quote: string; name: string; from: string } => q !== null)
    .slice(0, BLOCK_LIMITS.quotes);
  const items = faq.map((f) => ({ question: fit(input.questions[f.q - 1]!, BLOCK_LIMITS.question), answer: text(`faq.${f.q}`) })).filter((i) => i.question && i.answer);

  const ids = input.ids && input.ids.length === BLOCK_KINDS.length ? input.ids : fallback.blocks.map((b) => b.id);
  const draft = PageDraftSchema.parse({
    look: input.look,
    blocks: [
      { id: ids[0], kind: "hero", eyebrow: text("hero.eyebrow"), heading: text("hero.heading"), lede: text("hero.lede"), button: text("hero.button") },
      { id: ids[1], kind: "waitlist", heading: text("waitlist.heading"), line: text("waitlist.line") },
      { id: ids[2], kind: "count", hidden: sources.idea.hideCounts, line: text("count.line") },
      { id: ids[3], kind: "proof", hidden: false, quotes },
      { id: ids[4], kind: "faq", hidden: false, items },
      { id: ids[5], kind: "footer", line: fit(sources.brand.name, BLOCK_LIMITS.footerLine), contact: sources.contact },
    ],
  });
  return { draft, rewritten, fellBack, droppedQuotes };
}
