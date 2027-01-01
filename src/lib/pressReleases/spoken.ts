import { SAYS_WORDS, singleQuoted } from "@/lib/sites/vizzy/floor";
import { isNamed, NO_SPACES, plain, wordsOf } from "./given";
import type { ReleaseQuote } from "./types";

/**
 * Words in quotation marks in a release's paragraphs, where no box asks anybody to agree to them. An
 * AI may put some there only when they are known to have been said: somebody agreed to them as a
 * quote, or a person wrote them down, in quotation marks there too and beside the same name. Any
 * others are marked for somebody to check (hold.ts). In the trials of 1 January 2027 none of 146
 * answers had any, so this can be strict. Pure.
 */

interface Quotation {
  words: string;
  /** What stands before and after it in its sentence, which says whose words they are. */
  beside: readonly [before: string, after: string];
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
      const before = around.slice(Math.max(0, from - NEAR), from).split(ENDS).at(-1)!;
      const after = around.slice(to, to + NEAR).split(ENDS)[0]!;
      // On a line of its own, the line before or after it says whose words they are.
      if (!/\p{L}/u.test(before + after)) return { words, beside: [lines[at - 1] ?? "", lines[at + 1] ?? ""] as const };
      // “We're coming to you.” may end its sentence, and who comes next is somebody else.
      const isLast = IS_WHOLE.test(words) && /\p{L}/u.test(before) && /^\P{L}*\p{Lu}/u.test(after);
      return { words, beside: [before, isLast ? "" : after] as const };
    });
  });
}

const CAPITAL = "\\p{Lu}[\\p{L}\\p{M}'’-]*";
const NAMES = new RegExp(`${CAPITAL}(?:[ .]+${CAPITAL})*`, "gu");
/** The first word of a sentence, when no other name follows it. It has its capital whatever it is. */
const FIRST = new RegExp(`^[^\\p{L}]*${CAPITAL}(?![\\p{L}\\p{M}'’-]| *\\p{Lu})`, "u");
/** Each run of words with a capital: "Ida Marsh", "Hexley". A script without capitals shows none. */
const namesIn = (text: string): string[][] => (text.match(NAMES) ?? []).map((run) => run.toLowerCase().split(/[ .]+/).map((word) => word.replace(/['’]s?$/, "")));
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
  /** Part of a name: with a capital beside another one, and never without. */
  const named = new Set([given, ...agreed.map((by) => by.person)].flatMap(namesIn).flatMap((name) => (name.length > 1 ? name : [])).filter((word) => !written.has(word)));
  const withoutFirst = (text: string) => text.replace(FIRST, (first) => (named.has(namesIn(first)[0]![0]!) ? first : ""));

  /** Whole sentences of what one person said, and nobody else named beside them. */
  const isSaid = ({ words, beside: [before, after] }: Quotation): boolean => {
    const names = namesIn([withoutFirst(before), IS_WHOLE.test(words) ? withoutFirst(after) : after].join(" , ")).filter((name) => !name.every((word) => ours.includes(word)));
    return known.some((by) => sentencesOf(words).every((sentence) => by.sentences.has(sentence)) && (!names.length || names.some((name) => by.names.some((other) => isOne(name, other)))));
  };
  /** A name or a title, as it was given and with nobody saying it: “Gert”, “A Bike for Every Village”. */
  const isTitle = ({ words, beside }: Quotation): boolean => {
    if (plain(beside.join(" ")).split(" ").some((word) => SAYS_WORDS.has(word))) return false;
    const title = wordsOf(words);
    if (!/[\p{Lu}\p{Ll}]/u.test(title)) return title.length <= 12 && isNamed(words, given);
    return /^ [\p{Lu}\p{N}](?:.* [\p{Lu}\p{N}])?[^ ]* $/u.test(title) && all.includes(title);
  };
  return (text) => quotationsIn(text).some((one) => (one.words.match(/\p{L}/gu)?.length ?? 0) > 1 && !isSaid(one) && !isTitle(one));
}
