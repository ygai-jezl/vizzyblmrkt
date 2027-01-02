import { isNotEnglish } from "@/lib/i18n/writingLanguage";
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
  /** A dash opened it, as one may open any line of a list. */
  isDashed: boolean;
}

/**
 * What can close each mark that opens one, as languages face them differently: “…”, „…“, ”…”, «…»,
 * »…«. A long dash opens what somebody says in Polish, Spanish or Russian, and only at the start of a line.
 */
const CLOSES: Readonly<Record<string, string>> = { '"': '"', "“": "”“", "”": "”“", "„": "“”", "‟": "”", "«": "»", "»": "«»", "「": "」", "『": "』", "〝": "〞〟", "＂": "＂", "‹": "›", "❝": "❞", "｢": "｣", "″": "″", "–": "–—―", "—": "–—―", "―": "–—―" };
const DASH = /[–—―]/;
/** The dash at the start of a line of a list. Somebody's words have who says them after another: "— Jedziemy do was — mówi Ida Marsh." */
const LISTED = /^[^\S\n]*[–—―](?![^–—―\n]*[–—―].*\p{Lu})/gmu;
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
      const [words, isDashed] = [line.slice(from, to), DASH.test(line[from - 1]!)];
      // Neither has the mark itself in it.
      const before = around.slice(Math.max(0, from - 1 - NEAR), from - 1).split(ENDS).at(-1)!;
      const after = around.slice(to + 1, to + 1 + NEAR).split(ENDS)[0]!;
      if (!/\p{L}/u.test(before + after)) return { words, isDashed, beside: [above(at), lines[at + 1] ?? ""] as const, hasItsLine: true };
      // “We're coming to you.” may end its sentence, and who comes next is somebody else.
      const isLast = IS_WHOLE.test(words) && /\p{L}/u.test(before) && /^\P{L}*\p{Lu}/u.test(after);
      return { words, isDashed, beside: [before, isLast ? "" : after] as const, hasItsLine: false };
    });
  });
}

/** Giving something a name, or saying what one thinks of it: "Ida calls it a “lifeline”". */
const CALLS_WORDS: ReadonlySet<string> = new Set("call calls called describes described hails hailed dubs dubbed nennt nannte nennen bezeichnet bezeichnete appelle appellent qualifie llama llaman llamó califica chiama chiamano definisce chama chamam chamou noemt noemde noemen".split(" "));
/** One of many, or as good as one, in the language where every noun has a capital: "nennt den Bus eine „Hilfe für Familien“". */
const AS_ONE = /(?:^|\s)(?:eine?[mnrs]?|als)\s*$/iu;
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
const SAID_AFTER = /^(?:고\s|\s*(?:だ?と(?!いう|いっ|いわ|よば|呼|名|題|「|『)|って|이?라고|이?라며|[，,]?[^，,。]{0,12}(?:[说說]|表示|指出|[强強][调調])))/u;
const SAID_BEFORE = /(?:[说說]|表示|指出|[强強][调調])[，,]?\s*$/u;
/** Who made it or runs it, as no one stands who says it: “A Bike for Every Village”, a book by Ida Marsh. */
const BYLINE = /^[\s,]*(?:\p{Ll}+ ){0,3}(?:by|von|de|par|por|di|door|av|af)\s/u;

/** Somebody, and nobody's name. */
const PRONOUNS: ReadonlySet<string> = new Set("he er il él we she they sie wir ich elle elles ils nous ella ellas ellos ela elas ele eles lei lui loro hij zij wij hon han hun jag ona oni ono она они вона він вони".split(" "));
const isSaying = (word: string): boolean => SAYS_WORDS.has(word) || CALLS_WORDS.has(word);
/** What says whose words they are where nobody is named: "the mayor", "our founder". "She said" doesn't, and nor can a script without small letters. */
const tellingWords = (text: string): string[] => plain(text).split(" ").filter((word) => /^\p{Ll}{4}/u.test(word) && !isSaying(word) && !PRONOUNS.has(word));

/** A capital, or a number. */
const ENDS_IN_ONE = / [\p{Lu}\p{N}][^ ]* $/u;
/** Words a title may leave in small letters, however long they are: "Stories from the Allotment". */
const SMALL_IN_TITLES: ReadonlySet<string> = new Set("about after before between from into near onto over than through under until upon with without".split(" "));
/** As a title is written, its small words apart: " A Bike for Every Village ". */
const isInCapitals = (title: string): boolean => ENDS_IN_ONE.test(title) && title.trim().split(" ").every((word) => word.length < 4 || /^[\p{Lu}\p{N}]/u.test(word) || SMALL_IN_TITLES.has(word));

interface Name {
  words: string[];
  /** It opens its sentence, so it has its capital whatever it is. */
  isFirst: boolean;
  /** It is where or when, or who was told. */
  isAside: boolean;
  /** The word after it. */
  next: string;
}
/** Nobody who says something stands after one of these: "at the Hexley Show", "on Easter Monday", "told the Hexley Gazette". */
const ASIDE = /(?<!\p{L})(?:at|in|on|of|near|during|told|am|an|auf|beim|im|à|au|aux|dans|en|sur|al|alla|nel|nella|em|na|no|op) +(?:(?:the|our|der|die|das|dem|den|la|le|les|el|los|las|il|lo|het|de) +)?$/iu;
const CAPITAL = "\\p{Lu}[\\p{L}\\p{M}'’-]*";
/** "Dr. Ida Marsh" and "J.K. Marsh" are one name. After a longer word a full stop ends a sentence. */
const NAMES = new RegExp(`${CAPITAL}(?:(?: +|(?<=(?<![\\p{L}\\p{M}])(?:\\p{L}{1,2}|Mrs))\\. *)${CAPITAL})*`, "gu");
/** What a title is the title of, right before it: "her new song, “…”", "the tour, “…”". */
const HAS_TITLE = /(?<!\p{L})(?:(?:an?|her|his|its|their|our|\p{L}+['’]s?)(?: [\p{L}\p{N}'’-]+){1,3}|the [\p{L}-]+)\s*[,\p{Pd}]\s*$/iu;
/** Whose work it is, who is in it or where: "by Ida Marsh", "Ida Marsh's". */
const MADE_BY = new RegExp(`(?<!\\p{L})(?:by|with|at|in|on|starring|featuring) (?:the |our )?${CAPITAL}(?: ${CAPITAL})*|${CAPITAL}(?: ${CAPITAL})*(?<=['’]s?)(?!\\p{L})`, "gu");
/** "In “…”, Ida Marsh tells how it began", and "In her new book “…”". */
const IS_IN_IT = /^\P{L}*in(?: \p{Ll}+){0,3}\s*$/iu;
/** What a book does: "tells of a van", "which explains how it began". */
const TELLS_OF = /^(?:which|that|who|and|tells?|told|\p{Ll}+ (?:how|why|what|when|where|that))\b/iu;
/** Each run of words with a capital: "Ida Marsh", "Hexley". A script without capitals shows none. */
const namesIn = (text: string): Name[] =>
  [...text.matchAll(NAMES)].map(({ 0: run, index }) => {
    const words = run.toLowerCase().split(/[ .]+/).map((word) => word.replace(/['’]s?$/, ""));
    let before = text.slice(Math.max(0, index - 30), index);
    while (words.length > 1 && SMALL_WORDS.has(words[0]!)) before += `${words.shift()} `;
    const next = /^\P{L}*(\p{L}+)/u.exec(text.slice(index + run.length))?.[1]?.toLowerCase() ?? "";
    return { words, isFirst: !/\p{L}/u.test(text.slice(0, index)), isAside: ASIDE.test(before) && !/['’]s?$/.test(run) && !isSaying(next), next };
  });
/** Ida is Ida Marsh, and Tom Marsh isn't: where both have a surname, both have to be there. */
const isOne = (a: readonly string[], b: readonly string[]): boolean =>
  a.length > 1 && b.length > 1 ? a.some((word, i) => i > 0 && b.some((other, j) => j > 0 && word === other && a[i - 1] === b[j - 1])) : a.some((word) => b.includes(word));

const sentencesOf = (words: string): string[] => words.split(ENDS).map((sentence) => plain(sentence).trim()).filter(Boolean);

export interface Known {
  /** The language the release is in. */
  language: string;
  company: string;
  /** All there is to go by. */
  given: string;
  /** What a person wrote of it, or has seen to. */
  said: string;
  /** Quotes somebody has agreed to. */
  agreed: ReadonlyArray<Pick<ReleaseQuote, "words" | "person" | "role">>;
}

/** Tells whether a text has words in quotation marks that nobody is known to have said. */
export function readsUnsaid({ language, company, given, said, agreed }: Known): (text: string) => boolean {
  const quoted = quotationsIn(said.replace(LISTED, ""));
  const known = [...agreed.map(({ words, person, role }) => [words, `${person}, ${role}`] as const), ...quoted.map(({ words, beside }) => [words, beside.join(" ")] as const)].map(
    ([words, by]) => ({ sentences: new Set(sentencesOf(words)), names: namesIn(by), about: tellingWords(by) }),
  );
  const ours = plain(company).split(" ");
  const all = wordsOf(given);
  const sentences = given.split("\n").flatMap((line) => line.split(ENDS));
  const inWords = sentences.map(wordsOf);
  const written = new Set(all.split(" "));
  /** Words that always have a capital, and the ones of those that stand beside another: "Ida Marsh". */
  const [capitals, named] = [0, 1].map((more) => new Set([given, ...agreed.map((by) => by.person)].flatMap(namesIn).flatMap(({ words }) => (words.length > more ? words : [])).filter((word) => !written.has(word)))) as [Set<string>, Set<string>];
  /** Whether that is a person, as far as can be told: two names, or one of somebody's two. A "Managing Director" is what the news has in small letters. */
  const isPerson = ({ words }: Name) => (words.length > 1 && !words.every((word) => written.has(word))) || named.has(words[0]!);
  /** Or a first name that says something. */
  const isSpeaker = ({ words: [word], next }: Name) => isSaying(next) && capitals.has(word!) && !PRONOUNS.has(word!);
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
    /**
     * "In Hexley on Monday she said", or a whole one with a sentence after it: "“So we're coming to
     * them.” The van is in Hexley." In "“So we're coming to them.” – a neighbour" it goes on.
     */
    const isAnybodys =
      beside.some((word, i) => PRONOUNS.has(word) && [beside[i - 1], beside[i + 1]].some((next) => next && isSaying(next))) ||
      (!isSpoken(one) && IS_WHOLE.test(one.words) && !/\p{L}/u.test(one.beside[0]) && !/^(?:\s*[\p{Pd}(]|\P{L}*\p{Ll})/u.test(one.beside[1]));
    // The surest there are: in "Am Montag sagte Anna Keller" that is the last one, and in "said Ida Marsh at the Hexley Show" the first.
    const who = [(name: Name) => isPerson(name) && !name.isAside, isSpeaker, (name: Name) => !isAnybodys && !name.isFirst && !name.isAside, (name: Name) => !isAnybodys && isPerson(name)]
      .map((is) => names.filter(is))
      .find((some) => some.length);
    const telling = tellingWords(beside.join(" "));
    /** "Tom said", and nobody has told who Tom is. */
    const isUnknown = names.some(({ next }) => isSaying(next));
    const isBy = ({ names: theirs, about }: (typeof known)[number]) => {
      if (who) return who.every((name) => theirs.some((other) => isOne(name.words, other.words)));
      return isAnybodys || (!telling.length && !isUnknown) || (about.length ? about.some((word) => telling.includes(word)) : !isSpoken(one));
    };
    return known.some((by) => sentencesOf(one.words).every((sentence) => by.sentences.has(sentence)) && isBy(by));
  };
  /** The very word before it is the same where it was given: "die Aktion Brot für alle". One like "eine" says nothing. */
  const isAfterTheSame = ({ words, beside: [before] }: Quotation) => {
    const last = wordsOf(before).trim().split(" ").at(-1)!;
    return !SMALL_WORDS.has(last.toLowerCase()) && inWords.some((sentence) => sentence.includes(` ${last}${wordsOf(words)}`));
  };
  /**
   * How the name of something stands, in any language: among the words of its sentence, or between two
   * commas. What somebody says comes after a colon or a comma, or opens the sentence and has one after
   * it, or is a sentence of its own.
   */
  const isAmongWords = (one: Quotation): boolean => {
    const [before, after] = one.beside;
    if (one.hasItsLine || IS_WHOLE.test(one.words) || isSpoken(one) || /[:：]\s*$/u.test(before)) return false;
    // In English the comma after it may stand inside the marks. In Japanese one before it says nothing: "…は2月12日、「みんなのパン」を始める".
    const [hasComma, thenComma] = [/[,،，\p{Pd}]\s*$/u.test(before), /[,،、，]\s*$/u.test(one.words) || /^\s*[,،、，\p{Pd}]/u.test(after)];
    return hasComma ? thenComma : !thenComma || /\p{L}/u.test(before);
  };
  const isByNobody = (one: Quotation): boolean => !namesBeside(one).some(isSomebody);
  const saysSo = (text: string) => plain(text).split(" ").some((word) => SAYS_WORDS.has(word));
  /** As somebody's words stand in English, and a title doesn't: "Ida Marsh said “…”", "Ida Marsh: “…”", "“…,” Ida Marsh told us". */
  const isPutInAMouth = (one: Quotation): boolean => {
    const [before, after] = one.beside;
    if (one.hasItsLine || /:\s*$/.test(before)) return isSpoken(one) || !isByNobody(one);
    if (IS_IN_IT.test(before)) return false;
    /** What comes after a comma, up to the next one. */
    const then = /[,.!?]\s*$/.test(one.words) || /^\s*[,\p{Pd}]/u.test(after) ? after.replace(/^[\s,\p{Pd}]+/u, "").split(/,|\s\p{Pd}/u)[0]! : "";
    if (saysSo(then) && !TELLS_OF.test(then)) return true;
    if (!/\p{L}/u.test(before)) return namesIn(then.replace(MADE_BY, "")).some(isSomebody);
    // What an author wrote, with no comma after it, is a book.
    const lead = plain(before.replace(/ wr[io]tes?\s*$/, "")).replace(/(?: (?:us|me|them|that))* $/, "").split(" ");
    // A word or two may be part of what somebody said: "Ruth Adeyemi said it was “Good”".
    if (SAYS_WORDS.has(lead.at(-1)!) || (plain(one.words).trim().split(" ").length < 3 && lead.some((word) => SAYS_WORDS.has(word)))) return true;
    // With a comma before it and nothing after, it is said: "Ruth Adeyemi replied, “…”". In "Ida Marsh has a new book, “…”" it isn't.
    return /[,\p{Pd}]\s*$/u.test(before) && !/\p{L}/u.test(after) && (saysSo(before) || (!isByNobody(one) && !HAS_TITLE.test(before)));
  };
  /** A scheme called “Bread for all” is its name, and "one customer called the van “a lifeline”" is what somebody thinks. */
  const isOpinion = ({ beside: [before] }: Quotation) => plain(before).trim().split(" ").slice(0, -1).some((word) => CALLS_WORDS.has(word));
  /** What a person put in quotation marks as the name of something, with or without its capitals: our scheme “Bread for all”. */
  const called = new Set(quoted.filter((one) => isAmongWords(one) && isByNobody(one) && !isOpinion(one)).map(({ words }) => plain(words)));
  /** What the news says in a sentence of its own, which is no name. A heading has no full stop. */
  const stated = new Set(sentences.filter((sentence) => IS_WHOLE.test(sentence)).map(wordsOf));
  /** A name or a title, as it was given and with nobody saying it: “Gert”, “A Bike for Every Village”. */
  const isTitle = (one: Quotation): boolean => {
    // “Who Moved the Moon?” has a mark of its own in the news too, and "“Gert!” shouted Ruth Adeyemi" is no title.
    if (/[?!]$/.test(one.words) && !given.includes(one.words)) return false;
    if (AS_ONE.test(one.beside[0]) && (isOpinion(one) || !isByNobody(one))) return false;
    const title = wordsOf(one.words);
    const isStated = stated.has(title);
    const isCapital = /^ [\p{Lu}\p{N}]/u.test(title) && all.includes(title);
    const inside = title.trim().split(" ").slice(1, -1);
    // In English it is one by its capitals. "We are in Leeds." may be a sentence of the news, and "A Bike for Every Village." has some inside it.
    if (isCapital && isInCapitals(title) && !isNotEnglish(language) && (!isStated || inside.some((word) => /^\p{Lu}.{3}/u.test(word)))) return !isPutInAMouth(one);
    if (isSpoken(one)) return false;
    // With no capitals there is only its length to go by.
    if (!/[\p{Lu}\p{Ll}]/u.test(title)) return title.length <= 12 && !isStated && isNamed(one.words, given) && isAmongWords(one);
    const isGiven = isCapital && !isStated;
    const isNobodys = isByNobody(one) || (isGiven && BYLINE.test(one.beside[1]));
    if (isGiven && isInCapitals(title)) return isNobodys || isAmongWords({ ...one, words: one.words.replace(/[?!]$/, "") });
    // “Brot für alle” is one where the very word before it is the same. So is “Rohr frei in 60 Minuten”, or what a person put in marks too, unless somebody is named beside it as more than its author.
    return isAmongWords(one) && ((isGiven && isAfterTheSame(one)) || (((isGiven && ENDS_IN_ONE.test(title)) || called.has(plain(title))) && isNobodys));
  };
  /** A line of the news's own list, that nobody is made to say. */
  const isListed = (one: Quotation): boolean => one.isDashed && !isSpoken(one) && isByNobody(one) && all.includes(wordsOf(one.words));
  return (text) => quotationsIn(text).some((one) => (one.words.match(/\p{L}/gu)?.length ?? 0) > 1 && !isSaid(one) && !isTitle(one) && !isListed(one));
}
