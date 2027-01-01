import type { IdeaProgress, IdeaStepCount } from "./steps";
import { actionKey } from "./stepCounts";

/**
 * A step beside the one it is part of, as a percentage that is always of the same people
 * (IDEA_SIGNALS_ENABLED, Work task 87): Ordered again is of Ordered when both count one action,
 * Activated is of Signed up, and anything else is of the whole waitlist. Ordered is never "of verified",
 * as somebody can order who never pressed the link in their email. Null when there is nothing to divide.
 */
export function stepShare(step: IdeaStepCount, progress: Pick<IdeaProgress, "steps" | "funnel">): { percent: number; of: string } | null {
  const { funnel, steps } = progress;
  const share = (n: number, all: number, of: string) => (all > 0 ? { percent: Math.min(100, Math.round((n / all) * 100)), of: of.toLowerCase() } : null);
  if (step.fromList === null || !step.counts) return null;
  if (step.counts.kind === "app") {
    return step.counts.stage === "signedUp" ? share(step.fromList, funnel.invited, "invited") : share(step.fromList, funnel.signedUp, "signed up");
  }
  const once = step.counts.times > 1 ? steps.find((s) => s.counts?.kind === "event" && s.counts.times === 1 && actionKey(s.counts) === actionKey(step.counts)) : undefined;
  return once && once.fromList !== null ? share(step.fromList, once.fromList, once.label) : share(step.fromList, funnel.waitlisted, "waitlisted");
}
