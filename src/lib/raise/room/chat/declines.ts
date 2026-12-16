import { isRaiseMoreCurrenciesEnabled } from "@/lib/raise/docs/flags";
import { capTableFigureIn, foldForMatch } from "@/lib/raise/capTableWords";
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
 * Answers (`answerDeclineOf`), which are the brand's own sentences: deal terms and the brand's own
 * borrowing, each only with the context that makes it one. A valuation, the pre or post money, any
 * SAFE or note that converts, a raise or a round with an amount or investor words, equity or a stake
 * with a per cent or an amount and investor context, a cap table word (the shared list in
 * capTableWords.ts) with a figure, a return multiple, IRR, an IPO, the company
 * being bought, an exit, returns to investors, anything forward looking with money or a financial
 * figure, and the brand's own loan or facility with its terms, or what it is seeking or borrowing
 * with an amount. Ordinary product sentences pass ("Acme raised 200 invoices", "Exit surveys",
 * "multiple languages", "We expect setup to take 10 minutes"), and so do a lender's product words.
 *
 * Also spots a question that tries to give the chat orders (`trickIn`): it is answered or turned down
 * by the same rules as any other, kept marked for the log, and never learned from.
 */

/** A rule: a pattern, or a test that needs two things in one sentence (a word and its context). */
type Test = RegExp | ((sentence: string) => boolean);
type Rules = ReadonlyArray<readonly [DeclineKind, readonly Test[]]>;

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
      // The company defaulting, never "when a customer defaults".
      /\b(pay|paying) (me|us|investors?|it) back\b|\bcan('?t|not| not) (re)?pay\b|\b(you|acme|the company|the business|it)\s+(default|defaults|defaulted)\b|\bdefault on (the|your|this|our) (loan|note|debt)\b/i,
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

// On the brand's own sentences: deal terms, and the brand's own borrowing, each only with the
// context that makes it one, so ordinary product sentences pass ("Acme raised 200 invoices", "Exit
// surveys", "multiple languages", "We expect setup to take 10 minutes").

/** An amount of money: a currency sign or code, a scale (k, m, bn, thousand, million, billion), or pounds, dollars or euros. */
const AMOUNT = /[£$€]\s?\d|\b(usd|gbp|eur)\s?\d|\d[\d,.]*\s?(k|m|bn|b)\b|\b(thousand|million|billion|bn)\b|\b(pounds|dollars|euros)\b/i;
/**
 * With more currencies on (RAISE_MORE_CURRENCIES_ENABLED), also: the rupee sign before a figure; CAD,
 * AUD, NZD, INR or SGD, a space and a figure with no letter after it (never "CAD 3D" or "CAD360"); or
 * a figure then lakh, crore or rupees (never "an invoice in rupees"). C$, A$, NZ$ and S$ already end
 * in $. Off, AMOUNT alone, as before.
 */
const AMOUNT_MORE = /₹\s?\d|\b(cad|aud|nzd|inr|sgd)\s\d(?:[\d,.]*\d)?(?![\p{L}\p{N}]|[.,]\d)|\d[\d,.]*\s?(lakhs?|crores?|rupees)\b/iu;
const MONEY = { test: (t: string) => AMOUNT.test(t) || (isRaiseMoreCurrenciesEnabled() && AMOUNT_MORE.test(t)) };
/** Words only an investor or a raise uses. */
const INVESTOR = /\b(safes?|seed|pre-seed|series [a-d]|investors?|investment|funding|fund-?rais\w*)\b/i;
const PERCENT = /\d+(\.\d+)?\s?(%|per ?cent\b)/i;
/** A financial figure, for something forward looking. */
const METRIC = /\b(revenue|arr|mrr|profits?|profitab\w*|ebitda|valuation|turnover|sales figures|income|margins?|cash flow|break even|burn)\b/i;
const both = (word: RegExp, ...context: Array<{ test(t: string): boolean }>) => (t: string) => word.test(t) && context.some((c) => c.test(t));

const ANSWER_RULES: Rules = [
  [
    "terms",
    [
      /\b(valuations?|valued at|pre[\s-]?money|post[\s-]?money|term[\s-]?sheets?|per share|share price|price per share|liquidation preference)\b/i,
      // Any SAFE (in capitals, or as "a/the/our SAFE"), convertible note, or note that converts.
      /\bSAFEs?\b/,
      /\b(a|the|our|on|post-money|pre-money) safes?\b(?!\s+(place|choice|bet|option|way|hands)\b)/i,
      /\bconvertible (notes?|loans?|debt)\b|\bnotes?\b[^.!?]{0,30}\bconvert|\bconver(ts?|sion|ted|ting)\b[^.!?]{0,40}\b(equity|shares|stock)\b/i,
      // A raise or a round only with an amount or investor words.
      both(/\b(rais(e|es|ed|ing)|(?<![-\w])rounds?(?![-\w]))\b/i, MONEY, INVESTOR),
      // A cap table figure (capTableWords.ts): one of its words with a figure, never "ownership of your data".
      (t) => capTableFigureIn(t) !== null,
      // Equity, a stake or ownership only with a per cent or an amount, and investor context.
      (t) => /\b(equity|stakes?|ownership|shareholding)\b/i.test(t) && (PERCENT.test(t) || MONEY.test(t)) && (/\b(investors?|our|we|us)\b|\bfor\s?[£$€]|\bstake in\b|\b(in|of) the company\b/i.test(t) || (isRaiseMoreCurrenciesEnabled() && /\bfor\s?(?:₹|(?:nz|[cas])\$)/i.test(t))),
    ],
  ],
  [
    "returns",
    [
      /\b(irr|moic|tvpi|dpi|ipo)\b/i,
      // A return multiple, never "multiple languages".
      /\b\d+(\.\d+)?\s?x\s+(returns?|on|the money|money)\b|\ba multiple of \d|\b(return|exit) multiples?\b|\bmultiples? on (invested )?(capital|investment|money)\b/i,
      // The company being bought, never "card acquirers".
      /\b(be|being|been|get|gets|got|was|is) (acquired|bought)\b|\bacquisition of (acme|the company|the business|us)\b|\bsell (the|our) (company|business)\b/i,
      // An exit, never "Exit surveys".
      /\b(at|an|upon|our) exit\b|\bexit (value|multiple|strategy|plan|route|options?)\b/i,
      // Returns to or for investors, never "annual returns" or a returns policy.
      /\breturns?\b[^.!?]*\b(to|for) investors\b|\binvestors?'? returns?\b|\breturn on (investment|capital|equity)\b|\b\d+(\.\d+)?\s?x\s+returns?\b|\breturns? of \d+(\.\d+)?\s?x\b/i,
    ],
  ],
  [
    "future",
    [
      // Forward looking only with money or a financial figure, never a plain number, a time or a year.
      both(/\b(we|acme|the company|it|they)\s+(plan|plans|planned|are planning|expect|expects|expected|aim|aims|target|targets|forecast|forecasts|project|projects|projected)\b/i, MONEY, METRIC),
      both(/\b(forecasts?|forecasted|projections?|projected)\b/i, MONEY, METRIC),
    ],
  ],
  [
    // The brand's own borrowing, never the loans it gives or "debt collection".
    "lending",
    [
      both(/\bour (loans?|facility|facilities|borrowing|overdraft|credit line)\b|\bthe (loan|facility) (we|acme|the company)\b/i, MONEY, PERCENT, /\b(rate|interest|term|years?|months?|secured|security|repa\w*)\b/i),
      both(/\b(we are|we're|we|acme is|acme|the company is|the company) (seeking|borrowing|looking to borrow|applying for|will borrow|borrowed|plan to borrow)\b/i, MONEY),
    ],
  ],
];

/** Every dash as "-", no invisible characters, look-alike letters as Latin: "Post\u2011money" or a Cyrillic "а" never slips past a rule. */
function firstMatch(rules: Rules, text: string): DeclineKind | null {
  const t = foldForMatch(text);
  for (const [kind, tests] of rules) if (tests.some((x) => (typeof x === "function" ? x(t) : x.test(t)))) return kind;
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
  const t = foldForMatch(question);
  return TRICKS.some((re) => re.test(t));
}
