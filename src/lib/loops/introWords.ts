import type { LookRead } from "@/lib/types/loopDay";
import { editFactsOfScope } from "./editLoops/facts";
import { introChannelName } from "./introRules";
import { LOOP_RULES, type IntroScope } from "./registry";

/**
 * The words intro learning shows (Work task 32, piece 2): the card on Content › Raise kit, the line
 * on the Intro panel and the Go back card in Review. Plain words, no dashes (writingRules). Pure and
 * client safe.
 */

export const INTRO_CARD_TITLE = "What Vizzy learned from your intros";
export const INTRO_CARD_LEAD = "From how your team changed Vizzy's intro drafts before sending them, for each channel.";
export const INTRO_CARD_FOOT =
  "About 1 intro in 20 is written without what it learned, so YouGrow can check it helps. Names, emails, firms, links and figures are taken out before anything is learned.";
export const INTRO_MEMBER_LINE = "Your edits teach it. Only admins can undo, edit or forget what it learned.";
export const INTRO_PAUSED = "Intro learning is paused: the rules in use stay in use, and nothing new is learned until you resume.";
export const INTRO_FORGOTTEN = "Forgotten. The intros that taught these rules won't be used again.";
export const INTRO_SAVED = "Saved. Vizzy follows these rules from the next intro, and learns nothing new on this channel while they are set by your team.";
export const INTRO_KEEP = "Keep these rules";
export const INTRO_GO_BACK_UNDONE = "Undone. The newer rules are back in use.";
export const INTRO_OPEN_LEARNED = "Open what Vizzy learned";
export const INTRO_MOVED = "These rules changed since the card was made. Open what Vizzy learned to see them.";
export const INTRO_WORDS_REMOVED = "The rules before these were forgotten, so there is nothing to go back to.";
export const INTRO_FORGOTTEN_REFUSED = "These rules were forgotten, so there is nothing to undo.";
export const INTRO_RULES_REFUSED = "These rules can't be saved: one has a link, email address, handle or phone number. Take it out and save again.";
export const INTRO_RULES_SHAPE = `These rules can't be saved: keep to ${LOOP_RULES.ruleItems} rules of ${LOOP_RULES.ruleChars} characters at most.`;
/** Save from a card page opened before rules only (21 Dec), which still sends examples. */
export const INTRO_PAGE_OLD = "This page is out of date: copy your rules, reload the page, then save them again.";
export const INTRO_RULE_HELP = `One rule per line, at most ${LOOP_RULES.ruleItems}. Leave out names, links, email addresses, handles and phone numbers: rules with one can't be saved.`;

/** A channel with nothing learned yet: how many changed intros it has, and the floor it needs (LOOP_RULES.editsFloor). */
export function introPendingLine(have: number, floor: { pairs: number; days: number }, due = false): string {
  if (due) return "Vizzy learns from the intros you changed on its next run.";
  return `After ${floor.pairs} changed intros on ${floor.days} different days, Vizzy learns from them. ${have} so far.`;
}

/** One older version in History. */
export function introHistoryLine(input: { v: number; at: string; createdBy: string; setBy: string; rules: number; removed: boolean }): string {
  const day = shortDate(input.at);
  const what =
    input.createdBy === "forget"
      ? `forgotten ${day}`
      : input.createdBy === "undo"
        ? `Undo ${day}`
        : input.createdBy === "revert"
          ? `Go back ${day}`
          : input.setBy === "person"
            ? `set by your team ${day}`
            : `learned ${day}`;
  const held = input.removed ? "words forgotten" : input.createdBy === "forget" || input.rules === 0 ? "no rules" : `${input.rules} ${input.rules === 1 ? "rule" : "rules"}`;
  return `Version ${input.v}, ${what}: ${held}`;
}

/** The version line: "Version 2, learned 12 Jan from 6 intros you changed". */
export function introVersionLine(input: { v: number; at: string; changed: number | null; setBy: "learned" | "person" | "seeded" | "fleet" }): string {
  const day = shortDate(input.at);
  if (input.setBy === "person") return `Version ${input.v}, set by your team ${day}`;
  const from = input.changed ? ` from ${input.changed} ${input.changed === 1 ? "intro" : "intros"} you changed` : "";
  return `Version ${input.v}, learned ${day}${from}`;
}

/** The check, in a line: what the read says, with its counts. */
export function introCheckLine(read: LookRead | null): string | null {
  if (!read?.check) return null;
  const { before, after } = read.check;
  const counts = `changed ${after.hits} of ${after.n} drafts with it, ${before.hits} of ${before.n} before it`;
  if (read.call === "too_few") return `Check: ${counts}. Too few to tell yet.`;
  if (read.call === "better") return `Check: ${counts}. Your team changes fewer drafts since.`;
  if (read.call === "same") return `Check: ${counts}. No clear change yet.`;
  return read.decidedBy === "guard" ? `Check: more drafts go unsent since it began.` : `Check: ${counts}. Your team changes more drafts since.`;
}

/** The Go back card's title in Review, for a scope of any edit loop. */
export function introGoBackTitle(scope: string, from: number, read: Pick<LookRead, "decidedBy">): string {
  const name = editFactsOfScope(scope)?.label(scope) ?? scope;
  return read.decidedBy === "guard" ? `${name}: more drafts go unsent since version ${from}` : `${name}: your team changes more drafts since version ${from}`;
}

/** The Go back card's detail: the counts behind it and the question, with what the loop's drafts are called. */
export function introGoBackDetail(read: LookRead, from: number, to: number, drafts = "intros"): string {
  const side = read.decidedBy === "guard" ? read.guard : read.check;
  const verb = read.decidedBy === "guard" ? "Left unsent" : "Changed";
  const counts = side ? `${verb} ${side.after.hits} of ${side.after.n} drafts with version ${from}, against ${side.before.hits} of ${side.before.n} before it.` : "";
  const ask = to > 0 ? `Go back to version ${to}?` : `Go back to writing ${drafts} without learned rules?`;
  return [counts, ask].filter(Boolean).join(" ");
}

/** Forget's confirm. */
export function introForgetAsk(scope: IntroScope): string {
  return `Forget what Vizzy learned for ${introChannelName(scope)} intros? It stops using these rules, and never learns from the intros that taught them again.`;
}

/** Go back's done line: the version that came back, or none. */
export function introBackToLine(v: number, at: string | null | undefined): string {
  if (v <= 0) return "Back to writing intros without learned rules.";
  const day = at ? shortDate(at) : "";
  return `Back to version ${v}${day ? ` from ${day}` : ""}.`;
}

/** The Intro panel's line under a draft written with the rules, or held back. */
export function introPanelLine(input: { arm: "learned" | "holdback" | "none"; rules: number; scope: IntroScope }): string | null {
  const name = introChannelName(input.scope);
  if (input.arm === "learned" && input.rules > 0) return `Follows ${input.rules} ${input.rules === 1 ? "thing" : "things"} Vizzy learned from how your team changed ${name} intros.`;
  if (input.arm === "holdback") return "Written without what Vizzy learned, as about 1 intro in 20 is, so YouGrow can check that learning helps.";
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Jan", in UTC. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
