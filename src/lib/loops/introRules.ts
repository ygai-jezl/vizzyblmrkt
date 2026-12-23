import type { LearnedPatternVersion } from "@/lib/types/learnedPatternVersion";
import { INTRO_FACTS } from "./editLoops/facts";
import { rulesOf, rulesWithinBudget as withinBudget, teamStyleBlock, wordsRemoved, type EditItem, type EditRules } from "./editLoops/rules";
import { INTRO_SCOPES, type IntroScope } from "./registry";

/**
 * Intro learning's own words and shapes (Work task 32, piece 2): one scope per channel, and the
 * block the intro writer adds to its prompt. What a version holds, and how much of it reaches a
 * prompt, is every edit loop's (./editLoops/rules.ts), here with the intro loop's limits. Pure and
 * client safe.
 */

export type IntroChannel = "email" | "linkedin";

/** The kind that writes intros (src/lib/raise/said/intro.ts): the line that learns in these scopes. */
export const INTRO_KIND = "raise_intro";

/** The loop name intro versions carry (`loop` on their learned_pattern_versions rows). */
export const INTRO_LOOP = "intro";

/** The scope an intro on this channel learns in. */
export const introScopeOf = (channel: IntroChannel): IntroScope => `intro.${channel}`;

export const isIntroScope = (scope: unknown): scope is IntroScope => typeof scope === "string" && (INTRO_SCOPES as readonly string[]).includes(scope);

/** The channel an intro scope is for. */
export const introChannelOf = (scope: IntroScope): IntroChannel => (scope === "intro.email" ? "email" : "linkedin");

/** The channel's name on screens: Email or LinkedIn. */
export const introChannelName = (scope: IntroScope): string => INTRO_FACTS.scopeName(scope);

/** One rule a version holds, with its words. */
export type IntroItem = EditItem;

export type IntroRules = EditRules;

/** A version row's rules with words, in order, within the intro loop's item limit; never its examples. None for a Forget's row or an Undo of a first version. */
export function introRulesOf(row: Pick<LearnedPatternVersion, "items"> | null | undefined): IntroRules {
  return rulesOf(row, INTRO_FACTS.limits);
}

/** Whether a row once held words that a Forget took out. */
export const introWordsRemoved = (row: Pick<LearnedPatternVersion, "items"> | null | undefined): boolean => wordsRemoved(row, INTRO_FACTS.limits);

export { tokensOf } from "./editLoops/rules";

/** The intro rules that reach a prompt: in order, as many as fit the intro loop's token limit. */
export const rulesWithinBudget = (rules: readonly IntroItem[]): IntroItem[] => withinBudget(rules, INTRO_FACTS.limits);

/**
 * The block the intro writer puts after its facts (src/lib/raise/said/intro.ts): the team's rules
 * for this channel, learned from their own edits, fenced and below the prompt's own rules, which
 * still win (no figure that isn't in the facts, nothing about terms, no dashes or AI tells). Empty
 * when nothing reaches the prompt.
 */
export function introPromptBlock(r: IntroRules): string {
  return teamStyleBlock("How this team likes its intros written on this channel, learned from how they changed earlier drafts.", r, INTRO_FACTS.limits);
}
