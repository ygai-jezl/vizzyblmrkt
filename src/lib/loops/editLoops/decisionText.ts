import { isEverydayName } from "@/lib/audience/identityScrubber";
import { firmPhrases, firstNameTier, isPlainWord } from "@/lib/raise/said/introNames";
import { articleNames, inLowerCase, opened, shortTextsName, withoutOwn, type ArticleNames } from "./articleText";
import { folded, hasCapital, withoutJoined, wordsIn } from "./pullText";

/**
 * How a decision's words are read for names (Work task 54), before ./articleText.ts takes them out.
 * An option is a few words and why is often a few more, so the word that opens one may be all there
 * is to learn from ("Price matters more", "Postcards"). So what a model reads is taken like this:
 *
 * - a capital that opens a line or a sentence says nothing, unless the next word has one too
 *   ("Swift Vans", "Daniel Mensah");
 * - a word Vizzy writes with a capital anywhere else is a name, and goes from why however it is
 *   typed, as a person types in a hurry ("we know harbour post better");
 * - but not one that Vizzy writes in lower case as well ("Postcards", beside "a few postcards"). A
 *   person's own lower case proves nothing. One that people are called too ("Will", "Swift") stays a
 *   name, except in an option with a capital on every word ("Lower Price", beside "a lower price");
 * - words that Vizzy writes together with capitals in a sentence are one name however plain each is
 *   ("Harbour Post", beside "by the harbour"), and a first name many people have ("Daniel") is one
 *   wherever it is.
 *
 * In doubt a plain word stays, so other names that only open a sentence or are an option by themselves
 * ("Okafor") go through, and so do a firm in capitals ("DHL"), one of a single plain word ("Square",
 * beside "a square one") and one of plain words typed in lower case ("first round"). A learning is
 * held to more, as every member reads it and it outlives the task: it is refused when it has, with a
 * capital inside a sentence, a word that Vizzy only ever writes with one or that only a person wrote,
 * and when it opens with one that these write as a name. Pure.
 */

/** A decision's words: what Vizzy offered, and why the team chose otherwise, when it said. */
export interface DecisionWords {
  question: string;
  options: readonly string[];
  reason: string;
  why: string | null;
}

export interface DecisionNames {
  /** For Vizzy's words: a name goes where it is written as one. */
  written: ArticleNames;
  /** For why a person chose as they did: a name Vizzy wrote goes in any case too. */
  typed: ArticleNames;
  /** Whether a learning names someone these words do. */
  someoneIn(learning: string): boolean;
}

/** The small words a title leaves in lower case. */
const SMALL = new Set("a an and as at but by for from in nor of on or per the to via vs with".split(" "));
/** Everyday words before they are anyone's name, so why keeps them in lower case though Vizzy writes them only as one ("Ask Will"). */
const ALWAYS_PLAIN = new Set(["will", "may"]);
/** Two or more words with a capital beside each other. */
const TOGETHER = /\p{Lu}[\p{L}\p{M}'’]*(?:[ \t]+\p{Lu}[\p{L}\p{M}'’]*)+/gu;

/**
 * The names of several words in Vizzy's sentences ("Pick Harbour Post, it is closer" gives "harbour
 * post"), each less the plain words around it. None that Vizzy writes anywhere without all of its
 * capitals ("A flat fee", beside "the Flat Fee").
 */
function phrasesIn(sentences: readonly string[], everywhere: readonly string[]): string[] {
  const isName = (w: string) => !isPlainWord(folded(w));
  return sentences.flatMap((s) =>
    [...opened(s).matchAll(TOGETHER)].flatMap(([run]) => {
      const words = run.replace(/['’]s$/iu, "").split(/[ \t]+/);
      const name = words.slice(Math.max(0, words.findIndex(isName)), words.findLastIndex(isName) + 1);
      if (name.length < 2) return [];
      const written = everywhere.flatMap((t) => t.match(new RegExp(name.join("[ \\t]+"), "giu")) ?? []);
      return written.every((m) => m.split(/[ \t]+/).every(hasCapital)) ? firmPhrases(name.join(" ")) : [];
    }),
  );
}

/** The names in these decisions; `terms`, the brand's own, stay, and `people`, a team by name, go wherever they are named. */
export function decisionNames(decisions: readonly DecisionWords[], terms: readonly string[], people: readonly string[]): DecisionNames {
  const said = decisions.flatMap((d) => [d.question, ...d.options, d.reason]);
  const whys = decisions.flatMap((d) => d.why ?? []);
  const lowerIn = (texts: readonly string[]) => texts.flatMap((t) => wordsIn(withoutJoined(t, "all")).filter((w) => w === w.toLowerCase()));
  /** What Vizzy writes in lower case somewhere. */
  const lower = new Set(lowerIn(said).map(folded));
  const { own } = articleNames([], terms, []);
  const phrases = phrasesIn(decisions.flatMap((d) => [d.question, d.reason]).map((t) => withoutOwn(t, own)), said);
  /** Options with a capital on every word but the small ones, each of those a plain word or in lower case somewhere too, and none part of a name: their capitals say nothing. */
  const titles = decisions.flatMap((d) => d.options).filter((o) => {
    const words = wordsIn(withoutOwn(o, own));
    const caps = words.filter(hasCapital).map(folded);
    const whole = ` ${words.map(folded).join(" ")} `;
    return caps.length > 1 && words.every((w) => hasCapital(w) || SMALL.has(w)) && caps.every((f) => isPlainWord(f) || lower.has(f)) && !caps.every(isPlainWord) && !phrases.some((p) => whole.includes(` ${p} `));
  });
  const plain = (t: string) => inLowerCase(t, titles);
  const open = (t: string) => opened(plain(t), own);
  // A word in lower case somewhere is a plain one, unless people are called it too.
  const read = (texts: readonly string[]): ArticleNames => {
    const names = articleNames(texts, terms, people);
    return { ...names, named: { ...names.named, cap: new Set([...names.named.cap].filter((f) => !lower.has(f) || isEverydayName(f))) } };
  };
  // An option is read inside a sentence, where two plain words with capitals are a name ("First Round").
  const offered = (as: (t: string) => string) => decisions.flatMap((d) => [as(d.question), ...d.options.map((o) => `The option is ${as(o)}.`), as(d.reason)]);
  const first = new Set([...said, ...whys].flatMap(wordsIn).map(folded).filter((f) => !lower.has(f)));
  const firstNames = (tier: "any" | "cap") => [...first].filter((f) => firstNameTier(f) === tier);
  const { named, ...rest } = read([...offered(open), ...whys.map(open)]);
  const written: ArticleNames = {
    ...rest,
    named: {
      ...named,
      any: new Set([...phrases, ...firstNames("any")]),
      cap: new Set([...named.cap, ...firstNames("cap")]),
      // What only a person wrote, in lower case, is no name in why. A learning that gives it a capital makes it one ("we asked okafor"); a script without capitals can't.
      mid: new Set(lowerIn(whys).filter((w) => w !== w.toUpperCase()).map(folded).filter((f) => !lower.has(f) && !isPlainWord(f))),
    },
  };
  const vizzys = [...read(offered(open)).named.cap].filter((f) => !f.includes(" ") && !lower.has(f) && !ALWAYS_PLAIN.has(f));
  const typed: ArticleNames = { ...written, named: { ...written.named, any: new Set([...written.named.any, ...vizzys]) } };
  const all = read([...offered(plain), ...whys.map(plain)]);
  return { written, typed, someoneIn: (learning) => shortTextsName(plain(learning), all, written) };
}
