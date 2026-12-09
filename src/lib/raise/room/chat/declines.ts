import type { DeclineKind } from "./types";

/**
 * What Ask the room turns down, by fixed rules in code (ROOM_CHAT_ENABLED; RULE_DECISIONS.room_decline):
 * other investors, terms and valuation (any raise, round, note, SAFE, cap or discount), a lender's
 * rates, interest, security and repayment, returns and exits, legal, tax or investment advice, and
 * promises about the future. Every rule ignores case. Checked on the question
 * before any model call (so it costs nothing), and again on an answer before it is shown. The same
 * rules for every brand and every investor: nothing anyone asks moves them. Pure.
 *
 * Also spots a question that tries to give the chat orders (`trickIn`): it is answered or turned down
 * by the same rules as any other, kept marked for the log, and never learned from.
 */

// Every rule ignores case. Order matters only for which reply a question gets.
const RULES: ReadonlyArray<readonly [DeclineKind, readonly RegExp[]]> = [
  [
    "other_investors",
    [
      /\b(other|existing|current|previous|prior|your|any) (investors?|angels?|vcs?|backers?|funds?)\b/i,
      /\bwhich (other )?(funds?|vcs?|investors?|angels?)\b/i,
      /\b(angels?|syndicates?|co-?invest\w*|who else|backed by|venture capital\w*|vcs?|family offices?)\b/i,
      /\b(the|a|your) lead\b(?!\s+(time|times|generation|magnet|sources?|lists?|gen)\b)/i,
      /\blead (investor|vc|fund|angel)s?\b/i,
      /\bwho('?s| is| are) (investing|in|leading|backing|on (the|your) cap table)\b/i,
      /\bcap ?tables?\b/i,
    ],
  ],
  [
    "terms",
    [
      /\b(valuations?|valued|worth|pre[\s-]?money|post[\s-]?money|term[\s-]?sheets?|discounts?|pro[\s-]?rata|caps?|convertibles?|equity|stake|dilution|diluted?|ownership|liquidation preference|board seats?)\b/i,
      // "Terms", never "in terms of" or a site's terms of service.
      /(?<!\bin )\bterms\b(?!\s+(of service|of use|and conditions)\b)/i,
      // A SAFE or a note as an instrument, never "is my data safe" or "a note on the deck".
      /\b(a|the|your|on|post-money|pre-money|uncapped|capped) (safes?|convertible notes?)\b/i,
      /\b(the|your|on) notes?\b(?!\s+(on|about|from|in|to)\b)/i,
      /\bsafes\b|\bsafe (notes?|terms|agreements?|round)\b/i,
      /\b(rais(e|es|ed|ing)|fund-?rais\w*|rounds?)\b/i,
      /\bprices? (per|of (a|the|your)|for) shares?\b|\bshare prices?\b|\bshares\b/i,
      /\b(ticket|cheque|check) sizes?\b|\bminimum (investment|ticket|cheque|check)\b|\bhow much (can|could|should|do|would|must) (i|we) (invest|put in)\b/i,
    ],
  ],
  [
    "lending",
    [
      /\b(loans?|lend(s|ing|er|ers)?|borrow(s|ing|ed)?|repa(y|ys|id|ying|yment|yments)|instal?ments?|apr|collateral|secured|personal guarantees?|guarantors?|covenants?|credit (score|history|rating|line)|overdrafts?)\b/i,
      // Interest paid or owed, never interest from customers.
      /\binterest\b(?!\s+(from|in|among|by|levels?|shown)\b)/i,
      // A rate, never a business's own rates such as churn or conversion.
      /(?<!\b(churn|conversion|growth|retention|open|click|win|burn|run|response|success|error|bounce|completion|close|closing|renewal|attrition|adoption|usage|reply|hit|failure|cancellation|refund|engagement|activation|occupancy|utilisation|utilization|repeat|show|trial|upgrade|exchange) )\brates?\b/i,
    ],
  ],
  [
    "returns",
    [
      // Returns, never the room's Tax returns item.
      /(?<!\btax )\breturns?\b/i,
      /\b(roi|irr|moic|tvpi|dpi|multiples?|exits?|exiting|ipo|dividends?|payouts?|upside)\b/i,
      /\b\d+(\.\d+)?\s?x\s+(returns?|multiple|my money|money)\b/i,
      /\b(will|would|could|can) (i|we) (make|earn|get back|lose|double)\b/i,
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
      /\bwill (you|it|the (company|business)|revenue|sales|growth|profit)\s+(be|hit|reach|grow|make|double|triple|become|achieve|break even)\b/i,
    ],
  ],
];

/** Why code turns a question (or an answer) down, or null when the rules let it through. */
export function declineOf(text: string): DeclineKind | null {
  const t = text.normalize("NFKC");
  for (const [kind, res] of RULES) if (res.some((re) => re.test(t))) return kind;
  return null;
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
