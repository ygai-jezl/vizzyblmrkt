/**
 * What the screens say about what happens after people join an idea (IDEA_SIGNALS_ENABLED, Work task
 * 87): their answers added up, the steps they take and the counts somebody types. Whole sentences, so
 * a help page can quote them. Pure and client safe.
 */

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

/** "25 of 52 would pay your £12 or more." */
export function wouldPayLine(pay: { price: string; wouldPay: number; gavePrice: number }): string {
  return `${num(pay.wouldPay)} of ${num(pay.gavePrice)} would pay your ${pay.price} or more.`;
}
