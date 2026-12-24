"use client";

import { APPROVE_REASON_LABEL, SIGNAL_COPY } from "@/lib/work/words";
import { APPROVE_REASONS, WORK_LIMITS, type ApproveReason } from "@/lib/work/types";

/** What a person may say when they approve a plan, all of it optional. */
export interface ApproveWhyValue {
  reason: ApproveReason | null;
  note: string;
}

export const NO_APPROVE_WHY: ApproveWhyValue = { reason: null, note: "" };

/** The value as the decisions route takes it: nothing for what the person left out. */
export function approveWhyBody(v: ApproveWhyValue): { approveReason?: ApproveReason; why?: string } {
  return { ...(v.reason ? { approveReason: v.reason } : {}), ...(v.note.trim() ? { why: v.note.trim() } : {}) };
}

/**
 * Why a person approves a plan (WORK_SIGNALS_ENABLED): three chips and a note, beside Approve on
 * the plan page, the task page and Review's card. Optional: Approve never waits for it, and the
 * line under it says what a skip costs. A chip tapped again is taken off.
 */
export function ApproveWhy({ id, value, onChange, disabled = false, note = true }: { id: string; value: ApproveWhyValue; onChange: (v: ApproveWhyValue) => void; disabled?: boolean; note?: boolean }) {
  return (
    <div role="group" aria-labelledby={`${id}-h`} aria-describedby={`${id}-skip`} className="space-y-1.5">
      <p id={`${id}-h`} className="text-xs font-medium">
        {SIGNAL_COPY.approveWhy}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {APPROVE_REASONS.map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={value.reason === r}
            disabled={disabled}
            onClick={() => onChange({ ...value, reason: value.reason === r ? null : r })}
            className={`rounded-md border px-2.5 py-1 text-xs disabled:opacity-50 ${value.reason === r ? "border-neutral-900 font-medium dark:border-white" : "border-neutral-300 dark:border-neutral-700"}`}
          >
            {APPROVE_REASON_LABEL[r]}
          </button>
        ))}
      </div>
      {note ? (
        <input
          type="text"
          aria-label={SIGNAL_COPY.approveNote}
          placeholder={SIGNAL_COPY.approveNote}
          maxLength={WORK_LIMITS.why}
          value={value.note}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
          className="w-full rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700"
        />
      ) : null}
      <p id={`${id}-skip`} className="text-xs text-neutral-500 dark:text-neutral-400">
        {SIGNAL_COPY.approveSkip}
      </p>
    </div>
  );
}
