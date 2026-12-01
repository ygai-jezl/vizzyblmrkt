/**
 * Long text read in parts (K's Work slice): a plan kept in Work runs to 100,000 characters, so
 * get_plan gives it in parts of 20,000 and Vizzy's get_work in parts of 8,000. A part ends at the
 * last line break in its final tenth when there is one, so a line is rarely cut, and never inside
 * a character that takes two code units. Pure.
 */

export interface TextPart {
  /** This part's text. */
  text: string;
  /** Its number, from 1. */
  n: number;
  /** How many parts the text has. */
  of: number;
}

/** Where each part starts, for a text cut into parts of at most `size` characters. */
function starts(text: string, size: number): number[] {
  const out = [0];
  let at = 0;
  while (text.length - at > size) {
    let end = at + size;
    const brk = text.lastIndexOf("\n", end - 1);
    if (brk >= end - Math.floor(size / 10) && brk > at) end = brk + 1;
    // Never between the two halves of a character outside the basic plane.
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    out.push(end);
    at = end;
  }
  return out;
}

/** How many parts a text has at this size. */
export function partCount(text: string, size: number): number {
  return text ? starts(text, size).length : 1;
}

/** Part `n` (from 1) of a text cut into parts of at most `size` characters, or null past the last. */
export function textPart(text: string, size: number, n: number): TextPart | null {
  const at = starts(text, size);
  if (!Number.isInteger(n) || n < 1 || n > at.length) return null;
  return { text: text.slice(at[n - 1]!, at[n] ?? text.length), n, of: at.length };
}

/** "Part 1 of 3", or "The whole text" for one part. */
export function partWords(p: Pick<TextPart, "n" | "of">): string {
  return p.of === 1 ? "The whole text" : `Part ${p.n} of ${p.of}`;
}

/** What is left after this part, in words: "2 more parts", "1 more part", or null after the last. */
export function partsLeftWords(p: Pick<TextPart, "n" | "of">): string | null {
  const left = p.of - p.n;
  return left <= 0 ? null : `${left} more ${left === 1 ? "part" : "parts"}`;
}
