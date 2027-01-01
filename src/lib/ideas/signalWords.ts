/**
 * What the screens say about what happens after people join an idea (IDEA_SIGNALS_ENABLED, Work task
 * 87): their answers added up, the steps they take and the counts somebody types. Whole sentences, so
 * a help page can quote them. Pure and client safe.
 */

import type { IdeaCount } from "@/lib/types/campaign";
import { ideaDay, whoDid } from "./words";

const num = (n: number) => n.toLocaleString("en-GB");
const people = (n: number) => `${num(n)} ${n === 1 ? "person" : "people"}`;

export const ANSWERS_WORDS = {
  title: "Answers to your questions",
  nobody: "Nobody has answered yet.",
  several: "They could pick more than one.",
  capped: "These are from 10,000 of the people who joined, the most we add up here.",
  openPeople: "Open People",
} as const;

/** "52 of the 64 people who joined answered". */
export function answeredLine(answered: number, joined: number): string {
  return `${num(answered)} of the ${people(joined)} who joined answered`;
}

/** Under a question people answer in their own words. */
export function ownWordsLine(answered: number): string {
  return `${people(answered)} answered in their own words.`;
}

/** Where those words are. */
export const OWN_WORDS_WHERE = "What each person wrote is on their page in People.";

/** "25 of 52 picked your £12 or more." What they picked, and no more: a price between two others was never asked about. */
export function pickedPriceLine(pay: { price: string; picked: number; gavePrice: number; changed: boolean }): string {
  return `${num(pay.picked)} of ${num(pay.gavePrice)} picked your ${pay.price} or more.${pay.changed ? " Some of them answered before the prices changed." : ""}`;
}

/** The editor for what each step counts. */
export const STEP_WORDS = {
  counts: "What it counts",
  nothing: "Nothing yet",
  signedUp: "People you invited who signed up",
  activated: "People you invited who finished onboarding",
  howOften: "How often",
  once: "Once or more",
  twice: "Twice or more",
  isYes: "This one is your yes",
  /** Under the steps, in place of the line that says nothing is counted. */
  hint: "The steps after your waitlist. Only your team sees them. Pick what each one counts, from what your shop or app sends us.",
  /** Where this copy connects no shops or apps. */
  plain: "The steps after your waitlist. Only your team sees them.",
  /** On New idea, which has nothing to pick from yet. */
  later: "The steps after your waitlist. Only your team sees them. Once your idea is made, pick what each one counts on its Overview.",
  noProduct: "Connect your shop or app, and you can pick what each step counts.",
  openProducts: "Open Products",
  unread: "We couldn't read what your shop or app sends just now. Reload the page to try again.",
  /** An action picked before that isn't on the list now. */
  gone: (event: string) => `${event} (not on the list now)`,
} as const;

/** "Biscuits ordered, from Thimble shop". */
export function actionLine(a: { name: string; source: string }): string {
  return `${a.name}, from ${a.source}`;
}

/** A shop or app that is connected and doesn't say what it sends. */
export function noEventsLine(product: string): string {
  return `${product} hasn't said what it sends yet. Add its actions, and you can pick what each step counts.`;
}

/** Two ideas on one action count the same people. */
export function alsoCountsLine(ideas: readonly string[], action: string): string {
  const all = ideas.length > 1 ? `${ideas.slice(0, -1).join(", ")} and ${ideas.at(-1)} count` : `${ideas[0]} counts`;
  return `${all} ${action} too. If they're different products, give each its own action.`;
}

/** The card that counts the steps. */
export const PROGRESS_WORDS = {
  title: "How far people have got",
  once: "Each person counts once",
  waitlisted: "Waitlisted",
  verified: "Verified",
  invited: "Invited",
  notCounted: "Not counted",
  counting: "Counting…",
  notPicked: "Nobody has picked what this counts yet.",
  /** After it, on the idea's own Overview. */
  pickAbove: "An admin can, with Change the lines above.",
  unread: "We couldn't count this just now. Reload the page to try again.",
  stepsUnread: "We couldn't count this idea's steps just now. Reload the page to try again.",
  noSignups: "Your app hasn't told us about anybody yet, so this can't be counted.",
  noOnboarding: "Your app hasn't told us what finishing onboarding is, so this can't be counted. Add its onboarding steps in Products.",
  shopGone: "The shop or app this counted isn't connected any more.",
  tooManyInvited: "More than 10,000 people you invited have signed up. That's more than we can look through, so there's no count.",
} as const;

/** Why a step counts everyone, and can't say who is from the list. */
export const LIST_UNKNOWN = {
  too_many: "More than 10,000 people have joined, so we can't tell who is from your waitlist.",
  no_email: "Some people gave no email address, so we can't tell who is from your waitlist.",
} as const;

/** "Biscuits ordered twice or more, from Thimble shop". */
export function countedLine(a: { name: string; source: string }, times: number): string {
  return times > 1 ? `${a.name} twice or more, from ${a.source}` : actionLine(a);
}

/** Why a step has no number, for one shop's or app's own action. */
export const WHY_LINES = {
  gone: (a: { source: string }) => `${a.source} isn't connected any more, so this can't be counted.`,
  test_copy: (a: { source: string }) => `${a.source} is marked as a test copy, so the people in it aren't counted.`,
  never_sent: (a: { name: string; source: string }) => `${a.source} hasn't sent “${a.name}” yet.`,
  too_many: (a: { source: string }) => `${a.source} has told us about more than 10,000 people since you made this idea. That's more than we can look through, so there's no count.`,
} as const;

/** "30% of waitlisted". */
export function shareLine(percent: number, of: string): string {
  return `${percent}% of ${of}`;
}

/** With more than one step and none picked: a yes is the founder's own words, so nothing else can say which step it is. */
export const YES_NOT_PICKED = "Nobody has picked which step is your yes, so this goes by the first.";

/** How a yes is going: "25 so far: 19 from your waitlist and 6 who found you another way." It is only reached at a step somebody picked. */
export function yesSoFar(y: { wanted: number; people: number; fromList: number | null; listWhy: keyof typeof LIST_UNKNOWN | null; listOnly: boolean; picked: boolean }): string {
  const reached = !y.picked ? ` ${YES_NOT_PICKED}` : y.people >= y.wanted ? " You have your yes." : "";
  if (!y.people) return `${y.listOnly ? "Nobody you invited yet." : "Nobody yet."}${reached}`;
  const got = `${num(y.people)} so far`;
  if (y.fromList === null) return `${got}.${reached}${y.listWhy ? ` ${LIST_UNKNOWN[y.listWhy]}` : ""}`;
  const others = y.people - y.fromList;
  if (y.listOnly) return `${got}, all people you invited.${reached}`;
  if (!others) return `${got}, all from your waitlist.${reached}`;
  if (!y.fromList) return `${got}, all of them people who found you another way.${reached}`;
  return `${got}: ${num(y.fromList)} from your waitlist and ${num(others)} who found you another way.${reached}`;
}

/** Beside a step, where the number is the people from the waitlist: who it leaves out. */
export function othersLine(n: number): string {
  return `${num(n)} more found you another way.`;
}

/** Under the steps. */
export function countedFromLine(day: string): string {
  return `Counted from ${day}, when you made this idea.`;
}

/** What a count may be missing: an action the shop only began to send after the idea was made, */
export function firstToldLine(a: { name: string; source: string }, day: string): string {
  return `${a.source} first told us about “${a.name}” on ${day}. Any from before that count only if it has told us since.`;
}

/** times before the idea that a step asking for twice or more counts, as we keep how often and not each time, */
export function earlierTimesLine(step: string): string {
  return `${step}: some of these people first did it before you made this idea, and that time counts as one of theirs.`;
}

/** another idea that counts the same people, when we couldn't look for one, */
export const ELSEWHERE_UNREAD = "We couldn't check whether another of your ideas counts the same people. Reload the page to try again.";

/** or a time when the brand was stopped, and nothing it sent was kept. */
export const STOPPED_LINE = "Your brand was stopped in YouGrow for part of this time. What your shop or app sent then isn't counted.";

/** The tiles the steps take the place of, as one line: "12 referrals. Last signup 3h ago." */
export function referralsLine(referrals: number, last: string | null): string {
  return `${num(referrals)} ${referrals === 1 ? "referral" : "referrals"}.${last ? ` Last signup ${last}.` : ""}`;
}

/** What somebody counted themselves. */
export const COUNT_WORDS = {
  title: "Counts you type in",
  hint: "For what no shop or app can tell us, such as a market stall. They stay here, and are never added to any other number.",
  add: "Add a count",
  what: "Where or what was it?",
  n: "How many?",
  of: "Of what?",
  on: "Which day?",
  save: "Save it",
  cancel: "Cancel",
  remove: "Remove",
  eg: { what: "Saturday market", of: "boxes sold" },
  full: "An idea keeps up to 50 counts. Remove one to add another.",
  future: "That day hasn't happened yet. Pick today or earlier.",
  notSaved: "Couldn't save that. Try again.",
} as const;

/** "Saturday market, 13 Feb: 14 boxes" */
export function countLine(c: Pick<IdeaCount, "what" | "n" | "of" | "on">, now?: Date): string {
  const day = ideaDay(c.on, now);
  return `${c.what}${day ? `, ${day}` : ""}: ${num(c.n)} ${c.of}`;
}

/** "Typed by you on 14 Feb." */
export function typedLine(c: Pick<IdeaCount, "by" | "at">, viewerId: string | null, names: Readonly<Record<string, string>>, now?: Date): string {
  const who = whoDid(c.by, viewerId, names);
  const when = ideaDay(c.at, now);
  return `Typed${who ? ` by ${who}` : ""}${when ? ` on ${when}` : ""}.`;
}

/** An error code from the counts route, in words. */
export function countErrorText(code: unknown): string {
  if (code === "counts_full") return COUNT_WORDS.full;
  return code === "day_to_come" ? COUNT_WORDS.future : COUNT_WORDS.notSaved;
}

/** Compare, with each idea on its own terms. */
export const COMPARE_WORDS = {
  intro: "Side by side, each on its own steps, its own yes and what it costs.",
  then: "Then",
  notSaid: "Not said yet.",
  noSteps: "No steps yet.",
  ofInvited: "Counts the people you invited.",
} as const;

/** "25 of 30" */
export function ofWanted(people: number, wanted: number): string {
  return `${num(people)} of ${num(wanted)}`;
}

/** What Vizzy and coding agents are told beside the same numbers. */
export const SIGNALS_WORDS = {
  use: "For the team only: never put one of these numbers on a page or in anything the public reads. A step with no number says why it isn't counted. Say that, and never call it zero.",
  typedUse: "Somebody on the team typed these in. Say so when you use one, and never add one to a step, a percentage or the yes.",
  ownWords: "People answer this in their own words, and those stay on each person's page in People.",
  unread: "YouGrow couldn't read this idea's numbers just now. Read it again in a minute, and never guess one.",
  askForOne: "Ask for one idea by its id to read how far people have got with it, and their answers.",
} as const;
