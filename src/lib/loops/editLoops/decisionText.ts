import { articleNames, articleNamesSomeone, opened, type ArticleNames } from "./articleText";
import { folded, withoutJoined, wordsIn } from "./pullText";

/**
 * How a decision's words are read for names (Work task 54), before ./articleText.ts takes them out.
 * An option is a few words and why is often a few more, so the word that opens one may be all there
 * is to learn from ("Price matters more", "Postcards"). So what a model reads is taken like this:
 *
 * - a capital that opens a line or a sentence says nothing, unless the next word has one too
 *   ("Swift Vans", "Daniel Mensah");
 * - a word Vizzy writes with a capital anywhere else is a name, and goes from why however it is
 *   typed, as a person types in a hurry ("we know harbour post better");
 * - but not one that Vizzy writes in lower case as well ("Flat Fee", beside "a flat fee"). A person's
 *   own lower case proves nothing.
 *
 * In doubt a plain word stays, so a name that only opens a sentence or is an option by itself
 * ("Daniel") goes through, and so do a firm in capitals ("DHL") and one of plain words typed in lower
 * case ("first round"). A learning is held to more, as every member reads it and it outlives the
 * task: it is refused when it has, with a capital inside a sentence, a word that these only ever
 * write with one. Pure.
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

/** The names in these decisions; `terms`, the brand's own, stay, and `people`, a team by name, go however they are written. */
export function decisionNames(decisions: readonly DecisionWords[], terms: readonly string[], people: readonly string[]): DecisionNames {
  const lower = decisions.flatMap((d) => [d.question, ...d.options, d.reason]).flatMap((t) => wordsIn(withoutJoined(t, "all")).filter((w) => w === w.toLowerCase()));
  const plain = new Set(lower.map(folded));
  const read = (texts: readonly string[]): ArticleNames => {
    const names = articleNames(texts, terms, people);
    return { ...names, named: { ...names.named, cap: new Set([...names.named.cap].filter((w) => !plain.has(w))) } };
  };
  // An option is read inside a sentence, where two plain words with capitals are a name ("First Round").
  const offered = (as: (t: string) => string) => decisions.flatMap((d) => [as(d.question), ...d.options.map((o) => `The option is ${as(o)}.`), as(d.reason)]);
  const whys = decisions.flatMap((d) => d.why ?? []);
  const written = read([...offered(opened), ...whys.map(opened)]);
  const any = new Set([...read(offered(opened)).named.cap].filter((w) => !w.includes(" ")));
  const all = read([...offered((t) => t), ...whys]);
  return { written, typed: { ...written, named: { ...written.named, any } }, someoneIn: (learning) => articleNamesSomeone(opened(learning), all) };
}
