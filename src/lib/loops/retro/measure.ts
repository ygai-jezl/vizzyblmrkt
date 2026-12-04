import type { RunsBetterWhat } from "@/lib/work/types";
import { LOOP_RULES } from "../registry";
import type { RetroCardSignal } from "./types";

/**
 * How we'll know a retro card's task worked (rule decision `retro_measure` in
 * src/lib/loops/registry.ts, learning loops step 6, section 6 of the plan): a whole measure for every
 * card, never a kind alone, kept on the task as `measure.proposed {kind, reason, by: "retro"}`.
 *
 * - A follow up of a Worse read takes the original's first measure when Work's own check accepts it
 *   for the follow up's brand and region, else Done is the win, with a line saying so.
 * - A task held off is Done is the win: the retro follows whether it reaches On for users or is
 *   dropped.
 * - A stall and a failing check are faults in how something runs, so they are Runs better with
 *   `errors`, the nearest of Work's five; a lane behind is Runs better with `speed`. Every line the
 *   retro writes about them names what the retro counts, never Work's own errors hint.
 *
 * The reasons are a person's words for the card, one line each, and name neither a kind nor a
 * plan, so a card from a cell under 10 organisations can use them as they are. Pure.
 */

export type RetroMeasurePlan =
  | { kind: "from_original"; fallback: string }
  | { kind: "done"; reason: string }
  | { kind: "runs_better"; what: RunsBetterWhat; days: number; reason: string };

export const RETRO_MEASURES = {
  read_worse: { kind: "from_original", fallback: "The original's measure can't be counted for this task, so Done is the win." },
  held_off: { kind: "done", reason: "The weekly retro follows whether it is on for users or dropped." },
  plan_stall: { kind: "runs_better", what: "errors", days: LOOP_RULES.stallDays, reason: "The weekly retro counts the organisations stuck." },
  learner_failing: { kind: "runs_better", what: "errors", days: 14, reason: "The weekly retro counts organisations with error refusals." },
  stamps_lost: { kind: "runs_better", what: "errors", days: 14, reason: "The weekly retro reads the kind's stamp coverage." },
  lane_behind: { kind: "runs_better", what: "speed", days: 14, reason: "The weekly retro reads how many listed brands the lane visited." },
  checks_failing: { kind: "runs_better", what: "errors", days: 28, reason: "The weekly retro counts merges whose check failed, from when this task's pull request merges." },
} as const satisfies Record<RetroCardSignal, RetroMeasurePlan>;
