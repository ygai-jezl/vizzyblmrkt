"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { canMove, moveBlock } from "@/lib/sites/blocks/order";
import { isAlwaysOn, shownWhileEditing, type Block, type PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";
import { blockState, blockSummary, dropIndex } from "./arrange";

/** A block being dragged by its handle, and the place in the page's order it would land now. */
interface Drag {
  blockId: string;
  pointerId: number;
  to: number;
}

const PICK = "rounded-md border px-3 py-1.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60";
const PICK_ON = "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950";
const PICK_OFF = "border-neutral-200 bg-white hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900";

/** A Proof with no quotes or a FAQ with no questions, not hidden: the page leaves it out until it has some. */
export function isEmptyBlock(block: Block): boolean {
  if ("hidden" in block && block.hidden) return false;
  return (block.kind === "proof" && block.quotes.length === 0) || (block.kind === "faq" && block.items.length === 0);
}

/**
 * The Blocks list beside the page while selecting is on: every block in page order, the selected
 * one pressed. Picking one here selects it as clicking it on the page does, so everything works by
 * keyboard alone. A block the page doesn't draw (hidden, or Proof and FAQ with nothing in them)
 * can't be selected, and says so.
 *
 * In the full editor (SITES_FULL_EDITOR_ENABLED, `onMove` given) each row also says where its block
 * stands (Always first, Always on, Always last, Shown or Hidden) and what it holds ("3 steps"), and
 * every block but the Hero and the Footer has a handle to drag it by, with the mouse or a finger:
 * the list shows where it would land, and letting go moves it there. The handle is for the pointer
 * only; the keyboard moves a block with Move up and Move down on its bar. A hidden block, which the
 * page doesn't draw and so can't be selected, has Show here, and an empty Proof or FAQ, which the
 * page doesn't draw either, has Remove.
 */
export function BlockPicker({
  draft,
  selectedId,
  onSelect,
  onEscape,
  onMove,
  onShow,
  onRemove,
  onFill,
}: {
  draft: PageDraft;
  selectedId: string | null;
  onSelect: (blockId: string) => void;
  onEscape: () => void;
  /** The full editor: a drag let go, to move the block to this place in the page's order. */
  onMove?: (blockId: string, to: number) => void;
  /** The full editor: Show on a hidden block. */
  onShow?: (blockId: string) => void;
  /** The full editor: Remove on a block the page doesn't draw because it is empty. */
  onRemove?: (blockId: string) => void;
  /** The full editor: Add a quote or Add a question on an empty Proof or FAQ, to fill it in Every field. */
  onFill?: (blockId: string) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // While dragging, the list shows the order letting go would make.
  const shown = drag ? moveBlock(draft, drag.blockId, drag.to) : draft;
  // The latest of each, for the window's listeners while a drag lasts.
  const latest = useRef({ drag, draft, onMove });
  latest.current = { drag, draft, onMove };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape") return;
    if (drag) {
      e.stopPropagation();
      setDrag(null);
      return;
    }
    if (selectedId === null) return;
    e.stopPropagation();
    onEscape();
  };

  function start(e: PointerEvent<HTMLElement>, blockId: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ blockId, pointerId: e.pointerId, to: draft.blocks.findIndex((b) => b.id === blockId) });
  }

  // While a drag lasts, the window follows the pointer and the letting go: the list redraws in the
  // order it would land, which can take the handle out of the page and its pointer capture with it,
  // so the handle alone could miss the letting go. Escape anywhere cancels it.
  const dragging = drag ? `${drag.blockId} ${drag.pointerId}` : null;
  useEffect(() => {
    if (!dragging) return;
    const mine = (e: globalThis.PointerEvent) => {
      const d = latest.current.drag;
      return d && e.pointerId === d.pointerId ? d : null;
    };
    const follow = (e: globalThis.PointerEvent) => {
      const d = mine(e);
      if (!d || !listRef.current) return;
      const rows = [...listRef.current.querySelectorAll<HTMLElement>("[data-yge-row]")].map((el) => el.getBoundingClientRect());
      const from = moveBlock(latest.current.draft, d.blockId, d.to).blocks.findIndex((b) => b.id === d.blockId);
      const to = dropIndex(e.clientY, rows, from);
      if (to !== d.to) setDrag({ ...d, to });
    };
    const end = (keep: boolean) => (e: globalThis.PointerEvent) => {
      const d = mine(e);
      if (!d) return;
      setDrag(null);
      if (keep) latest.current.onMove?.(d.blockId, d.to);
    };
    const up = end(true);
    const cancel = end(false);
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setDrag(null);
    };
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
    };
  }, [dragging]);

  function pickButton(block: Block, full: boolean) {
    const drawn = shownWhileEditing(block);
    const on = block.id === selectedId;
    const state = full ? blockState(block) : null;
    // An empty Proof or FAQ isn't drawn: say why, not "Shown" beside "Not on the page".
    const empty = isEmptyBlock(block);
    return (
      <button
        type="button"
        aria-pressed={on}
        data-yge-pick={block.id}
        disabled={!drawn}
        onClick={() => onSelect(block.id)}
        className={full ? `min-w-0 flex-1 ${PICK} ${on ? PICK_ON : PICK_OFF}${drag?.blockId === block.id ? " ring-2 ring-blue-600" : ""}` : `w-full ${PICK} ${on ? PICK_ON : PICK_OFF}`}
      >
        <span className="font-medium">{W.blocks[block.kind]}</span>
        {state && !empty ? <span className="block text-xs text-neutral-600 dark:text-neutral-400">{[W.blockStates[state], blockSummary(block)].filter(Boolean).join(" · ")}</span> : null}
        {on ? <span className="block text-xs text-blue-700 dark:text-blue-300">{W.selectedBadge}</span> : null}
        {empty ? (
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">{W.emptyBlock}</span>
        ) : !drawn && state !== "hidden" ? (
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">{W.notShown}</span>
        ) : null}
      </button>
    );
  }

  return (
    <section aria-labelledby="yge-blocks-title" className="space-y-2" onKeyDown={onKeyDown}>
      <h3 id="yge-blocks-title" className="text-sm font-semibold">
        {W.blocksTitle}
      </h3>
      <ol ref={listRef} className="space-y-1">
        {shown.blocks.map((block) =>
          onMove ? (
            <li key={block.id} data-yge-row={block.id} className="flex items-stretch gap-1">
              {canMove(block) ? (
                <span
                  aria-hidden="true"
                  title={W.dragTitle}
                  data-yge-handle={block.id}
                  onPointerDown={(e) => start(e, block.id)}
                  style={{ touchAction: "none" }}
                  className={`flex w-6 shrink-0 select-none items-center justify-center rounded-md text-neutral-500 ${drag?.blockId === block.id ? "cursor-grabbing bg-blue-50 dark:bg-blue-950" : "cursor-grab hover:bg-neutral-100 dark:hover:bg-neutral-900"}`}
                >
                  ⠿
                </span>
              ) : (
                <span aria-hidden="true" className="w-6 shrink-0" />
              )}
              {pickButton(block, true)}
              {onShow && blockState(block) === "hidden" ? (
                <button
                  type="button"
                  data-yge-show={block.id}
                  aria-label={W.showBlockLabel(W.blocks[block.kind])}
                  onClick={() => onShow(block.id)}
                  className="shrink-0 rounded-md border border-neutral-200 bg-white px-2 text-xs font-medium hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900"
                >
                  {W.showBlock}
                </button>
              ) : null}
              {onFill && isEmptyBlock(block) ? (
                <button
                  type="button"
                  data-yge-fill={block.id}
                  onClick={() => onFill(block.id)}
                  className="shrink-0 rounded-md border border-neutral-200 bg-white px-2 text-xs font-medium hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900"
                >
                  {block.kind === "proof" ? W.addQuote : W.addQuestion}
                </button>
              ) : null}
              {onRemove && blockState(block) === "shown" && !isAlwaysOn(block.kind) && !shownWhileEditing(block) ? (
                <button
                  type="button"
                  data-yge-remove={block.id}
                  aria-label={W.removeBlockLabel(W.blocks[block.kind])}
                  onClick={() => onRemove(block.id)}
                  className="shrink-0 rounded-md border border-neutral-200 bg-white px-2 text-xs font-medium hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900"
                >
                  {W.remove}
                </button>
              ) : null}
            </li>
          ) : (
            <li key={block.id}>{pickButton(block, false)}</li>
          ),
        )}
      </ol>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">{onMove ? W.blocksNoteFull : W.blocksNote}</p>
    </section>
  );
}
