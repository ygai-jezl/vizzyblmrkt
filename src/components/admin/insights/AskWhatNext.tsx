"use client";

import { Sparkles } from "lucide-react";
import { RESULT_WORDS as W } from "@/lib/results/words";
import { useShell } from "../nav/ShellProvider";

/** Asks Vizzy about the week, in the chat beside the page (BRAND_RESULT_ENABLED). Not there where that chat isn't. */
export function AskWhatNext() {
  const shell = useShell();
  if (!shell) return null;
  return (
    <button
      type="button"
      onClick={() => shell.ask(W.askVizzy)}
      className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
    >
      <Sparkles size={14} aria-hidden className="text-violet-600 dark:text-violet-400" />
      {W.ask}
    </button>
  );
}
