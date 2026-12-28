import { RAISE_KIT_HREF } from "@/lib/raise/docs/paths";
import { BRAND_KIT_VOICE_ROUTE } from "@/lib/content/brandKit";
import { ANGLE_SCOPES, ARTICLE_SCOPES, INTRO_SCOPES, LOOP_RULES, WHATS_NEW_PULL_SCOPES, WHATS_NEW_SCOPES, WORK_DECISION_SCOPES, WORK_SCOPES, type LoopKind } from "../registry";

/**
 * The edit loops (Work task 55): each place where a person changes what YouGrow drafted before
 * using it, and YouGrow learns how this team changes drafts there. Some read choices instead (Work
 * task 54, `choice`): what YouGrow offered beside what the person took. These are the facts about
 * each loop that screens and cards need: its name, the kind that writes the drafts, its scopes and
 * its limits. Pure and client safe; the server side of each loop (its reads and its cleaning) is in
 * ./registry.ts.
 */

/** An edit loop's name: its version rows' `loop`, and its pause key on the brand's pointers. */
export type EditLoopKey = "intro" | "article" | "whats_new" | "whats_new_pulls" | "angle" | "work" | "work_decisions";

export interface EditLoopLimits {
  /** At most this many learnings a version holds, and a prompt gets. */
  items: number;
  /** Each learning fits in this many characters. */
  chars: number;
  /** The learnings that reach a prompt fit in this many tokens. */
  tokens: number;
}

/**
 * What screens say of a loop that reads choices (Work task 54), where the words for a draft a person
 * changed don't fit. A loop with these reads choices: its pairs are what was offered and what was
 * chosen, and it learns with the choices prompt (`loops.choice_learnings`).
 */
export interface ChoiceWords {
  /** Which ones teach it, after their name: "What's new drafts whose ticks you changed". */
  which: string;
  /** What starts it again once its choices taught nothing: "your team changes the ticks on another What's new draft". */
  again: string;
  /** What YouGrow does here, for Go back: "picking pull requests". */
  making: string;
  /** What the check counts, plural: "drafts", "angles" or "decisions". */
  of: string;
  /** What the team did to one it didn't take as offered: "changed the ticks on". */
  did: string;
  /** And does: "changes the ticks on". */
  does: string;
}

export interface EditLoopFacts {
  loop: EditLoopKey;
  /** The kind whose drafts it learns from: the line that learns in these scopes. Two loops may share one, each with scopes of its own. */
  kind: LoopKind;
  scopes: readonly string[];
  limits: EditLoopLimits;
  /** Where its learnings are shown, for a Go back card's link. */
  href: string;
  /** A scope's name on screens. */
  scopeName(scope: string): string;
  /** What a scope's drafts are called on screens, with the scope's name ("LinkedIn intros"). */
  label(scope: string): string;
  /** What the drafts are called on screens, plural ("intros"). */
  drafts: string;
  /** And one of them ("intro"). */
  draft: string;
  /** What a draft nobody used is, for the guard's words: "unsent" for an intro, "unapproved" for an article or a What's new draft, "unused" for an angle, "unanswered" for Vizzy's Work drafts. */
  unused: string;
  /** Set on a loop that reads what a person chose, not how they changed words (Work task 54). */
  choice?: ChoiceWords;
}

export const INTRO_FACTS: EditLoopFacts = {
  loop: "intro",
  kind: "raise_intro",
  scopes: INTRO_SCOPES,
  limits: { items: LOOP_RULES.ruleItems, chars: LOOP_RULES.ruleChars, tokens: LOOP_RULES.ruleTokens },
  href: `${RAISE_KIT_HREF}#learned-intros`,
  scopeName: (scope) => (scope === "intro.email" ? "Email" : "LinkedIn"),
  label: (scope) => `${scope === "intro.email" ? "Email" : "LinkedIn"} intros`,
  drafts: "intros",
  draft: "intro",
  unused: "unsent",
};

/** Articles (Work task 55): the blog articles YouGrow drafted that the team changed before approving them. */
export const ARTICLE_FACTS: EditLoopFacts = {
  loop: "article",
  kind: "blog_write",
  scopes: ARTICLE_SCOPES,
  limits: { items: LOOP_RULES.ruleItems, chars: LOOP_RULES.ruleChars, tokens: LOOP_RULES.ruleTokens },
  href: `${BRAND_KIT_VOICE_ROUTE}#learned-articles`,
  scopeName: () => "Articles",
  label: () => "Articles",
  drafts: "articles",
  draft: "article",
  unused: "unapproved",
};

/**
 * What's new (Work task 55): the lines of the What's new drafts YouGrow wrote that the team changed
 * before approving them, across the brand's products. Its learnings show on each product's
 * Settings, under What's new; a Go back card links to the products, as the brand may have several.
 */
export const WHATS_NEW_FACTS: EditLoopFacts = {
  loop: "whats_new",
  kind: "whats_new",
  scopes: WHATS_NEW_SCOPES,
  limits: { items: LOOP_RULES.ruleItems, chars: LOOP_RULES.ruleChars, tokens: LOOP_RULES.ruleTokens },
  href: "/admin/products",
  scopeName: () => "Lines",
  label: () => "What's new lines",
  drafts: "What's new drafts",
  draft: "What's new draft",
  unused: "unapproved",
};

/**
 * What's new ticks (Work task 54): the pull requests YouGrow would have written about in an approved
 * draft beside the ones the team ticked in or out, across the brand's products. Its learnings show
 * on each product's Settings, under What's new, beside the ones for its lines.
 */
export const WHATS_NEW_PICKS_FACTS: EditLoopFacts = {
  loop: "whats_new_pulls",
  kind: "whats_new_pulls",
  scopes: WHATS_NEW_PULL_SCOPES,
  limits: { items: LOOP_RULES.ruleItems, chars: LOOP_RULES.ruleChars, tokens: LOOP_RULES.ruleTokens },
  href: "/admin/products",
  scopeName: () => "Pull requests",
  label: () => "What's new ticks",
  drafts: "What's new drafts",
  draft: "What's new draft",
  unused: "unapproved",
  choice: {
    which: "whose ticks you changed",
    again: "your team changes the ticks on another What's new draft",
    making: "picking pull requests",
    of: "drafts",
    did: "changed the ticks on",
    does: "changes the ticks on",
  },
};

/**
 * Article angles (Work task 54): the angles Suggest an angle offered for a workflow in Create, the
 * ones the team turned down with Suggest another and the one it used. A pair is one workflow; the
 * check counts angles, and one turned down is a no. Its learnings show beside the ones for articles.
 */
export const ANGLE_FACTS: EditLoopFacts = {
  loop: "angle",
  kind: "content_angle",
  scopes: ANGLE_SCOPES,
  limits: { items: LOOP_RULES.ruleItems, chars: LOOP_RULES.ruleChars, tokens: LOOP_RULES.ruleTokens },
  href: `${BRAND_KIT_VOICE_ROUTE}#learned-angles`,
  scopeName: () => "Angles",
  label: () => "Angles",
  drafts: "workflows",
  draft: "workflow",
  unused: "unused",
  choice: {
    which: "whose angle you turned down or changed",
    again: "your team turns down or changes another angle",
    making: "suggesting angles",
    of: "angles",
    did: "turned down or changed",
    does: "turns down or changes",
  },
};

/**
 * Vizzy's Work drafts (Work task 55): the tasks Vizzy suggested that the team changed before adding
 * them, and the Log notes it drafted that they changed before saving them, each scope on its own.
 * Only Vizzy's: a coding agent's suggestions never teach it. Its learnings show on Work.
 */
export const WORK_FACTS: EditLoopFacts = {
  loop: "work",
  kind: "vizzy_chat",
  scopes: WORK_SCOPES,
  limits: { items: LOOP_RULES.ruleItems, chars: LOOP_RULES.ruleChars, tokens: LOOP_RULES.ruleTokens },
  href: "/admin/work#learned-work",
  scopeName: (scope) => (scope === "work_log" ? "Log notes" : "Tasks"),
  label: (scope) => (scope === "work_log" ? "Log notes" : "Task suggestions"),
  drafts: "Work suggestions and notes",
  draft: "Work suggestion or note",
  unused: "unanswered",
};

/**
 * Decisions Vizzy drafts for Work (Work task 54): the ones where the team overruled Vizzy's pick, a
 * loop of its own beside the one for words, so it is turned on, paused and worded apart. Only
 * Vizzy's: a coding agent's pick never teaches it. Its learnings show on Work, under the ones for
 * tasks and notes.
 */
export const WORK_DECISION_FACTS: EditLoopFacts = {
  loop: "work_decisions",
  kind: "vizzy_chat",
  scopes: WORK_DECISION_SCOPES,
  limits: { items: LOOP_RULES.ruleItems, chars: LOOP_RULES.ruleChars, tokens: LOOP_RULES.ruleTokens },
  href: "/admin/work#learned-decisions",
  scopeName: () => "Decisions",
  label: () => "Decisions",
  drafts: "decisions",
  draft: "decision",
  unused: "unanswered",
  choice: {
    which: "where you overruled Vizzy",
    again: "your team overrules Vizzy on another decision",
    making: "drafting decisions",
    of: "decisions",
    did: "overruled Vizzy on",
    does: "overrules Vizzy on",
  },
};

/** Every edit loop, in the order screens list them. */
export const EDIT_LOOP_FACTS: readonly EditLoopFacts[] = [INTRO_FACTS, ARTICLE_FACTS, WHATS_NEW_FACTS, WHATS_NEW_PICKS_FACTS, ANGLE_FACTS, WORK_FACTS, WORK_DECISION_FACTS];

/** The edit loop a scope belongs to, or null. */
export function editFactsOfScope(scope: unknown): EditLoopFacts | null {
  if (typeof scope !== "string") return null;
  return EDIT_LOOP_FACTS.find((l) => l.scopes.includes(scope)) ?? null;
}

/** Every scope the edit loops learn in from a kind's drafts, whichever loop it is; none for a kind no edit loop learns from. */
export function editScopesOfKind(kind: string): string[] {
  return EDIT_LOOP_FACTS.filter((l) => l.kind === kind).flatMap((l) => [...l.scopes]);
}

/** Whether a scope is an edit loop's. */
export const isEditScope = (scope: unknown): scope is string => editFactsOfScope(scope) !== null;
