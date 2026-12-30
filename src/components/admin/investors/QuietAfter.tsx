"use client";

import { useState } from "react";
import { QUIET_WORDS as W } from "@/lib/raise/pipeline/words";
import { quietErrorText, saveQuietAfter, type BoardAnswer } from "./investorsApi";

/**
 * Quiet after, on the board's header for admins (INVESTOR_QUIET_LEARNING_ENABLED, Work task 53): the
 * days without a touch before someone in play is quiet, one number for the whole brand. The board
 * loads again once it is saved, since who is quiet changes with it.
 */
export function QuietAfter({ board, onChanged }: { board: BoardAnswer; onChanged: () => void }) {
  // What was picked, until the board it was picked on is loaded again.
  const [picked, setPicked] = useState<{ on: BoardAnswer; days: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; error: boolean } | null>(null);
  if (!board.quietChoices) return null;

  const save = async (days: number) => {
    setPicked({ on: board, days });
    setBusy(true);
    setSaid(null);
    const r = await saveQuietAfter(board.quietAfterDays, days);
    setBusy(false);
    if (!r.ok) setPicked(null);
    setSaid(r.ok ? { text: W.saved(days, r.data.cleared ?? 0), error: false } : { text: quietErrorText(r.data), error: true });
    if (r.ok || r.data.error === "changed") onChanged();
  };

  return (
    <div className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
      <label className="inline-flex flex-wrap items-center gap-2">
        {W.label}
        <select
          value={picked?.on === board ? picked.days : board.quietAfterDays}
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
      {busy ? <span className="ml-2 text-xs">{W.saving}</span> : null}
      {said ? (
        <p role={said.error ? "alert" : "status"} className={`mt-1 text-xs ${said.error ? "text-red-600 dark:text-red-400" : ""}`}>
          {said.text}
        </p>
      ) : null}
    </div>
  );
}
