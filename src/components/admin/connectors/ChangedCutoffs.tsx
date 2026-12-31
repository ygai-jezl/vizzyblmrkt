"use client";

import { useState } from "react";
import { api } from "@/components/admin/connect/api";
import { cutoffLine, CUTOFF_WORDS as W } from "@/lib/connectors/signals/cutoffWords";
import type { DataSignalRule } from "@/lib/types/dataSignal";
import { BUTTON, HINT } from "./words";

export interface ChangedCutoff {
  rule: DataSignalRule;
  own: number;
  now: number;
}

/**
 * On a Search Console connection's Manage card: the numbers an admin changed for its suggestions
 * (SIGNAL_CUTOFF_LEARNING_ENABLED, Work task 53), each with Put back. The brand has one of each,
 * whichever of its sites a suggestion is from. `back` holds the ones put back since the page was
 * drawn: the screen keeps them, as this card goes when another connection is picked.
 */
export function ChangedCutoffs({ cutoffs, back, onBack }: { cutoffs: readonly ChangedCutoff[]; back: ReadonlySet<DataSignalRule>; onBack: (rule: DataSignalRule) => void }) {
  const [busy, setBusy] = useState<DataSignalRule | null>(null);
  const [error, setError] = useState<{ rule: DataSignalRule; text: string } | null>(null);
  if (!cutoffs.length) return null;

  const putBack = async ({ rule, now }: ChangedCutoff) => {
    setBusy(rule);
    setError(null);
    const r = await api<{ message?: string }>("/api/admin/data-signals/cutoffs", { method: "DELETE", body: JSON.stringify({ rule, now }) });
    setBusy(null);
    if (!r.ok) return setError({ rule, text: r.data?.message ?? W.failed });
    onBack(rule);
  };

  return (
    <div className="space-y-1.5 border-t border-neutral-200 pt-3 dark:border-neutral-800">
      <h4 className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{W.heading}</h4>
      {cutoffs.map((c) =>
        back.has(c.rule) ? (
          <p key={c.rule} role="status" className={HINT}>
            {W.putBack(c.rule, c.own)}
          </p>
        ) : (
          <div key={c.rule} className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 basis-48 text-sm">{cutoffLine(c)}</p>
            <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void putBack(c)}>
              {busy === c.rule ? W.using : W.back}
            </button>
            {error?.rule === c.rule ? (
              <p role="alert" className="w-full text-xs text-red-600 dark:text-red-400">
                {error.text}
              </p>
            ) : null}
          </div>
        ),
      )}
    </div>
  );
}
