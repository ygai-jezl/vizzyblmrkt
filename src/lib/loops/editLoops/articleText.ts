import { sectionChanges } from "@/lib/content/editMeasures";
import { ADDRESSES, emptyNameSet, foldText, HANDLE, holdsNamed, holdsNameRun, isPlainWord, LINK, markNamed, nameParts, namedWords, SPELLED_EMAIL, type NameSet } from "@/lib/raise/said/introNames";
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
  /** Words and phrases the articles write as names, other than the brand's own: shown as [name], never in a learning. */
  named: NameSet;
  /** The articles' authors, each name and its parts: shown as [person], never in a learning. */
  people: RegExp | null;
  /** The brand's own names and phrases as written, longest first: they stay, and a learning may hold them. */
  own: string[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (alternatives: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");

/**
 * The names for a set of articles: `texts` are the articles whole, both YouGrow's draft and the
 * approved copy, so a word the passages only write at the start of a sentence is still known as
 * a plain word when the article writes it in lower case elsewhere; `brandTerms` are every name on
 * the brand map (the brand, its products and the other names, their spellings and its subjects);
 * `authors` the articles' bylines.
 */
export function articleNames(texts: readonly string[], brandTerms: readonly string[], authors: readonly string[]): ArticleNames {
  const own = [...new Map(brandTerms.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).map((t) => [foldText(t), t] as const)).values()].sort((a, b) => b.length - a.length);
  const ownWords = new Set(own.flatMap((t) => foldText(t).split(/\s+/)));
  // A word or phrase written as a name that is all the brand's own words stays the brand's.
  const written = [...namedWords(texts.map((body) => ({ body })))].filter((f) => !f.split(/\s+/).every((w) => ownWords.has(w)));
  const parts = authors.flatMap((a) => {
    const whole = a.trim();
    if (!whole) return [];
    const rest = nameParts(whole).filter((f) => f.length >= 2 && !isPlainWord(f) && !ownWords.has(f));
    return [whole, ...rest];
  });
  const people = parts.length ? wordRe([...new Set(parts)].sort((a, b) => b.length - a.length)) : null;
  return { named: { ...emptyNameSet(), cap: new Set(written) }, people, own };
}

/**
 * A passage as the model sees it: every address, link, handle, phone number and figure out, then
 * the authors as [person], then every other name the articles write as [name]. The brand's own names
 * stay.
 */
export function cleanArticleText(text: string, names: ArticleNames): string {
  const bare = ADDRESSES(text).replace(SPELLED_EMAIL, "[email]").replace(LINK, "[link]").replace(HANDLE, "[handle]");
  const facts = bare.replace(PHONE, "[phone]").replace(FIGURE, "[figure]");
  const unpeopled = names.people ? facts.replace(names.people, "[person]") : facts;
  return markNamed(unpeopled, names.named);
}

/**
 * Whether a learning still names someone: an author, a word the articles write as a name, or two
 * capitalised words together that aren't the brand's own and aren't all plain words. The learner
 * leaves such a learning out; the one writer refuses it.
 */
export function articleNamesSomeone(text: string, names: ArticleNames): boolean {
  if (names.people) {
    names.people.lastIndex = 0;
    if (names.people.test(text)) return true;
  }
  if (holdsNamed(text, names.named, { rule: true })) return true;
  // The brand's own names may run together ("Acme Studio"): they go before the run check.
  return holdsNameRun(names.own.length ? text.replace(wordRe(names.own), " ") : text);
}

/**
 * One article's changed passages as the model sees them, numbered on both sides so a passage
 * lines up with its own, "(nothing)" where one side is empty. Passages go in order while each side
 * stays within LOOP_RULES.articleShownChars; the first is cut short to fit when it alone is longer.
 */
export function shownArticle(passages: readonly ArticlePassage[], names: ArticleNames): ShownPair {
  const max = LOOP_RULES.articleShownChars;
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
