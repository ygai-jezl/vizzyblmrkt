import { sectionChanges } from "@/lib/content/editMeasures";
import { ADDRESSES, emptyNameSet, foldText, foldWord, HANDLE, holdsNamed, holdsNameRun, joinNameSets, LINK, markNamed, nameParts, namedWords, personNames, SPELLED_EMAIL, type NameSet } from "@/lib/raise/said/introNames";
import { FIGURE, PHONE } from "@/lib/raise/said/introPairs";
import { LOOP_RULES } from "../registry";
import { ARTICLE_FACTS } from "./facts";
import { teamStyleBlock, type EditRules } from "./rules";
import type { ShownPair } from "./types";

/**
 * What the article edit loop shows the learner of each approved article, and the one check for
 * what comes back (Work task 55). Only the passages a person changed reach the model, each before
 * and after; then code takes out people, contacts and figures. The brand's own words stay: its
 * name, its products and every other name on its brand map, so a team that keeps changing how
 * the brand is named or described can be learned. Pure.
 */

/** One passage a person changed: YouGrow's words and the team's, either empty when a passage was added or cut. */
export interface ArticlePassage {
  before: string;
  after: string;
}

/** The word diff and the paragraph match give up past this many pairs, as in editMeasures.ts. */
const MAX_CELLS = 400_000;

const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

const withHeading = (heading: string, text: string) => (heading ? `## ${heading}\n\n${text}` : text).trim();

/** The paragraphs between those kept exactly, by longest common run: each run of change as one passage. */
function changedParagraphs(before: string, after: string): ArticlePassage[] {
  const pa = paragraphs(before);
  const pb = paragraphs(after);
  if (pa.length * pb.length > MAX_CELLS) return [{ before: before.trim(), after: after.trim() }];
  const lcs: Uint32Array[] = Array.from({ length: pa.length + 1 }, () => new Uint32Array(pb.length + 1));
  for (let i = pa.length - 1; i >= 0; i -= 1) {
    for (let j = pb.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] = pa[i] === pb[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: ArticlePassage[] = [];
  let gapA: string[] = [];
  let gapB: string[] = [];
  const flush = () => {
    if (gapA.length || gapB.length) out.push({ before: gapA.join("\n\n"), after: gapB.join("\n\n") });
    gapA = [];
    gapB = [];
  };
  let i = 0;
  let j = 0;
  while (i < pa.length || j < pb.length) {
    if (i < pa.length && j < pb.length && pa[i] === pb[j]) {
      flush();
      i += 1;
      j += 1;
    } else if (i < pa.length && (j === pb.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      gapA.push(pa[i]!);
      i += 1;
    } else {
      gapB.push(pb[j]!);
      j += 1;
    }
  }
  flush();
  return out;
}

/**
 * The passages a person changed, in the approved copy's order: a section added or cut whole, with
 * its heading, and inside a section kept, each run of paragraphs that changed.
 */
export function changedPassages(original: string, final: string): ArticlePassage[] {
  const out: ArticlePassage[] = [];
  for (const s of sectionChanges(original, final)) {
    if (s.state === "same") continue;
    if (s.state === "added") out.push({ before: "", after: withHeading(s.heading, s.after) });
    else if (s.state === "cut") out.push({ before: withHeading(s.heading, s.before), after: "" });
    else for (const p of changedParagraphs(s.before, s.after)) out.push(p);
  }
  return out.filter((p) => p.before !== p.after);
}

/** Who and what an article's words may name, worked out from the pairs, the brand map and the articles' authors. */
export interface ArticleNames {
  /** Words and phrases the articles write as names: shown as [name], never in a learning, except inside one of the brand's own phrases. */
  named: NameSet;
  /** The articles' authors, or the team, each by their name and its parts (personNames): shown as [person], never in a learning, except inside one of the brand's own phrases. */
  people: NameSet;
  /** The brand's own names and phrases as written, longest first: they stay whole, and a learning may hold them. */
  own: string[];
}

/** A phrase as a pattern, its apostrophes straight or curly. */
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['’]/g, "['’]");
const wordRe = (alternatives: readonly string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");

/**
 * A stand in for one of the brand's own phrases while names are read and taken out: no letter,
 * digit, mark or space, so the word after it is never read as the start of a sentence (where a
 * capital proves nothing) and a name there is still a name.
 */
const KEPT = "\uE000";

/** The text with each of these phrases in lower case wherever it holds one, so none of their capitals reads as a name. */
export const inLowerCase = (text: string, phrases: readonly string[]): string => (phrases.length ? text.replace(wordRe(phrases), (m) => m.toLowerCase()) : text);

/** The text with every one of the brand's own phrases put as KEPT, after any KEPT it held is gone. */
export const withoutOwn = (text: string, own: readonly string[]): string => {
  const clear = text.replaceAll(KEPT, " ");
  return own.length ? clear.replace(wordRe(own), KEPT) : clear;
};

/**
 * A stand in for one of the brand's own phrases as one word, written with a capital where the
 * phrase is, so names read around it as around any name, while none of the phrase's own words is
 * read. No text writes it, and it is never kept as a name.
 */
const BRAND_WORD = "Brandphrasestandin";

/** The text with every one of the brand's own phrases put as BRAND_WORD, in lower case where the phrase starts in lower case. */
const asOneWord = (text: string, own: readonly string[]) =>
  text.replaceAll(KEPT, " ").replace(wordRe(own), (m) => (m.charAt(0) === m.charAt(0).toLowerCase() ? BRAND_WORD.toLowerCase() : BRAND_WORD));

/**
 * The names for a set of articles: `texts` are the articles whole, both YouGrow's draft and the
 * approved copy, so a word the passages only write at the start of a sentence is still known as
 * a plain word when the article writes it in lower case elsewhere; `brandTerms` are every name on
 * the brand map (the brand, its products and the other names, their spellings and its subjects);
 * `authors` the articles' bylines.
 */
export function articleNames(texts: readonly string[], brandTerms: readonly string[], authors: readonly string[]): ArticleNames {
  const own = [...new Map(brandTerms.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).map((t) => [foldText(t), t] as const)).values()].sort((a, b) => b.length - a.length);
  // Names are read twice, and every name either reading finds is kept, so the brand map only ever
  // spares its own whole phrases. First with them set aside, so a name straight after one is not
  // read as the start of a sentence ("Acme Studio Grace"), and each of their words used elsewhere
  // is judged on its own: "Rose" in "Rose & Co" stays, "Rose" in a customer's name doesn't. Then
  // with each as one word, as a name with no brand map would be, so a name beside or around one
  // still reads as a run of names ("Will Dyson", "Will Rose Smith"), while the phrase's own words
  // ("Clinic" of "clinic scheduling") are judged by the first reading alone.
  const read = (body: (t: string) => string) => namedWords(texts.map((t) => ({ body: body(t) })));
  const written = read((t) => withoutOwn(t, own));
  if (own.length) {
    for (const f of read((t) => asOneWord(t, own))) written.add(f);
    for (const f of nameParts(BRAND_WORD)) written.delete(f);
  }
  return { named: { ...emptyNameSet(), cap: written }, people: joinNameSets(...authors.map(personNames)), own };
}

/** The text with each of the brand's own phrases set aside, and a way to put them back in order. */
function setAside(text: string, own: readonly string[]): { text: string; back: (t: string) => string } {
  if (own.length === 0) return { text, back: (t) => t };
  const kept: string[] = [];
  const aside = text.replace(wordRe(own), (m) => {
    kept.push(m);
    return KEPT;
  });
  return {
    text: aside,
    back: (t) => {
      let i = 0;
      return t.replace(new RegExp(KEPT, "g"), () => kept[i++] ?? "");
    },
  };
}

/** The parts of one name, each marked: beside each other, or joined by a hyphen. Two people with a dash between them stay two ("Nina - Sam is away"). */
const MARKED_TOGETHER = /\[person\](?:(?:[ \t]+|-)\[person\])+/g;

/**
 * A passage as the model sees it: every address, link, handle, phone number and figure out, then
 * the authors as [person], then every other name the articles write as [name]. The brand's own names
 * stay.
 */
export function cleanArticleText(text: string, names: ArticleNames): string {
  const bare = ADDRESSES(text.replaceAll(KEPT, " ")).replace(SPELLED_EMAIL, "[email]").replace(LINK, "[link]").replace(HANDLE, "[handle]");
  const facts = bare.replace(PHONE, "[phone]").replace(FIGURE, "[figure]");
  const aside = setAside(facts, names.own);
  const unpeopled = markNamed(aside.text, names.people, "[person]").replace(MARKED_TOGETHER, "[person]");
  return aside.back(markNamed(unpeopled, names.named));
}

/** A word with a capital that opens a line, a sentence, a quote or a point of a list ("1) Price"). */
const OPENING = /(?=\p{Lu})(?<=(?:^|[.!?…:;\n“‘«¿¡]|(?<![\p{L}\p{N}])(?:\p{L}|\p{N}{1,2})\))[^\p{L}\p{N}]*)\p{L}[\p{L}\p{M}'’]*/gu;
/** Titles and small words written short, whose full stop ends no sentence ("Dr. Patel", "Swift vs. Harbour"). */
const SHORTENED = new Set("dr drs mr mrs ms mx prof rev hr fr sr sra srta mme mlle sig dott st ste capt sgt lt col gen vs cf".split(" "));
/** Words that open an option or a line before a name too ("Hire Daniel Mensah", "Plan B") and name nobody. */
const OPENERS = new Set(
  (
    "hire bundle discount rename sell buy rent pay charge wait delay cancel partner sponsor contact approach visit invite recruit train print ship " +
    "deliver order switch merge extend renew return refund reward promote advertise host film record outsource trial pilot plan option phase stage step type version tier level"
  ).split(" "),
);
/** The next word with a capital, before any sentence ends. */
const NEXT = /^[^\p{L}\p{N}.!?…:;\n]*(\p{Lu}[\p{L}\p{M}'’]*)/u;
/** One that makes no name with the word before it: "I", an acronym, a day or a month. */
const NO_NAME = /^(?:I(?:['’]\p{Ll}+)?|\p{Lu}{2,5}|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?|January|February|July|September|October|November|December)$/u;

/** Whether the word that ends just before a text's end was only written short: an initial ("J. Okafor"), "e.g.", or one of SHORTENED. */
function writtenShort(before: string): boolean {
  const word = /([\p{L}.]+)\.[^\p{L}\p{N}]*$/u.exec(before)?.[1] ?? "";
  return /^(?:\p{Lu}|\p{L}(?:\.\p{L})+)$/u.test(word) || SHORTENED.has(word.toLowerCase());
}

/**
 * A text as names are read from it where a pair is only a sentence or two (./angle.ts,
 * ./decisionText.ts): the word that opens one keeps its capital only as part of a name, when the next
 * word has one too ("Swift Vans") and isn't one of the brand's own phrases (`own`). A whole article
 * writes its plain words in lower case somewhere; these may not, and the word that opens one may be
 * all there is to learn from ("Price matters more"). So a name by itself there goes through, and a
 * learning is held to more (shortTextsName).
 */
export function opened(text: string, own: readonly string[] = []): string {
  const masked = own.length ? text.replace(wordRe(own), (m) => "x".repeat(m.length)) : text;
  let out = "";
  let from = 0;
  for (const m of masked.matchAll(OPENING)) {
    const end = m.index + m[0].length;
    if (writtenShort(masked.slice(Math.max(0, m.index - 24), m.index))) continue;
    const next = OPENERS.has(foldWord(m[0])) ? undefined : NEXT.exec(masked.slice(end))?.[1];
    if (next && !NO_NAME.test(next)) continue;
    out += text.slice(from, m.index) + m[0].toLowerCase();
    from = end;
  }
  return out + text.slice(from);
}

/**
 * One short part of a draft as names are read from it: opened as a sentence, so a title of two words
 * is never read as a line that is only a name, while one written all in lower case still says
 * nothing about which words are names.
 */
export const said = (what: string, text: string | undefined): string => (text?.trim() ? `The ${what}: ${text.trim()}` : "");

/** A text on one line as the model sees it, cut to `max` characters with a "[…]" where it was longer. */
export function cleanLine(text: string, names: ArticleNames, max: number): string {
  const t = cleanArticleText(text, names).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 4).trimEnd()} […]` : t;
}

/**
 * Whether a learning still names someone: an author, a word the articles write as a name, or two
 * capitalised words together that aren't the brand's own and aren't all plain words. The learner
 * leaves such a learning out; the one writer refuses it.
 */
export function articleNamesSomeone(text: string, names: ArticleNames): boolean {
  return holdsOneOf(text, names) || holdsNameRun(withoutOwn(text, names.own));
}

/** Whether a learning holds one of these names. The brand's own phrases go first, whole: a word of one counts as a name anywhere else. */
function holdsOneOf(text: string, names: ArticleNames): boolean {
  const bare = withoutOwn(text, names.own);
  return holdsNamed(bare, names.people, { rule: true }) || holdsNamed(bare, names.named, { rule: true });
}

/**
 * Whether a learning names someone these texts do, where they are read through `opened`: a name they
 * write anywhere, less the word that opens the learning ("Price comes first"), or one that they write
 * inside a sentence, wherever the learning has it ("Daniel is too dear").
 */
export const shortTextsName = (learning: string, asWritten: ArticleNames, asOpened: ArticleNames): boolean =>
  articleNamesSomeone(opened(learning, asWritten.own), asWritten) || holdsOneOf(learning, asOpened);

/**
 * One article's changed passages as the model sees them, numbered on both sides so a passage
 * lines up with its own, "(nothing)" where one side is empty. Passages go in order while each side
 * stays within `max` (LOOP_RULES.articleShownChars for an article); the first is cut short to fit
 * when it alone is longer. The What's new loop shows a draft's changed lines the same way.
 */
export function shownArticle(passages: readonly ArticlePassage[], names: ArticleNames, max: number = LOOP_RULES.articleShownChars): ShownPair {
  const draft: string[] = [];
  const sent: string[] = [];
  let a = 0;
  let b = 0;
  const side = (text: string, room: number) => {
    const t = text ? cleanArticleText(text, names) : "(nothing)";
    return t.length <= room ? t : `${t.slice(0, Math.max(0, room - 4)).trimEnd()} […]`;
  };
  for (const [i, p] of passages.entries()) {
    const n = `(${i + 1}) `;
    const before = side(p.before, max - n.length);
    const after = side(p.after, max - n.length);
    if (draft.length > 0 && (a + n.length + before.length > max || b + n.length + after.length > max)) break;
    draft.push(`${n}${before}`);
    sent.push(`${n}${after}`);
    a += n.length + before.length + 2;
    b += n.length + after.length + 2;
  }
  return { draft: draft.join("\n\n"), sent: sent.join("\n\n") };
}

/**
 * The block the article writer puts after its pages (src/lib/content/blog/draft.ts): the team's
 * rules for articles, learned from their own edits, fenced and below the prompt's own rules, which
 * still win. Empty when nothing reaches the prompt.
 */
export function articlePromptBlock(r: EditRules): string {
  return teamStyleBlock("How this team likes its articles written, learned from how they changed earlier drafts.", r, ARTICLE_FACTS.limits);
}
