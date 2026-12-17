"use client";

import type { ReactNode } from "react";
import { canMove, movableRange } from "@/lib/sites/blocks/order";
import { isAlwaysOn, type PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";

/** Which of a block's move tools the keyboard was on, to put it back there after the block moves. */
export type Tool = "up" | "down";

/**
 * The full editor's tools on the selected block's bar (SITES_FULL_EDITOR_ENABLED): Move up and
 * Move down, the keyboard's way to move a block, each off where the block can't go further; then
 * Hide, which keeps its words, and Remove, which takes it off the page and back to Add a block.
 * None for the Hero and the Footer, which stay where they are, and no Hide or Remove for the
 * Waitlist, which every page has.
 */
export function BlockTools({
  draft,
  blockId,
  onMove,
  onHide,
  onRemove,
}: {
  draft: PageDraft;
  blockId: string;
  onMove: (by: -1 | 1, tool: Tool) => void;
  onHide: () => void;
  onRemove: () => void;
}) {
  const at = draft.blocks.findIndex((b) => b.id === blockId);
  const block = draft.blocks[at];
  if (!block || !canMove(block)) return null;
  const { first, last } = movableRange(draft);
  return (
    <>
      <button type="button" data-yge-tool="up" disabled={at <= first} onClick={() => onMove(-1, "up")}>
        {W.moveUp}
      </button>
      <button type="button" data-yge-tool="down" disabled={at >= last} onClick={() => onMove(1, "down")}>
        {W.moveDown}
      </button>
      {isAlwaysOn(block.kind) ? null : (
        <>
          <button type="button" data-yge-tool="hide" onClick={onHide}>
            {W.hide}
          </button>
          <button type="button" data-yge-tool="remove" onClick={onRemove}>
            {W.remove}
          </button>
        </>
      )}
    </>
  );
}

/** The selected block's bar, for a block with tools and no Ask (AskBlock draws its own). */
export function ToolBar({ children }: { children: ReactNode }) {
  return <div className="yge-bar">{children}</div>;
}
