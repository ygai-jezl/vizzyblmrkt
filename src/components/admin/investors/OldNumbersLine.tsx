"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { personHref } from "@/lib/audience/paths";
import { INTRO_WORDS as W } from "@/lib/raise/said/words";
import type { BoardAnswer, BoardCard } from "./investorsApi";

/**
 * Under the investor board's header, for admins (RAISE_STALE_INTROS_ENABLED): whose intro drafts still
 * say a number their deck has changed since, each a link to the Intro panel on their page, which says
 * which number and what the deck shows now. Nothing is rewritten here. No line with none, and one that
 * says so when a deck couldn't be read.
 */

/** Names shown before the rest are asked for. */
const SHOWN = 5;

/** The people named, as their cards are on the board now: someone moved to Passed or Money in since is left out. Pure. */
export function oldNumberCards(board: Pick<BoardAnswer, "columns" | "oldNumbers">): BoardCard[] {
  const cards = new Map(board.columns.filter((c) => c.role === "open" || c.role === "active").flatMap((c) => c.cards.map((card) => [card.id, card])));
  return (board.oldNumbers?.people ?? []).flatMap((id) => cards.get(id) ?? []);
}

export function OldNumbersLine({ board, titleOf }: { board: Pick<BoardAnswer, "columns" | "oldNumbers">; titleOf: (card: BoardCard) => string }) {
  const [all, setAll] = useState(false);
  const people = oldNumberCards(board);
  const unchecked = !!board.oldNumbers?.unchecked;
  if (!people.length && !unchecked) return null;
  const shown = all ? people : people.slice(0, SHOWN);
  const more = people.length - shown.length;
  return (
    <div className="space-y-1 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
      {people.length ? (
        <p>
          {W.oldNumbersBoard(people.length)}{" "}
          {shown.map((card, i) => (
            <Fragment key={card.id}>
              {i ? (i === shown.length - 1 && !more ? " and " : ", ") : null}
              <Link href={`${personHref(card.id)}#intro`} className="font-medium underline underline-offset-2">
                {titleOf(card)}
              </Link>
            </Fragment>
          ))}
          {more ? null : "."}
          {people.length > SHOWN ? (
            <>
              {" "}
              <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="underline underline-offset-2">
                {all ? W.oldNumbersFewer : W.oldNumbersMore(more)}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {unchecked ? <p>{W.boardUnchecked}</p> : null}
    </div>
  );
}
