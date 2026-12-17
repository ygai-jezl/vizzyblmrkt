import { isAlwaysOn, type Block, type BlockKind, type PageDraft } from "./schema";

/**
 * Arranging a page's blocks (SITES_FULL_EDITOR_ENABLED): move, add, remove, hide and show. Each
 * returns a new draft and leaves the one it was given as it was, so Undo keeps every step, and
 * returns the same draft when nothing changes, so the editor records nothing. Each keeps the page's
 * rules: the Hero first, the Footer last, one Waitlist, each kind at most once. Pure; the editor
 * and the server both use it.
 */

/** Where a block can go: from just below the Hero to just above the Footer. */
export function movableRange(draft: PageDraft): { first: number; last: number } {
  return { first: 1, last: draft.blocks.length - 2 };
}

/** Whether a block can move: every block but the Hero and the Footer. */
export function canMove(block: Block): boolean {
  return block.kind !== "hero" && block.kind !== "footer";
}

/** Move a block to `to` in the page's order, kept between the Hero and the Footer. */
export function moveBlock(draft: PageDraft, blockId: string, to: number): PageDraft {
  const from = draft.blocks.findIndex((b) => b.id === blockId);
  const block = draft.blocks[from];
  if (!block || !canMove(block) || !Number.isInteger(to)) return draft;
  const { first, last } = movableRange(draft);
  const place = Math.min(Math.max(to, first), last);
  if (place === from) return draft;
  const blocks = draft.blocks.filter((b) => b.id !== blockId);
  blocks.splice(place, 0, block);
  return { ...draft, blocks };
}

/** Move a block one place up (-1) or down (1); the same draft at either end. */
export function moveBy(draft: PageDraft, blockId: string, by: -1 | 1): PageDraft {
  const from = draft.blocks.findIndex((b) => b.id === blockId);
  return from < 0 ? draft : moveBlock(draft, blockId, from + by);
}

/** An id for a new block of `kind` that no block of the draft has. */
export function freeBlockId(draft: PageDraft, kind: BlockKind): string {
  const taken = new Set(draft.blocks.map((b) => b.id));
  if (!taken.has(kind)) return kind;
  for (let n = 2; ; n++) if (!taken.has(`${kind}-${n}`)) return `${kind}-${n}`;
}

/**
 * Add a block below the block `below` (the one selected), or just above the Footer when there is
 * none, it is the Footer or it isn't on the page. The same draft when the page already has that
 * kind, or the block is one every page has.
 */
export function addBlock(draft: PageDraft, block: Block, below: string | null = null): PageDraft {
  if (isAlwaysOn(block.kind) || draft.blocks.some((b) => b.kind === block.kind || b.id === block.id)) return draft;
  const at = draft.blocks.findIndex((b) => b.id === below);
  const footer = draft.blocks.length - 1;
  const place = at >= 0 && at < footer ? at + 1 : footer;
  const blocks = [...draft.blocks];
  blocks.splice(place, 0, block);
  return { ...draft, blocks };
}

/** Take a block off the page. Hero, Waitlist and Footer stay. */
export function removeBlock(draft: PageDraft, blockId: string): PageDraft {
  const block = draft.blocks.find((b) => b.id === blockId);
  if (!block || isAlwaysOn(block.kind)) return draft;
  return { ...draft, blocks: draft.blocks.filter((b) => b.id !== blockId) };
}

/** Hide or show a block, keeping its words. Hero, Waitlist and Footer always show. */
export function setHidden(draft: PageDraft, blockId: string, hidden: boolean): PageDraft {
  const block = draft.blocks.find((b) => b.id === blockId);
  if (!block || !("hidden" in block) || block.hidden === hidden) return draft;
  return { ...draft, blocks: draft.blocks.map((b) => (b.id === blockId ? ({ ...b, hidden } as Block) : b)) };
}

/**
 * What a save does to the page's arrangement: `words` when it keeps the same blocks in the same
 * order (it may change words, the look and what is hidden), `arranged` when it moves, adds or
 * removes a block.
 */
export function orderChange(before: PageDraft, after: PageDraft): "words" | "arranged" {
  if (before.blocks.length !== after.blocks.length) return "arranged";
  return before.blocks.every((b, i) => b.id === after.blocks[i]?.id && b.kind === after.blocks[i]?.kind) ? "words" : "arranged";
}
