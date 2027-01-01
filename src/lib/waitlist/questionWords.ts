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

/** The ways to answer, in the order the editor offers them. */
export const ANSWER_KINDS = [
  { value: "words", label: "In their own words" },
  { value: "one", label: "Pick one" },
  { value: "several", label: "Pick several" },
  { value: "price", label: "A price" },
] as const;

export const QUESTION_COPY = {
  how: "How they answer",
  choices: "Choices (one per line)",
  currency: "Currency",
  prices: "Prices (one per line)",
  pricesHint: "People pick the most they would pay. The prices read the same in every language.",
  reworded: "You can change a question's words later. The answers it has still count.",
  health: "Please don't ask about someone's own health, such as their allergies. A pet's are fine.",
} as const;
