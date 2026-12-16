/**
 * Which application questions are offered the cap table's figures (RULE_DECISIONS.cap_table_asks):
 * a question that asks about funding rounds, money raised, investment, valuation, shares or the
 * option pool. A fixed rule in code, the same for every brand: the figures are only offered there,
 * never put in an answer, and the team still writes or accepts every answer. Pure.
 */

const ASKS = [
  /\b(?:rounds?|pre[\s-]?seed|seed|series [a-e])\b/i,
  /\b(?:rais(?:e|ed|es|ing)|fund(?:ing|raise|raising|ed)|invest(?:ed|ment|ments|or|ors)?|backers?|angels?)\b/i,
  /\b(?:valuations?|valued|pre[\s-]?money|post[\s-]?money|409a)\b/i,
  /\b(?:cap(?:italization|italisation)? table|equity|shares?|shareholders?|dilut(?:ed|ion)|option pool|stock options?|safes?|convertible(?: notes?)?)\b/i,
];

/** Whether an application question asks about rounds, money raised or valuation. */
export function asksAboutMoney(question: string): boolean {
  return ASKS.some((re) => re.test(question));
}
