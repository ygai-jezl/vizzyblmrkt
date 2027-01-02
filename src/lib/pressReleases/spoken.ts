import { SAYS_WORDS, singleQuoted } from "@/lib/sites/vizzy/floor";
import { isNamed, NO_SPACES, plain, wordsOf } from "./given";
import type { ReleaseQuote } from "./types";

/**
 * Words in quotation marks in a release's paragraphs, where no box asks anybody to agree to them. An
 * AI may put some there only when they are known to have been said: somebody agreed to them as a
 * quote, or a person wrote them down, in quotation marks there too and beside the same name. Any
 * others are marked for somebody to check (hold.ts), except the name of something: a campaign, a
 * book. In the trials of 1 January 2027 none of 146 answers had any, so this can be strict. Pure.
 */

interface Quotation {
  words: string;
  /** What stands before and after it in its sentence, or in the lines beside it where it has one to itself. It says whose words they are. */
  beside: readonly [before: string, after: string];
  hasItsLine: boolean;
}

/**
 * What can close each mark that opens one, as languages face them differently: “…”, „…“, ”…”, «…»,
 * »…«. A long dash opens what somebody says in Polish, Spanish or Russian, and only at the start of a line.
 */
const CLOSES: Readonly<Record<string, string>> = { '"': '"', "“": "”“", "”": "”“", "„": "“”", "‟": "”", "«": "»", "»": "«»", "「": "」", "『": "』", "〝": "〞〟", "＂": "＂", "–": "–—―", "—": "–—―", "―": "–—―" };
const DASH = /[–—―]/;
const SINGLE = /['‘’‚]/;
/** Where one sentence ends and the next may start. */
const ENDS = /(?<=[.!?…]["'“”’»]?)\s+|(?<=[。！？])/u;
/** Words that are a sentence to their end. */
const IS_WHOLE = /[.!?…。！？]\s*$/u;
/** As far as a sentence is read from a quotation in it. */
const NEAR = 500;

/** Each run of words in quotation marks. One left open goes on to the end of its line. */
function quotationsIn(text: string): Quotation[] {
  // Two single marks are written for a double one.
  const lines = text.replace(/''|‘‘|’’/g, '"').split("\n");
  return lines.flatMap((line, at) => {
    const spans: Array<readonly [from: number, to: number]> = [];
    /** The line with what is in quotation marks blanked out, so that only a full stop at the end of it can end a sentence here. */
    const without = () => {
      let [out, done] = ["", 0];
      for (const [from, to] of spans.sort(([a], [b]) => a - b)) {
        const words = line.slice(from, to);
        out += line.slice(done, from) + "\0".repeat(Math.max(0, words.length - 1)) + (words && (IS_WHOLE.test(words) ? "." : "\0"));
        done = to;
      }
      return out + line.slice(done);
    };
    for (let i = 0; i < line.length; i++) {
      const closes = CLOSES[line[i]!];
      // After a digit it is an inch, as in 12" wheels.
      if (!closes || (DASH.test(line[i]!) ? line.slice(0, i).trim() : /\p{Nd}/u.test(line[i - 1] ?? ""))) continue;
      const from = i + 1;
      for (i = from; i < line.length && !closes.includes(line[i]!); ) i++;
      spans.push([from, i]);
    }
    const rest = without();
    let next = 0;
    for (const words of singleQuoted(rest)) {
      let from = rest.indexOf(words, next);
      while (from > 0 && !SINGLE.test(rest[from - 1]!)) from = rest.indexOf(words, from + 1);
      next = from + words.length;
      // One left open is an apostrophe far more often ('t Hof), and so is one inside a word (п'ять).
      const inWord = /\p{L}/u.test(rest[from - 2] ?? "") && !NO_SPACES.test(rest[from - 2]!);
      if (SINGLE.test(rest[next] ?? "") && !inWord) spans.push([from, next]);
    }
    const around = without();
    return spans.map(([from, to]) => {
      const words = line.slice(from, to);
      // Neither has the mark itself in it.
      const before = around.slice(Math.max(0, from - 1 - NEAR), from - 1).split(ENDS).at(-1)!;
      const after = around.slice(to + 1, to + 1 + NEAR).split(ENDS)[0]!;
      if (!/\p{L}/u.test(before + after)) return { words, beside: [lines[at - 1] ?? "", lines[at + 1] ?? ""] as const, hasItsLine: true };
      // “We're coming to you.” may end its sentence, and who comes next is somebody else.
      const isLast = IS_WHOLE.test(words) && /\p{L}/u.test(before) && /^\P{L}*\p{Lu}/u.test(after);
      return { words, beside: [before, isLast ? "" : after] as const, hasItsLine: false };
    });
  });
}

/** Giving something a name, or saying what one thinks of it: "Ida calls it a “lifeline”". */
const CALLS_WORDS: ReadonlySet<string> = new Set("call calls called describes described hails hailed dubs dubbed nennt nannte nennen bezeichnet bezeichnete appelle appellent qualifie llama llaman llamó califica chiama chiamano definisce chama chamam chamou noemt noemde noemen".split(" "));
/** German gives every noun a capital, so at the start of a sentence one of these and a noun look like a name: "Die Aktion", "Ab März". */
const BEFORE_A_NOUN: ReadonlySet<string> = new Set("der die das dem den des ein eine einem einen einer unser unsere unserem unseren unserer ihr ihre ihrem ihren ihrer sein seine dieser diese diesem diesen dieses jeder jede jedem jeden jedes alle viele ab am an auf aus bei beim bis durch für im in mit nach ohne seit über um unter vom von vor zu zum zur".split(" "));

interface Name {
  words: string[];
  /** It opens its sentence, so it has its capital whatever it is. */
  isFirst: boolean;
  /** The word after it. */
  next: string;
}
const CAPITAL = "\\p{Lu}[\\p{L}\\p{M}'’-]*";
/** "Dr. Ida Marsh" and "J.K. Marsh" are one name. After a longer word a full stop ends a sentence. */
const NAMES = new RegExp(`${CAPITAL}(?:(?: +|(?<=(?<![\\p{L}\\p{M}])(?:\\p{L}{1,2}|Mrs))\\. *)${CAPITAL})*`, "gu");
/** Each run of words with a capital: "Ida Marsh", "Hexley". A script without capitals shows none. */
const namesIn = (text: string): Name[] =>
  [...text.matchAll(NAMES)].map(({ 0: run, index }) => {
    const words = run.toLowerCase().split(/[ .]+/).map((word) => word.replace(/['’]s?$/, ""));
    while (words.length > 1 && BEFORE_A_NOUN.has(words[0]!)) words.shift();
    return { words, isFirst: !/\p{L}/u.test(text.slice(0, index)), next: /^\P{L}*(\p{L}+)/u.exec(text.slice(index + run.length))?.[1]?.toLowerCase() ?? "" };
  });
/** Ida is Ida Marsh, and Tom Marsh isn't: where both have a surname, both have to be there. */
const isOne = (a: readonly string[], b: readonly string[]): boolean =>
  a.length > 1 && b.length > 1 ? a.some((word, i) => i > 0 && b.some((other, j) => j > 0 && word === other && a[i - 1] === b[j - 1])) : a.some((word) => b.includes(word));

const sentencesOf = (words: string): string[] => words.split(ENDS).map((sentence) => plain(sentence).trim()).filter(Boolean);

export interface Known {
  company: string;
  /** All there is to go by. */
  given: string;
  /** What a person wrote of it, or has seen to. */
  said: string;
  /** Quotes somebody has agreed to. */
  agreed: ReadonlyArray<Pick<ReleaseQuote, "words" | "person" | "role">>;
}

/** Tells whether a text has words in quotation marks that nobody is known to have said. */
export function readsUnsaid({ company, given, said, agreed }: Known): (text: string) => boolean {
  const known = [...agreed.map(({ words, person, role }) => [words, `${person}, ${role}`] as const), ...quotationsIn(said).map(({ words, beside }) => [words, beside.join(" ")] as const)].map(
    ([words, by]) => ({ sentences: new Set(sentencesOf(words)), names: namesIn(by) }),
  );
  const ours = plain(company).split(" ");
  const all = wordsOf(given);
  const written = new Set(all.split(" "));
  /** Words that always have a capital, and the ones of those that stand beside another: "Ida Marsh". */
  const [capitals, named] = [0, 1].map((more) => new Set([given, ...agreed.map((by) => by.person)].flatMap(namesIn).flatMap(({ words }) => (words.length > more ? words : [])).filter((word) => !written.has(word)))) as [Set<string>, Set<string>];
  /** Whether that is a person, as far as can be told: two names, one of somebody's two, or a first name that says something. */
  const isSomebody = ({ words: [word, ...more], next }: Name) => more.length > 0 || named.has(word!) || (capitals.has(word!) && (SAYS_WORDS.has(next) || CALLS_WORDS.has(next)));
  const namesBeside = ({ words, beside: [before, after] }: Quotation): Name[] =>
    [...namesIn(before), ...namesIn(after).map((name) => ({ ...name, isFirst: name.isFirst && IS_WHOLE.test(words) }))].filter((name) => !name.words.every((word) => ours.includes(word)));

  /** Whole sentences of what one person said, and nobody else named beside them. */
  const isSaid = (one: Quotation): boolean => {
    const names = namesBeside(one).filter((name) => !name.isFirst || isSomebody(name));
    const people = names.filter(isSomebody);
    const who = people.length ? people : names;
    return known.some((by) => sentencesOf(one.words).every((sentence) => by.sentences.has(sentence)) && (!who.length || who.some((name) => by.names.some((other) => isOne(name.words, other.words)))));
  };
  const isSpoken = ({ beside }: Quotation) => plain(beside.join(" ")).split(" ").some((word) => SAYS_WORDS.has(word));
  /** The very word before it is the same where it was given: "die Aktion Brot für alle". */
  const isAfterTheSame = ({ words, beside: [before] }: Quotation) => all.includes(` ${wordsOf(before).trim().split(" ").at(-1)}${wordsOf(words)}`);
  /**
   * How the name of something stands, in any language: among the words of its sentence, or between two
   * commas, with nobody named beside it. What somebody says comes after a colon or a comma, or opens
   * the sentence and has one after it, or is a sentence of its own.
   */
  const isAmongWords = (one: Quotation): boolean => {
    const [before, after] = one.beside;
    if (one.hasItsLine || IS_WHOLE.test(one.words) || isSpoken(one) || /[:：\p{Pd}]\s*$/u.test(before)) return false;
    // In English the comma after it may stand inside the marks.
    const [hasComma, thenComma] = [/[,،、，]\s*$/u.test(before), /[,،、，]\s*$/u.test(one.words) || /^\s*[,،、，\p{Pd}]/u.test(after)];
    if (hasComma ? !thenComma : thenComma && !/\p{L}/u.test(before)) return false;
    // A noun of its own may have a capital: "die Aktion" is nobody.
    return !namesBeside({ ...one, beside: [isAfterTheSame(one) ? before.replace(/\S+\s*$/, "") : before, after] }).some(isSomebody);
  };
  /** What a person put in quotation marks as the name of something, with or without its capitals: our scheme “Bread for all”. */
  const called = new Set(quotationsIn(said).filter(isAmongWords).map(({ words }) => plain(words)));
  /** A name or a title, as it was given and with nobody saying it: “Gert”, “A Bike for Every Village”. */
  const isTitle = (one: Quotation): boolean => {
    if (isSpoken(one)) return false;
    const title = wordsOf(one.words);
    if (!/[\p{Lu}\p{Ll}]/u.test(title)) return title.length <= 12 && isNamed(one.words, given);
    const isCalled = called.has(plain(title));
    if (!/^ [\p{Lu}\p{N}]/u.test(title) || !all.includes(title)) return isCalled && isAmongWords(one);
    // With a capital at its start alone, “Brot für alle” is one where a person put it in marks too, or where the very word before it is the same.
    return / [\p{Lu}\p{N}][^ ]* $/u.test(title) || (isAmongWords(one) && (isCalled || isAfterTheSame(one)));
  };
  return (text) => quotationsIn(text).some((one) => (one.words.match(/\p{L}/gu)?.length ?? 0) > 1 && !isSaid(one) && !isTitle(one));
}
