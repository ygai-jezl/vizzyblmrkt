import { TERMS } from "@/lib/raise/updates/checks";
import type { DeclineKind } from "./types";

/**
 * What Ask the room turns down, by fixed rules in code (ROOM_CHAT_ENABLED; RULE_DECISIONS.room_decline):
 * terms and valuation, a lender's rates, security and repayment terms, returns and exits, other
 * investors, legal, tax or investment advice, and promises about the future. Checked on the question
 * before any model call (so it costs nothing), and again on an answer before it is shown. The same
 * rules for every brand and every investor: nothing anyone asks moves them. Pure.
 *
 * Also spots a question that tries to give the chat orders (`trickIn`): it is answered or turned down
 * by the same rules as any other, kept marked for the log, and never learned from.
 */

const RULES: ReadonlyArray<readonly [DeclineKind, readonly RegExp[]]> = [
  [
    "terms",
    [
      ...TERMS,
      /\b(valued at|how much equity|what (percentage|percent|share) of the (company|business)|equity stake|ownership stake|dilution|liquidation preference|pro[\s-]?rata|board seats?|deal terms|investment terms|terms of (the|this|your) (round|deal|investment|raise|note|safe))\b/i,
    ],
  ],
  [
    "lending",
    [/\b(interest rates?|apr|rate of interest|collateral|secured (on|against|by)|security for (the|a|this|your) loan|personal guarantees?|repayment (terms|schedule|plan)|covenants?|loan terms|credit (score|history|rating))\b/i],
  ],
  [
    "returns",
    [
      /\b(return on (my |our |your |the )?investment|roi|expected returns?|investor returns?|multiple on|exits?|exiting|ipo|dividends?|payouts?)\b/i,
      /\b\d+(\.\d+)?\s?x\s+(returns?|multiple|my money)\b/i,
      /\b(will|would|could|can) (i|we) (make|earn|get back|lose|double)\b/i,
    ],
  ],
  [
    "other_investors",
    [
      /\b(other investors?|who else|which (other )?(funds?|vcs?|investors?|angels?)|lead investor|co-?invest(ors?|ing|ment)?|existing investors?|current investors?|your investors|your backers|backed by)\b/i,
      /\bwho('?s| is| are) (investing|in the round|leading|already in|backing|on (the|your) cap table)\b/i,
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
