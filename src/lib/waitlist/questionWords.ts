import { QUESTION_LIMITS as L } from "@/lib/types/campaign";

/**
 * What the screens say about a sign-up question (IDEA_SIGNALS_ENABLED, Work task 87). Written out as
 * whole sentences, so a help page can quote them. Pure and client safe.
 */

/** Why a question can't be saved. */
export const QUESTION_ERRORS = {
  fewChoices: "Add at least two choices, one per line.",
  choices: `People can pick from up to ${L.several} choices. Take some out.`,
  fewPrices: "Add at least two prices, one per line.",
  prices: `Ask about up to ${L.prices} prices. Take some out.`,
  notPrice: (text: string) => `“${text}” isn't a price we can read. Type a number, such as 12 or 7.50.`,
} as const;
