import type { LinePick } from "@/lib/types/loopPicks";
import { LOOP_RULES } from "../registry";

/**
 * The counting learner (Work task 54, ADR-0054): what a team's own choices say about a suggestion
 * that comes from a short list, by plain counting. It reads the newest choices kept in one
 * situation (./keep.ts) each time the suggestion is shown, so there is no model call, no version
 * and nothing to check on 1 in 20: once people stop picking something, the count drops it.
 *
 * It only ever changes what is suggested. A setting a person made changes when a person presses the
 * button. Every number is in LOOP_RULES with its reason. Pure and client safe.
 */

const DAY_MS = 86_400_000;

/** What a team keeps choosing in one situation. */
export interface Habit<T extends string = string> {
  picked: T;
  /** How many of the last `of` choices were it. */
  times: number;
  of: number;
}

/**
 * What the newest choices agree on, oldest first as they are kept: LOOP_RULES.picksFloor. The days
 * are the ones that option was picked on, over every choice kept and not only the newest: a team
 * that picks in one sitting a week still shows its habit, and saying yes to a suggestion a few times
 * in an afternoon never ends it. One afternoon can end a suggestion by picking something else, and
 * can start one only for an option picked on earlier days too. A choice that says nothing about this
 * suggestion comes as null: one of the last, and never the same as another. Null while there are too
 * few, or they don't agree.
 */
export function habitOf<T extends string>(choices: ReadonlyArray<{ picked: T | null; on: string }>): Habit<T> | null {
  const { picks, days, same } = LOOP_RULES.picksFloor;
  const last = choices.slice(-picks);
  if (last.length < picks) return null;
  for (const picked of new Set(last.map((c) => c.picked))) {
    const times = last.filter((c) => c.picked === picked).length;
    if (picked === null || times < same) continue;
    // More than half of the newest are this one, so no other can be: either it is a habit or nothing is.
    const on = new Set(choices.filter((c) => c.picked === picked).map((c) => c.on));
    return on.size >= days ? { picked, times, of: picks } : null;
  }
  return null;
}

/** How many of one journey email's newest AI lines were swapped or skipped, once LOOP_RULES.linesTurnedDown of them were. */
export function linesTurnedDown(choices: ReadonlyArray<{ picked: LinePick }>): { down: number; of: number } | null {
  const { of, down } = LOOP_RULES.linesTurnedDown;
  const last = choices.slice(-of);
  if (last.length < of) return null;
  const n = last.filter((c) => c.picked === "swapped" || c.picked === "skipped").length;
  return n >= down ? { down: n, of } : null;
}

/** Whether a suggestion a person said no to on this day (UTC) still stays away: LOOP_RULES.quietDays, as a declined learning card does. */
export function staysAway(saidNoOn: string | null | undefined, now: Date): boolean {
  if (!saidNoOn) return false;
  const since = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse(`${saidNoOn}T00:00:00Z`);
  // A day that can't be read, or one still to come, holds nothing back.
  return since >= 0 && since < LOOP_RULES.quietDays * DAY_MS;
}
