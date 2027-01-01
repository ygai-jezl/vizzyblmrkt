/**
 * A link in a release: the words people see, then the address, as `[words](https://…)`. A plain
 * address is a link too, and the kind press release services prefer. Pure and client-safe.
 */
export const LINK = /\[([^[\]\n]+)\]\((https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)\)/g;

/** An address as people say it: no https, no www, no slash at its end. */
export const plainAddress = (address: string): string => address.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");

/** Anything still in square brackets that isn't a link, such as "[Add the price]". */
export const gapsIn = (text: string): string[] => text.replace(LINK, " ").match(/\[[^[\]\n]+\]/g) ?? [];
