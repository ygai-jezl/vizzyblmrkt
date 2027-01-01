import { isSameQuote, RELEASE_LIMITS, releaseWordsOf, ReleaseWordsSchema, type Release, type ReleaseWords } from "./types";

/** What somebody does to a release on its page, as plain changes to its words. Pure and client-safe. */

export type WordsBlock = ReleaseWords["blocks"][number];
export type WordsQuote = Extract<WordsBlock, { kind: "quote" }>;
type Change = { text?: string; words?: string; person?: string; role?: string; agreed?: boolean };

const withBlocks = (words: ReleaseWords, make: (blocks: WordsBlock[]) => WordsBlock[]): ReleaseWords => ({ ...words, blocks: make(words.blocks) });

/** A tick says that this person agreed to these very words, and to how they are described, so a change to any of it takes the tick off. */
function changedQuote(quote: WordsQuote, { text: _not, ...to }: Change): WordsQuote {
  const next = { ...quote, ...to };
  return { ...next, agreed: to.agreed ?? (quote.agreed && isSameQuote(next, quote)) };
}

export const changeBlock = (words: ReleaseWords, id: string, to: Change): ReleaseWords =>
  withBlocks(words, (all) => all.map((b) => (b.id !== id ? b : b.kind === "quote" ? changedQuote(b, to) : { ...b, text: to.text ?? b.text })));

export const emptyBlock = (kind: WordsBlock["kind"], id: string): WordsBlock => (kind === "quote" ? { kind, id, words: "", person: "", role: "", agreed: false } : { kind, id, text: "" });

/** At the end, while there is room for one. */
export const addBlock = (words: ReleaseWords, block: WordsBlock): ReleaseWords => (words.blocks.length < RELEASE_LIMITS.blocks ? withBlocks(words, (all) => [...all, block]) : words);

export const removeBlock = (words: ReleaseWords, id: string): ReleaseWords => withBlocks(words, (all) => all.filter((b) => b.id !== id));

/** One place up (-1) or down (1). At the end of the list it stays where it is. */
export function moveBlock(words: ReleaseWords, id: string, by: -1 | 1): ReleaseWords {
  const from = words.blocks.findIndex((b) => b.id === id);
  const [block, other] = [words.blocks[from], words.blocks[from + by]];
  if (!block || !other) return words;
  return withBlocks(words, (all) => all.map((b, i) => (i === from ? other : i === from + by ? block : b)));
}

/**
 * Mine, to put over what somebody else saved meanwhile (`theirs`), or to come back to with Undo. A tick
 * that was there before (`was`, the last one we both had, and any of mine that may have been kept since)
 * comes along only while theirs still has it: they may have taken it off because that person said no.
 * One I gave since is mine to keep.
 */
export function withoutOldTicks(mine: ReleaseWords, was: ReadonlyArray<Release | ReleaseWords>, theirs: Release): ReleaseWords {
  const agreedIn = ({ blocks }: Release | ReleaseWords, quote: WordsQuote) => blocks.some((b) => b.kind === "quote" && Boolean(b.agreed) && b.id === quote.id && isSameQuote(b, quote));
  return withBlocks(mine, (all) => all.map((b) => (b.kind === "quote" && b.agreed && was.some((one) => agreedIn(one, b)) && !agreedIn(theirs, b) ? { ...b, agreed: false } : b)));
}

/** Somebody's words as they would be kept, with no space round any of them. Ones that can't be kept come back as they are. */
function tidy(words: ReleaseWords): ReleaseWords {
  const read = ReleaseWordsSchema.safeParse(words);
  return read.success ? read.data : words;
}

/** What the words say. Which numbers are still to look at is no part of that. */
const said = (words: ReleaseWords): string => JSON.stringify({ ...tidy(words), unsure: null });

/** Whether somebody's words are what is kept. */
export const isKept = (words: ReleaseWords, kept: Release): boolean => said(words) === said(releaseWordsOf(kept));

/**
 * The release as it is on the page, to check and copy: what is kept of it, with the words as
 * somebody has changed them since. An approval is for the kept words alone.
 */
export function asItStands(kept: Release, words: ReleaseWords): Release {
  const { unsure = kept.unsure, blocks, ...parts } = tidy(words);
  const was = new Map(kept.blocks.flatMap((b) => (b.kind === "quote" && b.agreed ? [[b.id, b.agreed] as const] : [])));
  return {
    ...kept,
    ...parts,
    blocks: blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: b.agreed ? (was.get(b.id) ?? { by: null, at: "" }) : null } : b)),
    unsure,
    approved: isKept(words, kept) ? kept.approved : null,
  };
}
