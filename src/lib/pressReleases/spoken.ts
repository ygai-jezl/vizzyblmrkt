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
const CLOSES: Readonly<Record<string, string>> = { '"': '"', "“": "”“", "”": "”“", "„": "“”", "‟": "”", "«": "»", "»": "«»", "「": "」", "『": "』", "〝": "〞〟", "＂": "＂", "‹": "›", "❝": "❞", "｢": "｣", "″": "″", "–": "–—―", "—": "–—―", "―": "–—―" };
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
  /** The line above it. Past an empty one, it has to lead up to it: "From our founder, Ida Marsh:". */
  const above = (at: number) => lines[at - 1]?.trim() || (lines.slice(0, at).filter((line) => line.trim()).at(-1)?.match(/^.*[:：]\s*$/u)?.[0] ?? "");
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
      if (!/\p{L}/u.test(before + after)) return { words, beside: [above(at), lines[at + 1] ?? ""] as const, hasItsLine: true };
      // “We're coming to you.” may end its sentence, and who comes next is somebody else.
      const isLast = IS_WHOLE.test(words) && /\p{L}/u.test(before) && /^\P{L}*\p{Lu}/u.test(after);
      return { words, beside: [before, isLast ? "" : after] as const, hasItsLine: false };
    });
  });
}

/** Giving something a name, or saying what one thinks of it: "Ida calls it a “lifeline”". */
const CALLS_WORDS: ReadonlySet<string> = new Set("call calls called describes described hails hailed dubs dubbed nennt nannte nennen bezeichnet bezeichnete appelle appellent qualifie llama llaman llamó califica chiama chiamano definisce chama chamam chamou noemt noemde noemen".split(" "));
/** At the start of a sentence one of these has a capital too, and looks like part of a name with the word after it: "From Monday", "Die Aktion". */
const SMALL_WORDS: ReadonlySet<string> = new Set(
  [
    "the our their this that from on in at since after before by for with until during last next every",
    "der die das dem den des ein eine einem einen einer unser unsere unserem unseren unserer ihr ihre ihrem ihren ihrer sein seine dieser diese diesem diesen dieses jeder jede jedem jeden jedes alle viele ab am an auf aus bei beim bis durch für im in mit nach ohne seit über um unter vom von vor zu zum zur letzten nächsten",
    "le la les un une des du de dans en sur au aux pour avec chez depuis dès notre nos el los las una del al con para por desde nuestro nuestra",
    "il lo gli dal nel nella da per nostro nostra os as um uma no na em do nosso nossa het een van op bij voor met vanaf sinds onze",
  ]
    .join(" ")
    .split(" "),
);

/** Somebody saying it, in Arabic, which the other list leaves out. */
const ARABIC_SAYS: ReadonlySet<string> = new Set("قال قالت وقال وقالت يقول تقول أضاف أضافت وأضاف وأضافت أكد أكدت وأكد وأكدت صرح صرحت أوضح أوضحت وأوضح وأوضحت".split(" "));
/** And where words have no spaces: 「…」と話す, “…”라고, “…”张伟说, 张伟说“…”. The name of something has という店 after it, or another name: 「…」と「…」. */
const SAID_AFTER = /^\s*(?:だ?と(?!いう|いっ|いわ|よば|呼|名|題|「|『)|って|이?라고|이?라며|[，,]?[^，,。]{0,12}(?:[说說]|表示|指出|[强強][调調]))/u;
const SAID_BEFORE = /(?:[说說]|表示|指出|[强強][调調])[，,]?\s*$/u;
/** Who made it, as no one stands who says it: “A Bike for Every Village”, by Ida Marsh. */
const BYLINE = /^[\s,]*(?:by|von|de|par|por|di|door|av|af)\s/u;

/** The ones as long as a name or a word that tells something. */
const PRONOUNS: ReadonlySet<string> = new Set("she they sie wir ich elle elles ils nous ella ellas ellos ela elas ele eles lei lui loro hij zij wij hon han hun jag ona oni ono она они вона він вони".split(" "));
const isSaying = (word: string): boolean => SAYS_WORDS.has(word) || CALLS_WORDS.has(word);
/** What says whose words they are where nobody is named: "the mayor", "our founder". "She said" doesn't, and nor can a script without small letters. */
const tellingWords = (text: string): string[] => plain(text).split(" ").filter((word) => /^\p{Ll}{4}/u.test(word) && !isSaying(word) && !PRONOUNS.has(word));

/** A capital, or a number. */
const ENDS_IN_ONE = / [\p{Lu}\p{N}][^ ]* $/u;
/** As a title is written, its short words apart: " A Bike for Every Village ". */
const isInCapitals = (title: string): boolean => ENDS_IN_ONE.test(title) && title.trim().split(" ").every((word) => word.length < 4 || /^[\p{Lu}\p{N}]/u.test(word));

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
    while (words.length > 1 && SMALL_WORDS.has(words[0]!)) words.shift();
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
    ([words, by]) => ({ sentences: new Set(sentencesOf(words)), names: namesIn(by), about: tellingWords(by) }),
  );
  const ours = plain(company).split(" ");
  const all = wordsOf(given);
  const sentences = given.split("\n").flatMap((line) => line.split(ENDS));
  const written = new Set(all.split(" "));
  /** Words that always have a capital, and the ones of those that stand beside another: "Ida Marsh". */
  const [capitals, named] = [0, 1].map((more) => new Set([given, ...agreed.map((by) => by.person)].flatMap(namesIn).flatMap(({ words }) => (words.length > more ? words : [])).filter((word) => !written.has(word)))) as [Set<string>, Set<string>];
  /** Whether that is a person, as far as can be told: two names, or one of somebody's two. */
  const isPerson = ({ words: [word, ...more] }: Name) => more.length > 0 || named.has(word!);
  /** Or a first name that says something. */
  const isSpeaker = ({ words: [word], next }: Name) => isSaying(next) && capitals.has(word!);
  const isSomebody = (name: Name) => isPerson(name) || isSpeaker(name);
  const namesBeside = ({ words, beside: [before, after] }: Quotation): Name[] =>
    [...namesIn(before), ...namesIn(after).map((name) => ({ ...name, isFirst: name.isFirst && IS_WHOLE.test(words) }))].filter((name) => !name.words.every((word) => ours.includes(word)));

  const isSpoken = ({ beside: [before, after] }: Quotation) => plain(`${before} ${after}`).split(" ").some((word) => SAYS_WORDS.has(word) || ARABIC_SAYS.has(word)) || SAID_BEFORE.test(before) || SAID_AFTER.test(after);
  /**
   * Whole sentences of what one person said, and nobody else beside them. Where nobody is named, "the
   * mayor" may be another one, and "as the founder put it" shares a word with who said it. "She said"
   * may be anybody.
   */
  const isSaid = (one: Quotation): boolean => {
    const names = namesBeside(one);
    const beside = plain(one.beside.join(" ")).split(" ");
    /** "In Hexley on Monday she said", or a whole one with a sentence after it: "“So we're coming to them.” The van is in Hexley." */
    const isAnybodys =
      beside.some((word, i) => PRONOUNS.has(word) && [beside[i - 1], beside[i + 1]].some((next) => next && isSaying(next))) || (!isSpoken(one) && IS_WHOLE.test(one.words) && !/\p{L}/u.test(one.beside[0]));
    // The surest there are: in "Am Montag sagte Anna Keller" that is the last one.
    const who = [isPerson, isSpeaker, (name: Name) => !isAnybodys && !name.isFirst].map((is) => names.filter(is)).find((some) => some.length);
    const telling = tellingWords(beside.join(" "));
    /** "Tom said", and nobody has told who Tom is. */
    const isUnknown = names.some(({ words: [word], next }) => word!.length > 2 && isSaying(next));
    const isBy = ({ names: theirs, about }: (typeof known)[number]) => {
      if (who) return who.every((name) => theirs.some((other) => isOne(name.words, other.words)));
      return isAnybodys || (!telling.length && !isUnknown) || (about.length ? about.some((word) => telling.includes(word)) : !isSpoken(one));
    };
    return known.some((by) => sentencesOf(one.words).every((sentence) => by.sentences.has(sentence)) && isBy(by));
  };
  /** The very word before it is the same where it was given: "die Aktion Brot für alle". */
  const isAfterTheSame = ({ words, beside: [before] }: Quotation) => sentences.some((sentence) => wordsOf(sentence).includes(` ${wordsOf(before).trim().split(" ").at(-1)}${wordsOf(words)}`));
  /**
   * How the name of something stands, in any language: among the words of its sentence, or between two
   * commas. What somebody says comes after a colon or a comma, or opens the sentence and has one after
   * it, or is a sentence of its own.
   */
  const isAmongWords = (one: Quotation): boolean => {
    const [before, after] = one.beside;
    if (one.hasItsLine || IS_WHOLE.test(one.words) || isSpoken(one) || /[:：\p{Pd}]\s*$/u.test(before)) return false;
    // In English the comma after it may stand inside the marks. In Japanese one before it says nothing: "…は2月12日、「みんなのパン」を始める".
    const [hasComma, thenComma] = [/[,،，]\s*$/u.test(before), /[,،、，]\s*$/u.test(one.words) || /^\s*[,،、，\p{Pd}]/u.test(after)];
    return hasComma ? thenComma : !thenComma || /\p{L}/u.test(before);
  };
  const isByNobody = (one: Quotation): boolean => !namesBeside(one).some(isSomebody);
  /** A scheme called “Bread for all” is its name, and "one customer called the van “a lifeline”" is what somebody thinks. */
  const isOpinion = ({ beside: [before] }: Quotation) => plain(before).trim().split(" ").slice(0, -1).some((word) => CALLS_WORDS.has(word));
  /** What a person put in quotation marks as the name of something, with or without its capitals: our scheme “Bread for all”. */
  const called = new Set(quotationsIn(said).filter((one) => isAmongWords(one) && isByNobody(one) && !isOpinion(one)).map(({ words }) => plain(words)));
  /** What the news says in a sentence of its own, which is no name. A heading has no full stop. */
  const stated = new Set(sentences.filter((sentence) => IS_WHOLE.test(sentence)).map(wordsOf));
  /** A name or a title, as it was given and with nobody saying it: “Gert”, “A Bike for Every Village”. */
  const isTitle = (one: Quotation): boolean => {
    if (isSpoken(one)) return false;
    const title = wordsOf(one.words);
    // With no capitals there is only its length to go by.
    if (!/[\p{Lu}\p{Ll}]/u.test(title)) return title.length <= 12 && isNamed(one.words, given) && isAmongWords(one);
    const isGiven = /^ [\p{Lu}\p{N}]/u.test(title) && all.includes(title) && !stated.has(title);
    if (isGiven && isInCapitals(title)) {
      const [before, after] = one.beside;
      // In American English the full stop of its sentence stands inside the marks.
      const words = /\p{L}/u.test(before) && !/\p{L}/u.test(after) ? one.words.replace(/\.$/, "") : one.words;
      return isAmongWords({ ...one, words }) || isByNobody(one) || BYLINE.test(after);
    }
    // “Brot für alle” is one where the very word before it is the same. So is “Rohr frei in 60 Minuten”, or what a person put in marks too, unless somebody is named beside it.
    return isAmongWords(one) && ((isGiven && isAfterTheSame(one)) || (((isGiven && ENDS_IN_ONE.test(title)) || called.has(plain(title))) && isByNobody(one)));
  };
  return (text) => quotationsIn(text).some((one) => (one.words.match(/\p{L}/gu)?.length ?? 0) > 1 && !isSaid(one) && !isTitle(one));
}
