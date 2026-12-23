import type { LearnedItem, LearnedPatternVersion } from "@/lib/types/learnedPatternVersion";
import type { EditLoopLimits } from "./facts";

/**
 * What an edit loop's version holds (Work task 55): its learnings, in order, within the loop's
 * limits. Learnings only: an example item an older version holds is never read, so it reaches no
 * prompt and no screen. Pure and client safe.
 */

/** One learning a version holds, with its words. */
export interface EditItem {
  id: string;
  text: string;
}

export interface EditRules {
  rules: EditItem[];
}

const hasWords = (i: LearnedItem): i is LearnedItem & { text: string } => typeof i.text === "string" && i.text.trim().length > 0;

/** A version row's learnings with words, in order, within the loop's item limit; never its examples. None for a Forget's row or an Undo of a first version. */
export function rulesOf(row: Pick<LearnedPatternVersion, "items"> | null | undefined, limits: Pick<EditLoopLimits, "items">): EditRules {
  const items = (row?.items ?? []).filter(hasWords);
  return { rules: items.filter((i) => i.type === "rule").slice(0, limits.items).map((i) => ({ id: i.id, text: i.text })) };
}
