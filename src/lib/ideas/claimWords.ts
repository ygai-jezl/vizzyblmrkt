/**
 * Finding a word that needs proof in what our AI wrote for an idea (IDEA_OFFER_ENABLED, Work task 87):
 * "organic" in "organically grown", "Fairtrade" in "fair trade", "carbon neutral" in "Carbon-neutral".
 * Pure and client safe.
 *
 * Code catches the word itself and its longer forms. It can't catch a hint, or the same claim in
 * another language, so every prompt asks for both as well.
 */

/** Words that may stand though a claim sits in them. */
export interface Stands {
  /** Names, as they are written: a brand called Organic Fields says its name, not a claim. */
  names?: readonly string[];
  /** Words with proof: "organic cotton" stands while "organic" on its own has none. */
  proven?: readonly string[];
}

/** What stands in words about an idea: what it has proof for, and the names given. Its own only where a name goes, as a title: in a line, "Organic milkshakes" says what it is. */
export function standsOf(offer: { proven: ReadonlyArray<{ word: string }> } | null | undefined, names: ReadonlyArray<string | null | undefined> = []): Stands {
  return { names: names.filter((n): n is string => !!n?.trim()), proven: (offer?.proven ?? []).map((c) => c.word) };
}

const APOSTROPHE = /['‘’ʼ`´′]/;
const MARK = /\p{M}/u;
const ACCENTED = /[\p{Script=Latin}\p{Script=Greek}]/u;

/** Text as compared: accents, apostrophes and hidden characters alike, letter by letter, so a match is found again in the text itself. */
interface Folded {
  /** With its own capitals, for names. */
  cased: string;
  lower: string;
  /** Where in the text each letter came from, and one more for the end. */
  at: number[];
}

function fold(text: string): Folded {
  let cased = "";
  let lower = "";
  const at: number[] = [];
  let pos = 0;
  let loose = false;
  for (const ch of text) {
    const start = pos;
    pos += ch.length;
    // A soft hyphen, or an accent no single letter has: part of the letter before it.
    if (/\p{Cf}/u.test(ch) || (loose && MARK.test(ch))) continue;
    loose = ACCENTED.test(ch);
    const plain = APOSTROPHE.test(ch) ? "'" : ch === "ı" ? "i" : ch === "ς" ? "σ" : loose ? ch.normalize("NFKD").replace(/\p{M}/gu, "") : ch;
    const small = plain.toLowerCase();
    cased += plain;
    lower += small.length === plain.length ? small : plain;
    for (let i = 0; i < plain.length; i++) at.push(start);
  }
  at.push(text.length);
  return { cased, lower, at };
}

const plainOf = (word: string) => fold(word.normalize("NFC")).lower.trim();

/** Letters of the scripts that put spaces between words and endings on them. In any other a claim is found wherever it stands. */
const L = "\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}";
const NOT_AFTER = `(?<![${L}\\p{N}])`;
const NOT_BEFORE = `(?![${L}\\p{N}])`;
const GAP = "[\\s\\p{Pd}]";
/** "100%" is also written "100 %" and "100 percent", in many languages. */
const PERCENT = `${GAP}*(?:%|per ?cent|pour ?cent|prozent|por ?cient[oa]|por ?cento|procent)`;
/** Letter for letter, though "No.1" is also "No. 1". */
const literal = (s: string) =>
  s
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/(\d)%/g, `$1${PERCENT}`)
    .replace(/(\p{L})\\\.(?=\d)/gu, `$1\\.?${GAP}*`);
const starts = (s: string) => (/^[^\p{L}]/u.test(s) || new RegExp(`^[${L}]`, "u").test(s) ? NOT_AFTER : "");
const endsWithLetter = new RegExp(`[${L}]$`, "u");
const ends = (s: string) => (endsWithLetter.test(s) || /\p{N}$/u.test(s) ? NOT_BEFORE : "");
const lettersOnly = new RegExp(`^[${L}]+$`, "u");

/** A long word written as two: hand made and hand-made. Never a short one: "veg and" isn't vegan. */
function asTwo(word: string): string[] {
  const letters = [...word];
  if (letters.length < 7 || !lettersOnly.test(word)) return [];
  return letters.slice(2, -1).map((_, i) => `${letters.slice(0, i + 2).join("")}${GAP}${letters.slice(i + 2).join("")}[sd]?`);
}
const either = (...ways: string[]) => (ways.length > 1 ? `(?:${ways.join("|")})` : (ways[0] ?? ""));

/**
 * Bio and eco make the claim in any word they start, "Biomilch" for one, which is how EU law on organic
 * food reads them. These words only look alike: economy, e-commerce, a school in French.
 */
const ECO = `nom|s[iy]st|mmer|gra[fp]|cardi|l(?:es?|iers?|ieres?)${NOT_BEFORE}|ut|ul|ss[aeo]|ur[ti]|rc|pe`;
const LAW: Record<string, string> = {
  bio: "gra(?:ph|f)|log(?:y|ie|ia|ist)|metr|tech|psy|nic|chem|sphere|hack|tin|pic|rhythm|r[iy]tm|mecha|meca|med|marker",
  eco: ECO,
  oko: ECO,
  eko: ECO,
};
const ofLaw = (key: string) => `${key}(?!${LAW[key]})[${L}]*`;

/** The one of those a claim makes by its first word: "eco" for eco-friendly, "bio" for biologique. */
function lawIn(first: string): string | null {
  const key = first.slice(0, 3);
  if (!LAW[key] || (key === "bio" && first !== "bio" && !/^biolog(?!ie|ia|y)/.test(first))) return null;
  return new RegExp(`^${ofLaw(key)}$`, "u").test(first) ? key : null;
}

/** Polish and Czech: naturalny, naturalna. */
const SLAVIC = /(?:czn|ln|nn|wn|ow)y$|[sc]k[iya]$/;
const DOUBLED = /^(.*)([aeou])\2([^aeiou])$/;

/**
 * A word and the endings that keep it the same word, where a longer one could be another: free and
 * freezer, proven and provenance. So it is a list, by how the word ends. What follows it is the caller's.
 */
function listed(raw: string): string {
  const word = plainOf(raw);
  if (!lettersOnly.test(word)) return literal(word);
  // CE has no other form.
  if ([...word].length < 3) return word;
  const base = word.slice(0, -1);
  const plain = "(?:e|en|er|em|es|s|est|ly|ty|ness|o|a|i|os|as)?";
  const ways: string[] = [];
  if (SLAVIC.test(word)) ways.push(`${base}(?:y|i|a|e|ie|ego|iego|ej|iej|ych|ich)`);
  else if (/[^aeiou]y$/.test(word)) ways.push(`${base}(?:y|ies|ier|iest|ily|iness)`);
  else if (/al$/.test(word)) ways.push(`${base}(?:l${plain}|ux|is)`);
  else if (/vel$/.test(word)) ways.push(`${base}(?:l|is)`);
  else if (/e$/.test(word)) ways.push(`${base}(?:e(?:s|r|st|d|ly|ty|ness${/[éÉ]$/.test(raw.normalize("NFC")) ? "|e|es" : ""})?|ity|i)`);
  else if (/[oa]$/.test(word) && base.length > 2) ways.push(`${base}(?:o|a|os|as|i|e|es|en|he|hi)${base.length > 4 ? "?" : ""}`);
  else ways.push(`${word}${plain}`);
  const doubled = DOUBLED.exec(word);
  if (doubled) ways.push(`${doubled.slice(1).join("")}(?:e|en|er)`);
  return either(...ways);
}

/** The last word of a claim and the longer forms that say the same: organically, sustainability, natürliche. */
function withForms(raw: string): string {
  const word = plainOf(raw);
  if (!lettersOnly.test(word)) return `${literal(word)}${ends(word)}`;
  const two = asTwo(word).map((way) => `${way}${NOT_BEFORE}`);
  const open = (stem: string) => `${stem}[${L}]*`;
  const able = /^(.*[ai]b)(?:le|ly|ilit\p{L}*|il[ei]|ilid\p{L}*)$/u.exec(word);
  if (able) return either(open(`${able[1]}i?l`), ...two);
  const stem = word.replace(/ically$/, "ic").replace(/ally$/, "al");
  if ([...stem].length <= 6 && !/^\p{Script=Greek}{5,}$/u.test(stem)) return `${listed(stem === word ? raw : stem)}${NOT_BEFORE}`;
  const ways: string[] = [];
  const doubled = DOUBLED.exec(stem);
  if (doubled) ways.push(open(`${doubled.slice(1).join("")}e`));
  if (/al$/.test(stem)) ways.push(`${stem.slice(0, -1)}(?:l[${L}]*|ux|is)`);
  else if (/vel$/.test(stem)) ways.push(`${stem.slice(0, -1)}(?:l[${L}]*|is)`);
  else if (SLAVIC.test(stem)) ways.push(open(stem.slice(0, -1)));
  else if (/[^aeiou]y$/.test(stem)) ways.push(open(`${stem.slice(0, -1)}[yi]`));
  else ways.push(open(stem.replace(/^(.{5,})ed$/, "$1").replace(/^(.{5,})[oae]$/, "$1").replace(/^(\p{Script=Greek}{4,}?)(?:οσ|ουσ|ησ|εσ|ων|οι|ου|ο|η|α|ε)$/u, "$1")));
  return either(...ways, ...two);
}

/** What finds a word in folded, small letters. Null for one with no letter or number in it. */
function patternOf(claim: string): RegExp | null {
  const parts = claim.normalize("NFC").split(/[\s\p{Pd}]+/u).filter((part) => plainOf(part));
  const last = parts.at(-1);
  if (!last || !/[\p{L}\p{N}]/u.test(claim)) return null;
  const first = plainOf(parts[0]!);
  const whole = [...parts.slice(0, -1).map((part) => either(listed(part), ...asTwo(plainOf(part)))), withForms(last)].join(`${GAP}*`);
  const law = lawIn(first);
  return new RegExp(`${starts(first)}${law ? either(whole, ofLaw(law)) : whole}`, "gu");
}

/** Said by every page and no claim: "Be the first to know". */
const PLAIN = new Map([
  ["first", /\b(?:be (?:the |one of the |among the )?first|first in line)\b/gu],
  ["best", /\bbest (?:before|wishes)\b/gu],
]);

/** Nothing matches it, and it is no letter, so a word beside it still stands on its own. */
const HIDDEN = "\u0001";
const hide = (s: string, pattern: RegExp, from = s) => {
  const out = [...Array(s.length)].map((_, i) => s[i]!);
  for (const m of from.matchAll(pattern)) for (let i = m.index; i < m.index + m[0].length; i++) out[i] = HIDDEN;
  return out.join("");
};

/** Every place a text says one of `words`, as pairs of start and end in the text. */
function placesOf(folded: Folded, word: string, { names = [], proven = [] }: Stands): Array<[number, number]> {
  const pattern = patternOf(word);
  if (!pattern) return [];
  const same = plainOf(word);
  const plain = PLAIN.get(same);
  let left = plain ? hide(folded.lower, plain) : folded.lower;
  // Longest first, so a brand's name never breaks up the longer name it sits in.
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const n = fold(name.normalize("NFC").trim()).cased;
    // A name that is only the word would let every claim through.
    if (!n || n.toLowerCase() === same) continue;
    const written = [n, n.toUpperCase()].map((s) => s.split(/\s+/).map(literal).join("\\s+")).join("|");
    left = hide(left, new RegExp(`${starts(n.toLowerCase())}(?:${written})${ends(n.toLowerCase())}`, "gu"), folded.cased);
  }
  for (const phrase of proven) {
    const whole = patternOf(phrase);
    if (whole && plainOf(phrase) !== same && plainOf(phrase).match(pattern)) left = hide(left, whole);
  }
  // "CE" and "US" are claims, "ce" and "us" are words.
  const shouted = /^\p{Lu}{2}$/u.test(word.trim());
  return [...left.matchAll(pattern)]
    .map((m) => [m.index, m.index + m[0].length] as const)
    .filter(([from, to]) => !shouted || folded.cased.slice(from, to) === folded.cased.slice(from, to).toUpperCase())
    .map(([from, to]) => [folded.at[from]!, folded.at[to]!]);
}

/** The words a text says, of those with no proof. */
export function claimsSaid(text: string, words: readonly string[], stands: Stands = {}): string[] {
  if (!words.length || !text) return [];
  const folded = fold(text.normalize("NFC"));
  return words.filter((word) => placesOf(folded, word, stands).length > 0);
}

/**
 * A line with those words taken out, for a prompt: what a writer never reads it can't repeat. For
 * our AI only, never shown to anyone, as a line without its word may not read well.
 */
export function withoutClaims(text: string, words: readonly string[], stands: Stands = {}): string {
  if (!words.length || !text) return text;
  const whole = text.normalize("NFC");
  const folded = fold(whole);
  const cuts = words.flatMap((word) => placesOf(folded, word, stands)).sort((a, b) => a[0] - b[0]);
  if (!cuts.length) return text;
  let left = "";
  let pos = 0;
  for (const [from, to] of cuts) {
    if (from > pos) left += whole.slice(pos, from);
    left += " ";
    pos = Math.max(pos, to);
  }
  return `${left}${whole.slice(pos)}`
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/^[\s,.;:]+|[\s,;:]+$/g, "");
}
