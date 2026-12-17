/**
 * The words in a brand's intros that may name someone (Work task 32, piece 2), so intro learning
 * can take them out before a model sees the intros and refuse a learned rule or example that still
 * holds one. The edits learner and the one writer both use it, on the same intros, so the learner
 * never adopts what the writer would refuse. Pure: safe anywhere.
 *
 * A word may name someone when it is written with a capital where a sentence doesn't call for one
 * ("Tom suggested", "I loved Balderton's note on Monzo"), or stands on a line of its own with at
 * most two others, as a sign off's name does ("Priya"). At the start of a sentence (after a
 * greeting's comma too) or in an email's subject a capital tells nothing, so a word there counts
 * only when the intros never write it in lower case. Words everyone capitalises (I, most months,
 * LinkedIn) and the plain words a sentence or a rule starts with never count on their own. Two or
 * more capitalised words together in the middle of a sentence count as a name even when each is a
 * plain word ("First Round").
 *
 * Firms and introducers come from the person's own fields: the Firm's distinctive words and Route
 * in's capitalised words, taken out in any case by an identityScrubber (so "firstminute" and a firm
 * in a script without capitals go too), and the Firm's whole name as a phrase.
 *
 * It is a net, not a proof: a third person's name typed in lower case only, or one that is also a
 * plain word at the start of a sentence, can slip through. The person's own name and address go by
 * identityScrubber, in any case, before this runs.
 */

/**
 * A word: letters with their marks, and an apostrophe inside it ("Don't", "O'Brien"). Digits split
 * words.
 */
const WORD = /\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*/gu;
/** A possessive or "is" ending, taken off before a word is read: "Balderton's" is read as "Balderton". */
const S_ENDING = /['’]s$/i;
/** A contraction's ending: "Don't", "I'm", "we're", "you'll" are never names. */
const CONTRACTION = /['’](?:t|re|ve|ll|d|m)$/i;
/** Scripts written without spaces, where a name is found inside a run of text, not as a word of its own. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** A word as it is compared: no accents, no case. */
export const foldWord = (word: string): string => word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Written with a capital and at least one small letter: "Tom", "LinkedIn", "McKay". Not "AI", not "I". */
const capitalised = (word: string) => /^\p{Lu}/u.test(word) && /\p{Ll}/u.test(word);
const lowerCase = (word: string) => word === word.toLowerCase() && word !== word.toUpperCase();
/** In a script without capitals (Arabic, Hebrew, Devanagari, Chinese…): a capital can't tell a name there. */
const caseless = (word: string) => word.toLowerCase() === word.toUpperCase();

/**
 * Words that name nobody on their own: greetings and sign offs, the small words, the plain words a
 * sentence, an opener, an ask or a rule starts with, most months, languages, and the raise's own
 * words. Words that are also common first names (May, Will, Mark, June, April, August) are left off
 * on purpose: at the start of a sentence they still pass when the intros use them in lower case,
 * and in the middle of one their capital says they are a name. "Hope" is the one exception, for
 * "Hope you're well".
 */
const COMMON = new Set(
  (
    // Greetings, sign offs and the small words.
    "hi hello hey dear morning afternoon evening thanks thank cheers best regards warm warmly kind sincerely yours all team folks everyone " +
    "me my mine we us our ours you your he him his she her hers they them their theirs it its this that these those there here " +
    "what which who whom whose when where why how if so but and or nor yet as at by for from in into of off on onto out over to up with without " +
    "about above after again against before below between both during each few further just more most no not now once only other same some such " +
    "than then too very can could did do does doing done had has have having is are was were be been being am would shall should might must " +
    "also any another anyone anything because even ever every given however indeed instead let lets like many much never next none often perhaps " +
    "please quite rather really since still sure though although through thus together until upon usually via whether while within yes ok okay well " +
    // Openers and asks.
    "hope following quick great good glad happy excited thrilled delighted pleased grateful honoured honored impressed curious keen lovely nice " +
    "love loved enjoyed saw read heard noticed spotted met came come coming reaching reach writing write wanted want wondering worth fancy feel " +
    "free appreciate appreciated mind sorry apologies congrats congratulations hopefully ideally honestly basically actually certainly definitely " +
    "absolutely totally maybe probably likely imagine picture consider recently currently today tomorrow yesterday later soon already finally " +
    "first second third last lastly plus otherwise anyway meanwhile separately additionally regarding despite unlike " +
    "building working running raising launching helping making scaling growing thinking " +
    // The words a rule starts with.
    "open keep say mention lead end ask name use start close add cut avoid make give show put share offer sign refer link note state explain " +
    "tell include drop skip swap try aim focus frame highlight address reference personalise personalize stick limit match finish begin mirror " +
    "point call cite prefer replace remove trim shorten stay quote spell sum summarise summarize tie connect craft draft phrase word sound tone " +
    "soften sharpen tighten lighten vary lean flag anchor build bring cover leave lose move place pick pitch save send set split take talk test " +
    "turn wrap introduce introducing introduction intro intros attached attaching find found see seen get got go going know knowing think thought " +
    "subject subjects greeting greetings signoff length notes emails messages message sentences sentence lines line paragraphs paragraph " +
    "questions question asks calls numbers figures links names title case plain lower upper short long brief simple clear direct specific " +
    "follow reply replies thread nudge chase new old big small real true key main top latest recent early late " +
    // Days, months, languages and the raise's own words.
    "monday tuesday wednesday thursday friday saturday sunday january february july september october november december " +
    "english british american linkedin email re fwd fw ps series seed pre round raise raising deck founder founders investor investors one two three"
  ).split(" "),
);

/** Words in a firm's name that name no one firm: dropped from the Firm field, so "the fund" stays a plain phrase. */
const FIRM_GENERIC = new Set(
  "the and of a an seed pre fund funds capital ventures venture vc partners partner investments investment invest investors holdings group management angels angel labs lab llp ltd inc llc lp gp family office trust advisors advisers equity growth global asset assets syndicate network club studio foundation associates company co".split(
    " ",
  ),
);

/** A word's part that is read, or null for a contraction: "Balderton's" gives "Balderton", "Don't" gives null. */
function baseOf(token: string): string | null {
  if (S_ENDING.test(token)) return token.slice(0, -2);
  if (CONTRACTION.test(token)) return null;
  return token;
}

/** The words of a text with where they start, each read through baseOf; contractions and single letters left out. */
function wordsOf(text: string): { at: number; raw: string; base: string; f: string }[] {
  const out: { at: number; raw: string; base: string; f: string }[] = [];
  for (const m of text.matchAll(WORD)) {
    const base = baseOf(m[0]);
    if (base && base.length >= 2) out.push({ at: m.index, raw: m[0], base, f: foldWord(base) });
  }
  return out;
}

/** A firm's words that could name it in any case: its words, less the generic and the plain ones ("Meadow Seed Fund" gives "Meadow"). */
export function firmWords(firm: string): string[] {
  return wordsOf(firm)
    .filter((w) => !FIRM_GENERIC.has(w.f) && !COMMON.has(w.f))
    .map((w) => w.base);
}

/** A firm's whole name as phrases, folded: with and without its generic ending ("First Round Capital" gives "first round capital" and "first round"). */
export function firmPhrases(firm: string): string[] {
  const words = wordsOf(firm).map((w) => w.f);
  if (words.length < 2) return [];
  const out = new Set([words.join(" ")]);
  let end = words.length;
  while (end > 0 && FIRM_GENERIC.has(words[end - 1]!)) end -= 1;
  if (end >= 2) out.add(words.slice(0, end).join(" "));
  return [...out];
}

/** Route in's words that could name the introducer: each one written with a capital ("Intro via Sam Lee" gives "Sam" and "Lee"). */
export function routeWords(route: string): string[] {
  return wordsOf(route)
    .filter((w) => (capitalised(w.base) || caseless(w.base)) && !COMMON.has(w.f) && !FIRM_GENERIC.has(w.f))
    .map((w) => w.base);
}

/** Links, addresses and handles, taken out before words are read: a link's lower case "acme" says nothing about "Acme". */
const NOT_WORDS = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+|(?<![\w.])@\S+|\b[\w-]+(?:\.[\w-]+)+\b/gi;

/** One side of an intro: an email's subject and body, or a note's body. */
export interface IntroSide {
  subject?: string;
  body: string;
}

/** A greeting and a name before a comma: the word after the comma starts the sentence ("Hi Ben, Hope you're well"). */
const GREETING_COMMA = /^(?:hi|hello|hey|dear|morning|afternoon|evening|good morning|good afternoon)\b[^,.!?]*,$/i;

/** Whether the word at `at` in `line` starts a sentence: nothing before it on the line, a full stop, question or exclamation mark, colon or semicolon, or a greeting's comma. */
function atStart(line: string, at: number): boolean {
  const before = line
    .slice(0, at)
    .replace(/[\s"'“”‘’()[\]*•>-]+$/u, "")
    .trimEnd();
  if (before === "" || /[.!?:;]$/.test(before)) return true;
  return GREETING_COMMA.test(before.replace(/^[\s"'“”‘’()[\]*•>-]+/u, ""));
}

/** Runs of two or more capitalised words with only spaces or tabs between them, on one line. */
function runsOf(line: string, words: ReturnType<typeof wordsOf>): ReturnType<typeof wordsOf>[] {
  const runs: ReturnType<typeof wordsOf>[] = [];
  let run: ReturnType<typeof wordsOf> = [];
  for (const w of words) {
    const prev = run[run.length - 1];
    const joined = prev && prev.base === prev.raw && /^[ \t]+$/.test(line.slice(prev.at + prev.raw.length, w.at));
    if (capitalised(w.base) && (run.length === 0 || joined)) run.push(w);
    else {
      if (run.length >= 2) runs.push(run);
      run = capitalised(w.base) ? [w] : [];
    }
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

/**
 * The words in these intros that may name someone, folded, with phrases of plain words that are a
 * name together ("first round"). See the file's comment for the rules.
 */
export function namedWords(sides: readonly IntroSide[]): Set<string> {
  const lower = new Set<string>();
  const sure = new Set<string>();
  const unsure = new Set<string>();
  const read = (text: string, subject: boolean) => {
    for (const line of text.replace(NOT_WORDS, " ").split("\n")) {
      const words = wordsOf(line);
      for (const w of words) if (lowerCase(w.base)) lower.add(w.f);
      // A line of one to three capitalised words, such as a sign off's name.
      const nameLine = !subject && words.length > 0 && words.length <= 3 && words.every((w) => capitalised(w.base));
      for (const w of words) {
        if (!capitalised(w.base) || COMMON.has(w.f)) continue;
        if (nameLine) sure.add(w.f);
        else (subject || atStart(line, w.at) ? unsure : sure).add(w.f);
      }
      if (subject) continue;
      for (const run of runsOf(line, words)) {
        const plain = run.filter((w) => !COMMON.has(w.f));
        // Two names together, or a name beside one at the start of a sentence: each is a name.
        if (plain.length >= 2 || plain.some((w) => sure.has(w.f))) for (const w of plain) sure.add(w.f);
        // Plain words together in the middle of a sentence ("from First Round"): a name as a phrase.
        const mid = atStart(line, run[0]!.at) ? run.slice(1) : run;
        if (mid.length >= 2 && mid.every((w) => COMMON.has(w.f))) sure.add(mid.map((w) => w.f).join(" "));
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

/** Whether a word in a text is written as a name would be: with a capital, or in a script without capitals. */
const asName = (base: string) => capitalised(base) || caseless(base);

/** The words of `named` found in a text: single words written as a name, phrases as runs of capitalised words, and words in a script without spaces anywhere. */
function namedAt(text: string, named: ReadonlySet<string>): Set<number> {
  const hits = new Set<number>();
  if (named.size === 0) return hits;
  const words = wordsOf(text);
  words.forEach((w, i) => {
    if (asName(w.base) && named.has(w.f)) hits.add(i);
  });
  for (const run of runsOf(text, words)) {
    for (let a = 0; a < run.length; a++) {
      for (let b = a + 2; b <= run.length; b++) {
        if (named.has(run.slice(a, b).map((w) => w.f).join(" "))) for (const w of run.slice(a, b)) hits.add(words.indexOf(w));
      }
    }
  }
  return hits;
}

/** The text with every word of `named` (written as a name) put as `[name]`, a possessive kept ("[name]'s"). */
export function markNamed(text: string, named: ReadonlySet<string>): string {
  const words = wordsOf(text);
  const hits = namedAt(text, named);
  let out = "";
  let from = 0;
  words.forEach((w, i) => {
    if (!hits.has(i)) return;
    out += `${text.slice(from, w.at)}[name]`;
    from = w.at + w.base.length;
  });
  out += text.slice(from);
  const unspaced = [...named].filter((n) => UNSPACED.test(n)).sort((a, b) => b.length - a.length);
  for (const n of unspaced) out = out.split(n).join("[name]");
  return out;
}

/** Whether a learned rule or example holds a word or phrase of `named`, written as a name ("Mention Tom first" does, "keep the point short" doesn't). */
export function holdsNamed(text: string, named: ReadonlySet<string>): boolean {
  if (named.size === 0) return false;
  if (namedAt(text, named).size > 0) return true;
  const folded = foldWord(text);
  for (const n of named) if (UNSPACED.test(n) && folded.includes(n)) return true;
  return false;
}

/** Whether a learned rule or example holds two or more capitalised words together, at least one of them not a plain word ("Will Price", not "British English"). */
export function holdsNameRun(text: string): boolean {
  for (const line of text.split("\n")) for (const run of runsOf(line, wordsOf(line))) if (run.some((w) => !COMMON.has(w.f))) return true;
  return false;
}

/** A person's name parts, folded, for refusing a rule that names them as a name is written. */
export function nameParts(name: string): string[] {
  return wordsOf(name).map((w) => w.f);
}
