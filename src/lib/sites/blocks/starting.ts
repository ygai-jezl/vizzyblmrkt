import { BLOCK_LIMITS, BlockSchema, cleanLine, type Block, type HideableKind } from "./schema";

/**
 * The words a block starts with, for the first draft (firstDraft.ts, learning line
 * page_first_draft) and for a block added in the editor. Nothing here reads the server, so the
 * editor in the browser imports it: keep it to the block schema.
 */

/** The catalogue words a block added from Add a block starts with, so the editor can carry them in the page's language. */
export const STARTING_WORD_KEYS = ["page.count.line", "page.howItWorks.heading", "page.benefits.heading", "page.leaderboard.heading", "page.statusCheck.heading"] as const;

/**
 * A block added from Add a block (SITES_FULL_EDITOR_ENABLED), with the words it starts with: a
 * fixed mapping from the page language's catalogue, with no model call and no credits, as the
 * first draft's. Count takes its default line; Proof and FAQ start with one empty quote or
 * question and Problem empty; How it works and Benefits take their heading and three empty steps or
 * items; Leaderboard and Status check take their heading; an Image band starts with no picture. Each
 * is shown, so it is on the page at once and can be filled in place, though visitors see one only
 * once it has words (or a picture).
 */
export function startingBlock(kind: HideableKind, t: (key: string) => string, id: string): Block {
  const three = () => Array.from({ length: 3 }, () => ({ title: "", line: "" }));
  const start: Record<HideableKind, () => unknown> = {
    count: () => ({ kind, line: t("page.count.line") }),
    proof: () => ({ kind, quotes: [{ quote: "", name: "", from: "" }] }),
    faq: () => ({ kind, items: [{ question: "", answer: "" }] }),
    problem: () => ({ kind, heading: "", body: "" }),
    how_it_works: () => ({ kind, heading: fit(t("page.howItWorks.heading"), BLOCK_LIMITS.sectionHeading), steps: three() }),
    benefits: () => ({ kind, heading: fit(t("page.benefits.heading"), BLOCK_LIMITS.sectionHeading), items: three() }),
    leaderboard: () => ({ kind, heading: fit(t("page.leaderboard.heading"), BLOCK_LIMITS.shortHeading), line: "" }),
    status_check: () => ({ kind, heading: fit(t("page.statusCheck.heading"), BLOCK_LIMITS.shortHeading), line: "" }),
    image_band: () => ({ kind, picture: null, caption: "" }),
  };
  return BlockSchema.parse({ id, hidden: false, ...(start[kind]() as object) });
}

/** One line of at most `max` characters, cut at a word where it can be. */
export function fit(text: string, max: number): string {
  const clean = cleanLine(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cut).trim();
}
