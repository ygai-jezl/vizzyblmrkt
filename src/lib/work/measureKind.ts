import type { Habit } from "@/lib/loops/picks/rule";
import { ideaWord } from "@/lib/nav/terms";
import type { CompanyStage } from "./stages";
import type { KindRule, MeasureKind, ProposedKind, TypedLink } from "./types";

/**
 * The suggested kind of win (work_measure_kind in src/lib/loops/registry.ts): whenever a person
 * sets how the team will know a task worked, this rule proposes a kind with its reason, with no
 * model call, and the person confirms or changes it. Both the proposal and the choice are kept.
 *
 * First match wins:
 * 1. Done is the win: a Set up or a Billing and tax task, or legal and compliance work.
 * 2. Runs better: a bug, crash, error, memory, security, cost or speed task.
 * 3. Used: the task links a switch.
 * 4. Moves a number: the task is for a brand or an idea (the idea it became, or one under
 *    Connected to). In a one brand organisation every task counts as the brand's.
 * Otherwise nothing is proposed.
 *
 * Where the team keeps setting another kind for the tasks one of these matches
 * (WORK_KIND_LEARNING_ENABLED), that kind is proposed in its place, with how often as its reason.
 *
 * Pure: the add page and the task page run it as the person types, and the server runs it again
 * on save, so the proposal never comes from a request.
 */

/** What a brand's team keeps setting over the rule, by the rule that matched (src/lib/work/kindHabits.ts). */
export type KindHabits = Partial<Record<KindRule, Habit<MeasureKind>>>;

export interface MeasureKindInput {
  title: string;
  description?: string;
  stage?: CompanyStage | null;
  brandId?: string | null;
  ideaId?: string | null;
  typedLinks?: readonly TypedLink[];
  /** The organisation has one brand, so a whole business task is the brand's too. */
  oneBrand?: boolean;
  /** This copy calls a launch an idea (isIdeaWordsEnabled()): the reason uses its word. */
  ideaWords?: boolean;
  /** What the team of the brand the task counts for keeps setting; none while learning is off. */
  habits?: KindHabits;
}

/** Words that make a task legal or compliance work. */
const LEGAL =
  /\b(?:legal|lawyers?|solicitors?|contracts?|terms of (?:service|use)|privacy (?:policy|notice)|gdpr|soc ?2|iso ?27001|compliance|compliant|licen[cs]es?|trademarks?|insurance|insured|register (?:the |a |our )?(?:business|company)|(?:business|company) registration|incorporat\w*|permits?|tax|vat|dpa)\b/i;
/** Words that make a task a fix for how things run. */
const RUNS = /\b(?:bugs?|crash(?:es|ing)?|errors?|exceptions?|memory|oom|leaks?|security|vulnerabilit(?:y|ies)|cve|costs?|speed|slow(?:er|ness)?|latency|performance|timeouts?|outages?|downtime)\b/i;

const has = (re: RegExp, input: MeasureKindInput) => re.test(`${input.title}\n${input.description ?? ""}`);

interface KindSuggestion {
  kind: MeasureKind;
  reason: string;
  rule: KindRule;
}

/** Why a kind the team keeps setting is proposed: how often they did. The help page quotes it. */
export const teamsKindReason = (habit: { times: number; of: number }): string => `Your team picked it for ${habit.times} of the last ${habit.of} tasks like this.`;

/** The kind to propose for a task, with its reason and which rule matched; null when none did. */
export function suggestMeasureKind(input: MeasureKindInput): KindSuggestion | null {
  const s = matchedRule(input);
  const habit = s && input.habits?.[s.rule];
  // The same kind as the rule's: the rule's reason says more about this task than a count does.
  if (!s || !habit || habit.picked === s.kind) return s;
  return { rule: s.rule, kind: habit.picked, reason: teamsKindReason(habit) };
}

/** The first rule that matches, with its own kind and reason. */
function matchedRule(input: MeasureKindInput): KindSuggestion | null {
  if (input.stage === "set_up") return { rule: "set_up", kind: "done", reason: "Set up work is finished once it is done, so there is nothing to look at after." };
  if (input.stage === "billing_tax") return { rule: "billing_tax", kind: "done", reason: "Billing and tax work is finished once it is done, so there is nothing to look at after." };
  if (has(LEGAL, input)) return { rule: "legal", kind: "done", reason: "It reads like legal or compliance work, which is finished once it is done." };
  if (has(RUNS, input)) return { rule: "runs", kind: "runs_better", reason: "It reads like a fix, so the win is that things run better." };
  if ((input.typedLinks ?? []).some((l) => l.kind === "switch" && l.name)) return { rule: "switch", kind: "used", reason: "It names a switch, so the win is people using what the switch turns on." };
  if (input.ideaId || (input.typedLinks ?? []).some((l) => l.kind === "idea")) {
    return { rule: "idea", kind: "moves", reason: `It serves ${ideaWord(input.ideaWords === true).a}, so the win is a number that moves for it.` };
  }
  if (input.brandId || input.oneBrand) return { rule: "brand", kind: "moves", reason: "It is for the brand, so the win is a number that moves for the brand." };
  return null;
}

/** The rule's proposal as a measure keeps it, or null. */
export function proposedByRule(input: MeasureKindInput): ProposedKind | null {
  const s = suggestMeasureKind(input);
  return s ? { kind: s.kind, reason: s.reason, by: "rule", rule: s.rule } : null;
}
