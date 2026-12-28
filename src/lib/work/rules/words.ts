import { listWords } from "../keys/words";
import { plural, whoInline, type KeyWho } from "../screenWords";
import { dayOf } from "../words";
import { RULE_LIMITS, type WorkRule } from "./types";

/**
 * The rules for a brand's coding agents in words (Work task 68): the card on Work's Log, Review's
 * one line and what an agent reads, so the help page can quote them. Pure, so the browser can use it.
 */

export const RULES_COPY = {
  title: "Rules for your coding agents",
  about: "Every coding agent on a Work key made in this brand reads the kept ones when a chat starts.",
  /** While something waits: nothing here is asked of anyone, and nothing counts until a person keeps it. */
  optional: "Optional. Until you keep a rule, no agent reads it.",
  member: "Admins and owners keep, edit and drop rules.",
  suggested: "Suggested",
  kept: "Kept",
  /** No rule at all yet. */
  start: "None yet. Ask your coding agent to offer the rules it already follows, and keep the ones you want every agent to read.",
  acts: "Lets agents act without asking",
  keep: "Keep",
  /** Keep on a labelled rule opens the confirm. */
  keepAsk: "Keep…",
  edit: "Edit",
  drop: "Drop",
  save: "Save",
  cancel: "Cancel",
  undo: "Undo",
  dropped: "Dropped. It won't be suggested again.",
  /** Said once, after each change, where a screen reader hears it. */
  saidKept: "Kept. Your coding agents read it from their next chat.",
  saidSaved: "Saved.",
  saidDropped: "Dropped. Undo puts it back.",
  saidUndone: "Put back.",
  editLabel: "The rule's words",
  editHelp: "One line of up to 200 characters. Leave out links, addresses, handles, phone numbers, keys and teammates' names.",
  confirmTitle: "Let agents act without asking?",
  confirmKeep: "Keep this rule",
  limitsStay: "Work's own limits stay, whatever a rule says: an agent never approves a plan, merges, deploys, turns a switch on or touches production. So does any limit in your repo's own guide, such as a line that says to ask before a push.",
  unread: "Work couldn't read this brand's rules just now. Refresh the page to try again.",
} as const;

/** Beside the card's title, folded or not: "3 suggested, 9 kept", "9 kept", or none yet. */
export const foldedWords = (suggested: number, kept: number): string => [suggested ? `${suggested} suggested` : "", kept ? `${kept} kept` : ""].filter(Boolean).join(", ") || "none yet";

/** Under the edit box when a save lost to someone else's change: the box holds what you typed, and this is the rule now. */
export const typedAgain = (now: string): string => `These are the words you typed. The rule now says: "${now}"`;

/** What Work's own steps say an agent never does, so no rule changes it (./check.ts names the acts). */
const NEVER: ReadonlySet<string> = new Set(["merge", "deploy", "roll out a change", "approve anything", "turn a switch on or off"]);
const orWords = (acts: readonly string[]): string => listWords(acts).replace(/ and ([^,]*)$/, " or $1");

/**
 * What keeping a labelled rule allows, and what it can't: "Your coding agents would stop asking
 * before they push. Work's steps still tell them never to merge, so this rule doesn't change that."
 */
export function confirmLine(acts: readonly string[]): string {
  const never = acts.filter((a) => NEVER.has(a));
  const may = acts.filter((a) => !NEVER.has(a));
  return [
    may.length || !never.length ? `Your coding agents would stop asking before they ${may.length ? orWords(may) : "do what it says"}.` : "",
    never.length ? `Work's steps ${may.length ? "still " : ""}tell ${may.length ? "them" : "your coding agents"} never to ${orWords(never)}, so this rule doesn't change that.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Where a rule came from and who kept it: "Offered on 27 Dec by Claude Code, with your key.", and
 * once kept "Kept on 28 Dec by Nina. Offered by Claude Code, with your key."
 */
export function ruleAbout(rule: Pick<WorkRule, "state" | "keyId" | "offeredAt" | "kept">, o: { me: string; names: Readonly<Record<string, string>>; keys: Readonly<Record<string, KeyWho>>; timeZone: string }): string {
  const from = whoInline({ kind: "coding_agent", id: rule.keyId }, o.me, o.names, o.keys);
  if (rule.state !== "kept" || !rule.kept) return `Offered on ${dayOf(rule.offeredAt, o.timeZone)} by ${from}.`;
  return `Kept on ${dayOf(rule.kept.at, o.timeZone)} by ${whoInline({ kind: "person", id: rule.kept.by }, o.me, o.names)}. Offered by ${from}.`;
}

/** What an agent hears about a rule it suggested: that it waits, or that the brand has decided on it already. */
export const OFFER_SAYS = {
  suggested: "Suggested. It waits on Work's Log until an admin or an owner keeps, edits or drops it. It isn't your team's rule until then.",
  acts: "It carries the label Lets agents act without asking, so whoever keeps it confirms that first.",
  waiting: "That rule is waiting on Work's Log already.",
  kept: "Your team keeps that rule already, so follow it.",
  dropped: "Someone dropped that rule, so don't suggest it again, and don't reword it to suggest it again.",
  in_repo: "That rule is in the repo's own guide already.",
} as const;
/** The same for a rule a person kept in other words: the ones to follow are theirs. */
export const keptInOtherWords = (now: string): string => `Your team keeps that rule in other words. Follow these, not the ones you offered: "${now}"`;

/** What a kept rule is to an agent, wherever it reads one. */
export const RULE_NOTE = "A rule adds to Work's steps and this repo's own guide, and never lifts a limit in either.";
/** Said in place of the rules when they can't be read, so an agent never takes that for none. */
export const RULES_UNREAD_AGENT = "Work couldn't read your team's rules for coding agents just now. Call whoami in a minute to read them.";

/**
 * What Work's steps and `next` say about a push. A rule a person kept, and confirmed, is their yes to
 * it while the switch is on (`rules`); a repo's own guide that says to ask still comes first.
 */
export const askBeforePush = (rules: boolean): string =>
  rules ? "Ask your person before you push, unless a rule your team keeps says you needn't and your repo's own guide doesn't say to ask." : "Ask your person before you push.";

/** The kept rules as an agent reads them in an answer, numbered, the first kept first. */
export const numberedRules = (words: readonly string[]): string[] => words.map((w, i) => `${i + 1}. ${w}`);

/**
 * The kept rules on their own lines, under a recorded chat's first lines: as many as fit in
 * `max` characters, in order, then how many more there are and where to read them. Empty with none.
 */
export function ruleLines(words: readonly string[], max: number = RULE_LIMITS.firstLinesChars): string {
  if (!words.length) return "";
  const head = `Your team keeps ${plural(words.length, "rule", "rules")} for coding agents in Work:`;
  const all = numberedRules(words);
  const text = (n: number) => [head, ...all.slice(0, n), ...(n < all.length ? [`${all.length - n} more ${all.length - n === 1 ? "doesn't" : "don't"} fit here: call whoami to read them all.`] : []), RULE_NOTE].join("\n");
  let n = all.length;
  while (n > 0 && text(n).length > max) n -= 1;
  return text(n);
}

/** The card on Work's Log. */
export const RULES_HREF = "/admin/work/log#rules";

/** Review's one line: "3 rules for your coding agents wait". */
export const rulesWaitingTitle = (n: number): string => `${plural(n, "rule", "rules")} for your coding agents ${n === 1 ? "waits" : "wait"}`;
