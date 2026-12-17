import { canMove } from "@/lib/sites/blocks/order";
import { isVizzyBlockKind, shownWhileEditing, type Block, type PageDraft } from "@/lib/sites/blocks/schema";

/**
 * Selecting a block in the editor (VIZZY_SITES_ENABLED, website builder slice 6): click it on the
 * page, move into one of its words with the keyboard, or pick it in the Blocks list. The selected
 * block gets an outline and a bar; Escape closes its ask box first, then lets the block go. Pure:
 * the editor holds the selection in state.
 */

/** The selected block, by its id, and whether its ask box is open. */
export interface Selection {
  blockId: string;
  asking: boolean;
}

/** Select a block. The one already selected keeps its ask box as it was. */
export function selectBlock(sel: Selection | null, blockId: string): Selection {
  return sel?.blockId === blockId ? sel : { blockId, asking: false };
}

/** Open or close the selected block's ask box. */
export function setAsking(sel: Selection | null, asking: boolean): Selection | null {
  return sel && sel.asking !== asking ? { ...sel, asking } : sel;
}

/**
 * Open or close one block's ask box: only while that block is still the one selected, so an ask
 * that finishes after the person moved on never closes another block's box.
 */
export function setAskingFor(sel: Selection | null, blockId: string, asking: boolean): Selection | null {
  return sel?.blockId === blockId ? setAsking(sel, asking) : sel;
}

/** Escape: an open ask box closes first; then the block is let go. */
export function escapeSelection(sel: Selection | null): Selection | null {
  if (!sel) return null;
  return sel.asking ? { ...sel, asking: false } : null;
}

/**
 * The selection as the draft now stands: none when its block is no longer drawn (hidden, emptied,
 * or gone after a restore), so nothing stays selected that the person can't see.
 */
export function liveSelection(sel: Selection | null, draft: PageDraft): Selection | null {
  if (!sel) return null;
  const block = draft.blocks.find((b) => b.id === sel.blockId);
  return block && shownWhileEditing(block) ? sel : null;
}

/** The selected block itself, or null. */
export function selectedBlock(sel: Selection | null, draft: PageDraft): Block | null {
  const live = liveSelection(sel, draft);
  return live ? (draft.blocks.find((b) => b.id === live.blockId) ?? null) : null;
}

/**
 * Whether selecting is on: only in the editor while it can change the draft, and then in the full
 * editor (SITES_FULL_EDITOR_ENABLED), whose bar moves blocks, or where Vizzy can change this
 * brand's pages (the switch, the plan feature and an admin) inside the app's shell, which carries
 * the Vizzy panel.
 */
export function selectingOn(input: { canChange: boolean; vizzy: boolean; shell: boolean; full?: boolean }): boolean {
  return input.canChange && ((input.vizzy && input.shell) || input.full === true);
}

/**
 * What the selected block's bar carries: Ask Vizzy where Vizzy can change this page and knows the
 * block (VIZZY_BLOCK_KINDS), and in the full editor the tools, for every block but the Hero and the
 * Footer. A bar with neither isn't drawn.
 */
export function barParts(input: { block: Block; full: boolean; vizzy: boolean; shell: boolean }): { ask: boolean; tools: boolean } {
  return { ask: input.vizzy && input.shell && isVizzyBlockKind(input.block.kind), tools: input.full && canMove(input.block) };
}
