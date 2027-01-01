import { RELEASE_LIMITS, releaseWordsOf, ReleaseWordsSchema, type Release, type ReleaseWords } from "./types";

/** What somebody does to a release on its page, as plain changes to its words. Pure and client-safe. */

export type WordsBlock = ReleaseWords["blocks"][number];
export type WordsQuote = Extract<WordsBlock, { kind: "quote" }>;
type Change = { text?: string; words?: string; person?: string; role?: string; agreed?: boolean };

const withBlocks = (words: ReleaseWords, make: (blocks: WordsBlock[]) => WordsBlock[]): ReleaseWords => ({ ...words, blocks: make(words.blocks) });
const differs = (now: string | undefined, was: string) => now !== undefined && now.trim() !== was.trim();

/** A tick says that this person agreed to these very words, so a change to either takes it off. */
const changedQuote = (quote: WordsQuote, { text: _not, ...to }: Change): WordsQuote => ({ ...quote, ...to, agreed: to.agreed ?? (quote.agreed && !differs(to.words, quote.words) && !differs(to.person, quote.person)) });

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

/** What the words say, as they would be kept: no space round them, and nothing of what somebody has looked at. */
const said = (words: ReleaseWords): string => JSON.stringify({ ...ReleaseWordsSchema.parse(words), sure: [] });

/** Whether somebody's words are what is kept. */
export const isKept = (words: ReleaseWords, kept: Release): boolean => said(words) === said(releaseWordsOf(kept));

/**
 * The release as it is on the page, to check and copy: what is kept of it, with the words as
 * somebody has changed them since. An approval is for the kept words alone.
 */
export function asItStands(kept: Release, { sure, blocks, ...parts }: ReleaseWords): Release {
  const was = new Map(kept.blocks.flatMap((b) => (b.kind === "quote" && b.agreed ? [[b.id, b.agreed] as const] : [])));
  return {
    ...kept,
    ...parts,
    blocks: blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: b.agreed ? (was.get(b.id) ?? { by: null, at: "" }) : null } : b)),
    unsure: kept.unsure.filter((n) => !sure.includes(n)),
    approved: isKept({ ...parts, blocks, sure }, kept) ? kept.approved : null,
  };
}
