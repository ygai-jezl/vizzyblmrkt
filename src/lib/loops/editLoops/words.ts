import type { ChoiceWords, EditLoopFacts, EditLoopLimits } from "./facts";

/**
 * The words every edit loop's card shows (Work task 55), with what the loop's drafts are called
 * (facts.drafts, facts.draft), and for a loop that reads choices, its own words for them
 * (facts.choice, Work task 54). A loop's own words (its card's title, lead and the like) come with
 * its card as EditCardWords. Plain words, no dashes (writingRules). Pure and client safe.
 */

/** A card's own words: what it is about, and what its buttons and notices say. */
export interface EditCardWords {
  title: string;
  lead: string;
  foot: string;
  memberLine: string;
  paused: string;
  forgotten: string;
  saved: string;
  keep: string;
  ruleHelp: string;
  /** The ⋯ menu's label. */
  menu: string;
  pause: string;
  resume: string;
  /** Forget's confirm for a scope. */
  forgetAsk(scope: string): string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Jan", in UTC. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** A scope with nothing learned yet whose drafts couldn't be read, so there is no count to show. */
export const unreadLine = (facts: Pick<EditLoopFacts, "drafts" | "choice">): string => `The ${facts.drafts} ${whichOf(facts)} couldn't be read just now. Reload the page to try again.`;

/** Edit's refusal when the rules are too many or too long. */
export const rulesShapeMessage = (limits: Pick<EditLoopLimits, "items" | "chars">): string => `These rules can't be saved: keep to ${limits.items} rules of ${limits.chars} characters at most.`;

/** Edit's refusal when a rule holds a link, email address, handle or phone number. */
export const RULES_REFUSED = "These rules can't be saved: one has a link, email address, handle or phone number. Take it out and save again.";

/** Edit's help line. */
export const ruleHelpLine = (limits: Pick<EditLoopLimits, "items">): string =>
  `One rule per line, at most ${limits.items}. Leave out names, links, email addresses, handles and phone numbers: rules with one can't be saved.`;

/** Which of a loop's drafts teach it, after their name: the ones "you changed", or a choice loop's own words. */
const whichOf = (facts: Pick<EditLoopFacts, "choice">): string => facts.choice?.which ?? "you changed";

/** A scope with nothing learned yet: how many changed drafts it has, and the floor it needs (LOOP_RULES.editsFloor). */
export function pendingLine(facts: Pick<EditLoopFacts, "drafts" | "choice">, have: number, floor: { pairs: number; days: number }, due = false): string {
  if (facts.choice) {
    const teach = `${facts.drafts} ${facts.choice.which}`;
    return due ? `On its next run, Vizzy learns from the ${teach}.` : `After ${floor.pairs} ${teach}, on ${floor.days} different days, Vizzy learns from them. ${have} so far.`;
  }
  if (due) return `Vizzy learns from the ${facts.drafts} you changed on its next run.`;
  return `After ${floor.pairs} changed ${facts.drafts} on ${floor.days} different days, Vizzy learns from them. ${have} so far.`;
}

/**
 * A scope whose changed drafts were read and taught nothing (nothing held in 2 of them, or every
 * learning was refused): nothing runs again until the team changes another draft.
 */
export function triedLine(facts: Pick<EditLoopFacts, "drafts" | "draft" | "choice">, have: number): string {
  const again = facts.choice?.again ?? `your team changes another ${facts.draft}`;
  return `Vizzy read the ${have} ${facts.drafts} ${whichOf(facts)} and learned nothing from them this time. It tries again once ${again}.`;
}

/** The version line: "Version 2, learned 12 Jan from 6 intros you changed". */
export function versionLine(facts: Pick<EditLoopFacts, "drafts" | "draft" | "choice">, input: { v: number; at: string; changed: number | null; setBy: "learned" | "person" | "seeded" | "fleet" }): string {
  const day = shortDate(input.at);
  if (input.setBy === "person") return `Version ${input.v}, set by your team ${day}`;
  const from = input.changed ? ` from ${input.changed} ${input.changed === 1 ? facts.draft : facts.drafts} ${whichOf(facts)}` : "";
  return `Version ${input.v}, learned ${day}${from}`;
}

/** Under a learned rule: in how many of the changed drafts it showed. */
export function seenLine(facts: Pick<EditLoopFacts, "drafts">, seen: { n: number; of: number }): string {
  return `Seen in ${seen.n} of the ${seen.of} ${facts.drafts} it learned from`;
}

/** What YouGrow does in a loop, for Go back: "writing intros", or a choice loop's own words. */
export const makingOf = (facts: Pick<EditLoopFacts, "drafts" | "choice">): string => facts.choice?.making ?? `writing ${facts.drafts}`;

/** What the check counts in a loop, and what the team did to one it didn't use as offered. */
export const checkWordsOf = (choice?: ChoiceWords): Pick<ChoiceWords, "of" | "did" | "does"> => choice ?? { of: "drafts", did: "changed", does: "changes" };

/** Go back's done line: the version that came back, or none. */
export function backToLine(facts: Pick<EditLoopFacts, "drafts" | "choice">, v: number, at: string | null | undefined): string {
  if (v <= 0) return `Back to ${makingOf(facts)} without learned rules.`;
  const day = at ? shortDate(at) : "";
  return `Back to version ${v}${day ? ` from ${day}` : ""}.`;
}
