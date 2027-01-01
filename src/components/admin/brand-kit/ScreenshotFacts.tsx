"use client";

import { useId } from "react";
import { SCREENSHOT_WORDS as W } from "@/lib/carousel/words";
import { SCREENSHOT_SHOWS_MAX } from "@/lib/types/brandAsset";

/** What somebody says about a screenshot, once, for every slide that shows it. */
export interface ScreenshotFacts {
  shows: string;
  madeUp: boolean;
}

/** The two things a slide needs to know about a screenshot: in Brand › Screenshots, and wherever one is added for a slide. */
export function ScreenshotFactsFields({ value, onChange }: { value: ScreenshotFacts; onChange: (value: ScreenshotFacts) => void }) {
  const id = useId();
  return (
    <>
      <div className="space-y-1">
        <label htmlFor={`${id}-shows`} className="block text-sm font-medium">
          {W.shows}
        </label>
        <textarea
          id={`${id}-shows`}
          rows={2}
          value={value.shows}
          maxLength={SCREENSHOT_SHOWS_MAX}
          aria-describedby={`${id}-shows-hint`}
          onChange={(e) => onChange({ ...value, shows: e.target.value })}
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
        />
        <p id={`${id}-shows-hint`} className="text-xs text-neutral-500 dark:text-neutral-400">
          {W.showsHint}
        </p>
      </div>
      <Tick label={W.madeUp} hint={W.madeUpHint} checked={value.madeUp} onChange={(madeUp) => onChange({ ...value, madeUp })} />
    </>
  );
}

/** A box to tick, with what it does under it. */
export function Tick({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-purple-600" />
      <span>
        {label}
        <span className="block text-xs text-neutral-500 dark:text-neutral-400">{hint}</span>
      </span>
    </label>
  );
}
