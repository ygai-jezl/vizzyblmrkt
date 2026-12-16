import { numbersIn } from "@/lib/raise/docs/checks";
import { capTableLines } from "@/lib/raise/capTableWords";
import { isRaiseMoreCurrenciesEnabled } from "@/lib/raise/docs/flags";
import { UPDATE_SECTIONS, type RaiseUpdate } from "./types";
import { CHECK_WORDS } from "./words";

/**
 * An update's checks, pure and client safe, so the page, the send route and Vizzy agree. A block
 * stops Send: an offer or terms, nothing to say, no subject, no privacy policy, nobody confirmed
 * or no list. A warning only says something to look at: a typed number over 30 days old.
 */

/**
 * Words that offer shares or set terms. Deliberately narrower than the deck's hint: "discount" or
 * "cap" alone are everyday words in an update, so only a cap with an amount counts.
 */
const TERMS: RegExp[] = [
  /\b(valuations?|pre[\s-]?money|post[\s-]?money|term[\s-]?sheets?|safe terms|convertible notes?|prices? per share|share prices?)\b/i,
  /\bSAFEs?\b/,
  /(?:[£$€]\s?\d[\d.,]*\s?(?:k|m|bn|million|billion)?|\d[\d.,]*\s?(?:k|m|bn|million|billion))\s+(?:valuation\s+)?cap\b/i,
];
/**
 * With more currencies on (RAISE_MORE_CURRENCIES_ENABLED), also a cap in rupees, after a code (INR,
 * SGD and the rest) or in lakh or crore: "₹40 crore cap", "INR 40 crore cap", "50 lakh cap".
 */
const MORE_TERMS: RegExp[] = [
  /(?:(?:₹|\b(?:usd|gbp|eur|cad|aud|nzd|inr|sgd))\s?\d[\d.,]*\s?(?:k|m|bn|million|billion|lakhs?|crores?)?|\d[\d.,]*\s?(?:lakhs?|crores?))\s+(?:valuation\s+)?cap\b/i,
];

export const TYPED_STALE_DAYS = 30;
const DAY = 86_400_000;

/** Every line an update prints: the subject, the opening, the three lists, and each number's name and source. */
export function printedLines(u: Pick<RaiseUpdate, "title" | "intro" | "wins" | "hard" | "help"> & Partial<Pick<RaiseUpdate, "numbers">>): string[] {
  const numbers = (u.numbers ?? []).flatMap((n) => [n.block.name, n.block.source.from ?? ""]);
  return [u.title, ...u.intro.split(/\n+/), ...UPDATE_SECTIONS.flatMap((k) => u[k]), ...numbers].map((l) => l.trim()).filter(Boolean);
}

/**
 * The lines of an update that offer shares or set terms, as written. `more` is whether more
 * currencies are on: the server reads the switch, and a page passes what its view says. Pure.
 */
export function termsIn(u: Pick<RaiseUpdate, "title" | "intro" | "wins" | "hard" | "help"> & Partial<Pick<RaiseUpdate, "numbers">>, more = isRaiseMoreCurrenciesEnabled()): string[] {
  const rules = more ? [...TERMS, ...MORE_TERMS] : TERMS;
  return [...new Set(printedLines(u).filter((l) => rules.some((re) => re.test(l))))];
}

/**
 * A figure with a suffix: "$50k", "12k", "$80K", "3x", "2.5m", "1bn". The deck's numbersIn leaves
 * these out (a digit followed by a letter); updates catch them too. Decks keep their own rule.
 */
const SUFFIXED = /(?<![\p{L}\p{N}_])[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:bn|[kKmMbBxX])(?![\p{L}\p{N}_])/gu;

/** The figures in some words: plain ones as decks find them, and suffixed ones. Pure. */
export function updateNumbersIn(text: string): string[] {
  return [...new Set([...numbersIn(text), ...[...text.matchAll(SUFFIXED)].map((m) => m[0])])];
}

/**
 * The lines of the words that name a cap table figure (capTableWords.ts), even one written in words
 * ("ten million fully diluted shares"), which figuresIn doesn't see. Pure.
 */
export function capTableIn(u: Pick<RaiseUpdate, "title" | "intro" | "wins" | "hard" | "help">): string[] {
  return capTableLines([u.title, ...u.intro.split(/\n+/), ...UPDATE_SECTIONS.flatMap((k) => u[k])]);
}

/** The lines of the words (not the numbers) that write a figure of their own, which no number block shows. Pure. */
export function figuresIn(u: Pick<RaiseUpdate, "title" | "intro" | "wins" | "hard" | "help">): string[] {
  const lines = [u.title, ...u.intro.split(/\n+/), ...UPDATE_SECTIONS.flatMap((k) => u[k])].map((l) => l.trim()).filter(Boolean);
  return [...new Set(lines.filter((l) => updateNumbersIn(l).length > 0))];
}

export interface SendState {
  listSetUp: boolean;
  privacyUrl: boolean;
  /** People who confirmed and can still be sent to. */
  recipients: number;
  max: number;
}

export interface UpdateChecks {
  /** Each stops Send. */
  blocks: string[];
  warnings: string[];
  /** What passed, for the Checks box. */
  passes: string[];
}

/**
 * Everything that stops Send or should be looked at. `send` is left out for a check of the words
 * alone; `more` is as for termsIn. Pure.
 */
export function updateChecks(u: RaiseUpdate, send: SendState | null, now: Date = new Date(), more = isRaiseMoreCurrenciesEnabled()): UpdateChecks {
  const blocks: string[] = [];
  const warnings: string[] = [];
  const passes: string[] = [];
  const terms = termsIn(u, more);
  for (const line of terms) blocks.push(CHECK_WORDS.terms(line.length > 160 ? `${line.slice(0, 157)}...` : line));
  if (!terms.length) passes.push(CHECK_WORDS.termsShort);
  if (!u.title.trim()) blocks.push(CHECK_WORDS.noSubject);
  const said = u.intro.trim() || u.numbers.length || UPDATE_SECTIONS.some((k) => u[k].length);
  if (!said) blocks.push(CHECK_WORDS.empty);
  for (const n of u.numbers) if (n.block.value === null) blocks.push(CHECK_WORDS.noValue(n.block.name));
  if (u.numbers.length && u.numbers.every((n) => n.block.value !== null)) passes.push(CHECK_WORDS.everyNumberLabelled);
  for (const line of figuresIn(u)) warnings.push(CHECK_WORDS.figure(line.length > 120 ? `${line.slice(0, 117)}...` : line));
  for (const n of u.numbers) {
    if (n.block.source.kind !== "typed") continue;
    const age = Math.floor((now.getTime() - Date.parse(n.block.asOf)) / DAY);
    if (age > TYPED_STALE_DAYS) warnings.push(CHECK_WORDS.oldTyped(n.block.name, age));
  }
  if (send) {
    if (!send.listSetUp) blocks.push(CHECK_WORDS.noList);
    else if (send.recipients === 0) blocks.push(CHECK_WORDS.noRecipients);
    if (send.recipients > send.max) blocks.push(CHECK_WORDS.tooMany(send.recipients, send.max));
    if (!send.privacyUrl) blocks.push(CHECK_WORDS.noPrivacy);
  }
  return { blocks, warnings, passes };
}
