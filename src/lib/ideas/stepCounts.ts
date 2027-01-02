import type { IdeaOffer, OfferStep, StepCounts } from "@/lib/types/campaign";
import { startWords } from "./offerWords";

/**
 * What an idea's steps count (IDEA_SIGNALS_ENABLED, Work task 87), as the editor, the card and the
 * counting all read it. Pure and client safe: the counting itself is in steps.ts.
 */

/**
 * What one step counts, or null while nobody has said. An app's own two words, as the lines start with
 * them, already say it: they are what YouGrow has always counted for the people it invites.
 */
export function countsOf(step: Pick<OfferStep, "label" | "counts">, run: IdeaOffer["run"]): StepCounts | null {
  if (step.counts) return step.counts;
  if (run !== "app") return null;
  const [signedUp, activated] = startWords("app").steps;
  if (step.label === signedUp) return { kind: "app", stage: "signedUp" };
  return step.label === activated ? { kind: "app", stage: "activated" } : null;
}

/** The step that is the yes: the one picked, else the first. */
export function yesStepOf(offer: Pick<IdeaOffer, "yes" | "then"> | null | undefined): OfferStep | null {
  const steps = offer?.then ?? [];
  return steps.find((s) => s.id === offer?.yes?.step) ?? steps[0] ?? null;
}

/** One action of one shop or app, however often it has to happen, or null for a step that counts anything else. */
export function actionKey(counts: StepCounts | null): string | null {
  return counts?.kind === "event" ? `${counts.connectionId}|${counts.event}` : null;
}

/** Something a step can count, from the brand's own shop or app. */
export interface StepAction {
  connectionId: string;
  event: string;
  /** "Biscuits ordered", and where it comes from: "Thimble shop". */
  name: string;
  source: string;
  /** The names of the brand's other open ideas with a step that counts it. */
  alsoIn: string[];
}

/** What the editor can offer, or what is in the way. */
export type StepChoices =
  | { state: "ready"; actions: StepAction[] }
  | { state: "no_product"; href: string }
  | { state: "no_events"; product: string; href: string }
  | { state: "unread" }
  /** This copy connects no shops or apps. */
  | { state: "none" };
