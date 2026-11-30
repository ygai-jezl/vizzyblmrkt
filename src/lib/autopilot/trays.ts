import { theirFiguresIn } from "@/lib/content/blog/figures";
import type { TrayItem } from "@/lib/types/autopilot";

/**
 * A competitor's questions in the In this article tray, as they go on an article's brief with
 * What buyers ask (CONTENT_THEIR_FIGURES_ENABLED): the figures they state, and their words as
 * suggested text, so a line a person leaves as it was is still theirs and an edited one is the
 * person's. Google's items are neither. Pure: the autopilot, Write it and the create route share it.
 */
export function theirsOnBrief(use: readonly TrayItem[]): { theirFigures: string[]; suggested: string[] } {
  const theirs = use.filter((i) => i.kind === "theirs").map((i) => i.text);
  return { theirFigures: theirFiguresIn(theirs), suggested: theirs };
}

/** The In this article tray as What buyers ask lines: Google's "people also search for" says so. */
export function trayAskLines(use: readonly TrayItem[]): string[] {
  return use.map((i) => (i.kind === "also" ? `Also searched: ${i.text}` : i.text));
}

/** What buyers ask holds this much at most (BlogBriefSchema.buyerQuestions). */
const ASKS_MAX = 6000;

/**
 * Lines for What buyers ask, joined and cut at whole lines: a line that doesn't fit is left out,
 * never cut part way, so a competitor's line still reads as the words it came with.
 */
export function asksText(lines: readonly string[], max = ASKS_MAX): string {
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    const add = (kept.length ? 1 : 0) + line.length;
    if (size + add > max) continue;
    kept.push(line);
    size += add;
  }
  return kept.join("\n");
}
