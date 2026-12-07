import { PURPOSE_LABELS, type ResourcePurpose } from "@/lib/plans/resources";
import type { MeasureInput } from "@/lib/work/inputs";
import { lookWords, MEASURE_KIND_LABEL, partLine } from "@/lib/work/screenWords";
import type { Measure, MeasureKind, RunsBetterWhat } from "@/lib/work/types";
import { movesWhat } from "@/lib/work/words";
import { kindLabel } from "../reasonWords";
import { LOOP_RULES } from "../registry";
import type { RetroCardFacts } from "./task";
import type { RetroCardSignal } from "./types";
import { checkWords, LINK_A_PULL_REQUEST } from "./words";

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
 * The words follow Work's: a card's task has no pull request when it is added, so Work's own rule
 * (measureFrom) gives "done", and the card says "after it's done". With Work's delivery line on it
 * adds that Work counts from On for users once a pull request is linked. A checks_failing measure
 * says it counts from when the task's pull request merges.
 *
 * The reasons are a person's words for the card, one line each, and name neither a kind nor a
 * plan, so a card from a cell under 10 organisations can use them as they are. Pure.
 */

export type RetroMeasurePlan =
  | { kind: "from_original"; reason: string; fallback: string }
  | { kind: "done"; reason: string }
  | { kind: "runs_better"; what: RunsBetterWhat; days: number; reason: string };

export const RETRO_MEASURES = {
  read_worse: { kind: "from_original", reason: "The same measure as the task it follows up.", fallback: "The original's measure can't be counted for this task, so Done is the win." },
  held_off: { kind: "done", reason: "The weekly retro follows whether it is on for users or dropped." },
  plan_stall: { kind: "runs_better", what: "errors", days: LOOP_RULES.stallDays, reason: "The weekly retro counts the organisations stuck." },
  learner_failing: { kind: "runs_better", what: "errors", days: 14, reason: "The weekly retro counts organisations with error refusals." },
  stamps_lost: { kind: "runs_better", what: "errors", days: 14, reason: "The weekly retro reads the kind's stamp coverage." },
  lane_behind: { kind: "runs_better", what: "speed", days: 14, reason: "The weekly retro reads how many listed brands the lane visited." },
  checks_failing: { kind: "runs_better", what: "errors", days: 28, reason: "The weekly retro counts merges whose check failed, from when this task's pull request merges." },
} as const satisfies Record<RetroCardSignal, RetroMeasurePlan>;

/** The measure a card proposes, the kind with its reason, and How we'll know it worked in words. */
export interface RetroMeasure {
  measure: MeasureInput;
  proposed: { kind: MeasureKind; reason: string };
  /** How we'll know it worked, as the card says it. */
  words: string;
  /** For a follow up: what the original's measure reads, for the description; null for Done is the win. */
  what: string | null;
}

type Part = Exclude<Measure, { kind: "done" }>;

/** A kept measure's first part as a person would set it: no then, no who or when, no proposal. */
export function firstPartInput(m: Part): Exclude<MeasureInput, { kind: "done" }> {
  switch (m.kind) {
    case "used":
      return { kind: "used", counts: m.counts, look: m.look };
    case "moves":
      return { kind: "moves", meaning: m.meaning, direction: m.direction, ...(m.word ? { word: m.word } : {}), look: m.look };
    case "runs_better":
      return { kind: "runs_better", what: m.what, look: m.look };
  }
}

/** What a measure part reads, in plain words for a description: "uses of Getting to know you", "orders up", "errors". */
export function readsWhat(m: Part): string {
  if (m.kind === "runs_better") return m.what;
  if (m.kind === "moves") return `${movesWhat(m)} ${m.direction}`;
  const c = m.counts;
  if ("purpose" in c) return `uses of ${PURPOSE_LABELS[c.purpose as ResourcePurpose] ?? c.purpose.replace(/_/g, " ")}`;
  if ("type" in c) return `${c.type.replace(/_/g, " ")} records made`;
  if ("loopKind" in c) return `things made for ${kindLabel(c.loopKind)}`;
  if ("productEvent" in c) return `${c.productEvent.event} events`;
  return "your own read";
}

const withLink = (words: string, days: boolean, deliveryOn: boolean): string => (days && deliveryOn ? `${words} ${LINK_A_PULL_REQUEST}` : words);

/**
 * The measure a card proposes for its facts. `originalRefused` says Work's own check refused the
 * original's measure for a follow up (in the follow up's brand and region), so it falls back to
 * Done is the win; a follow up of a task with no measure, or Done is the win, falls back too.
 */
export function retroMeasure(facts: RetroCardFacts, o: { deliveryOn: boolean; originalRefused?: boolean }): RetroMeasure {
  const plan: RetroMeasurePlan = RETRO_MEASURES[facts.signal];
  if (facts.signal === "read_worse") {
    const m = facts.measure;
    const from = RETRO_MEASURES.read_worse;
    if (!m || m.kind === "done" || o.originalRefused) {
      return { measure: { kind: "done" }, proposed: { kind: "done", reason: from.fallback }, words: `${MEASURE_KIND_LABEL.done}. ${from.fallback}`, what: null };
    }
    const input = firstPartInput(m);
    const line = partLine({ ...m, then: null } as Part);
    return { measure: input, proposed: { kind: m.kind, reason: from.reason }, words: withLink(line, "days" in m.look, o.deliveryOn), what: readsWhat(m) };
  }
  if (plan.kind === "done") {
    const reason = facts.signal === "held_off" ? `The weekly retro follows whether #${facts.task.ref} is on for users or dropped.` : plan.reason;
    return { measure: { kind: "done" }, proposed: { kind: "done", reason: plan.reason }, words: `${MEASURE_KIND_LABEL.done}. ${reason}`, what: null };
  }
  if (plan.kind !== "runs_better") throw new Error("retro_measure: a card signal with no measure");
  const look = { days: plan.days };
  const head = `${MEASURE_KIND_LABEL.runs_better}, ${lookWords(look, "done")}.`;
  if (facts.signal === "checks_failing") {
    return {
      measure: { kind: "runs_better", what: plan.what, look },
      proposed: { kind: "runs_better", reason: plan.reason },
      words: `${head} The weekly retro counts merges whose ${checkWords(facts.name).replace(/^the /, "")} failed, from when this task's pull request merges.`,
      what: null,
    };
  }
  return { measure: { kind: "runs_better", what: plan.what, look }, proposed: { kind: "runs_better", reason: plan.reason }, words: withLink(`${head} ${plan.reason}`, true, o.deliveryOn), what: null };
}
