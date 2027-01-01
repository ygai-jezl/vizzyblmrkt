import { addressAlone } from "@/lib/sites/vizzy/floor";

/**
 * A link in a release: the words people see, then the address, as `[words](https://…)`. A plain
 * address is a link too, and the kind press release services prefer. Pure and client-safe.
 */
export const LINK = /\[([^[\]\n]+)\]\((https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)\)/g;
const ADDRESS = /https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*/g;
const EITHER = new RegExp(`${LINK.source}|${ADDRESS.source}`, "g");

/** A text with each link in it as `link` gives it, and the words between them as `words` does. A plain address is its own words. */
export function eachLink(text: string, link: (on: string, to: string) => string, words: (plain: string) => string = (plain) => plain): string {
  let out = "";
  let from = 0;
  for (const found of text.matchAll(EITHER)) {
    const [all, on, to] = found;
    const address = to ?? addressAlone(all);
    out += words(text.slice(from, found.index)) + link(on ?? address, address);
    from = found.index + (to ? all : address).length;
  }
  return out + words(text.slice(from));
}

/** An address as people say it: no https, no www, no slash at its end. */
export const plainAddress = (address: string): string => address.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");

/** Anything still in square brackets that isn't a link, such as "[Add the price]". */
export const gapsIn = (text: string): string[] => text.replace(LINK, " ").match(/\[[^[\]\n]+\]/g) ?? [];
