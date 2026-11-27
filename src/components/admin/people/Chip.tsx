import type { ReactNode } from "react";

export type ChipTone = "neutral" | "blue" | "green" | "amber" | "red" | "violet" | "muted";

const TONES: Record<ChipTone, string> = {
  neutral: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  blue: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  green: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  violet: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  // Something nobody decided, or that moved on: quieter than neutral.
  muted: "bg-neutral-100 text-neutral-500 dark:bg-neutral-900 dark:text-neutral-500",
};

/** A tone's colours, for something that isn't a Chip but should match one (an idea's status picker). */
export function chipToneClass(tone: ChipTone): string {
  return TONES[tone];
}

/** A small pill for a state: a person's stage, whether they can be emailed, what an email did, an idea's status. */
export function Chip({ tone = "neutral", title, children }: { tone?: ChipTone; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={`whitespace-nowrap rounded-full px-1.5 text-[11px] font-medium leading-5 ${TONES[tone]}`}>
      {children}
    </span>
  );
}
