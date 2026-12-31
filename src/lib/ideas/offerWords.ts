import type { ProfileRun } from "@/lib/types/businessProfile";
import { STARTING_TARGET, type IdeaOffer } from "@/lib/types/campaign";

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

/**
 * What the screens say around the lines. Written out here as whole sentences, so a help page can quote
 * them and the help test still finds them.
 */
export const OFFER_COPY = {
  ask: "What are you making?",
  askHint: "One sentence, in your own words. It can be an app, something you can hold, a service or an event.",
  askEg: "Biscuits for dogs, baked with peas and oats, for owners whose dogs can't eat meat. £12 a box.",
  read: "Fill in the lines with Vizzy",
  reading: "Reading…",
  readHint: "Vizzy sorts your words into five lines, and you change them. It never adds a price or a number you didn't give.",
  byHand: "Fill them in myself",
  notRead: "Vizzy couldn't read that just now. Fill in the lines yourself, or try again.",
  notLooked: "Vizzy couldn't check these words just now. Try again in a minute.",
  looksUsed: "Vizzy has read 30 for your brand today, the most in a day. Check them again tomorrow.",
  used: "Vizzy has read 30 for your brand today, the most in a day. Fill in the lines yourself, or try again tomorrow.",
  run: "Closest to",
  runNone: "None of these",
  runNotSaid: "Not said yet",
  runHint: "It picks the examples below, and whether Home asks you to connect an app.",
  notSaid: "Not said yet.",
  teamOnly: "Only your team sees this.",
  yesNeedsNumber: "Add a number, or this line isn't saved.",
  thenHint: "The steps after your waitlist. Only your team sees them. YouGrow doesn't count them for you yet.",
  addStep: "Add a step",
  proofAsk: "What proves it?",
  proofHave: "We can prove it",
  proofEg: "We're certified, by…",
  proofNone: "Nothing yet. Leave the word out for now",
  proofBlank: "Say what proves it, or the word stays out of what we write.",
  proofInName: "It's in the idea's name, so it still shows there.",
  proofWhy: "Some words need proof by law, and the law differs by country. Vizzy picks them out to help, so check any you're not sure of. This isn't legal advice.",
  takeOff: "Take it off the list",
  leftOut: "No proof yet, so what we write leaves it out.",
  unchecked: "Vizzy hasn't checked these words for claims that need proof, such as organic.",
  checkNow: "Check them now",
  moved: "This idea's name or lines changed after you opened this page, so these words still aren't checked. Reload the page, then check them again.",
  settingsMoved: "Who it's for, and how many people would be a yes, are on this idea's Overview now.",
} as const;

/** The target count an idea had in Settings, beside where it went. Null for the one every idea starts with. */
export function settingsTarget(count: number): string | null {
  return count > 0 && count !== STARTING_TARGET ? `The target count here was ${count.toLocaleString("en-GB")}.` : null;
}

/** The words just found that need proof, once the lines are saved. */
export function foundText(words: readonly string[]): string {
  const said = words.map((w) => `“${w}”`);
  const all = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0];
  return said.length > 1 ? `Saved. ${all} need proof before we write them.` : `Saved. ${all} needs proof before we write it.`;
}

/** Why Vizzy couldn't read, from the route's error: a sentence to sort, or lines there already to check (`lines`). */
export function readErrorText(error: unknown, lines = false): string {
  const used = error === "drafts_used";
  if (lines) return used ? OFFER_COPY.looksUsed : OFFER_COPY.notLooked;
  return used ? OFFER_COPY.used : OFFER_COPY.notRead;
}
