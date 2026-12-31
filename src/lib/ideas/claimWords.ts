/**
 * Finding a word that needs proof in what our AI wrote for an idea (IDEA_OFFER_ENABLED, Work task 87):
 * "organic" in "organically grown", "carbon neutral" in "Carbon-neutral". Pure.
 *
 * Code catches the word itself and its longer forms. It can't catch a hint, or the same claim in
 * another language, so every prompt asks for both as well.
 */

/** Scripts written without spaces, where a word has no edge to look for. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BEFORE = "(?<![\\p{L}\\p{M}\\p{N}])";
const AFTER = "(?![\\p{L}\\p{M}\\p{N}])";
/** From this many letters, longer forms count too. A shorter word (CE) has to stand alone. */
const STEM = 3;

/** The letters a word goes on with: the rest of "organically" after "organic". */
const REST = "[\\p{L}\\p{M}]*";

/** What finds a word; `whole` also takes the letters it goes on with, so taking it out leaves no stump. */
function patternOf(word: string, whole = false): RegExp | null {
  const parts = word.normalize("NFC").split(/[\s\p{Pd}]+/u).filter(Boolean);
  const last = parts.pop();
  if (!last) return null;
  // Sustainable is said by sustainably and sustainability too.
  const stem = last.replace(/([ai]b)le$/iu, "$1");
  const said = [...parts, stem].map(literal).join("[\\s\\p{Pd}]*");
  const flags = whole ? "giu" : "iu";
  if (NO_SPACES.test(word)) return new RegExp(said, flags);
  return new RegExp(`${BEFORE}${said}${[...stem].length < STEM ? AFTER : whole ? REST : ""}`, flags);
}

const same = (a: string, b: string) => a.normalize("NFC").trim().toLowerCase() === b.normalize("NFC").trim().toLowerCase();

/**
 * The words a text says, of those with no proof. A name in `names` may hold one and still be written
 * as it is, with its own capitals: a brand called Organic Fields says its name, not a claim.
 */
export function claimsSaid(text: string, words: readonly string[], names: readonly string[] = []): string[] {
  const whole = text.normalize("NFC");
  return words.filter((word) => {
    const pattern = patternOf(word);
    if (!pattern) return false;
    const left = names.reduce((s, name) => {
      const n = name.normalize("NFC").trim();
      return n && !same(n, word) ? s.replace(new RegExp(`${BEFORE}${literal(n)}${AFTER}`, "gu"), "\n") : s;
    }, whole);
    return pattern.test(left);
  });
}

/**
 * A line with those words taken out, for a prompt: what a writer never reads it can't repeat. For
 * our AI only, never shown to anyone, as a line without its word may not read well.
 */
export function withoutClaims(text: string, words: readonly string[]): string {
  const left = words.reduce((s, word) => {
    const pattern = patternOf(word, true);
    return pattern ? s.replace(pattern, " ") : s;
  }, text.normalize("NFC"));
  if (left === text.normalize("NFC")) return text;
  return left
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/^[\s,.;:]+|[\s,;:]+$/g, "");
}
