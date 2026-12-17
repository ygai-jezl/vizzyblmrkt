/**
 * The words in a brand's intros that may name someone (Work task 32, piece 2), so intro learning
 * can take them out before a model sees the intros and refuse a learned rule or example that still
 * holds one. The edits learner and the one writer both use it, on the same intros, so the learner
 * never adopts what the writer would refuse. Pure: safe anywhere.
 *
 * A word may name someone when it is written with a capital where a sentence doesn't call for one
 * ("Tom suggested", "I loved Balderton's note on Monzo"). At the start of a sentence, a line or an
 * email's subject a capital tells nothing, so a word there counts only when the intros never write
 * it in lower case ("Priya" on its own line does, "Thanks" doesn't). Words everyone capitalises
 * (I, the days and months, LinkedIn) and the plain words a sentence or a rule starts with never
 * count. Firms and introducers come from the person's own fields: every distinctive word of the
 * Firm, and each capitalised word of Route in.
 *
 * It is a net, not a proof: a name typed in lower case only, or one that is also an everyday word
 * at the start of a sentence, can slip through. The person's own name and address go by
 * identityScrubber, in any case, before this runs.
 */

/** Letters, with their marks: a word. Digits and apostrophes split words ("Balderton's" is "Balderton" and "s"). */
const WORD = /\p{L}[\p{L}\p{M}]*/gu;

/** A word as it is compared: no accents, no case. */
export const foldWord = (word: string): string => word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Written with a capital and at least one small letter: "Tom", "LinkedIn", "McKay". Not "AI", not "I". */
const capitalised = (word: string) => /^\p{Lu}/u.test(word) && /\p{Ll}/u.test(word);
const lowerCase = (word: string) => word === word.toLowerCase() && word !== word.toUpperCase();

/**
 * Words that name nobody however they are written: greetings and sign offs, the small words, the
 * plain words a sentence or a rule starts with, the days and most months, and the raise's own words.
 * A word that is also a common first name (May, Will, Mark, Hope) is left off on purpose: at the
 * start of a sentence it still passes when the intros use it in lower case, and in the middle of
 * one its capital says it is a name.
 */
const COMMON = new Set(
  (
    "hi hello hey dear morning afternoon evening thanks thank cheers best regards warm warmly kind sincerely yours all team folks everyone " +
    "me my mine we us our ours you your he him his she her hers they them their theirs it its this that these those there here " +
    "what which who whom whose when where why how if so but and or nor yet as at by for from in into of off on onto out over to up with without " +
    "about above after again against before below between both during each few further just more most no not now once only other same some such " +
    "than then too very can could did do does doing done had has have having is are was were be been being am would shall should might must " +
    "also any another anyone anything because even ever every given however indeed instead let lets like many much never next none often perhaps " +
    "please quite rather really since still sure though through thus together until upon usually via whether while within yes ok okay well " +
    "following quick great good glad happy excited hoping looking keen lovely nice love loved enjoyed saw noticed came come coming reaching reach " +
    "writing write wanted want wondering open keep say mention lead end ask name use start close add cut avoid make give show put share offer " +
    "sign refer link note state explain tell include drop skip swap try aim focus frame highlight address reference personalise personalize " +
    "stick limit match finish begin mirror point call cite prefer replace remove trim shorten stay quote spell sum summarise summarize tie connect " +
    "introduce introducing introduction intro intros attached attaching find found see seen get got go going know knowing think thought " +
    "monday tuesday wednesday thursday friday saturday sunday january february april june july august september october november december " +
    "linkedin email subject re fwd fw ps series seed pre round raise raising deck founder founders investor investors one two three"
  ).split(" "),
);

/** Words in a firm's name that name no one firm: dropped from the Firm field, so "the fund" stays a plain phrase. */
const FIRM_GENERIC = new Set(
  "the and of a an seed pre fund funds capital ventures venture vc partners partner investments investment invest investors holdings group management angels angel labs lab llp ltd inc llc lp gp family office trust advisors advisers equity growth global asset assets syndicate network club studio foundation associates company co".split(
    " ",
  ),
);

/** A firm's words that could name it: its words, less the generic ones ("Meadow Seed Fund" gives "meadow"). */
export function firmWords(firm: string): string[] {
  return (firm.match(WORD) ?? []).filter((w) => w.length >= 2 && !FIRM_GENERIC.has(foldWord(w))).map(foldWord);
}

/** Route in's words that could name the introducer: each one written with a capital ("Intro via Sam Lee" gives "sam" and "lee"). */
export function routeWords(route: string): string[] {
  return (route.match(WORD) ?? []).filter((w) => w.length >= 2 && capitalised(w) && !COMMON.has(foldWord(w)) && !FIRM_GENERIC.has(foldWord(w))).map(foldWord);
}

/** Links, addresses and handles, taken out before words are read: a link's lower case "acme" says nothing about "Acme". */
const NOT_WORDS = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+|(?<![\w.])@\S+|\b[\w-]+(?:\.[\w-]+)+\b/gi;

/** One side of an intro: an email's subject and body, or a note's body. */
export interface IntroSide {
  subject?: string;
  body: string;
}

/** Whether the word at `at` in `line` starts a sentence: nothing before it on the line, or a full stop, question or exclamation mark, colon or semicolon. */
function atStart(line: string, at: number): boolean {
  const before = line
    .slice(0, at)
    .replace(/[\s"'“”‘’()[\]*•>-]+$/u, "")
    .trimEnd();
  return before === "" || /[.!?:;]$/.test(before);
}

/**
 * The words in these intros that may name someone, folded. A word with a capital in the middle of a
 * sentence counts unless it is a COMMON word; at the start of a sentence, a line or in a subject it
 * counts only when the intros never write it in lower case.
 */
export function namedWords(sides: readonly IntroSide[]): Set<string> {
  const lower = new Set<string>();
  const sure = new Set<string>();
  const unsure = new Set<string>();
  const read = (text: string, anywhereUnsure: boolean) => {
    for (const line of text.replace(NOT_WORDS, " ").split("\n")) {
      for (const m of line.matchAll(WORD)) {
        const word = m[0];
        if (word.length < 2) continue;
        const f = foldWord(word);
        if (lowerCase(word)) {
          lower.add(f);
          continue;
        }
        if (!capitalised(word) || COMMON.has(f)) continue;
        (anywhereUnsure || atStart(line, m.index) ? unsure : sure).add(f);
      }
    }
  };
  for (const side of sides) {
    if (side.subject) read(side.subject, true);
    read(side.body, false);
  }
  for (const f of unsure) if (!lower.has(f)) sure.add(f);
  return sure;
}

/** The text with every word in `named` that is written with a capital put as `[name]`. */
export function markNamed(text: string, named: ReadonlySet<string>): string {
  if (named.size === 0) return text;
  return text.replace(WORD, (word) => (capitalised(word) && named.has(foldWord(word)) ? "[name]" : word));
}

/** Whether a learned rule or example holds a word in `named` written with a capital ("Mention Tom first" does, "keep the point short" doesn't). */
export function holdsNamed(text: string, named: ReadonlySet<string>): boolean {
  if (named.size === 0) return false;
  for (const m of text.matchAll(WORD)) if (capitalised(m[0]) && named.has(foldWord(m[0]))) return true;
  return false;
}
