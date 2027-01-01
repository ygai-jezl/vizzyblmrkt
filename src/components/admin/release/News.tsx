"use client";

import { Button, inputClass } from "@/components/admin/connect/ui";
import { RELEASE_LIMITS as L } from "@/lib/pressReleases/types";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { AT } from "./keyboard";

/** What the release is about, which the AI writes from. Written again, it says what stays. */
export function News({ value, again, writing, disabled, onChange, onWrite, onByHand }: { value: string; /** There are words already. */ again: boolean; writing: boolean; disabled: boolean; onChange: (value: string) => void; onWrite: () => void; onByHand: () => void }) {
  const box = (
    // Typing here is no part of the release, so Undo is the field's own.
    <div data-own-undo className="space-y-3">
      <label className="block space-y-1">
        <span className={again ? "text-xs font-medium text-neutral-600 dark:text-neutral-400" : "text-sm font-semibold"}>{W.news}</span>
        <textarea rows={again ? 6 : 8} maxLength={L.news} value={value} disabled={disabled} className={inputClass} onChange={(e) => onChange(e.target.value)} />
        <span className="block text-xs text-neutral-500">{again ? W.againHint : W.newsHint}</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button id={AT.write} tone={again ? "secondary" : "primary"} disabled={disabled || !value.trim()} onClick={onWrite}>
          {again ? W.again : W.write}
        </Button>
        {again ? null : (
          <Button disabled={disabled} onClick={onByHand}>
            {W.byHand}
          </Button>
        )}
        <span role="status" className="text-xs text-neutral-500">
          {writing ? W.writing : ""}
        </span>
      </div>
    </div>
  );
  if (!again) return <section className="max-w-2xl rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">{box}</section>;
  return (
    <details className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <summary className="cursor-pointer text-sm font-semibold">{W.again}</summary>
      <div className="pt-3">{box}</div>
    </details>
  );
}
