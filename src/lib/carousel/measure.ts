import type { SlideFont } from "./draw/fonts";

/**
 * Where a text's lines break, measured from the font file that will draw them. No browser lays a
 * slide out, so what is measured here is what gets drawn.
 */
export interface Ruler {
  readonly font: SlideFont;
  readonly tracking: number;
  /** One line's width, in pixels. */
  width(text: string, size: number): number;
  /** The text in lines no wider than `max`, broken between its words. A word too wide for a line of its own is broken too. */
  lines(text: string, size: number, max: number): string[];
  /** As many lines, as close to the same width as they can be. */
  evenLines(text: string, size: number, max: number): string[];
  /** The pieces a line may end after. */
  words(text: string): string[];
  /** Its widest word. One wider than a line has to be broken. */
  widestWord(text: string, size: number): number;
}

/** Any space but the ones that hold two words together. */
const SPACES = /[^\S\u00a0\u202f]+/u;
/** Where a word that has to be broken reads best: a hyphen, or the parts of an address. */
const JOINTS = ["-", "/", "_", ".", "@"];

/** Chinese and Japanese put no spaces between words, so there a line may end after most of them. A dictionary knows the words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const DICTIONARY = new Intl.Segmenter("ja", { granularity: "word" });
/** The same scripts with their punctuation and wide letters. */
const EAST_ASIAN = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff00-\\uffef";
/** What stays on the line of the letter before it: punctuation that ends something, and the small letters that lengthen a sound. */
const HOLDS_BACK = /^[\p{Pe}\p{Pf}!%,.:;?、。，．・：；？！％‥…ー々ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ~〜～/／-]/u;
/** What stays with the letter after it: an opening bracket, a currency, a number and what it counts, a sign that starts something, an about, and the お of politeness. */
const HOLDS_ON = /[第#＃@＠※〒●■◆★✓✔\p{Ps}\p{Pi}\p{Sc}\d０-９〇一二三四五六七八九十百千万億][かヶ]?$|^[おご]$|(?:^|\P{Script=Han})[約约何]$/u;
/** Two words of any other script with no space between them, as in an address. */
const ONE_WORD = new RegExp(`^[^${EAST_ASIAN}]{2}$`, "u");
/** Japanese endings and particles belong to the word before them: up to so many letters, and never past a pause. */
const ENDING = /^(?![おご]$)\p{Script=Hiragana}/u;
const ENDINGS = 8;
const PAUSE = /[、。，．！？!?…]$/u;

/** A piece of text no line should break inside. `spaced` when a space comes before it. */
interface Word {
  text: string;
  spaced: boolean;
}

function wordsOf(text: string): Word[] {
  return text.split(SPACES).filter(Boolean).flatMap((part): Word[] => {
    if (!UNSPACED.test(part)) return [{ text: part, spaced: true }];
    const words: string[] = [];
    for (const { segment } of DICTIONARY.segment(part)) {
      const before = words[words.length - 1];
      const ending = before && ENDING.test(segment) && !PAUSE.test(before) && /\p{Script=Hiragana}*$/u.exec(before)![0].length + segment.length <= ENDINGS;
      if (before && (HOLDS_BACK.test(segment) || HOLDS_ON.test(before) || ONE_WORD.test(before.slice(-1) + segment[0]) || ending)) words[words.length - 1] = before + segment;
      else words.push(segment);
    }
    return words.map((word, i) => ({ text: word, spaced: i === 0 }));
  });
}

/** `tracking` is the extra space between letters, as a share of the size. */
export function ruler(font: SlideFont, tracking = 0): Ruler {
  // A width grows with the size, so each piece of text is measured once, at size 1.
  const widths = new Map<string, number>();
  const width = (text: string, size: number) => {
    let one = widths.get(text);
    // Never less than nothing, whatever a broken file says about its letters.
    if (one === undefined) widths.set(text, (one = Math.max(0, font.width(text, 1, tracking) || 0)));
    return one * size;
  };

  // The dictionary takes its time, and the same text is tried at many sizes.
  const split = new Map<string, Word[]>();
  const wordsIn = (text: string): Word[] => {
    let found = split.get(text);
    if (!found) split.set(text, (found = wordsOf(text)));
    return found;
  };

  /** A word in parts that fit. The last one may have room for the next word. */
  const parts = (word: string, size: number, max: number): string[] => {
    const out: string[] = [];
    const rest = [...word];
    const fits = (letters: number) => width(rest.slice(0, letters).join(""), size) <= max;
    while (rest.length > 1 && !fits(rest.length)) {
      let letters = Math.min(rest.length - 1, Math.max(1, Math.floor((rest.length * max) / width(rest.join(""), size))));
      while (letters > 1 && !fits(letters)) letters--;
      while (letters < rest.length - 1 && fits(letters + 1)) letters++;
      const joint = Math.max(...JOINTS.map((mark) => rest.lastIndexOf(mark, letters - 1)));
      out.push(rest.splice(0, joint > 0 ? joint + 1 : letters).join(""));
    }
    return [...out, rest.join("")];
  };

  const widestWord = (text: string, size: number) => Math.max(0, ...wordsIn(text).map((word) => width(word.text, size)));

  const lines = (text: string, size: number, max: number): string[] =>
    text.split("\n").flatMap((paragraph) => {
      const out: string[] = [];
      let line = "";
      for (const { text: word, spaced } of wordsIn(paragraph)) {
        const longer = line + (line && spaced ? " " : "") + word;
        if (width(longer, size) <= max) {
          line = longer;
          continue;
        }
        if (line) out.push(line);
        const broken = parts(word, size, max);
        line = broken.pop()!;
        out.push(...broken);
      }
      return [...out, line];
    });

  const evenLines = (text: string, size: number, max: number): string[] => {
    const full = lines(text, size, max);
    let [narrow, wide] = [Math.max(max / 2, widestWord(text, size)), max];
    if (full.length < 2 || narrow > max) return full;
    for (let tries = 0; tries < 9; tries++) {
      const middle = (narrow + wide) / 2;
      if (lines(text, size, middle).length <= full.length) wide = middle;
      else narrow = middle;
    }
    return lines(text, size, wide);
  };

  return { font, tracking, width, lines, evenLines, words: (text) => wordsIn(text).map((word) => word.text), widestWord };
}
