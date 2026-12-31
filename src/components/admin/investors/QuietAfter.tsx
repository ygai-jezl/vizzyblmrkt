"use client";

import { useEffect, useRef, useState } from "react";
import { QUIET_WORDS as W } from "@/lib/raise/pipeline/words";
import { keepQuietAfter, quietErrorText, saveQuietAfter, type BoardAnswer } from "./investorsApi";

const BUTTON = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";

/**
 * Quiet after, on the board's header for admins (INVESTOR_QUIET_LEARNING_ENABLED, Work task 53): the
 * days without a touch before someone in play is quiet, one number for the whole brand, and the
 * offer of the next one up when the team dismissed most of its newest quiet follow-ups. The board
 * loads again after either, since who is quiet changes with it.
 */
export function QuietAfter({ board, onChanged }: { board: BoardAnswer; onChanged: () => void }) {
  // What was picked or answered, until the board is loaded again: a moved card makes a new board with the same choices, a load brings new ones.
  const [picked, setPicked] = useState<{ on: BoardAnswer["quietChoices"]; days: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; error: boolean } | null>(null);
  // The board on screen when a save is answered, as an earlier load can land while it is on its way.
  const shown = useRef(board.quietChoices);
  useEffect(() => {
    shown.current = board.quietChoices;
  }, [board.quietChoices]);
  if (!board.quietChoices) return null;
  const answered = picked?.on === board.quietChoices;
  const now = picked && answered ? picked.days : board.quietAfterDays;

  const run = async (days: number, act: typeof saveQuietAfter, to: number, done: (cleared: number) => string) => {
    setPicked({ on: board.quietChoices, days });
    setBusy(true);
    setSaid(null);
    const r = await act(now, to);
    setBusy(false);
    setPicked(r.ok ? { on: shown.current, days } : picked);
    setSaid(r.ok ? { text: done(r.data.cleared ?? 0), error: false } : { text: quietErrorText(r.data), error: true });
    if (r.ok || r.data.error === "changed") onChanged();
  };
  const save = (days: number) => run(days, saveQuietAfter, days, (cleared) => W.saved(days, cleared));
  const keep = (to: number) => run(now, keepQuietAfter, to, () => W.kept(now));
  const offer = answered && !busy ? null : board.quietOffer;

  return (
    <div className="mt-1 space-y-1.5 text-sm text-neutral-500 dark:text-neutral-400">
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-2">
          {W.label}
          <select
            value={now}
            disabled={busy}
            onChange={(e) => void save(Number(e.target.value))}
            className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-900 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
          >
            {board.quietChoices.map((n) => (
              <option key={n} value={n}>
                {W.days(n)}
              </option>
            ))}
          </select>
        </label>
        {busy ? <span className="text-xs">{W.saving}</span> : null}
      </div>
      {offer ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-neutral-700 dark:text-neutral-300">
          <span>{W.asks(offer)}</span>
          <span className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void save(offer.to)}>
              {W.take(offer.to)}
            </button>
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void keep(offer.to)}>
              {W.keep(board.quietAfterDays)}
            </button>
          </span>
        </div>
      ) : null}
      {said ? (
        <p role={said.error ? "alert" : "status"} className={`text-xs ${said.error ? "text-red-600 dark:text-red-400" : ""}`}>
          {said.text}
        </p>
      ) : null}
    </div>
  );
}
