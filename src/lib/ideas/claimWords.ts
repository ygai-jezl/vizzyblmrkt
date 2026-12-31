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
    const plain = APOSTROPHE.test(ch) ? "'" : ch === "ı" ? "i" : loose ? ch.normalize("NFKD").replace(/\p{M}/gu, "") : ch;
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
/** "100%" is written "100 %" in many languages. */
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(\d)%/g, `$1${GAP}*%`);
const starts = (s: string) => (/^[^\p{L}]/u.test(s) || new RegExp(`^[${L}]`, "u").test(s) ? NOT_AFTER : "");
const endsWithLetter = new RegExp(`[${L}]$`, "u");
const ends = (s: string) => (endsWithLetter.test(s) || /\p{N}$/u.test(s) ? NOT_BEFORE : "");

/** A long word, also written as two: handmade, hand made and hand-made. Never a short one: "veg and" isn't vegan. */
function split(word: string): string {
  const letters = [...word];
  if (letters.length < 7 || !new RegExp(`^[${L}]+$`, "u").test(word)) return literal(word);
  const two = letters.slice(2, -1).map((_, i) => `${letters.slice(0, i + 2).join("")}${GAP}${letters.slice(i + 2).join("")}`);
  return `(?:${[word, ...two].join("|")})`;
}

/**
 * Bio and eco make the claim in any word they start, "Biomilch" for one, which is how EU law on organic
 * food reads them. These words only look alike.
 */
const LAW: Record<string, string> = {
  bio: "gra(?:ph|f)|log(?:y|ie|ia|ist)|metr|tech|psy|nic|chem|sphere|hack",
  eco: "nom|system",
  oko: "nom|system",
  eko: "nom|system",
};

/** The last word of a claim and the longer forms that say the same: organically, sustainability, natürliche. */
function withForms(last: string): string {
  if (!endsWithLetter.test(last)) return `${split(last)}${ends(last)}`;
  if (LAW[last]) return `${last}(?!${LAW[last]})[${L}]*`;
  const able = /^(.*[ai]b)(?:le|ly|ilit\p{L}*|il[ei]|ilid\p{L}*)$/u.exec(last);
  if (able) return `${split(able[1]!)}i?l[${L}]*`;
  const stem = last.replace(/ically$/, "ic").replace(/ally$/, "al").replace(/^(.{5,})[oa]$/, "$1");
  const long = [...stem].length;
  // CE has to stand alone.
  if (long < 3) return `${literal(last)}${NOT_BEFORE}`;
  // A short word starts too many others: free and freezer, proven and provenance.
  if (long <= 6) return `${literal(stem)}${stem.endsWith("e") ? "(?:s|r|st|ly|ty|ness)?" : "(?:e|en|er|em|es|s|est|ly|ty|ness|o|a|os|as)?"}${NOT_BEFORE}`;
  return `${split(stem)}[${L}]*`;
}

/** What finds a word in folded, small letters. Null for one with no letter or number in it. */
function patternOf(word: string): RegExp | null {
  const parts = plainOf(word).split(/[\s\p{Pd}]+/u).filter(Boolean);
  const last = parts.pop();
  if (!last || !/[\p{L}\p{N}]/u.test(word)) return null;
  return new RegExp(`${starts(parts[0] ?? last)}${[...parts.map(split), withForms(last)].join(`${GAP}*`)}`, "gu");
}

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
  let left = folded.lower;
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
  return [...left.matchAll(pattern)].map((m) => [folded.at[m.index]!, folded.at[m.index + m[0].length]!]);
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
