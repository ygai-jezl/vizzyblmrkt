"use client";

import type { SendReach } from "@/lib/consent/reach";
import { REACH_REASON, REACH_WORDS, reachLine } from "@/lib/consent/words";
import { Dialog } from "../settings/Dialog";

/**
 * The confirm before a send while the consent check is on (CONSENT_CHECK_ENABLED, piece F2): how
 * many get it, of how many, and the reasons for the rest, counted from the consent record the send
 * asks. Cancel, or go ahead.
 */
export function SendReachDialog({
  title,
  among,
  reach,
  confirm,
  note,
  footnote = REACH_WORDS.footnote,
  busy = false,
  onCancel,
  onConfirm,
}: {
  title: string;
  among: string;
  reach: SendReach;
  confirm: string;
  /** What else to know before sending, such as that it can't be undone. */
  note?: string;
  /** What the count describes, under it: Mailchimp's exclusion for a broadcast, the per-invite check for a wave. */
  footnote?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog title={title} busy={busy} onClose={onCancel}>
      <div className="space-y-3 text-sm">
        <p>
          <span className="text-2xl font-semibold tabular-nums">{reach.atLeast ? `${reach.get.toLocaleString("en-GB")}+` : reach.get.toLocaleString("en-GB")}</span>{" "}
          <span className="text-neutral-500">{reachLine(reach, among)}</span>
        </p>
        {reach.reasons.length ? (
          <ul className="divide-y divide-neutral-100 rounded-md border border-neutral-200 dark:divide-neutral-900 dark:border-neutral-800">
            {reach.reasons.map((r) => (
              <li key={r.why} className="flex items-baseline gap-3 px-3 py-2">
                <span className="w-14 text-right font-medium tabular-nums">{r.n.toLocaleString("en-GB")}</span>
                <span>{REACH_REASON[r.why]}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {reach.get === 0 && !reach.atLeast ? <p className="text-neutral-500">{REACH_WORDS.nobody}</p> : null}
        {reach.atLeast ? <p className="text-xs text-neutral-500">{REACH_WORDS.atLeastNote}</p> : null}
        {reach.phoneOnly ? <p className="text-xs text-neutral-500">{REACH_WORDS.phoneOnly(reach.phoneOnly)}</p> : null}
        {note ? <p>{note}</p> : null}
        <p className="text-xs text-neutral-500">{footnote}</p>
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700"
        >
          {REACH_WORDS.cancel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy || (reach.get === 0 && !reach.atLeast)}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {confirm}
        </button>
      </div>
    </Dialog>
  );
}
