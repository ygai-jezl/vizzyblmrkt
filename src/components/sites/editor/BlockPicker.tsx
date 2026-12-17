"use client";

import type { KeyboardEvent } from "react";
import { shownWhileEditing, type PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";

/**
 * The Blocks list beside the page while selecting is on (VIZZY_SITES_ENABLED): every block in page
 * order, the selected one pressed. Picking one here selects it as clicking it on the page does, so
 * everything works by keyboard alone. A block the page doesn't draw (hidden, or Proof and FAQ with
 * nothing in them) can't be selected, and says so.
 */
export function BlockPicker({ draft, selectedId, onSelect, onEscape }: { draft: PageDraft; selectedId: string | null; onSelect: (blockId: string) => void; onEscape: () => void }) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || selectedId === null) return;
    e.stopPropagation();
    onEscape();
  };
  return (
    <section aria-labelledby="yge-blocks-title" className="space-y-2" onKeyDown={onKeyDown}>
      <h3 id="yge-blocks-title" className="text-sm font-semibold">
        {W.blocksTitle}
      </h3>
      <ol className="space-y-1">
        {draft.blocks.map((block) => {
          const shown = shownWhileEditing(block);
          const on = block.id === selectedId;
          return (
            <li key={block.id}>
              <button
                type="button"
                aria-pressed={on}
                data-yge-pick={block.id}
                disabled={!shown}
                onClick={() => onSelect(block.id)}
                className={`w-full rounded-md border px-3 py-1.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60 ${
                  on ? "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950" : "border-neutral-200 bg-white hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900"
                }`}
              >
                <span className="font-medium">{W.blocks[block.kind]}</span>
                {on ? <span className="block text-xs text-blue-700 dark:text-blue-300">{W.selectedBadge}</span> : null}
                {!shown ? <span className="block text-xs text-neutral-600 dark:text-neutral-400">{W.notShown}</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.blocksNote}</p>
    </section>
  );
}
