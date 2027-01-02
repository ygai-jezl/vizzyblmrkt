import { alsoCountsLine, countedLine, LIST_UNKNOWN, othersLine, PROGRESS_WORDS as W, shareLine, STEP_WORDS, WHY_LINES } from "./signalWords";
import type { IdeaProgress, IdeaStepCount } from "./steps";
import { actionKey } from "./stepCounts";

/** How a counted step reads wherever it is shown: the card, Compare, Vizzy and coding agents. Pure and client safe. */

/** A step's number: the people from the list, or everyone when nobody can tell them apart. */
export const shownPeople = (s: Pick<IdeaStepCount, "people" | "fromList">) => s.fromList ?? s.people;

/** Why a step has no number, in a sentence. Null when it has one. */
export function whyLine({ why, action }: Pick<IdeaStepCount, "why" | "action">): string | null {
  if (!why) return null;
  if (why === "not_picked") return W.notPicked;
  if (why === "unread") return W.unread;
  if (why === "no_signups") return W.noSignups;
  if (why === "no_onboarding") return W.noOnboarding;
  if (action) return WHY_LINES[why](action);
  return why === "too_many" ? W.tooManyInvited : W.shopGone;
}

/** What a counted step's number leaves out, or why it is everyone: a shop that already sells has far more customers than its list. */
export function listLine({ listWhy, people, fromList }: Pick<IdeaStepCount, "listWhy" | "people" | "fromList">): string | null {
  if (listWhy) return LIST_UNKNOWN[listWhy];
  return people !== null && fromList !== null && people > fromList ? othersLine(people - fromList) : null;
}

/** "30% of waitlisted", or null with nobody to divide by. Never past 100%: somebody invited may have left the list since. */
export function shareOf(n: number, all: number, of: string): string | null {
  return all > 0 ? shareLine(Math.min(100, Math.round((n / all) * 100)), of.toLowerCase()) : null;
}

/** What a step counts, in words. Null when nobody has said, or the shop is gone without a trace. */
export function countsLine(s: Pick<IdeaStepCount, "counts" | "action">): string | null {
  if (s.counts?.kind === "app") return s.counts.stage === "signedUp" ? STEP_WORDS.signedUp : STEP_WORDS.activated;
  return s.counts && s.action ? countedLine(s.action, s.counts.times) : null;
}

/**
 * A step beside the one it is part of, as "33% of waitlisted", a percentage that is always of the same people
 * (IDEA_SIGNALS_ENABLED, Work task 87): Ordered again is of Ordered when both count one action,
 * Activated is of Signed up, and anything else is of the whole waitlist. Ordered is never "of verified",
 * as somebody can order who never pressed the link in their email. Null when there is nothing to divide.
 */
export function stepShare(step: IdeaStepCount, progress: Pick<IdeaProgress, "steps" | "funnel" | "signedUp">): string | null {
  const { funnel, steps, signedUp } = progress;
  if (step.fromList === null || !step.counts) return null;
  if (step.counts.kind === "app") {
    return step.counts.stage === "signedUp" ? shareOf(step.fromList, funnel.invited, W.invited) : shareOf(step.fromList, signedUp ?? 0, "signed up");
  }
  const once = step.counts.times > 1 ? steps.find((s) => s.counts?.kind === "event" && s.counts.times === 1 && actionKey(s.counts) === actionKey(step.counts)) : undefined;
  return once && once.fromList !== null ? shareOf(step.fromList, once.fromList, once.label) : shareOf(step.fromList, funnel.waitlisted, W.waitlisted);
}

/** The brand's other ideas that count the same people, a sentence for each action. */
export function alsoLines(steps: readonly IdeaStepCount[]): string[] {
  return [...new Set(steps.flatMap((s) => (s.action && s.alsoIn.length ? [alsoCountsLine(s.alsoIn, s.action.name)] : [])))];
}
