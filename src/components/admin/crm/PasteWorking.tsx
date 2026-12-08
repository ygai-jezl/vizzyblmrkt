"use client";

import { useEffect, useState } from "react";
import { workingLines, type PasteWorkingPhase } from "@/lib/crm/paste/words";

/**
 * Under Read the list and Add while the request runs: a moving bar, what is being read or added
 * with the counts the screen has, the seconds so far, and after 20 s that it is still going. It is
 * shown only while busy, so the clock starts with the request and goes when it answers. The lines
 * are a polite live region; the ticking seconds are left out of it so a screen reader isn't read
 * the time every second. The bar stands still for people who ask for less motion.
 */
export function PasteWorking({
  phase,
  counts,
  noun = "firm",
}: {
  phase: PasteWorkingPhase;
  counts: { rows?: number; people?: number; companies?: number; fills?: number };
  noun?: "firm" | "company";
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const w = workingLines(phase, counts, seconds, noun);
  return (
    <div className="w-full space-y-1.5">
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800" aria-hidden="true">
        <div className="yg-slide absolute inset-y-0 left-0 w-1/3 rounded-full bg-blue-600 dark:bg-blue-500" />
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-600 dark:text-neutral-400">
        <div role="status" aria-live="polite" className="space-y-0.5">
          <p>{w.doing}</p>
          {w.still ? <p>{w.still}</p> : null}
        </div>
        <span className="tabular-nums text-neutral-500" aria-hidden="true">
          {w.elapsed}
        </span>
      </div>
    </div>
  );
}
