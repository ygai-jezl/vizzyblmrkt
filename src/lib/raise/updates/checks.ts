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
  /\b(valuation|pre[\s-]?money|post[\s-]?money|term sheet|safe terms|convertible notes?|price per share|share price)\b/i,
  /\bSAFEs?\b/,
  /(?:[£$€]\s?\d[\d.,]*\s?(?:k|m|bn|million|billion)?|\d[\d.,]*\s?(?:k|m|bn|million|billion))\s+(?:valuation\s+)?cap\b/i,
];

export const TYPED_STALE_DAYS = 30;
const DAY = 86_400_000;

/** The lines of an update that offer shares or set terms, as written. Pure. */
export function termsIn(u: Pick<RaiseUpdate, "title" | "intro" | "wins" | "hard" | "help">): string[] {
  const lines = [u.title, ...u.intro.split(/\n+/), ...UPDATE_SECTIONS.flatMap((k) => u[k])].map((l) => l.trim()).filter(Boolean);
  return lines.filter((l) => TERMS.some((re) => re.test(l)));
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

/** Everything that stops Send or should be looked at. `send` is left out for a check of the words alone. Pure. */
export function updateChecks(u: RaiseUpdate, send: SendState | null, now: Date = new Date()): UpdateChecks {
  const blocks: string[] = [];
  const warnings: string[] = [];
  const passes: string[] = [];
  const terms = termsIn(u);
  for (const line of terms) blocks.push(CHECK_WORDS.terms(line.length > 160 ? `${line.slice(0, 157)}...` : line));
  if (!terms.length) passes.push(CHECK_WORDS.termsShort);
  if (!u.title.trim()) blocks.push(CHECK_WORDS.noSubject);
  const said = u.intro.trim() || u.numbers.length || UPDATE_SECTIONS.some((k) => u[k].length);
  if (!said) blocks.push(CHECK_WORDS.empty);
  for (const n of u.numbers) if (n.block.value === null) blocks.push(CHECK_WORDS.noValue(n.block.name));
  if (u.numbers.length && u.numbers.every((n) => n.block.value !== null)) passes.push(CHECK_WORDS.everyNumberLabelled);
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
