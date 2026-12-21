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
 * each other is drawn again here for framed blocks, from the same rule, but not on Paper's
 * Problem, which sits on its own tinted band.
 */
export const FRAME_CSS = `
.yge-block{position:relative;border-radius:8px}
.yge-block[data-yge-selected]{outline:2px solid #2563EB;outline-offset:6px}
.yge-block-name{position:absolute;top:-17px;left:6px;z-index:4;font:600 11px/1.6 system-ui,sans-serif;letter-spacing:0;text-transform:none;background:#2563EB;color:#FFFFFF;padding:0 8px;border-radius:4px}
.ygp[data-look=paper] .ygp-main>.yge-block:has(>section)+.yge-block>section:not(.ygp-problem){${SECTION_RULE}}
.yge-bar{position:absolute;top:-19px;right:6px;z-index:4;display:flex;gap:2px;background:#18181B;border-radius:8px;padding:3px}
.yge-bar button{border:0;background:#27272A;color:#BFDBFE;border-radius:6px;padding:4px 10px;font:600 12px/1.5 system-ui,sans-serif;letter-spacing:0;text-transform:none;cursor:pointer}
.yge-bar button:disabled{opacity:.5;cursor:default}
.yge-bar button:focus-visible,.yge-ask button:focus-visible,.yge-ask input:focus-visible{outline:2px solid #2563EB;outline-offset:2px}
.yge-ask{margin-top:14px;border:1px solid #C7D7FE;background:#FFFFFF;color:#18181B;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px;font:400 14px/1.5 system-ui,sans-serif;letter-spacing:0;text-transform:none;text-align:left}
.yge-ask label{font-weight:600;font-size:13px}
.yge-ask-row{display:flex;gap:8px}
.yge-ask input{flex:1;min-width:0;border:1px solid #D4D4D8;border-radius:6px;padding:8px 10px;font:inherit;color:#18181B;background:#FFFFFF}
.yge-ask button{border:0;background:#2563EB;color:#FFFFFF;border-radius:6px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer}
.yge-ask button:disabled{opacity:.6;cursor:default}
.yge-ask-note{margin:0;font-size:12px;color:#52525B}
.yge-ask-problem{margin:0;font-size:12px;color:#B91C1C}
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
    // Marked as handled too: the page canvas listens on the document, where React's own listener
    // sits, so stopping it from going further isn't enough for the canvas to leave it alone.
    e.stopPropagation();
    e.preventDefault();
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
