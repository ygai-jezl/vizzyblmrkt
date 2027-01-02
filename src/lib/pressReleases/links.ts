/**
 * The web and email addresses in a release, and its links: the words people see, then the address, as
 * `[words](https://…)`. A plain address is a link too, and the kind press release services prefer.
 * Pure and client-safe.
 */

export const LINK = /\[([^[\]\n]+)\]\((https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)\)/g;

/** What no address holds as people write one: a space, a mark it stands between, and the letters of scripts that put no space after it. */
const STOP = "\\s<>|`\"“”„«»\\[\\]{}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\u3000-\\u303F\\uFF00-\\uFFEF";
/** Up to there, or to the next address. A bracket that opens in an address closes in it too. */
const REST = `(?:(?!https?:\\/\\/)[^${STOP}()]|\\([^${STOP}()]*\\))`;
const WHOLE = `[Hh][Tt][Tt][Pp][Ss]?:\\/\\/${REST}+`;
const LETTER = "[\\p{Script=Latin}\\p{Nd}]";
const EMAIL = `(?<![\\p{Script=Latin}\\p{Nd}._%+-])[\\p{Script=Latin}\\p{Nd}._%+-]+@[\\p{Script=Latin}\\p{Nd}-]+(?:\\.[\\p{Script=Latin}\\p{Nd}-]+)+`;
const SITE = `${LETTER}(?:[\\p{Script=Latin}\\p{Nd}-]*${LETTER})?`;
/** Endings that are one in capitals too. Any other counts in small letters alone, as "Hexley.The" is two words and no site. */
const ANY_CASE = "com|net|org|io|co|ai|app|dev|uk|us|eu|de|fr|es|it|nl|ie|ca|au|nz|in|info|biz|me|tv|shop|store|online|site|xyz|link|click|live|page|example|test";
const inAnyCase = ANY_CASE.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
/** One without https: "wrenfold.example/van". What stands before the ending has a letter in it, as "3.februar" is a day, and "node.js" is no site. */
const BARE = `(?<![\\p{Script=Latin}\\p{Nd}@._-])(?:${SITE}\\.)*(?=[\\p{Nd}-]*\\p{Script=Latin})${SITE}\\.(?!js(?![\\p{L}\\p{Nd}]))(?:[a-z]{2,24}|${inAnyCase})(?![\\p{Script=Latin}\\p{Nd}_-])(?::\\d+)?(?:[/?#]${REST}*)?`;
/** What ends a sentence, or the words around an address, and isn't part of it. */
const AFTER = /[.,;:!?'’‘*_…]+$/u;

const ANY_ADDRESS = new RegExp(`${EMAIL}|${WHOLE}|${BARE}`, "gu");
const LINKED = new RegExp(`${LINK.source}|${WHOLE}`, "gu");

/** A text with every web and email address in it, one without https too, as `to` gives it back. */
export const eachAddress = (text: string, to: (address: string) => string): string =>
  text.replace(ANY_ADDRESS, (found) => {
    const address = found.replace(AFTER, "");
    return to(address) + found.slice(address.length);
  });

/** A text with each link in it as `link` gives it, and the words between them as `words` does. A plain address is its own words. */
export function eachLink(text: string, link: (on: string, to: string) => string, words: (plain: string) => string = (plain) => plain): string {
  let out = "";
  let from = 0;
  for (const found of text.matchAll(LINKED)) {
    const [all, on, to] = found;
    const address = to ?? all.replace(AFTER, "");
    out += words(text.slice(from, found.index)) + link(on ?? address, address);
    from = found.index + (to ? all : address).length;
  }
  return out + words(text.slice(from));
}

/** What a text says, without the addresses in it. The words of a link stay. */
export const withoutAddresses = (text: string): string => eachAddress(text.replace(LINK, "$1"), () => " ");

/** An address as people say it: no https, no www, no slash at its end. */
export const plainAddress = (address: string): string => address.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");

/** The site an address is on, as people say it. */
export const siteOf = (address: string): string => plainAddress(address).split(/[/?#:]/)[0]!;

/** Anything still in square brackets that isn't a link, such as "[Add the price]". */
export const gapsIn = (text: string): string[] => text.replace(LINK, " ").match(/\[[^[\]\n]+\]/g) ?? [];
