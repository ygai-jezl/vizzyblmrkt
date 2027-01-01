/**
 * A link in a release: the words people see, then the address, as `[words](https://…)`. A plain
 * address is a link too, and the kind press release services prefer. Pure and client-safe.
 */
export const LINK = /\[([^[\]\n]+)\]\((https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)\)/g;

/** Anything still in square brackets that isn't a link, such as "[Add the price]". */
export const gapsIn = (text: string): string[] => text.replace(LINK, " ").match(/\[[^[\]\n]+\]/g) ?? [];
