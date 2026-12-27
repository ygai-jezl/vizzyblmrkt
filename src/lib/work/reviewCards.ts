import type { ChatChoice } from "./draft";
import type { AgentActionId } from "@/lib/types/agentAction";
import type { RetroIntent } from "@/lib/loops/retro/types";
import { PLAN_APPROVAL_OPTIONS, PLAN_STEP_LABEL, type DecisionOptionId, type PlanStep, type WorkRead } from "./types";

/**
 * Work's three Review sections (ADR-0020, plan group 4), as the cards draw them:
 * - Checks due today (work_check): a measure's check asks did it work, with what Work counted and
 *   Better, Same, Worse and Too soon to tell; a date or task check has Done and Tomorrow. Both
 *   have Open.
 * - Ready to start (work_ready): Start moves the task to In progress, written as a change row
 *   with the tool review_ready, so the picks are kept for a later learner.
 * - Tasks Vizzy suggests (work_suggestion): Add to Work, Edit then add and Dismiss with a one tap
 *   reason.
 * - From your coding agents (work_agent, WORK_KEYS_ENABLED, K's Work slice): a plan a coding agent
 *   asked a person to approve, with Approve, Change it and Not now (a long one opens its page
 *   first, with Read the plan), a decision it drafted with its pick, a task it suggested with the
 *   same buttons as Vizzy's, and the person's own Work keys about to expire.
 * - From the weekly retro (work_retro, LOOPS_RETRO_ENABLED, learning loops step 6): up to 3 tasks a
 *   week for the people who run the copy, with the same buttons as Vizzy's and the retro's evidence.
 *
 * Pure: the payloads Review's items carry, the words on the cards and the lines after a tap.
 * Titles and Vizzy's words are shown as written, never as instructions.
 */

export type WorkReviewPayload =
  | {
      kind: "check";
      ref: number;
      /** A measure's check: it takes a read. */
      measure: boolean;
      /** When the check was set: a tap on it once it moved since (answered elsewhere, moved) is refused. */
      setAt: string;
    }
  | {
      kind: "ready";
      ref: number;
      title: string;
      /** The numbers of the tasks listed with it, itself included, sent back with Start (PICKS_KEPT_ENABLED). Missing while the switch is off. */
      shown?: number[];
    }
  | {
      kind: "suggestion";
      actionId: AgentActionId;
      rev: number;
      title: string;
      stage: { n: number; label: string } | null;
      /** The brand it is for, shown only in a multi brand organisation. */
      brand: string | null;
      /** The ideas it names. */
      ideas: string[];
      /** "From today's log: Pricing research". */
      from: string;
      why: string;
      /**
       * How we'll know it worked as Vizzy would set it, and Vizzy's reason for the kind. `kindOnly`
       * when Vizzy names only a kind the person sets up on the task: the card says Vizzy suggests it.
       */
      measure: { text: string; why: string | null; kindOnly?: boolean } | null;
      editHref: string;
      /**
       * A coding agent's suggestion (From your coding agents): who sent it ("Claude Code, with your
       * key") and its app's name, for "Claude Code suggests:". Left out for Vizzy's.
       */
      agent?: { words: string; app: string };
    }
  | {
      /** A plan a coding agent asked a person to approve. */
      kind: "plan_ask";
      ref: number;
      step: PlanStep;
      /** "v1", or an outside page's own version. */
      version: string;
      /** What the decisions route approves: a kept version by its id, an outside page by its url. */
      approves: { planId: string; version: string } | { url: string; version?: string; step?: PlanStep };
      /** The whole plan's Markdown when it fits on the card; null sends the person to its page first. */
      text: string | null;
      /** The plan page, at this version. */
      readHref: string;
      /** Approve asks why, optionally (WORK_SIGNALS_ENABLED). Missing while the switch is off. */
      askWhy?: true;
    }
  | {
      /** A decision a coding agent drafted: its question, options and pick come from the stored draft. */
      kind: "agent_draft";
      actionId: AgentActionId;
      rev: number;
      ref: number;
      question: string;
      options: Array<{ id: DecisionOptionId; label: string }>;
      /** "Claude Code's pick: GitHub tables. They open in most editors.", or null when it picked none. */
      pick: { option: DecisionOptionId; line: string } | null;
      /** The choice its person made in chat (WORK_SIGNALS_ENABLED): the card leads with Record it for that person. */
      chat?: ChatChoice;
      /** The task, with the draft above its decisions. */
      openHref: string;
    }
  | {
      /**
       * A card from the weekly retro (From the weekly retro, LOOPS_RETRO_ENABLED, learning loops
       * step 6), for the people who run the copy only: Add to Work, Edit then add and Dismiss, as a
       * Vizzy suggestion has. Its words come from the stored card, never from a request.
       */
      kind: "retro";
      actionId: AgentActionId;
      rev: number;
      title: string;
      /** The task's description as the card would add it, ending "To read the check:" and what to read. */
      description: string;
      intent: RetroIntent;
      /** "Whole business", or the original's brand for a follow up of a Worse read. */
      brand: string;
      /** The ISO week of the retro that suggested it, which the card says as "From the weekly retro of 3 May". */
      week: string;
      /** How we'll know it worked, in Work's words for the measure it proposes. */
      measureWords: string;
      /**
       * Why the retro suggests it, floored as the entry is, with people named when read; and the
       * Loops section's link when the evidence is counts across brands. Only for an operator.
       */
      evidence?: { lines: string[]; loopsHref: string | null };
      /** "Once added, everyone who sees Acme's whole Work sees the title and description. The evidence from counts across brands stays with you." */
      notice: string;
      editHref: string;
    }
  | {
      /** One of the person's own Work keys with 7 days or fewer left. */
      kind: "key_expiring";
      keyId: string;
      href: string;
    }
  | {
      /** The hook on the computer of one of the person's own keys needs updating (decision S18). */
      kind: "hook_old";
      keyId: string;
      /** The line that updates it, run in the person's own terminal. */
      line: string;
      href: string;
    };

export const WORK_REVIEW_COPY = {
  yourRead: "Your read:",
  didItWork: "Did it work?",
  done: "Done",
  tomorrow: "Tomorrow",
  open: "Open",
  start: "Start",
  addToWork: "Add to Work",
  editThenAdd: "Edit then add",
  dismiss: "Dismiss",
  whyDismiss: "Why dismiss it?",
  noReason: "No reason",
  cancel: "Cancel",
  openIt: "Open it",
  howWellKnow: "How we'll know:",
  vizzySuggestsKind: "Vizzy suggests:",
  kindOnlyHint: "Add it, then set how you'll know on the task.",
  saving: "Saving…",
  adding: "Adding…",
  dismissing: "Dismissing…",
  starting: "Starting…",
  nothingElse: "Nothing else is due on it.",
  offReview: "It's off Review until then.",
  wholeBusiness: "Whole business",
  fromYourAgents: "From your coding agents",
  /** Review's section for the weekly retro's cards (LOOPS_RETRO_ENABLED); the help pages read it here, as a client import can't reach Review's server code. */
  fromTheWeeklyRetro: "From the weekly retro",
  approve: "Approve",
  changeIt: "Change it",
  notNow: "Not now",
  readThePlan: "Read the plan",
  whatChange: "What should change?",
  sendChange: "Send Change it",
  openWorkKeys: "Open Work keys",
  yourPick: "Choose:",
  choosing: "Choosing…",
} as const;

/** The most a plan may be to show whole on its card: 12 lines and 1,200 characters. Longer, the card says Read the plan. */
export const PLAN_CARD_MAX = { lines: 12, chars: 1200 } as const;

/** Whether a plan's whole text fits on its Review card. */
export function planFitsCard(plan: { text: string; lines: number }): boolean {
  return plan.text.length > 0 && plan.lines <= PLAN_CARD_MAX.lines && plan.text.length <= PLAN_CARD_MAX.chars;
}

/** A plan ask's title: "Approve the plan: #81 Rename the Sync button", "Approve the build plan: #76 Export notes as Markdown". */
export function planAskTitle(step: PlanStep, ref: number, title: string): string {
  return `Approve the ${PLAN_STEP_LABEL[step].toLowerCase()}: #${ref} ${title}`;
}

/**
 * A plan ask's line: "Plan v1, 6 lines, from Claude Code, with Leo's key"; an outside page's says
 * so: "Build plan v2, outside Work, from Claude Code, with your key".
 */
export function planAskDetail(o: { step: PlanStep; version: string; lines: number | null; who: string }): string {
  const length = o.lines === null ? "outside Work" : `${o.lines.toLocaleString("en-GB")} ${o.lines === 1 ? "line" : "lines"}`;
  return `${PLAN_STEP_LABEL[o.step]}${o.version ? ` ${o.version}` : ""}, ${length}, from ${o.who}`;
}

/** The line after a choice on a plan ask: "#81: you chose Approve on plan v1." */
export function planChosenLine(ref: number, step: PlanStep, version: string, option: "a" | "b" | "c"): string {
  const label = PLAN_APPROVAL_OPTIONS.find((o) => o.id === option)!.label;
  return `#${ref}: you chose ${label} on ${PLAN_STEP_LABEL[step].toLowerCase()}${version ? ` ${version}` : ""}.`;
}

/** A drafted decision's line: "#76 Export notes as Markdown · from Claude Code, with your key". */
/** A drafted decision's task when it isn't open any more and can't be read: "#12 a task that isn't open any more · from Claude Code". */
export const DRAFT_TASK_NOT_OPEN = "a task that isn't open any more";

export function agentDraftDetail(o: { ref: number; title: string; who: string }): string {
  return `#${o.ref} ${o.title} · from ${o.who}`;
}

/** A coding agent's pick on a drafted decision: "Claude Code's pick: GitHub tables. They open in most editors." */
export function agentPickLine(app: string, label: string, reason: string): string {
  return `${app}'s pick: ${label}. ${reason}`;
}

/** The line after a choice on a drafted decision: "#76: you chose GitHub tables. It's in the task's decisions." */
export function draftChosenLine(ref: number, label: string): string {
  return `#${ref}: you chose ${label}. It's in the task's decisions.`;
}

/** The line after Dismiss on a drafted decision: "Dismissed the drafted decision on #76. Nothing was recorded." */
export function draftDismissedLine(ref: number): string {
  return `Dismissed the drafted decision on #${ref}. Nothing was recorded.`;
}

/** A key about to expire, as its person's Review says it: "Your key Weekly report stops on 2 Dec. Make a new one." */
export function keyExpiringTitle(name: string, day: string): string {
  return `Your key ${name} stops on ${day}. Make a new one.`;
}

/** What a coding agent's suggestion says it is from, on its card's meta line: "From Claude Code, with your key". */
export function agentFromWords(words: string): string {
  return `From ${words}`;
}

/** The kind a coding agent suggests, when it names only a kind: "Claude Code suggests:". */
export function agentSuggestsKind(app: string): string {
  return `${app} suggests:`;
}

/** The one tap read's labels, in the order drawn. */
export const READ_LABEL: Record<WorkRead, string> = {
  better: "Better",
  same: "Same",
  worse: "Worse",
  too_soon: "Too soon to tell",
};
export const READ_ORDER: readonly WorkRead[] = ["better", "same", "worse", "too_soon"];

/** What a tap on a check card did, for its done line. */
export type CheckTap = { action: "checked" } | { action: "look_again" } | { action: "read"; read: WorkRead };

/**
 * The line after a tap on a check card:
 * - Done: "#69 checked. It's off Review, and its history says you checked it today."
 * - Tomorrow: "#69: next check tomorrow at 08:00. It's off Review until then."
 * - Too soon to tell: "#57 checked: Too soon to tell. It asks again on 2 Dec at 08:00. It's off Review until then."
 * - Better, Same or Worse: "#57 checked: Same." and when the then's check is set, when it is;
 *   otherwise "Nothing else is due on it."
 * `notice` is the server's line about the check it set next, if any.
 */
export function checkDoneLine(ref: number, tap: CheckTap, notice: string | null): string {
  if (tap.action === "checked") return `#${ref} checked. It's off Review, and its history says you checked it today.`;
  if (tap.action === "look_again") return `#${ref}: next check tomorrow at 08:00. ${WORK_REVIEW_COPY.offReview}`;
  const label = READ_LABEL[tap.read];
  if (tap.read === "too_soon") return `#${ref} checked: ${label}.${notice ? ` ${notice}` : ""} ${WORK_REVIEW_COPY.offReview}`;
  return `#${ref} checked: ${label}. ${notice ?? WORK_REVIEW_COPY.nothingElse}`;
}

/** The line after Start: "Started #80 Import from other note apps. It's In progress, and Work keeps that you picked it." */
export function startedLine(ref: number, title: string): string {
  return `Started #${ref} ${title}. It's In progress, and Work keeps that you picked it.`;
}

/** A ready task's detail: "4 Build · Lumen for Teams · To do since 21 Nov. Nothing blocks it." */
export function readyDetail(parts: { stage: string | null; brand: string | null; since: string }): string {
  return [parts.stage, parts.brand, `To do since ${parts.since}. Nothing blocks it.`].filter(Boolean).join(" · ");
}

/** A due measure's check, as its card says it: "Did it work? Used: ... Work counted ..." */
export function measureCheckDetail(line: string): string {
  return `${WORK_REVIEW_COPY.didItWork} ${line}`.trim();
}
