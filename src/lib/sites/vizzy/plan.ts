import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { brandLookKey, pageLookOf } from "@/lib/looks/looks";
import type { PageLookKey } from "@/lib/looks/keys";
import { pageTokens, TEXT_CONTRAST } from "@/lib/looks/tokens";
import { contrastBetween, type ThemeInput } from "@/lib/raise/docs/theme";
import type { SitePage } from "@/lib/types/sitePage";
import { textPairs } from "../blocks/layouts";
import { BLOCK_LIMITS, isVizzyBlockKind, VIZZY_BLOCK_KINDS, type VizzyBlockKind } from "../blocks/schema";
import { holdsContact, NOUN_TOO, SAYS_WORDS, unprovenIn } from "./floor";
import { SITE_EDITOR_WORDS } from "../words";
import type { PageSources, Passage } from "./sources";
import { LOOK_REASONS, PLAN_WORDS } from "./words";

/**
 * Vizzy's page plan (VIZZY_SITES_ENABLED): what each block will say and where it comes from, and
 * three looks to pick from. Pure, with no model call, so the plan is free: it is worked out from
 * the sources alone. Proof offers only quotes found word for word in the brand's knowledge, with
 * the name or the page they came from as written there; FAQ offers only questions from the brand
 * map that the knowledge or the idea seems to answer; a look whose text fails the readable check
 * in the brand's colours is never dealt.
 */

/** A quote found word for word in a passage of the brand's knowledge. */
export interface QuoteCandidate {
  /** "Q1", "Q2": how the prompt names it. */
  id: string;
  quote: string;
  /** The name after the quote, as written there. A quote without one isn't offered. */
  name: string;
  /** The title of the page or file it came from: for the plan card and the prompt, never the page. */
  source: string;
  passageId: string;
}

export interface PlanBlock {
  kind: VizzyBlockKind;
  /** The block's name as the editor shows it. */
  name: string;
  says: string;
  shown: boolean;
  /** It is hidden on the page now (not by Hide counts), so it stays hidden when Vizzy writes. */
  kept: boolean;
}

export interface PlanLook {
  key: PageLookKey;
  label: string;
  reason: string;
}

export interface PagePlan {
  campaignId: string;
  idea: string;
  blocks: PlanBlock[];
  looks: PlanLook[];
  quotes: QuoteCandidate[];
  questions: string[];
  /** The idea has a page whose draft isn't what's live (or nothing is live yet): writing replaces it. */
  replaces: boolean;
  hasPage: boolean;
}

/** The most questions a plan offers. */
export const PLAN_QUESTIONS = 5;

const QUOTE_MIN = 20;
// Quotation marks around 20 to 280 characters with no mark of the same kind inside, in the marks each
// page language uses: “curly”, "straight", „German“, «French» and 「Japanese」.
// Straight marks need words right inside them (¡ and ¿ may open), so the words between two quoted
// words ("Starter" box ... "Collector") are never taken for a quote.
const QUOTED = /“([^“”\n]{20,280})”|"([\p{L}\p{Nd}¡¿][^"\n]{18,278}[^\s(])"|„([^„“”\n]{20,280})[“”]|«\s?([^«»\n]{20,280}?)\s?»|「([^「」\n]{20,280})」/gu;
// A name right after the closing mark: an optional comma, colon or dash, then a capital and up to 60
// characters on the line. In a script without capitals (Arabic, Japanese) the name needs a comma, a
// dash or a bracket before it, so the sentence running on after a quote isn't taken for one.
const AFTER = /^\s{0,8}(?:[,:]?\s{0,4}(?:[—–-]\s{0,4})?(\p{Lu}[^\n"“”„«»「」()]{0,59})|(?:[,:،、]\s{0,4}(?:[—–―-]{1,2}\s{0,4})?|[—–―-]{1,2}\s{0,4}|[（(])(\p{Lo}[^\n"“”„«»「」()（）]{0,59}))/u;
// How far after a quote its name is looked for.
const NAME_WINDOW = 200;
// The end of a sentence after a word: a full stop, ! or ? (؟ in Arabic) after two lower case or
// uncased letters, but not after a title (Dr. Okafor, Mrs. Smith, Sra. García), or a Japanese 。.
const SENTENCE_END = /(?<=\p{Ll}{2}|\p{Lo}{2})(?<!\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Srta|St|Mme|Mlle|Hr|Fr))[.!?؟](?:\s|$)|。/u;
// Honorifics written in hiragana after a Japanese name (様 and 氏 are kanji, so part of the name already).
const HONORIFICS = ["さん", "さま", "くん", "ちゃん"] as const;
const ANY_HONORIFIC = /さん|様|さま|氏|くん|ちゃん/u;
const HIRAGANA = /\p{Script=Hiragana}/u;
// A given name written in hiragana before its honorific (佐藤 ゆみさん, あやさん): short, and not starting
// with a particle (田中がゆみさん). It follows a family name, never another honorific, which would be a
// second person (田中さんかゆみさん, 田中さんやゆみさん).
const KANA_NAME = /^[^のはがとにをでもへやか][^のはがとにを]{0,3}$/u;
const ENDS_HONORIFIC = /(?:さん|さま|くん|ちゃん|様|氏)\s*$/u;
// A sentence ending in a verb of saying (語る, 話してくれた, 言った, 述べた, 振り返る, 笑う, 説明する, 明かす, 答える, 続ける).
const SAYS_END = /[語話言述教返笑明答続]\p{Script=Hiragana}*$/u;
// A second は or が naming someone: after a word in kanji or katakana (娘が), or right before the verb.
const SECOND_SUBJECT = /[\p{Script=Han}\p{Script=Katakana}ー][はが]|[はが][語話言述教返笑明答続]\p{Script=Hiragana}*$/u;
// A short word in hiragana after a verb or a comma, then は or が (紹介したゆみが, くれた、ゆみが).
const KANA_SUBJECT = /[たる、](\p{Script=Hiragana}{1,4})[はが]/gu;
// Ordinary words written in hiragana there, never a name: の and もの, こと, とき, ほう, ところ right
// after a verb or after その, この, あの, どの (育てるのが, 作ったものは, したいときは, そのときは, みたいな
// ことが), and それ, これ, あれ, みんな. A name ending the same way (まこと, みこと) is still a name.
const ORDINARY_KANA = /^(?:の|(?:[いうくすむるた]|その|この|あの|どの|いな)?(?:もの|こと|とき|ほう|ところ)|それ|これ|あれ|みんな)$/u;

/**
 * Whether words name a second person with は or が: SECOND_SUBJECT, or a short hiragana word after a
 * verb or a comma that is no ordinary word (ORDINARY_KANA, or 子どもたちが).
 */
function secondSubject(after: string): boolean {
  if (SECOND_SUBJECT.test(after)) return true;
  for (const m of after.matchAll(KANA_SUBJECT)) {
    const word = m[1]!;
    if (ORDINARY_KANA.test(word) || /たち[はが]$/u.test(m[0])) continue;
    return true;
  }
  return false;
}

/**
 * A Japanese name as written: kanji, katakana, spaces and marks with their honorifics (鈴木さん・大阪,
 * 佐藤 花子さん, 佐藤 ゆみさん). It may end before は or が and a verb of saying (佐藤さんは語る), but not
 * when anything else follows, as another person may be named there (田中さんが紹介してくれた佐藤ゆみ,
 * 田中が紹介した佐藤店長), and not before の or any other word (佐藤さんのお母様 is someone else): such a
 * quote is never offered, as its name can't be told for sure.
 */
function japaneseName(name: string): string {
  const chars = [...name];
  let i = 0;
  let out = "";
  while (i < chars.length) {
    if (!HIRAGANA.test(chars[i]!)) {
      out += chars[i++];
      continue;
    }
    if (!out.trim()) break;
    const run = chars.slice(i).join("");
    const at = Math.min(...HONORIFICS.map((h) => run.indexOf(h)).filter((n) => n >= 0));
    const honorific = HONORIFICS.find((h) => run.startsWith(h, at));
    // An honorific right after the name, or after a short given name in hiragana.
    if (!honorific || (at > 0 && (!KANA_NAME.test(run.slice(0, at)) || ENDS_HONORIFIC.test(out)))) break;
    const took = run.slice(0, at) + honorific;
    out += took;
    i += [...took].length;
  }
  const rest = chars.slice(i).join("");
  if (!out.trim() || !rest) return out.trim();
  // What follows: a verb of saying, with no other person: no honorific, and no second は or が after
  // a word in kanji or katakana (娘が喜んでいる) or right before the verb (ゆみが話す). Inside a word in
  // hiragana (笑いながら, はじめて) they are no particle.
  const after = rest.slice(1).replace(/[\s\p{P}]+$/u, "");
  const another = secondSubject(after);
  return /^[はが]/u.test(rest) && !ANY_HONORIFIC.test(after) && !another && SAYS_END.test(after) ? out.trim() : "";
}
// Words that start a clause about the person after a comma (Jane, who grows herbs).
const RELATIVE = new Set(["who", "which", "qui", "que", "quien", "die", "der", "das"]);

/**
 * A name in a script with capitals, cut before a verb of saying after it (Jane said, Jane, our head
 * gardener, explains), or before a clause about the person (Jane, who grows herbs).
 */
function capitalisedName(name: string): string {
  const words = name.split(/\s+/);
  const bare = (w: string) => w.replace(/[.,;:!?]+$/, "").toLowerCase();
  // A verb that is a noun too (a noted grower, our care notes) only right after a name or a comma
  // (Jane laughs, Jane, our head gardener, laughs).
  const saying = (w: string, i: number) =>
    /^\p{Ll}/u.test(w) && SAYS_WORDS.has(bare(w)) && !RELATIVE.has(bare(words[i - 1]!)) && (!NOUN_TOO.has(bare(w)) || /^\p{Lu}|,$/u.test(words[i - 1]!));
  const at = words.findIndex((w, i) => i > 0 && (saying(w, i) || (RELATIVE.has(bare(w)) && /,$/.test(words[i - 1]!))));
  return at < 0 ? name : words.slice(0, at).join(" ").replace(/[.,;:]+$/, "").trim();
}
// An Arabic speech verb before the name (تقول ليلى): the name is what follows it.
const ARABIC_SAYS = /^(?:تقول|يقول|قالت|قال|تضيف|يضيف|أضافت|أضاف)\s+/u;
// Japanese written without spaces: a name is short, and never starts with hiragana, which starts a
// clause running on (と話す, という声).
const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const JAPANESE_NAME_MAX = 12;

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
// What a person's name and place never hold: digits, or the marks of a file or an address.
const NOT_A_NAME = /[\p{Nd}@/\\_]/u;

/** Whether words pass the house words: no dashes as punctuation and none of the AI tells. */
export function passesHouseWords(text: string): boolean {
  return dashesIn(text).length === 0 && aiTellsIn(text).length === 0;
}

/** A name as written after a quote: up to six words, cut at the end of its sentence. */
function nameAfter(rest: string): string {
  const m = AFTER.exec(rest);
  if (!m) return "";
  let name = (m[1] ?? m[2] ?? "").split(SENTENCE_END)[0]!.trim().replace(/[.,;:،、]+$/, "").trim().replace(ARABIC_SAYS, "");
  // Contact details after the name keep the quote off the page, even where the cut would leave them out.
  if (holdsContact(name)) return "";
  if (m[1] !== undefined) name = capitalisedName(name);
  if (HIRAGANA.test(name)) name = japaneseName(name);
  if (JAPANESE.test(name) && !/\s/.test(name) && [...name].length > JAPANESE_NAME_MAX) return "";
  if (name.split(/\s+/).length > 6) return "";
  if (name.length > BLOCK_LIMITS.quoteName) name = "";
  return name;
}

/** Quotes found word for word in the passages, each passing the house words, at most `max`. */
export function findQuotes(passages: readonly Passage[], max: number = BLOCK_LIMITS.quotes): QuoteCandidate[] {
  const out: QuoteCandidate[] = [];
  const seen = new Set<string>();
  for (const p of passages) {
    for (const m of p.text.matchAll(QUOTED)) {
      const quote = tidy(m.slice(1).find((g) => g !== undefined) ?? "");
      if (quote.length < QUOTE_MIN || quote.length > BLOCK_LIMITS.quote || seen.has(quote.toLowerCase())) continue;
      const end = (m.index ?? 0) + m[0].length;
      const name = nameAfter(p.text.slice(end, end + NAME_WINDOW));
      const source = tidy(p.title).slice(0, BLOCK_LIMITS.quoteFrom);
      // A quote on a page says who said it, and never carries an address, an email or a phone number.
      if (!name || NOT_A_NAME.test(name) || holdsContact(name) || holdsContact(quote)) continue;
      if (!passesHouseWords(quote) || !passesHouseWords(name)) continue;
      seen.add(quote.toLowerCase());
      out.push({ id: `Q${out.length + 1}`, quote, name, source, passageId: p.id });
      if (out.length >= max) return out;
    }
  }
  return out;
}

const STOP = new Set(
  "about after again also always among another because been before being between both cannot could does doing during each every from have having here into just like made make many more most much must need only other over same should some such than that their them then there these they this those through under until very want what when where which while will with without would your yours".split(" "),
);

/** The words of a text that carry meaning: four letters or more, not a common word. */
function contentWords(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !STOP.has(w)));
}

/** The quotes a page may show: none that makes a claim nothing proves yet, as showing it makes the claim too. */
export function quotesToOffer(sources: Pick<PageSources, "brand" | "idea" | "offer" | "knowledge">): QuoteCandidate[] {
  return findQuotes(sources.knowledge, Number.MAX_SAFE_INTEGER)
    .filter((q) => unprovenIn(`${q.quote}\n${q.name}`, sources).length === 0)
    .slice(0, BLOCK_LIMITS.quotes);
}

/**
 * The brand map's questions that the knowledge or the idea seems to answer: two or more meaning
 * words in common, the most in common first, at most PLAN_QUESTIONS. The draft answers only from
 * the sources, and a question it can't answer is left out, as is one about a claim nothing proves yet.
 */
export function answerableQuestions(sources: Pick<PageSources, "brand" | "idea" | "offer" | "knowledge">, max: number = PLAN_QUESTIONS): string[] {
  const known = contentWords([sources.idea.name, sources.idea.product, sources.offer?.what ?? "", sources.idea.hypothesis, ...sources.knowledge.map((k) => k.text)].join(" "));
  const scored = sources.brand.questions
    .filter((q) => q.length <= BLOCK_LIMITS.question && unprovenIn(q, sources).length === 0)
    .map((q, i) => ({ q, i, n: [...contentWords(q)].filter((w) => known.has(w)).length }))
    .filter((s) => s.n >= 2)
    .sort((a, b) => b.n - a.n || a.i - b.i);
  const out: string[] = [];
  for (const s of scored) if (!out.some((q) => q.toLowerCase() === s.q.toLowerCase())) out.push(s.q);
  return out.slice(0, max);
}

/** Kinds of business, the words that say so in the brand map, and the two looks that suit each. */
const BUSINESS_KINDS: ReadonlyArray<{ reason: string; words: readonly string[]; looks: readonly [PageLookKey, PageLookKey] }> = [
  { reason: "Suits a shop", words: ["shop", "store", "retail", "boutique", "plant", "plants", "gift", "gifts", "fashion", "clothing", "ecommerce", "subscription"], looks: ["showcase", "friendly"] },
  { reason: "Suits food and drink", words: ["bakery", "cafe", "café", "restaurant", "food", "coffee", "bar", "kitchen", "catering", "drinks", "brewery"], looks: ["friendly", "paper"] },
  { reason: "Suits a clinic", words: ["clinic", "physio", "physiotherapy", "health", "dental", "dentist", "therapy", "medical", "wellness", "practice"], looks: ["clean", "friendly"] },
  { reason: "Suits software", words: ["software", "saas", "app", "platform", "api", "developer", "developers", "tech", "ai"], looks: ["bold", "dark"] },
  { reason: "Suits a studio", words: ["agency", "studio", "design", "photography", "creative", "art", "architecture"], looks: ["showcase", "dark"] },
  { reason: "Suits advice", words: ["consulting", "consultancy", "law", "legal", "finance", "accounting", "advisory", "coaching"], looks: ["paper", "clean"] },
];
const ANY_BUSINESS = { reason: "Suits most pages", looks: ["bold", "friendly"] as const };
/** Looks tried in this order when one dealt fails the readable check. */
const FALLBACK: readonly PageLookKey[] = ["clean", "paper", "bold", "friendly", "showcase", "dark"];

/** The kind of business the brand map says, by its category and statement. */
export function businessKind(brand: Pick<PageSources["brand"], "category" | "statement">): { reason: string; looks: readonly PageLookKey[] } {
  const words = new Set((`${brand.category} ${brand.statement}`.toLowerCase().match(/[\p{L}]+/gu) ?? []));
  // The category speaks first; the statement only when the category says nothing.
  const cat = new Set((brand.category.toLowerCase().match(/[\p{L}]+/gu) ?? []));
  return BUSINESS_KINDS.find((k) => k.words.some((w) => cat.has(w))) ?? BUSINESS_KINDS.find((k) => k.words.some((w) => words.has(w))) ?? ANY_BUSINESS;
}

/** Whether every text pair of a look reads at 4.5 to 1 in the brand's colours. */
export function lookReadable(theme: ThemeInput, key: PageLookKey): boolean {
  const tokens = pageTokens(theme, key);
  return !!tokens && textPairs(tokens).every((p) => contrastBetween(p.ink, p.ground) >= TEXT_CONTRAST);
}

/**
 * Three looks: the brand's own first (Clean when none is picked), then two that suit the kind of
 * business. A look that fails the readable check in the brand's colours is swapped for the next
 * one that passes. Fewer than three only when fewer pass.
 */
export function dealLooks(theme: ThemeInput, brandLook: PageLookKey | null, kind: { reason: string; looks: readonly PageLookKey[] }, readable: (key: PageLookKey) => boolean = (k) => lookReadable(theme, k)): PlanLook[] {
  const out: PlanLook[] = [];
  const take = (key: PageLookKey, reason: string) => {
    if (out.length >= 3 || out.some((l) => l.key === key) || !readable(key)) return;
    out.push({ key, label: pageLookOf(key)?.label ?? key, reason });
  };
  take(brandLook ?? "clean", brandLook ? LOOK_REASONS.yours : LOOK_REASONS.clean);
  for (const k of kind.looks) take(k, kind.reason);
  for (const k of FALLBACK) take(k, kind.reason);
  return out;
}

/** The plan for an idea's page, from its sources, the page it has (if any) and the brand's colours. */
export function planPage(sources: PageSources, page: SitePage | null, theme: ThemeInput, readable?: (key: PageLookKey) => boolean): PagePlan {
  const quotes = quotesToOffer(sources);
  const questions = answerableQuestions(sources);
  const firstQuoteFrom = quotes.find((q) => q.source)?.source;
  const says: Record<VizzyBlockKind, { says: string; shown: boolean }> = {
    hero: { says: PLAN_WORDS.hero, shown: true },
    waitlist: { says: PLAN_WORDS.waitlist, shown: true },
    count: { says: sources.idea.hideCounts ? PLAN_WORDS.countHidden : PLAN_WORDS.countShown, shown: !sources.idea.hideCounts },
    proof: quotes.length ? { says: PLAN_WORDS.proof(quotes.length, firstQuoteFrom ?? PLAN_WORDS.proofWhere), shown: true } : { says: PLAN_WORDS.proofHidden, shown: false },
    faq: questions.length ? { says: PLAN_WORDS.faq(questions.length), shown: true } : { says: PLAN_WORDS.faqHidden, shown: false },
    footer: { says: PLAN_WORDS.footer, shown: true },
  };
  // On a page the person arranged, Vizzy fills only those of its six still on it, in their order
  // (fillDraft), so the plan lists just those. A page of the six, or none yet, lists all six. Any
  // hidden on the page stays hidden. Count's flag also follows the idea's Hide counts setting, so
  // while that is on the setting is the reason, not the page.
  const kinds = page?.draft ? page.draft.blocks.map((b) => b.kind).filter(isVizzyBlockKind) : VIZZY_BLOCK_KINDS;
  const hid = new Set(
    page?.draft ? page.draft.blocks.filter((b) => "hidden" in b && b.hidden && !(b.kind === "count" && sources.idea.hideCounts)).map((b) => b.kind) : [],
  );
  return {
    campaignId: sources.campaign.id,
    idea: sources.idea.name,
    blocks: kinds.map((kind) => ({
      kind,
      name: SITE_EDITOR_WORDS.blocks[kind],
      ...(hid.has(kind)
        ? { says: says[kind].shown ? PLAN_WORDS.keptHidden : PLAN_WORDS.keptHiddenEmpty, shown: false, kept: true }
        : { ...says[kind], kept: false }),
    })),
    looks: dealLooks(theme, brandLookKey(sources.tenant), businessKind(sources.brand), readable),
    quotes,
    questions,
    replaces: !!page && page.draftChanged,
    hasPage: !!page,
  };
}
