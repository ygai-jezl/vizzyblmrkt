import { isAlwaysOn, type Block, type PageDraft } from "@/lib/sites/blocks/schema";
import { OUTLINE_WORDS } from "@/lib/sites/vizzy/words";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";

/**
 * The full editor's Blocks list (SITES_FULL_EDITOR_ENABLED): each block's state and summary, where
 * a dragged block lands, and the line a move announces. Pure.
 */

export type BlockState = keyof typeof W.blockStates;

/** Where a block stands: the Hero always first, the Waitlist always on, the Footer always last, the rest shown or hidden. */
export function blockState(block: Block): BlockState {
  if (block.kind === "hero") return "first";
  if (block.kind === "footer") return "last";
  if (isAlwaysOn(block.kind)) return "always";
  return "hidden" in block && block.hidden ? "hidden" : "shown";
}

/** A few words on what a block holds ("3 steps"), or null when its name says enough. */
export function blockSummary(block: Block): string | null {
  switch (block.kind) {
    case "how_it_works":
      return OUTLINE_WORDS.steps(block.steps.length);
    case "benefits":
      return OUTLINE_WORDS.items(block.items.length);
    case "proof":
      return OUTLINE_WORDS.quotes(block.quotes.length);
    case "faq":
      return OUTLINE_WORDS.questions(block.items.length);
    default:
      return null;
  }
}

/**
 * Where a dragged block lands, as an index in the page's order: the number of other rows whose
 * middle is above the pointer. The rows are the list's as drawn, the dragged one at `from`.
 * moveBlock keeps the result between the Hero and the Footer.
 */
export function dropIndex(y: number, rows: ReadonlyArray<{ top: number; bottom: number }>, from: number): number {
  return rows.filter((r, i) => i !== from && (r.top + r.bottom) / 2 < y).length;
}

/** The line a move announces: "How it works moved to place 4 of 8, below Waitlist." Null for a block not on the page. */
export function movedLine(draft: PageDraft, blockId: string): string | null {
  const at = draft.blocks.findIndex((b) => b.id === blockId);
  const above = draft.blocks[at - 1];
  if (at < 1 || !above) return null;
  return W.moved(W.blocks[draft.blocks[at]!.kind], at + 1, draft.blocks.length, W.blocks[above.kind]);
}
