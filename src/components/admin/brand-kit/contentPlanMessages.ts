import { errorText } from "@/components/admin/connect/api";
import type { ViewPillar } from "@/lib/contentStrategy/adminApi";
import type { EntryNow } from "@/lib/contentStrategy/entryActions";
import type { PassedOverReason } from "@/lib/types/autopilot";

/**
 * What the Content plan section says (Brand › Brand map › Strategy). Client safe. The help page
 * quotes some of these word for word (src/components/help/pages/brand-map.tsx, #content-plan).
 */

export const PLAN_ERRORS: Record<string, string> = {
  content_strategy_disabled: "The content plan isn't switched on in this environment.",
  plan_changed: "The plan was changed elsewhere since you opened it. It now shows what was saved: check it, then try again.",
  plan_unreadable: "The plan can't be read, so nothing can be changed. Start over to make a new one.",
  no_plan: "There's no plan yet. Press Make the plan first.",
  no_draft: "There's nothing new to approve. Make the plan again, or change it first.",
  no_brand_map: "Save the brand map first: the plan is made from its questions.",
  nothing_to_plan: "Add questions to the brand map first: the plan merges them into articles.",
  plan_too_large: "The plan is too large to save. Remove questions you don't need from the brand map, then make it again.",
  plan_full: "The plan holds 400 slots already. Join two slots first.",
  slot_single: "That slot has one question, so there's nothing to split.",
  slot_full: "One slot holds 8 questions at most. Split one out first.",
  no_slot: "That slot isn't in the plan any more.",
  no_pillar: "That pillar isn't in the plan any more.",
  no_pick: "That pick isn't on the roadmap any more.",
  unknown_week: "That week isn't in the plan.",
  rate_limited: "That's a lot of plans at once. Try again in a few minutes.",
};

/** A readable message for an error from the Content plan's APIs. */
export function planErrorText(data: unknown): string {
  const code = (data as { error?: string } | null)?.error;
  return (code && PLAN_ERRORS[code]) || errorText(data);
}

export const MADE_NOTE = "Your content plan is ready. Check the pillars and the next weeks, then press Approve plan.";
export const PLAN_APPROVED_NOTE = "Approved. Next up now takes 3 of every 4 picks from this plan.";
export const PLAN_APPROVED_QUIET_NOTE = "Approved. This is the plan your team works from now.";
export const NOT_ARTICLES_LABEL = "Not articles (done by hand for now)";

/** After Make the plan: what it couldn't do, said plainly. */
export function madeNote(notes: { lookupsAsked?: number; byMeaning?: boolean; leftOut?: number } | undefined): string {
  const parts = [MADE_NOTE];
  if (notes && notes.byMeaning === false) parts.push("Questions were merged by their words only this time, as matching by meaning wasn't available.");
  if (notes?.lookupsAsked) parts.push(`Google was asked about ${notes.lookupsAsked} ${notes.lookupsAsked === 1 ? "question" : "questions"}: making the plan again later uses what comes back.`);
  if (notes?.leftOut) parts.push(`${notes.leftOut} smaller ${notes.leftOut === 1 ? "slot was" : "slots were"} left out past the limit of 400.`);
  return parts.join(" ");
}

/** A pillar's hub, said the way Vizzy says it: your page, a live article, or the slot to write first. */
export function hubLine(p: Pick<ViewPillar, "hub">): string {
  if (!p.hub) return "hub: none yet";
  if (p.hub.kind === "home") return "hub: your page";
  return p.hub.live ? `hub: ${p.hub.title}` : `hub to write first: ${p.hub.title}`;
}

// ---- From plan to article (CONTENT_PLAN_ACTIONS_ENABLED) ------------------------------------------

/** The window event the plan sends once approved, so Next up chooses again from it. */
export const PLAN_APPROVED_EVENT = "yougrow:content-plan-approved";
/** The window event that opens a Brand map tab from outside the tabs (Next up's See the plan). */
export const SHOW_TAB_EVENT = "yougrow:brand-map-tab";
/** The window event Next up sends when its picks change (chosen, skipped or acted on), so the plan reads itself again. */
export const NEXT_UP_CHANGED_EVENT = "yougrow:next-up-changed";
/** The window event the plan sends when an entry is combined from it, so Next up reads its picks again. */
export const PLAN_ENTRY_CHANGED_EVENT = "yougrow:content-plan-entry-changed";

/** A plan read in the background replaces the one shown only when it is no older: a save may have landed first. */
export function newerPlan<T extends { rev: number }>(shown: T | null, read: T): T {
  return !shown || read.rev >= shown.rev ? read : shown;
}

export const PLAN_APPROVED_CHOOSING_NOTE = "Approved. Next up is choosing this week's picks from it now.";
export const GO_TO_NEXT_UP = "Go to Next up";
export const PLAN_TAB_LABEL = "Content plan";
export const PLAN_TAB_POINTER = "Your content plan has its own tab now.";
export const OPEN_PLAN_TAB = "Open Content plan";
export const THIS_WEEK = "This week";
export const NEXT_UP_FROM_PLAN = "3 of every 4 picks come from your content plan.";
export const SEE_THE_PLAN = "See the plan";
export const IN_NEXT_UP = "In Next up";

/** Why Next up passed over an entry on its way to the ones it took (it takes the plan in order). */
export const PASSED_OVER: Record<PassedOverReason, string> = {
  being_written: "Not in Next up: an article being written already covers this.",
  answered_live: "Not in Next up: a live article already answers this.",
  one_combine: "Not in Next up: Next up takes one combine at a time.",
  refresh_share: "Not in Next up: Next up already has its refresh.",
  recent_article: "Not in Next up: an article started in the last 30 days covers one of its questions.",
};
export const NO_PROGRAMME_SAID = "To write it, first make a programme for your articles.";
export const OPEN_CONTENT = "Open Content";
export const WRITE_IT = "Write it";
export const START_REFRESH = "Start refresh";
export const LOOK_AT_CHANGES = "Look at changes";
export const OPEN_ON_SITE = "Open on your site";

/** Where a coming entry stands, as the plan says it. */
export const ENTRY_STATUS: Record<EntryNow["status"], string> = {
  to_write: "To write",
  writing: "Writing",
  live: "Live",
  due_refresh: "Due a refresh",
  refresh_running: "Refresh running",
  refresh_ready: "Refresh ready",
  combine: "Two live articles",
  combined: "Combined",
  skipped: "Skipped for now",
  gone: "No longer on your map",
};

/** How each status is marked beside its words: still to do, under way, done, or out of the plan for now. */
export type StatusTone = "todo" | "doing" | "done" | "out";
export const STATUS_TONE: Record<EntryNow["status"], StatusTone> = {
  to_write: "todo",
  due_refresh: "todo",
  combine: "todo",
  writing: "doing",
  refresh_running: "doing",
  refresh_ready: "doing",
  live: "done",
  combined: "done",
  skipped: "out",
  gone: "out",
};

/** The line at the top of each Next up pick. */
export const PICK_KIND_SAID = {
  write: "Write a new article",
  close: "Close to a live article",
  refresh: "Refresh a live article",
  combine: "Combine two live articles",
} as const;

/** Combine, step by step: the same in the plan and on Next up. */
export const COMBINE_WORDS = {
  open: "Combine",
  keep: "Keep which one?",
  fold: "Fold the other in:",
  redirect: "On your site, take the other down and redirect its address to the one you keep.",
  done: "Done, they're combined",
  cancel: "Cancel",
} as const;
export const openKept = (title: string) => `Open \u201c${title}\u201d`;
export const readOther = (title: string) => `Read \u201c${title}\u201d`;

/** Why Start refresh or Done didn't go through. */
export const ACT_FAILED: Record<string, string> = {
  not_included: "Refresh reviews aren't included in this brand's plan.",
  monthly_limit: "This brand has used its refresh reviews for this month.",
  autopilot_running: "The autopilot is working on this article. Try again once it's done.",
  article_gone: "That article isn't in YouGrow any more.",
  not_written_here: "That article wasn't written in YouGrow: open it on your site.",
  refresh_unavailable: "Refresh reviews aren't switched on in this environment.",
  rate_limited: "That's a lot at once. Try again in a minute.",
};
export const ACT_DIDNT_START = "That didn't start. Try again in a moment.";
export const actFailedText = (data: unknown) => {
  const code = (data as { error?: string } | null)?.error;
  return (code && ACT_FAILED[code]) || ACT_DIDNT_START;
};
