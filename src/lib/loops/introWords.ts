import type { LookRead } from "@/lib/types/loopDay";
import { editFactsOfScope, INTRO_FACTS, type ChoiceWords } from "./editLoops/facts";
import { backToLine, checkWordsOf, makingOf, pendingLine, ruleHelpLine, RULES_REFUSED, rulesShapeMessage, shortDate, versionLine, type EditCardWords } from "./editLoops/words";
import { introChannelName } from "./introRules";
import type { IntroScope } from "./registry";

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
export const INTRO_RULES_REFUSED = RULES_REFUSED;
export const INTRO_RULES_SHAPE = rulesShapeMessage(INTRO_FACTS.limits);
/** Save from a card page opened before rules only (21 Dec), which still sends examples. */
export const INTRO_PAGE_OLD = "This page is out of date: copy your rules, reload the page, then save them again.";
export const INTRO_RULE_HELP = ruleHelpLine(INTRO_FACTS.limits);

/** A channel with nothing learned yet: how many changed intros it has, and the floor it needs (LOOP_RULES.editsFloor). */
export function introPendingLine(have: number, floor: { pairs: number; days: number }, due = false): string {
  return pendingLine(INTRO_FACTS, have, floor, due);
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
  return versionLine(INTRO_FACTS, input);
}

/** The check, in a line: what the read says, with its counts, what a draft nobody used is called, and a choice loop's own words. */
export function introCheckLine(read: LookRead | null, unused = INTRO_FACTS.unused, choice?: ChoiceWords): string | null {
  if (!read?.check) return null;
  const { before, after } = read.check;
  const { of, did, does } = checkWordsOf(choice);
  const counts = `${did} ${after.hits} of ${after.n} ${of} with it, ${before.hits} of ${before.n} before it`;
  if (read.call === "too_few") return `Check: ${counts}. Too few to tell yet.`;
  if (read.call === "better") return `Check: ${counts}. Your team ${does} fewer ${of} since.`;
  if (read.call === "same") return `Check: ${counts}. No clear change yet.`;
  return read.decidedBy === "guard" ? `Check: more ${of} go ${unused} since it began.` : `Check: ${counts}. Your team ${does} more ${of} since.`;
}

/** The Go back card's title in Review, for a scope of any edit loop. */
export function introGoBackTitle(scope: string, from: number, read: Pick<LookRead, "decidedBy">): string {
  const facts = editFactsOfScope(scope);
  const name = facts?.label(scope) ?? scope;
  const { of, does } = checkWordsOf(facts?.choice);
  return read.decidedBy === "guard" ? `${name}: more ${of} go ${facts?.unused ?? INTRO_FACTS.unused} since version ${from}` : `${name}: your team ${does} more ${of} since version ${from}`;
}

/** The Go back card's detail: the counts behind it and the question, with what the loop's drafts are called and a choice loop's own words. */
export function introGoBackDetail(read: LookRead, from: number, to: number, drafts = "intros", unused = INTRO_FACTS.unused, choice?: ChoiceWords): string {
  const side = read.decidedBy === "guard" ? read.guard : read.check;
  const { of, did } = checkWordsOf(choice);
  const verb = read.decidedBy === "guard" ? `Left ${unused}` : `${did.charAt(0).toUpperCase()}${did.slice(1)}`;
  const counts = side ? `${verb} ${side.after.hits} of ${side.after.n} ${of} with version ${from}, against ${side.before.hits} of ${side.before.n} before it.` : "";
  const ask = to > 0 ? `Go back to version ${to}?` : `Go back to ${makingOf({ drafts, choice })} without learned rules?`;
  return [counts, ask].filter(Boolean).join(" ");
}

/** Forget's confirm. */
export function introForgetAsk(scope: IntroScope): string {
  return `Forget what Vizzy learned for ${introChannelName(scope)} intros? It stops using these rules, and never learns from the intros that taught them again.`;
}

/** Go back's done line: the version that came back, or none. */
export function introBackToLine(v: number, at: string | null | undefined): string {
  return backToLine(INTRO_FACTS, v, at);
}

/** The Intro panel's line under a draft written with the rules, or held back. */
export function introPanelLine(input: { arm: "learned" | "holdback" | "none"; rules: number; scope: IntroScope }): string | null {
  const name = introChannelName(input.scope);
  if (input.arm === "learned" && input.rules > 0) return `Follows ${input.rules} ${input.rules === 1 ? "thing" : "things"} Vizzy learned from how your team changed ${name} intros.`;
  if (input.arm === "holdback") return "Written without what Vizzy learned, as about 1 intro in 20 is, so YouGrow can check that learning helps.";
  return null;
}

export { shortDate };

/** The intro card's own words, for the card every edit loop shares. */
export const INTRO_CARD_WORDS: EditCardWords = {
  title: INTRO_CARD_TITLE,
  lead: INTRO_CARD_LEAD,
  foot: INTRO_CARD_FOOT,
  memberLine: INTRO_MEMBER_LINE,
  paused: INTRO_PAUSED,
  forgotten: INTRO_FORGOTTEN,
  saved: INTRO_SAVED,
  keep: INTRO_KEEP,
  ruleHelp: INTRO_RULE_HELP,
  menu: "What Vizzy learned from your intros",
  pause: "Pause intro learning",
  resume: "Resume intro learning",
  forgetAsk: (scope) => introForgetAsk(scope as IntroScope),
};
