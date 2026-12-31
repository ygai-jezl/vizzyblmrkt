import type { ProfileRun } from "@/lib/types/businessProfile";
import type { IdeaOffer } from "@/lib/types/campaign";

/**
 * The words around an idea's five lines (IDEA_OFFER_ENABLED, Work task 87). Pure and client safe: the
 * card, New idea, Vizzy and coding agents name the lines the same way.
 */

export const OFFER_LINES = {
  what: "What it is",
  audience: "Who it's for",
  price: "What it costs",
  yes: "A yes is",
  then: "Then we count",
} as const;

export interface StartWords {
  what: string;
  audience: string;
  price: string;
  yes: { count: number; words: string };
  /** The steps offered after the waitlist. None where nothing fits every idea. */
  steps: readonly string[];
}

/**
 * What the lines start with. An app, a shop and a service each get examples and two steps of their
 * own; a charity or a festival, which is none of them, gets an example and no steps. Nothing here is
 * a choice the idea has to fit: every word can be changed or left empty.
 */
const START: Record<ProfileRun | "none", StartWords> = {
  app: {
    what: "A meal planner that writes the shopping list",
    audience: "Parents tired of deciding what's for dinner",
    price: "£4 a month",
    yes: { count: 50, words: "people plan a second week" },
    steps: ["Signed up", "Activated"],
  },
  shop: {
    what: "Biscuits for dogs, baked with peas and oats",
    audience: "Owners whose dogs can't eat meat",
    price: "£12 a box",
    yes: { count: 30, words: "people order a box" },
    steps: ["Ordered", "Ordered again"],
  },
  service: {
    what: "Dog grooming at your door",
    audience: "Owners in villages with no groomer",
    price: "£38 a visit",
    yes: { count: 10, words: "people book" },
    steps: ["Booked", "Came back"],
  },
  none: {
    what: "A one day food festival in the park",
    audience: "Families who live nearby",
    price: "Free, with £5 parking",
    yes: { count: 200, words: "people say they'll come" },
    steps: [],
  },
};

/** The words an idea's lines start with. Null is an idea that is none of the three, or doesn't say. */
export function startWords(run: ProfileRun | null | undefined): StartWords {
  return START[run ?? "none"];
}

/** "30 people order a box", with the count written as people read it. */
export function yesLine(yes: NonNullable<IdeaOffer["yes"]>): string {
  return `${yes.count.toLocaleString("en-GB")} ${yes.words}`;
}

/** "Ordered, then Ordered again". */
export function thenLine(steps: NonNullable<IdeaOffer["then"]>): string {
  return steps.map((s) => s.label).join(", then ");
}

/** Every run of spacing, line breaks too, as one space, so a line is one line wherever it goes. */
export function oneLine(text: string): string {
  return text.replace(/[\s\u0085]+/g, " ").trim();
}
