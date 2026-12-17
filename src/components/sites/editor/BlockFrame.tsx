"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { SECTION_RULE } from "@/lib/sites/blocks/layouts";
import type { Block } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";

/**
 * The editor's frame around each block it draws while selecting is on (VIZZY_SITES_ENABLED): the
 * outline and the block's name when selected, and the bar beneath it. Clicking anywhere in a block,
 * or moving into one of its words with the keyboard, selects it; Escape closes its ask box, then
 * lets it go. The public page never has these frames.
 *
 * The frames sit between the page and its blocks, so Paper's rule between two blocks that follow
 * each other is drawn again here for framed blocks, from the same rule.
 */
export const FRAME_CSS = `
.yge-block{position:relative;border-radius:8px}
.yge-block[data-yge-selected]{outline:2px solid #2563EB;outline-offset:6px}
.yge-block-name{position:absolute;top:-17px;left:6px;z-index:4;font:600 11px/1.6 system-ui,sans-serif;letter-spacing:0;text-transform:none;background:#2563EB;color:#FFFFFF;padding:0 8px;border-radius:4px}
.ygp[data-look=paper] .ygp-main>.yge-block:has(>section)+.yge-block>section{${SECTION_RULE}}
`;

export function BlockFrame({
  block,
  selected,
  onSelect,
  onEscape,
  bar,
  children,
}: {
  block: Block;
  selected: boolean;
  onSelect: (blockId: string) => void;
  onEscape: () => void;
  /** Drawn under the block while it is selected. */
  bar?: ReactNode;
  children: ReactNode;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || !selected) return;
    e.stopPropagation();
    onEscape();
  };
  return (
    <div
      className="yge-block"
      data-yge-block={block.id}
      data-yge-selected={selected ? "" : undefined}
      onClickCapture={() => onSelect(block.id)}
      onFocusCapture={() => onSelect(block.id)}
      onKeyDown={onKeyDown}
    >
      {selected ? (
        <span className="yge-block-name" aria-hidden="true">
          {W.blocks[block.kind]}
        </span>
      ) : null}
      {children}
      {selected && bar ? bar : null}
    </div>
  );
}
