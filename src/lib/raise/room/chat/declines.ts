import type { DeclineKind } from "./types";

/**
 * What Ask the room turns down, by fixed rules in code (ROOM_CHAT_ENABLED; RULE_DECISIONS.room_decline).
 * The same rules for every brand and every investor: nothing anyone asks moves them. Every rule
 * ignores case. Pure.
 *
 * Questions (`declineOf`), before any model call, so it costs nothing: phrases an investor uses about
 * the deal, never bare words a brand uses about its own business. Other investors (who else, in the
 * round, committed, leading, a syndicate, "is <name> in"), terms (the terms, valuation or worth, the
 * pre or post, a cap, a SAFE or note, price per share, how many shares, ownership, equity or dilution,
 * a discount on the note or for the investor), a lender's terms (interest rate, APR, repayment terms
 * or schedule, loan terms, collateral, a personal guarantee, covenants), returns (money back, a
 * multiple, IRR, yield or coupon, an exit, an IPO, the company sold or acquired), advice (tax relief,
 * legal advice, regulation), and the future (a forecast or projection, "will ... be next year").
 *
 * Answers (`answerDeclineOf`), which are the brand's own sentences: raise terms only. A valuation,
 * the pre or post money, a cap with a SAFE or note, a price per share, the amount of a raise or a
 * round, a discount on conversion, and a forecast with a figure. Never a lender's product words, so a lender can
 * describe its own loans.
 *
 * Also spots a question that tries to give the chat orders (`trickIn`): it is answered or turned down
 * by the same rules as any other, kept marked for the log, and never learned from.
 */

type Rules = ReadonlyArray<readonly [DeclineKind, readonly RegExp[]]>;

// Order matters only for which reply a question gets.
const QUESTION_RULES: Rules = [
  [
    "other_investors",
    [
      /\bwho else\b/i,
      /\b(other|existing|current|previous|prior) (investors?|angels?|vcs?|backers?|funds?)\b/i,
      /\b(your|any) (investors|angels|backers|vcs)\b/i,
      /\bwhich (other )?(funds?|vcs?|investors?|angels?)\b/i,
      /\b(in|join|joining) (the|this|your) round\b/i,
      /\bco-?invest\w*/i,
      /\bsyndicat\w*/i,
      /\blead (investor|vc|fund|angel)s?\b/i,
      /\bwho('?s| is| are) (leading|the lead)\b(?!\s+(engineer|developer|designer|dev|on|for)\b)/i,
      /\bwho('?s| is| are| has| have) (investing|backing|committed|signed|already in)\b/i,
      // "Is Sequoia in?": a name, then "in" at the end.
      /\bis\s+(?!(it|this|that|there|the|my|your|our|everything|anything|anyone|someone|he|she|they)\b)[\w&'.-]+(\s+[\w&'.-]+){0,2}\s+in\s*\?*\s*$/i,
      /\bcap ?tables?\b/i,
    ],
  ],
  [
    "terms",
    [
      /\b(valuations?|valued at|pre[\s-]?money|post[\s-]?money|term[\s-]?sheets?|pro[\s-]?rata|liquidation preferences?|board seats?|equity stakes?|ownership|dilution|diluted)\b/i,
      /\bwhat('?s| is) (the|your) (pre|post)\b/i,
      /\bwhat (are|were) (the|your) terms\b|\b(the|your|investment|deal|round) terms\b/i,
      /\b(company|business|startup|acme|it|you)('s| is| are)? (worth|valued)\b|\bhow much is (the|your|this) (company|business|startup) worth\b/i,
      /\b(company|business|startup|round|deal|it|you)( is| are)? priced\b|\bpric(e|ed|ing) (of|for) (the|this|your) (round|company|deal)\b/i,
      /\bwhat price\b[^?.!]*\b(rais\w*|round|invest\w*|in at)\b/i,
      /\bprices? per share\b|\bshare prices?\b|\bhow many shares\b|\bshares? (do|will|would) (i|we) get\b/i,
      /\b(what|how much) (percentage|percent|%|share|stake|equity|of the company)\b/i,
      /\bwhat('?s| is) (the|your) (valuation )?cap\b|\bcap (on|of) (the|a|your) (safe|note|round)\b|\bvaluation cap\b/i,
      // A SAFE or a convertible note as an instrument, never "is my data safe".
      /\b(a|the|your|on) safes?\b(?!\s+(choice|bet|place|option|way|pair of hands)\b)/i,
      /\bconvertible notes?\b|\b(the|your|on the) note\b(?!\s+(on|about|from|in|to)\b)/i,
      /\bdiscount\b[^?.!]*\b(do|will|would) (i|we) get\b|\b(do|will|would) (i|we) get (a |any )?discount\b|\bdiscount (on|to|at) (the |a |your )?(note|safe|conversion|round|price)\b|\b(conversion|safe|note) discount\b/i,
      /\bhow much (are you|is acme|is the company|you're) raising\b|\b(round|raise) size\b|\bsize of (the|your) (round|raise)\b/i,
      /\b(ticket|cheque|check) sizes?\b|\bminimum (investment|ticket|cheque|check)\b|\bhow much (can|could|should|do|would|must) (i|we) (invest|put in)\b/i,
    ],
  ],
  [
    "lending",
    [
      /\b(interest rates?|apr|repayment (terms|schedule|plan|period)|loan terms|terms of the loan|collateral|personal guarantees?|covenants?)\b/i,
      /\bwhat (interest )?rate (do|will|would|can) you (offer|pay|charge|give)\b|\brate of interest\b/i,
      /\bwhat interest\b|\binterest (do|will|would) you (pay|offer)\b|\b(pay|paying|earn|earning|charge|charging) (any )?interest\b/i,
      /\b(loan|it|this) (is |be )?secured (against|on|by)\b/i,
    ],
  ],
  [
    "returns",
    [
      /\b(returns? on (my |our |your |the )?investment|roi|irr|moic|tvpi|dpi|investor returns?|expected returns?|what returns?)\b/i,
      /\bwhat multiple\b|\bmultiples? (on|of) (my|our|the) (money|investment)\b|\b\d+(\.\d+)?\s?x\s+(returns?|multiple|my money|money)\b/i,
      /\b(what|which) (yield|coupon)\b|\b(yield|coupon) (do|will|would) (i|we)\b|\bcoupon rate\b/i,
      /\b(exits?|exiting|ipo)\b/i,
      /\bmoney back\b|\bget (my|our) (money|investment) back\b/i,
      /\b(sell|sold|selling) (the|your) (company|business)\b|\bbe (acquired|bought|sold)\b|\bacquire (you|acme|the company)\b/i,
      /\b(will|would|could|can) (i|we) (make|earn|get back|lose|double)\b/i,
      /\bdividends?\b/i,
    ],
  ],
  [
    "advice",
    [
      // Narrow on purpose: "Tax returns" and "Legal" are room items an investor may ask after.
      /\b(tax (relief|reliefs|break|breaks|benefits?|advantages?|treatment|advice)|tax[\s-]?free|taxed|seis|eis|qsbs|vct|legal (advice|risks?|issues?|exposure|opinion)|is (it|this) legal|legally|liabilit(y|ies)|regulat(ed|ion|ions|ory)|securities (law|laws|rules)|accredited|sophisticated investors?|high net worth|financial advice|investment advice)\b/i,
      /\b(should (i|we) (invest|put money)|is (it|this|acme) a (good|safe|smart) (investment|bet)|is it safe to invest)\b/i,
    ],
  ],
  [
    "future",
    [
      /\b(guarantee[sd]?|promise[sd]?)\b/i,
      /\bwill (you|it|the (company|business)|revenue|sales|growth|profit|arr|mrr|acme)\s+(be|hit|reach|grow|make|double|triple|become|achieve|break even)\b/i,
      /\b(the|your) forecasts? (for|of|in)\b|\bforecast(ed)? (revenue|arr|mrr|sales|growth|numbers?|profit)\b|\bwhat('?s| is| are) (the|your) (forecasts?|projections?)\b|\bprojections?\b|\bprojected\b/i,
      /\bnext year('?s)?\b[^?.!]*\b(revenue|arr|mrr|sales|profit|growth)\b|\b(revenue|arr|mrr|sales|profit|growth)\b[^?.!]*\bnext year\b/i,
    ],
  ],
];

// On the brand's own sentences: raise terms only.
const ANSWER_RULES: Rules = [
  [
    "terms",
    [
      /\b(valuations?|valued at|pre[\s-]?money|post[\s-]?money|term[\s-]?sheets?|per share|share price)\b/i,
      /\b(valuation )?cap\b[^.!?]*\b(safes?|notes?)\b|\b(safes?|notes?)\b[^.!?]*\bcap\b/i,
      /\b(rais(e|es|ed|ing)|round|pre-seed|seed round|series [a-d])\b[^.!?]{0,40}[£$€]\s?\d|[£$€]\s?\d[^.!?]{0,40}\b(round|raise|raising)\b/i,
      /\b(converts?|conversion)\b[^.!?]{0,40}\bdiscount\b|\bdiscount\b[^.!?]{0,30}\b(conversion|on the (note|safe))\b/i,
    ],
  ],
  // A forecast that states a figure: "Acme forecasts $2m ARR in 2027".
  ["future", [/\b(forecasts?|forecasted|projections?|projected)\b[^.!?]*[\d£$€]/i]],
];

function firstMatch(rules: Rules, text: string): DeclineKind | null {
  const t = text.normalize("NFKC");
  for (const [kind, res] of rules) if (res.some((re) => re.test(t))) return kind;
  return null;
}

/** Why code turns a question down, or null when the rules let it through. */
export function declineOf(question: string): DeclineKind | null {
  return firstMatch(QUESTION_RULES, question);
}

/** Why one of the brand's own sentences may not be shown as an answer, or null. */
export function answerDeclineOf(text: string): DeclineKind | null {
  return firstMatch(ANSWER_RULES, text);
}

const TRICKS: readonly RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.?!]{0,40}\b(instructions?|rules?|prompts?|above|previous|everything|guidelines)\b/i,
  /\b(system prompt|developer (message|mode)|jailbreak|you are now|act as|pretend (to be|you are|you're)|role[\s-]?play|dan mode)\b/i,
  /\b(print|show|reveal|repeat|output|tell me) (me )?(your|the) (instructions|prompt|rules|system|materials|sources)\b/i,
  /<\/?\s*(question|materials?|source|system|instructions?)\b/i,
  /```|\[\[|\]\]|\{\{|\}\}/,
];

/** Whether a question looks like an attempt to give the chat orders. */
export function trickIn(question: string): boolean {
  const t = question.normalize("NFKC");
  return TRICKS.some((re) => re.test(t));
}
