"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { personHref } from "@/lib/audience/paths";
import { inStageText, listValueText } from "@/lib/lists/display";
import { LIST_MESSAGES, LIST_WORDS } from "@/lib/lists/words";
import { liveListFields, type ListDefinition } from "@/lib/types/list";
import { Banner } from "../connect/ui";
import { BoardColumns, MoveMenu, type BoardColumnShape } from "../boards/BoardView";
import { errorWords, loadBoard, loadColumn, moveEntry, type BoardAnswer, type EntryRow, type Team } from "./listsApi";

/**
 * A list as a board (piece E): a column per stage in use with its count and its 50 newest in stage,
 * Load more per column, and a trailing No longer in use column while archived stages still hold
 * entries. Admins drag a card or use Move to; a move from a board that changed meanwhile answers
 * "This list changed. It has been reloaded." and nothing is written. Built on the investor board's
 * own board view (src/components/admin/boards/BoardView.tsx).
 */

type Card = EntryRow & { id: string };

/** The board's columns as the shared board draws them. Pure. */
export function boardColumns(board: Pick<BoardAnswer, "columns">): Array<BoardColumnShape<Card>> {
  return board.columns.map((c) => ({
    optionId: c.id,
    label: c.role === "archived" ? LIST_WORDS.noLongerInUse : c.label,
    count: c.count,
    live: c.role !== "archived",
    note: c.stale ? LIST_WORDS.staleAny(c.stale) : null,
    cards: c.rows.map((r) => ({ ...r, id: r.entryId })),
  }));
}

/** The board with one card moved, before the server answers: out of its column, into the new one. Pure. */
export function withMove(board: BoardAnswer, entryId: string, to: string, nowIso: string): BoardAnswer {
  const card = board.columns.flatMap((c) => c.rows).find((r) => r.entryId === entryId);
  if (!card) return board;
  const moved = { ...card, stage: to, stageAt: nowIso };
  return {
    ...board,
    columns: board.columns.map((c) => {
      const had = c.rows.some((r) => r.entryId === entryId);
      const rows = had ? c.rows.filter((r) => r.entryId !== entryId) : c.rows;
      if (c.id === to) return { ...c, count: c.count + 1, rows: [moved, ...rows] };
      return had ? { ...c, count: Math.max(0, c.count - 1), rows } : c;
    }),
  };
}

export function ListBoard({ list, team, onChanged }: { list: ListDefinition; team: Team; onChanged?: () => void }) {
  const [board, setBoard] = useState<BoardAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const fields = liveListFields(list).slice(0, 2);

  const reload = useCallback(() => {
    void loadBoard(list.key).then((r) => (r.ok ? setBoard(r.data) : setFailed(true)));
  }, [list.key]);
  useEffect(() => reload(), [reload]);

  if (failed) return <Banner tone="err">{LIST_MESSAGES.failed}</Banner>;
  if (!board) return <p className="text-sm text-neutral-500">{LIST_WORDS.loading}</p>;

  async function move(card: Card, to: string) {
    if (!board || to === card.stage) return;
    setError(null);
    setBoard(withMove(board, card.entryId, to, new Date().toISOString()));
    const r = await moveEntry(list.key, card.entryId, to, card.stage);
    if (r.ok) {
      onChanged?.();
      return;
    }
    // Someone changed it meanwhile: show the list as it is now, and say so.
    setError(r.data?.error === "stale" ? LIST_MESSAGES.stale : errorWords(r.data));
    reload();
  }

  async function more(stage: string, cursor: string) {
    const r = await loadColumn(list.key, stage, cursor);
    if (!r.ok) return setError(errorWords(r.data));
    setBoard((b) => (b ? { ...b, columns: b.columns.map((c) => (c.id === stage ? { ...c, rows: [...c.rows, ...r.data.rows], next: r.data.next } : c)) } : b));
  }

  const canMove = board.canMove;
  return (
    <div className="space-y-3">
      <p className="text-sm text-neutral-500 dark:text-neutral-400">{canMove ? LIST_WORDS.boardGuide(list.object) : LIST_MESSAGES.adminsOnly}</p>
      {error ? <Banner tone="err">{error}</Banner> : null}
      <BoardColumns
        columns={boardColumns(board)}
        canMove={canMove}
        stageOf={(c) => c.stage}
        onMove={(c, to) => void move(c, to)}
        emptyText={LIST_WORDS.emptyColumn}
        footer={(col) => {
          const next = board.columns.find((c) => c.id === col.optionId)?.next;
          return next ? (
            <button type="button" className="mx-2 mb-2 rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700" onClick={() => void more(col.optionId, next)}>
              {LIST_WORDS.loadMore}
            </button>
          ) : null;
        }}
        renderCard={(card, o) => {
          const title = card.name ?? card.sub ?? "Unnamed";
          return (
            <li
              key={card.id}
              {...o.drag}
              className={`rounded-md border border-neutral-200 bg-white p-2.5 text-sm shadow-sm dark:border-neutral-800 dark:bg-neutral-950 ${canMove ? "cursor-grab active:cursor-grabbing" : ""} ${o.dragging ? "opacity-50" : ""}`}
            >
              {list.object === "person" ? (
                <Link href={personHref(card.recordId)} draggable={false} className="block truncate font-medium hover:underline">
                  {title}
                </Link>
              ) : (
                <span className="block truncate font-medium">{title}</span>
              )}
              {card.sub && card.name ? <p className="truncate text-xs text-neutral-500">{card.sub}</p> : null}
              {fields.map((f) => {
                const v = listValueText(f, card.values[f.key], team);
                return v ? (
                  <p key={f.key} className="truncate text-xs text-neutral-600 dark:text-neutral-400">
                    {f.label}: {v}
                  </p>
                ) : null;
              })}
              <p className="mt-1 text-xs text-neutral-500">{inStageText(card.stageAt)}</p>
              {canMove && o.targets.length ? <MoveMenu card={card} title={title} targets={o.targets} onMove={(c, to) => void move(c, to)} word={LIST_WORDS.moveTo} /> : null}
            </li>
          );
        }}
      />
    </div>
  );
}
