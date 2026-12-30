"use client";

import { useState } from "react";
import { api } from "@/components/admin/connect/api";
import { CUTOFF_WORDS as W } from "@/lib/connectors/signals/cutoffWords";
import { reviewAnchor } from "@/lib/review/ids";
import type { ReviewItem } from "@/lib/review/summary";

/**
 * Review: an offer to change how big a number a suggestion from Search Console needs
 * (SIGNAL_CUTOFF_LEARNING_ENABLED, Work task 53). Use takes it, Keep leaves the number as it is; the
 * server works the offer out again first, so one that has gone changes nothing. Admins only: the
 * page draws it only for them.
 */
type RowItem = ReviewItem & { cutoff: NonNullable<ReviewItem["cutoff"]> };

const GHOST = "rounded-md px-3 py-1.5 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink disabled:opacity-50";
const ACT = "shrink-0 rounded-md border border-shell-line px-3 py-1.5 text-sm font-medium hover:bg-shell-hover disabled:opacity-50";

export function CutoffRow({ item }: { item: RowItem }) {
  const { rule, from, to } = item.cutoff;
  const [busy, setBusy] = useState<"use" | "keep" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const answer = async (what: "use" | "keep") => {
    setBusy(what);
    setError(null);
    const r = await api<{ message?: string }>("/api/admin/data-signals/cutoffs", { method: "POST", body: JSON.stringify({ rule, from, to, answer: what }) });
    setBusy(null);
    if (!r.ok) return setError(r.data?.message ?? W.failed);
    setDone(what === "use" ? W.used(rule, to) : W.kept);
  };

  if (done) {
    return (
      <li role="status" className="px-4 py-1 text-xs text-shell-muted">
        {done}
      </li>
    );
  }
  return (
    <li id={reviewAnchor(item.id)} className="flex scroll-mt-16 flex-wrap items-center gap-3 rounded-lg border border-shell-line bg-shell-card px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-medium">{item.title}</p>
        {(item.details ?? [item.detail]).map((line) => (
          <p key={line} className="text-xs text-shell-muted text-pretty">
            {line}
          </p>
        ))}
        {error ? (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </div>
      <button type="button" disabled={busy !== null} onClick={() => void answer("keep")} className={GHOST}>
        {busy === "keep" ? W.using : W.keep(from)}
      </button>
      <button type="button" disabled={busy !== null} onClick={() => void answer("use")} className={ACT}>
        {busy === "use" ? W.using : W.take(to)}
      </button>
    </li>
  );
}
