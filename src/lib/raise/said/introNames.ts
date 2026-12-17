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
/** A contraction's ending: "Don't", "I'm", "we're", "you'll"; read as a name only when what comes before isn't a small word ("Tom'll"). */
const CONTRACTION = /['’](?:t|re|ve|ll|d|m)$/i;
/** What comes before a contraction's ending in the small words: "Don't", "I'm", "We'd", "That'll". */
const CONTRACTION_BASES = new Set(
  "don can won isn aren wasn weren didn doesn haven hasn hadn couldn wouldn shouldn mustn needn shan ain i you we they he she it that there here what who where how when why let y".split(" "),
);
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
    "hi hello hey dear morning afternoon evening thanks thank cheers best regards warm warmly kind sincerely yours all team folks everyone the an " +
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
    "building working running raising launching helping making scaling growing thinking looking always hoping interested previously kindly " +
    "sometimes generally typically especially particularly obviously clearly simply truly genuinely personally excuse forgive pardon enclosed " +
    "speaking talking getting seeing reading hearing meeting based besides beyond whilst several lots huge massive fan admirer longtime " +
    "speak trust sharing circling book booking wishes slot back existing product products launch launched introduced lawyer accountant user users " +
    "client clients customer customers company startup community program programme accelerator incubator cohort batch alumni school university " +
    "college job worked boss manager social proof story index " +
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

/** Where an intro goes, which Route in can name beside the introducer: never a name in a rule. */
const CHANNELS = new Set(["linkedin", "email", "twitter", "x", "slack", "whatsapp", "zoom", "phone"]);

/** A word's part that is read, or null for a small word's contraction: "Balderton's" gives "Balderton", "Tom'll" gives "Tom", "Don't" gives null. */
function baseOf(token: string): string | null {
  if (S_ENDING.test(token)) return token.slice(0, -2);
  if (CONTRACTION.test(token)) {
    const base = token.replace(CONTRACTION, "");
    return CONTRACTION_BASES.has(foldWord(base)) ? null : base;
  }
  return token;
}

type Word = { at: number; raw: string; base: string; f: string };

/** The words of a text with where they start, each read through baseOf; small words' contractions and single letters left out. */
function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(WORD)) {
    const base = baseOf(m[0]);
    if (base && base.length >= 2) out.push({ at: m.index, raw: m[0], base, f: foldWord(base) });
  }
  return out;
}

/** Whether a folded word is a plain word: one a sentence or a rule may hold in any case without naming anyone. */
export const isPlainWord = (f: string): boolean => COMMON.has(f);

/** A text's words, folded, less those a firm's name never names a firm by ("Meadow Seed Fund" gives "meadow"). */
export function firmWords(firm: string): string[] {
  return wordsOf(firm)
    .filter((w) => !FIRM_GENERIC.has(w.f))
    .map((w) => w.f);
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

/** A name's parts, folded ("Jane Okafor" gives "jane" and "okafor"). */
export function nameParts(name: string): string[] {
  return wordsOf(name).map((w) => w.f);
}

/**
 * How a word that may name someone is matched in a text, by how sure it is:
 *
 * - `any`: in any case ("ben" in "hey ben"): a person's own name part that isn't an everyday word.
 * - `greeted`: in any case right after a greeting ("hey will"), else as `cap`: a name that is also an everyday word.
 * - `cap`: written as a name (with a capital, or in a script without capitals) anywhere; words and phrases ("first round").
 * - `mid`: written with a capital in the middle of a sentence only: a plain word that is a name here ("given Craft's focus", not "Craft a short opener").
 * - `upper`: a firm's initials, written in capitals ("USV's focus"; "ask" stays a word even for All Seasons Kapital).
 *
 * `greeted` also counts a word opening a line or a sentence with a comma, dash, colon or "!" after
 * it, as a name is when addressed ("mark, quick one"). `any` never counts a word of three letters
 * or fewer written all in capitals ("AI" for someone called Ai). Words in a script without spaces
 * are matched anywhere in a text, in every tier.
 */
export interface NameSet {
  any: Set<string>;
  greeted: Set<string>;
  cap: Set<string>;
  mid: Set<string>;
  upper: Set<string>;
}

const TIERS = ["any", "greeted", "cap", "mid", "upper"] as const;

export const emptyNameSet = (): NameSet => ({ any: new Set(), greeted: new Set(), cap: new Set(), mid: new Set(), upper: new Set() });

/** One NameSet holding every word of the ones given. */
export function joinNameSets(...sets: NameSet[]): NameSet {
  const out = emptyNameSet();
  for (const s of sets) for (const tier of TIERS) for (const w of s[tier]) out[tier].add(w);
  return out;
}

/**
 * Where each word of a person's fields goes in a NameSet. Their own name: a particle written in
 * lower case ("de", "van") only as a name; a plain word (Do, Call, Hope) mid sentence or when
 * addressed; an everyday name (Will, Grace) as a name or when addressed; any other part in any
 * case. Their firm and introducer: out of the words the model sees in any case (`takeOut`, all but
 * plain words and everyday names), so a rule counts a firm's word only mid sentence and an
 * introducer written with a capital in Route in as a name; everyday names as a name; the firm's
 * whole name as a phrase, and its initials in capitals.
 */
export function fieldNames(person: { name: string; firm: string; introducer: string }, isEveryday: (f: string) => boolean): { names: NameSet; takeOut: Set<string> } {
  const names = emptyNameSet();
  const takeOut = new Set<string>();
  for (const w of wordsOf(person.name)) {
    const f = w.f;
    if (lowerCase(w.base)) names.cap.add(f);
    else if (COMMON.has(f)) {
      names.mid.add(f);
      names.greeted.add(f);
    } else if (isEveryday(f)) {
      names.greeted.add(f);
      names.cap.add(f);
    } else names.any.add(f);
  }
  // Route in's plain words that say where, not who ("from LinkedIn"), never count: a rule says them often.
  const introducer = wordsOf(person.introducer).filter((w) => !FIRM_GENERIC.has(w.f) && !CHANNELS.has(w.f));
  const words = [...firmWords(person.firm).map((f) => ({ f, person: false })), ...introducer.map((w) => ({ f: w.f, person: capitalised(w.base) || caseless(w.base) }))];
  for (const { f, person: named } of words) {
    if (COMMON.has(f)) names.mid.add(f);
    else if (isEveryday(f)) names.cap.add(f);
    else {
      // An introducer written as a name in Route in ("Sam") counts as one anywhere; a firm's word, or
      // Route in's lower case words, only mid sentence.
      (named ? names.cap : names.mid).add(f);
      takeOut.add(f);
    }
  }
  for (const ph of firmPhrases(person.firm)) names.cap.add(ph);
  const initials = wordsOf(person.firm)
    .map((w) => w.f[0])
    .join("");
  if (initials.length >= 3) names.upper.add(initials);
  return { names, takeOut };
}

/** Links, addresses and handles, taken out before words are read: a link's lower case "acme" says nothing about "Acme". */
const NOT_WORDS = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+|(?<![\w.])@\S+|\b[\w-]+(?:\.[\w-]+)+\b(?:\/\S*)?/gi;

/** One side of an intro: an email's subject and body, or a note's body. */
export interface IntroSide {
  subject?: string;
  body: string;
}

/** A greeting and a name before a comma: the word after the comma starts the sentence ("Hi Ben, Hope you're well"). */
const GREETING_COMMA = /^(?:hi|hello|hey|dear|morning|afternoon|evening|good morning|good afternoon)\b[^,.!?]*,$/i;
/** What follows a name when someone is addressed by it: "mark, …", "rose - …", "sam: …", "max! …". */
const ADDRESSED = /^[ \t]*(?:[,:!]|[-–—][ \t])/u;
/** A greeting word, for a name written straight after it in any case ("hey will"). */
const GREETING = new Set(["hi", "hello", "hey", "dear", "morning", "thanks", "thank", "cheers"]);

const TRIM_END = /[\s"'“”‘’()[\]*•>-]+$/u;
const TRIM_START = /^[\s"'“”‘’()[\]*•>-]+/u;

/** Whether the word at `at` in `line` starts a sentence: nothing before it on the line, a full stop, question or exclamation mark, colon or semicolon, or a greeting's comma. */
function atStart(line: string, at: number): boolean {
  const before = line.slice(0, at).replace(TRIM_END, "").trimEnd();
  if (before === "" || /[.!?:;]$/.test(before)) return true;
  return GREETING_COMMA.test(before.replace(TRIM_START, ""));
}

/** atStart for a word anywhere in a text of several lines. */
function startsSentence(text: string, at: number): boolean {
  const from = text.lastIndexOf("\n", at - 1) + 1;
  return atStart(text.slice(from), at - from);
}

/** Runs of two or more capitalised words with only spaces or tabs between them, on one line. */
function runsOf(text: string, words: readonly Word[]): Word[][] {
  const runs: Word[][] = [];
  let run: Word[] = [];
  for (const w of words) {
    const prev = run[run.length - 1];
    const joined = prev && prev.base === prev.raw && /^[ \t]+$/.test(text.slice(prev.at + prev.raw.length, w.at));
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
 * The words in these intros written as names, folded, with phrases of plain words that are a name
 * together ("first round"): a NameSet's `cap` tier. See the file's comment for the rules.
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
        // Not on a short line of capitals, which is a sign off ("All The Best").
        const mid = atStart(line, run[0]!.at) ? run.slice(1) : run;
        if (!nameLine && mid.length >= 2 && mid.every((w) => COMMON.has(w.f))) sure.add(mid.map((w) => w.f).join(" "));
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

/** Which words of a text (by index) are words of `set`, each by its tier. */
function namedAt(text: string, set: NameSet): { words: Word[]; hits: Set<number> } {
  const words = wordsOf(text);
  const hits = new Set<number>();
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const afterGreeting = Boolean(prev && GREETING.has(prev.f) && /^[ \t]+$/.test(text.slice(prev.at + prev.raw.length, w.at)));
    // Addressed: opening a line or a sentence, with a comma, dash, colon or "!" straight after it ("mark, quick one").
    const addressed = startsSentence(text, w.at) && ADDRESSED.test(text.slice(w.at + w.raw.length));
    const shortCaps = w.base.length <= 3 && w.base === w.base.toUpperCase() && !caseless(w.base);
    if (
      (set.any.has(w.f) && !shortCaps) ||
      (set.greeted.has(w.f) && (afterGreeting || addressed)) ||
      (set.cap.has(w.f) && asName(w.base)) ||
      (set.mid.has(w.f) && capitalised(w.base) && !startsSentence(text, w.at)) ||
      (set.upper.has(w.f) && w.base === w.base.toUpperCase() && !caseless(w.base))
    )
      hits.add(i);
  });
  for (const run of runsOf(text, words)) {
    for (let a = 0; a < run.length; a++) {
      for (let b = a + 2; b <= run.length; b++) {
        if (set.cap.has(run.slice(a, b).map((w) => w.f).join(" "))) for (const w of run.slice(a, b)) hits.add(words.indexOf(w));
      }
    }
  }
  return { words, hits };
}

/** A set's words in a script without spaces, longest first: matched anywhere in a text. */
const unspacedOf = (set: NameSet) =>
  TIERS.flatMap((t) => [...set[t]])
    .filter((n) => UNSPACED.test(n))
    .sort((a, b) => b.length - a.length);

/** The text with every word of `set` put as `[name]`, each by its tier, a possessive or contraction kept ("[name]'s"). */
export function markNamed(text: string, set: NameSet): string {
  const { words, hits } = namedAt(text, set);
  let out = "";
  let from = 0;
  words.forEach((w, i) => {
    if (!hits.has(i)) return;
    out += `${text.slice(from, w.at)}[name]`;
    from = w.at + w.base.length;
  });
  out += text.slice(from);
  for (const n of unspacedOf(set)) out = out.split(n).join("[name]");
  return out;
}

/** Whether a learned rule or example holds a word of `set`, by its tier ("Mention Tom first" does, "keep the point short" doesn't). */
export function holdsNamed(text: string, set: NameSet): boolean {
  if (namedAt(text, set).hits.size > 0) return true;
  const folded = foldWord(text);
  return unspacedOf(set).some((n) => folded.includes(n));
}

/** The text with every word of `words` (folded) put as `[name]` in any case, and each in a script without spaces wherever it appears. */
export function markWords(text: string, words: ReadonlySet<string>): string {
  if (words.size === 0) return text;
  const set = { ...emptyNameSet(), any: new Set(words) };
  return markNamed(text, set);
}

/** Whether a learned rule or example holds two or more capitalised words together, at least one of them not a plain word ("Will Price", not "British English" or "Use Oxford"). */
export function holdsNameRun(text: string): boolean {
  for (const line of text.split("\n")) {
    const words = wordsOf(line);
    // A line of four or more words, nearly all capitalised, is an email's subject ("Physio Clinics
    // Waste Empty Slots"), not a name: the names in it are caught one by one, as `named` holds them.
    if (words.length >= 4 && words.filter((w) => capitalised(w.base)).length >= words.length * 0.75) continue;
    for (const run of runsOf(line, words)) {
      // A plain word starting the sentence is the sentence's, not the name's ("Use Oxford commas").
      const named = atStart(line, run[0]!.at) && COMMON.has(run[0]!.f) ? run.slice(1) : run;
      if (named.length >= 2 && named.some((w) => !COMMON.has(w.f))) return true;
    }
  }
  return false;
}
