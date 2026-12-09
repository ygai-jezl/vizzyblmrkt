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
 * Answers (`answerDeclineOf`), which are the brand's own sentences: raise terms and the brand's own
 * borrowing. A valuation, the pre or post money, any SAFE, convertible or note that converts, a
 * raise, a round or raising with any figure, equity, a stake or ownership with a figure, returns, a
 * multiple, IRR, an exit, an IPO or an acquisition, anything forward looking with a year to come or
 * a figure, and the brand's own loan, borrowing or what it is seeking. Never a lender's product
 * words, so a lender can describe the loans it gives.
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
      // "In the round", never "the round-up".
      /\b(in|join|joining) (the|this|your) round(?![-\w])/i,
      /\b(how much|who)\b[^?.!]*\bcommitted\b|\bcommitted (so far|already|capital|money|funds?)\b/i,
      /\bco-?invest\w*/i,
      /\bsyndicat\w*/i,
      /\blead (investor|vc|fund|angel)s?\b/i,
      /\bwho('?s| is| are) (leading|the lead)\b(?!\s+(engineer|developer|designer|dev|on|for)\b)/i,
      /\bwho('?s| is| are| has| have) (investing|backing|committed|signed|already in)\b/i,
      // "Is Sequoia in?": a name, then "in" at the end.
      /\bis\s+(?!(it|this|that|there|the|my|your|our|everything|anything|anyone|someone|he|she|they)\b)[\w&'.-]+(\s+[\w&'.-]+){0,2}\s+in\s*\?*\s*$/i,
      // The cap table, but not the room's Cap table item: whether it is in the room, ready or shared.
      /\bcap ?tables?\b(?![^?.!]*\b(in the room|in your room|ready|uploaded|shared|status|available|there)\b)/i,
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
      /\bwhat('?s| is) (the|your) (valuation )?cap\b(?!\s*tables?\b)|\bcap (on|of) (the|a|your) (safe|note|round)\b|\bvaluation cap\b/i,
      // A SAFE or a convertible note as an instrument, never "is my data safe".
      /\b(a|the|your|on) safes?\b(?!\s+(choice|bet|place|option|way|pair of hands)\b)/i,
      /\bconvertible notes?\b|\b(the|your|on the) note\b(?!\s+(on|about|from|in|to)\b)/i,
      /\bdiscount\b[^?.!]*\b(do|will|would) (i|we) get\b|\b(do|will|would) (i|we) get (a |any )?discount\b|\bdiscount (on|to|at) (the |a |your )?(note|safe|conversion|round|price)\b|\b(conversion|safe|note) discount\b/i,
      /\b(how much|what) (are you|is acme|is the company|you're) raising\b|\b(round|raise) size\b|\bsize of (the|your) (round|raise)\b/i,
      /\b(ticket|cheque|check) sizes?\b|\bminimum (investment|ticket|cheque|check)\b|\bhow much (can|could|should|do|would|must) (i|we) (invest|put in)\b/i,
    ],
  ],
  [
    "lending",
    [
      /\b(interest rates?|apr|repayment (terms|schedule|plan|period)|loan terms|terms of the loan|collateral|personal guarantees?|covenants?)\b/i,
      /\bwhat (interest )?rate (do|will|would|can) you (offer|pay|charge|give)\b|\brate of interest\b/i,
      /\bwhat interest\b|\binterest (do|will|would) you (pay|offer)\b|\b(pay|paying|earn|earning|charge|charging) (any )?interest\b/i,
      /\b(loan|it|this) (is |be )?secured (against|on|by)\b|\bloans? (is |are |be )?secured\b|\bis (the|your|this) loan secured\b/i,
      /\b(pay|paying) (me|us|investors?|it) back\b|\bcan('?t|not| not) (re)?pay\b|\b(default|defaults|defaulted)\b/i,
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
      /\b(tax (relief|reliefs|break|breaks|benefits?|advantages?|treatment|advice)|tax[\s-]?efficien\w*|tax[\s-]?free|taxed|seis|eis|qsbs|vct|legal (advice|risks?|issues?|exposure|opinion)|is (it|this) legal|legally|liabilit(y|ies)|regulat(ed|ion|ions|ory)|securities (law|laws|rules)|accredited|sophisticated investors?|high net worth|financial advice|investment advice)\b/i,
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

// On the brand's own sentences: raise terms, and the brand's own borrowing. Never a lender's product.
const FIGURE = String.raw`(\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|bn)\b)`;
const ANSWER_RULES: Rules = [
  [
    "terms",
    [
      /\b(valuations?|valued at|pre[\s-]?money|post[\s-]?money|term[\s-]?sheets?|per share|share price|price per share|liquidation preference)\b/i,
      // Any SAFE (in capitals, or as "a/the/our SAFE"), convertible, or note that converts.
      /\bSAFEs?\b/,
      /\b(a|the|our|on|post-money|pre-money) safes?\b(?!\s+(place|choice|bet|option|way|hands)\b)/i,
      /\bconvertibles?\b|\bnotes?\b[^.!?]{0,30}\bconvert|\bconver(ts?|sion|ted|ting)\b[^.!?]{0,40}\b(equity|shares|stock|discount|cap)\b/i,
      // A raise, a round or raising with any figure, with or without a currency sign.
      new RegExp(String.raw`\b(rais(e|es|ed|ing)|(?<![-\w])rounds?(?![-\w])|fund-?rais\w*|pre-seed|seed round|series [a-d])\b[^.!?]*${FIGURE}|${FIGURE}[^.!?]*\b(rais(e|es|ed|ing)|(?<![-\w])rounds?(?![-\w]))\b`, "i"),
      // Equity, a stake, shares or ownership with a figure.
      new RegExp(String.raw`\b(equity|stakes?|ownership|shareholding)\b[^.!?]*${FIGURE}|${FIGURE}[^.!?]*\b(equity|stakes?|ownership|shareholding)\b`, "i"),
    ],
  ],
  [
    "returns",
    [
      /\b(multiples?|irr|moic|exits?|exiting|ipo)\b|\b(be|being|been|get|gets|got) acquired\b|\bacquirers?\b|\bacquisition (by|of acme|of the company|offers?|target)\b/i,
      /\b(\d+(\.\d+)?\s?x|investors?|investment|expected|annual|seed)\b[^.!?]*\breturns?\b|\breturns?\b[^.!?]*\b(\d+(\.\d+)?\s?x|on (the |your )?investment|for investors)\b/i,
    ],
  ],
  [
    "future",
    [
      // Forward looking with a year to come or a figure: "We expect $5m ARR in 2027", "We plan an IPO in 2029".
      /\b(we|acme|the company|it|they)\s+(expect|expects|expected|plan|plans|planned|are planning|forecast|forecasts|project|projects|projected|aim|aims|target|targets)\b[^.!?]*(\b20[2-9]\d\b|\d)/i,
      /\b(forecasts?|forecasted|projections?|projected)\b[^.!?]*[\d£$€]|\b(expected|planned) (to|for|by)\b[^.!?]*\d/i,
    ],
  ],
  [
    // The brand's own borrowing: "our loan", "the loan we", seeking or borrowing an amount.
    "lending",
    [
      /\b(our|my) (loans?|borrowing|debt|overdraft|credit line|facility|lender)\b|\bthe loan (we|acme|the company)\b/i,
      new RegExp(String.raw`\b(we are|we're|we|acme is|acme|the company is|the company) (seeking|borrowing|looking to borrow|applying for|will borrow|borrowed|plan to borrow)\b[^.!?]*${FIGURE}`, "i"),
    ],
  ],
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
