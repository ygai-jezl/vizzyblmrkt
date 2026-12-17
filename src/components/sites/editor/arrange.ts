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

/**
 * What Undo or Redo did to the page's arrangement, said aloud: "Undone. FAQ is back on the page."
 * With the block it concerns, so the keyboard has somewhere to go when its control went with it.
 * Null when the step changed only words or the look, which the person sees where they are.
 * Two neighbours that swapped places could each be the one that moved: `prefer`, the selected
 * block, which is the one the person moved, settles it.
 */
export function stepLine(before: PageDraft, after: PageDraft, kind: "undo" | "redo", prefer: string | null = null): { say: string; block: Block } | null {
  const lead = kind === "undo" ? W.undoneSay : W.redoneSay;
  const was = new Map(before.blocks.map((b) => [b.id, b]));
  const now = new Map(after.blocks.map((b) => [b.id, b]));
  const back = after.blocks.find((b) => !was.has(b.id));
  if (back) return { say: `${lead} ${W.backSay(W.blocks[back.kind])}`, block: back };
  const off = before.blocks.find((b) => !now.has(b.id));
  if (off) return { say: `${lead} ${W.offSay(W.blocks[off.kind])}`, block: off };
  const flipped = after.blocks.find((b) => "hidden" in b && b.hidden !== (was.get(b.id) as { hidden?: boolean } | undefined)?.hidden);
  if (flipped) {
    const name = W.blocks[flipped.kind];
    return { say: `${lead} ${"hidden" in flipped && flipped.hidden ? W.hiddenSay(name) : W.shownSay(name)}`, block: flipped };
  }
  const ids = (d: PageDraft, skip: string) => d.blocks.filter((b) => b.id !== skip).map((b) => b.id).join(" ");
  if (ids(before, "") === ids(after, "")) return null;
  // One block moved: the one that, left out, leaves both orders the same.
  const could = after.blocks.filter((b) => ids(before, b.id) === ids(after, b.id));
  const moved = could.find((b) => b.id === prefer) ?? could[0];
  const line = moved ? movedLine(after, moved.id) : null;
  return { say: line ? `${lead} ${line}` : lead, block: moved ?? after.blocks[0]! };
}
