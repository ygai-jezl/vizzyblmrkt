import { FIGURE_FLOOR } from "@/lib/metrics/productTotals";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { figureKey } from "./keys";
import { figureLine } from "./words";

/**
 * Two figures that are each fine alone can give away a small group once both are said: 100 people
 * signed up, and 97 shared a report, says 3 didn't. So a figure waits while something the brand has
 * already said leaves fewer than FIGURE_FLOOR people between them. It covers what is counted among
 * the people signed up: who did something, who is active, whom a share is out of, and signed up as
 * of another day. The pairs of one event are the floor's own (productTotals.ts). Pure.
 */

type Said = Pick<BrandFigure, "connectionId" | "kind" | "event" | "step" | "thingKind" | "thing" | "value" | "base" | "period">;

/** The people a figure says, among everyone signed up. Null when it says clinics, or times. */
const peopleSaid = (f: Said): number | null => (f.kind === "first_week" ? f.base : f.kind === "often" || f.thing ? null : f.value);

/** Whether these two, side by side, say how many are in a group of fewer than FIGURE_FLOOR. */
export function givesAway(a: Said, b: Said): boolean {
  if (a.kind === "signed_up" && b.kind === "signed_up") return a.value !== b.value && Math.abs(a.value - b.value) < FIGURE_FLOOR;
  const [all, some] = a.kind === "signed_up" ? [a, b] : [b, a];
  // People who came after the day everyone was counted aren't among them.
  if (all.kind !== "signed_up" || some.period.to > all.period.to) return false;
  const people = peopleSaid(some);
  if (people === null) return false;
  const rest = all.value - people;
  // Nobody signed up in other months says nothing of anyone. Nobody who didn't do it says something of everyone.
  return rest < FIGURE_FLOOR && rest >= (some.kind === "first_week" ? 1 : 0);
}

/** What the brand has said that this one can't stand beside: approved now, or still in an article. Its own older number counts only while an article states it. */
export function heldBy(total: Said, all: readonly BrandFigure[]): BrandFigure | null {
  const key = figureKey(total);
  return all.find((f) => f.connectionId === total.connectionId && (f.articles.length > 0 || (f.status === "approved" && figureKey(f) !== key)) && givesAway(total, f)) ?? null;
}

export const heldWhy = (f: BrandFigure): string => `You have already said “${figureLine(f, f.words)}”. Beside that, this one would give away a group of fewer than ${FIGURE_FLOOR} people.`;
