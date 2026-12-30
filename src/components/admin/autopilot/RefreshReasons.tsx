"use client";

import { useState } from "react";
import { REASON_NAMES, REASON_WORDS as W } from "@/lib/content/blog/refreshReasonWords";
import type { RefreshDueReason } from "@/lib/types/articleRefresh";

export interface RefreshReasonRow {
  reason: RefreshDueReason;
  soon: boolean;
  offer: { hits: number; of: number } | null;
}

type Answer = "soon" | "keep" | "now";
const BUTTON = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

/**
 * On the Refresh clock: a reason the team mostly found nothing to change for, with the offer to move
 * it to look soon, and the ones already moved, each with the way back
 * (REFRESH_REASON_LEARNING_ENABLED, Work task 53). The rest are due now, and say nothing here.
 * Members see what was moved; admins answer.
 */
export function RefreshReasons({ reasons: initial, isAdmin }: { reasons: readonly RefreshReasonRow[]; isAdmin: boolean }) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState<{ reason: RefreshDueReason; answer: Answer } | null>(null);
  const [said, setSaid] = useState<{ text: string; error: boolean } | null>(null);

  const answer = async (reason: RefreshDueReason, how: Answer) => {
    setBusy({ reason, answer: how });
    setSaid(null);
    const res = await fetch("/api/admin/settings/refresh/reasons", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason, answer: how }) }).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { message?: string } | null | undefined;
      return setSaid({ text: body?.message ?? W.failed, error: true });
    }
    setRows((list) => list.map((r) => (r.reason === reason ? { ...r, soon: how === "soon", offer: null } : r)));
    setSaid({ text: how === "soon" ? W.moved(reason) : how === "keep" ? W.kept(reason) : W.movedBack(reason), error: false });
  };

  const button = (reason: RefreshDueReason, how: Answer, label: string) => (
    <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void answer(reason, how)}>
      {busy?.reason === reason && busy.answer === how ? W.saving : label}
    </button>
  );
  const shown = rows.filter((r) => r.soon || (isAdmin && r.offer));
  if (!shown.length && !said) return null;
  return (
    <div className="mt-3 space-y-2">
      <h3 className="text-xs font-semibold">{W.heading}</h3>
      <ul className="space-y-1.5 text-xs">
        {shown.map((r) => (
          <li key={r.reason} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span>
              {REASON_NAMES[r.reason]}: {r.soon ? W.soon : W.now}.{isAdmin && r.offer ? ` ${W.asks(r.offer)}` : ""}
            </span>
            {isAdmin && r.offer ? (
              <>
                {button(r.reason, "soon", W.move)}
                {button(r.reason, "keep", W.keep)}
              </>
            ) : null}
            {isAdmin && r.soon ? button(r.reason, "now", W.back) : null}
          </li>
        ))}
      </ul>
      {said ? (
        <p role={said.error ? "alert" : "status"} className={said.error ? "text-xs text-red-600 dark:text-red-400" : "text-xs text-neutral-600 dark:text-neutral-300"}>
          {said.text}
        </p>
      ) : null}
    </div>
  );
}
