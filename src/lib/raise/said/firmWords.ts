import { foldText } from "./introNames";

// A firm's name as two are compared (theirFirm.ts) and as one is looked for in a message. Pure: the Intro panel reads it in the browser.

/** Small words a name is written with or without: "The Larch Fund", "Moss and Fern". */
const JOINING = new Set(["the", "and", "of", "for"]);
/** Endings that say what kind of company it is, never which one. */
export const ENDINGS: ReadonlySet<string> = new Set("ab ag as bv cap co company corp corporation gmbh inc incorporated kg limited llc llp lp ltd nv oy plc pty sa sarl sas se srl".split(" "));

/** A name's words: no accents, no case, no small words, no ending. */
export function firmWords(name: string): string[] {
  const words = foldText(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !JOINING.has(w));
  while (words.length > 1 && ENDINGS.has(words[words.length - 1]!)) words.pop();
  return words;
}

/** Words run together, "Mueller" read as "Müller" is. */
export const run = (words: readonly string[]): string => words.join("").replace(/([aou])e/g, "$1");
/** Letters of a script that can't be compared with a name in Latin letters: "山田" and "Yamada". */
export const otherScript = (words: readonly string[]): boolean => /[^\p{Script=Latin}\P{L}]/u.test(words.join(""));

/** Whether a message names a firm in full, however it's spaced: "Teal Ventures" for "Teal Ventures LLP" or "tealventures". */
export function namesFirm(message: string, firm: string): boolean {
  const name = firmWords(firm);
  const full = run(name);
  const words = firmWords(message);
  // A script written without spaces has no words to go by.
  if (!full || otherScript(name)) return !!full && run(words).includes(full);
  return words.some((_, i) => {
    let n = i + 1;
    while (n < words.length && run(words.slice(i, n)).length < full.length) n++;
    return run(words.slice(i, n)) === full;
  });
}
