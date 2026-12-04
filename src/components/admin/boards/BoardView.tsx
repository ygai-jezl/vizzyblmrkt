"use client";

import { useState, type DragEvent, type ReactNode } from "react";

/**
 * A board of cards in stage columns, shared by the investor and funding board
 * (src/components/admin/investors/InvestorBoard.tsx) and lists (src/components/admin/lists/ListBoard.tsx).
 * Admins move a card by dragging it onto a column or with its Move to menu (keyboard and touch): a
 * disclosure of one button a stage, so only a press moves a card, never an arrow key on a closed
 * select (which Windows browsers treat as a pick). A column no longer in use takes no drops.
 */

/** One column: a stage, its count, and the cards it shows. */
export interface BoardColumnShape<C> {
  optionId: string;
  label: string;
  count: number;
  /** False for the trailing No longer in use column: it takes no drops and is never a Move to target. */
  live: boolean;
  cards: readonly C[];
  /** A line under the column's name, such as how many sat there 14 days or more. */
  note?: string | null;
}

/** What a card spreads on its own `<li>` so the board can drag it. */
export interface CardDrag {
  draggable: boolean;
  onDragStart?: (e: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
}

const menuClass =
  "mt-2 w-full cursor-pointer list-none rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950 [&::-webkit-details-marker]:hidden";
const stageButtonClass =
  "block w-full rounded px-2 py-1 text-left text-xs hover:bg-neutral-100 focus-visible:bg-neutral-100 dark:hover:bg-neutral-800 dark:focus-visible:bg-neutral-800";

/**
 * A card's Move to menu: a disclosure that opens a list of its stages, each a real button, so only
 * pressing one moves the card (Enter, Space, a click or a tap). Opening, closing or moving through
 * the list moves nothing. No hooks, so a test can call it and press its buttons.
 */
export function MoveMenu<C>({
  card,
  title,
  targets,
  onMove,
  word = "Move to",
}: {
  card: C;
  title: string;
  targets: ReadonlyArray<{ optionId: string; label: string }>;
  onMove: (card: C, to: string) => void;
  /** The menu's name: "Move to". */
  word?: string;
}) {
  return (
    <details className="mt-2">
      <summary aria-label={`${word}: ${title}`} className={menuClass}>
        {word}
      </summary>
      <ul className="mt-1 space-y-0.5 rounded-md border border-neutral-200 bg-white p-1 dark:border-neutral-800 dark:bg-neutral-950">
        {targets.map((c) => (
          <li key={c.optionId}>
            <button
              type="button"
              className={stageButtonClass}
              onClick={(e) => {
                // Close the menu, then move: the card reloads in its new column.
                e.currentTarget.closest("details")?.removeAttribute("open");
                onMove(card, c.optionId);
              }}
            >
              {c.label}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Where a card can be moved: every column in use but its own, in board order. Pure. */
export function moveTargetsOf<C>(columns: readonly BoardColumnShape<C>[], stage: string | null): Array<BoardColumnShape<C>> {
  return columns.filter((c) => c.live && c.optionId !== stage);
}

/**
 * The columns, each a drop target while a card is dragged over it (except its own and No longer in
 * use). `renderCard` draws one card as an `<li>`, spreading `drag` on it.
 */
export function BoardColumns<C extends { id: string }>({
  columns,
  canMove,
  stageOf,
  onMove,
  renderCard,
  emptyText,
  footer,
}: {
  columns: readonly BoardColumnShape<C>[];
  canMove: boolean;
  /** The stage a card is in now. */
  stageOf: (card: C) => string | null;
  onMove?: (card: C, to: string) => void;
  renderCard: (card: C, o: { dragging: boolean; drag: CardDrag; targets: Array<BoardColumnShape<C>> }) => ReactNode;
  emptyText: string;
  /** Under a column's cards, such as Load more. */
  footer?: (column: BoardColumnShape<C>) => ReactNode;
}) {
  const [dragging, setDragging] = useState<C | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const drag = (card: C | null) => {
    setDragging(card);
    if (!card) setOver(null);
  };
  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {columns.map((col) => {
        const droppable = canMove && !!dragging && col.live && col.optionId !== stageOf(dragging);
        return (
          <section
            key={col.optionId}
            aria-label={col.label}
            onDragOver={
              droppable
                ? (e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (over !== col.optionId) setOver(col.optionId);
                  }
                : undefined
            }
            onDragLeave={
              droppable
                ? (e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
                  }
                : undefined
            }
            onDrop={
              droppable
                ? (e) => {
                    e.preventDefault();
                    const card = dragging;
                    drag(null);
                    if (card && onMove) onMove(card, col.optionId);
                  }
                : undefined
            }
            className={`flex w-64 shrink-0 flex-col rounded-lg border bg-neutral-50 dark:bg-neutral-900/40 ${
              over === col.optionId ? "border-neutral-900 dark:border-white" : "border-neutral-200 dark:border-neutral-800"
            }`}
          >
            <header className="flex items-baseline justify-between gap-2 px-3 py-2">
              <h3 className={`truncate text-sm font-medium ${col.live ? "" : "text-neutral-500"}`}>{col.label}</h3>
              <span className="text-xs tabular-nums text-neutral-500">{col.count.toLocaleString("en-GB")}</span>
            </header>
            {col.note ? <p className="-mt-1 px-3 pb-1 text-xs text-amber-700 dark:text-amber-400">{col.note}</p> : null}
            <ul className="max-h-[70vh] space-y-2 overflow-y-auto px-2 pb-2">
              {col.cards.length ? (
                col.cards.map((card) =>
                  renderCard(card, {
                    dragging: dragging?.id === card.id,
                    targets: moveTargetsOf(columns, stageOf(card)),
                    drag: canMove
                      ? {
                          draggable: true,
                          onDragStart: (e) => {
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", card.id);
                            drag(card);
                          },
                          onDragEnd: () => drag(null),
                        }
                      : { draggable: false },
                  }),
                )
              ) : (
                <li className="px-1 py-2 text-xs text-neutral-500">{emptyText}</li>
              )}
            </ul>
            {footer ? footer(col) : null}
          </section>
        );
      })}
    </div>
  );
}
