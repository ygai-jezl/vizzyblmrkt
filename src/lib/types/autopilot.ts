import type { Made } from "./loopStamp";
import { z } from "zod";
import type { BasedOn } from "./contentPlan";
import type { PickSlot } from "./contentStrategy";

/**
 * Next article autopilot: the Learned list, Next up's picks, the brand's settings and the runs.
 * All of it is about the brand's own content and public search results: no end user's data.
 */

// ---- The Learned list (autopilot_learned) ---------------------------------------------------------

/**
 * skipped_pick: a person said Not now to a pick. moved: an item moved between trays. left_out: the
 * judge, or a person, left something out. added_to_article and wrote_anyway: what a person did with
 * a pick close to a live article. unlinked: a person said an article doesn't answer a question it
 * was matched to by meaning.
 */
export type LearnedKind = "skipped_pick" | "moved" | "left_out" | "added_back" | "added_to_article" | "wrote_anyway" | "unlinked";

export interface LearnedEntry {
  id: string;
  tenantId: string;
  kind: LearnedKind;
  /** What it was about: a question, or a thing Google showed. */
  text: string;
  /** Why, in a few words, when someone said. */
  reason: string;
  questionId: string | null;
  from: "person" | "autopilot";
  at: string;
  by: string | null;
  /** The text is a question a competitor's article answers: its numbers are theirs. Absent on entries kept before. */
  theirs?: true;
}

export const LEARNED_LIMITS = { TEXT: 300, REASON: 200, LIST: 200 } as const;

// ---- Settings (tenant.autopilot) -------------------------------------------------------------------

export const AUTOPILOT_CHANNELS = ["linkedin", "x", "instagram"] as const;
/** The most articles a week a brand can ask for. */
export const MAX_PER_WEEK = 10;

export const AutopilotSettingsSchema = z.object({
  /** off: nothing runs. suggest: picks and sorts, then waits for a person. draft: writes the full workflow, which waits in Review. */
  mode: z.enum(["off", "suggest", "draft"]).default("off"),
  /** 1 (Monday) to 7 (Sunday). */
  weekday: z.number().int().min(1).max(7).default(1),
  /** Articles a week: runs start on `weekday`, one at a time, and any that don't fit carry on through the week. */
  perWeek: z.number().int().min(1).max(MAX_PER_WEEK).default(1),
  /** What the brand wants more of right now, in its words. */
  focus: z.string().trim().max(200).default(""),
  /** The programme drafts go into. */
  workspaceId: z.string().trim().max(64).nullable().default(null),
  channels: z.array(z.enum(AUTOPILOT_CHANNELS)).max(3).default(["linkedin", "x"]),
});
export type AutopilotSettings = z.infer<typeof AutopilotSettingsSchema>;

// ---- Next up (next_up, one doc per brand) ----------------------------------------------------------

export interface NextUpChip {
  /** map: the brand map. you: the brand's own content. them: competitors. num: numbers (Google through DataForSEO, Search Console collected, AI answers). */
  kind: "map" | "you" | "them" | "num";
  label: string;
  text: string;
}

export interface NextUpPick {
  questionId: string;
  question: string;
  subjectId: string;
  subjectName: string;
  /** Why now, in a sentence or two, from that question's own facts only. */
  because: string;
  chips: NextUpChip[];
  /** gemini: chosen and explained by the model. code: filled in by code when the model gave too few. */
  from: "gemini" | "code";
  /** refresh (BLOG_FRESHNESS_ENABLED): improve a live article (`planId` in `workspaceId`) rather than write a
   *  new one; its questionId is "refresh:<planId>". combine (CONTENT_STRATEGY_NEXT_UP_ENABLED): two live
   *  articles answer one question, so a person keeps one and folds the other in; its questionId is
   *  "combine:<the slot's first question id>", and it is never drafted. Absent: write, as before. */
  kind?: "write" | "refresh" | "combine";
  planId?: string;
  workspaceId?: string;
  /** Stop repeats (NEXT_UP_REPEATS_ENABLED): a live article this question is close to in meaning. */
  closeTo?: CloseTo;
  /** The content plan's slot it fills (CONTENT_STRATEGY_NEXT_UP_ENABLED): absent for a free pick. */
  slot?: PickSlot;
  /** A combine pick: the live articles that answer the same question. */
  combine?: { pages: RepeatPair["pages"] };
  /** On a buying situation the brand focuses on (STRATEGY_RESULTS_ENABLED; absent while it is off). */
  focus?: boolean;
  /** The approved strategy and plan it came from (STRATEGY_RESULTS_ENABLED): absent while off or nothing is approved. */
  basedOn?: BasedOn;
  /** What made the pick (LOOPS_ENABLED, learning loops step 5): the `next_up` stamp, written only by pickNextUp, and taken off once a person uses the pick (usedPick), so it counts once. */
  made?: Made;
  /** The numbers its chips were made from (NEXT_UP_KEEP_UP_ENABLED), so they can be worked out again: absent while off. */
  numbers?: NextUpPickNumbers;
  /**
   * Watched competitors' articles that answer its own question, as of pick time, and the day the newest
   * counts on (COMPETITOR_COVERAGE_ENABLED): its Them chip. Never checked again, as it needs a meaning
   * search. Absent while off, for a refresh or combine pick, and when it couldn't be looked up.
   */
  theirOnQuestion?: { articles: number; newestAt: string | null };
}

/** A pick's numbers, as of `checkedAt` (or the pick, until it is checked). */
export interface NextUpPickNumbers {
  /** Its subject's questions answered, and all of them. */
  answered: number;
  total: number;
  /** When an article on its subject last went live; null for none. */
  lastArticleAt: string | null;
  /** Watched competitors' articles on its subject in the window; null when competitor articles weren't read for the pick. */
  theirArticles: number | null;
  /** The window's first day (YYYY-MM-DD): the 90 days before. */
  since: string | null;
}

/**
 * A pick whose question got an article (NEXT_UP_KEEP_UP_ENABLED): shown under Done lately, writing
 * and then live. Only an article that exists puts one here: its page row, or the question found
 * planned, drafted or answered on read (then `planId` is null, as the row isn't known).
 */
export interface NextUpDone {
  questionId: string;
  question: string;
  planId: string | null;
  workspaceId: string | null;
  state: "writing" | "live";
  url: string | null;
  /** When it went to Done lately. */
  at: string;
  /** When its article was written, when known (its page row first named the question); absent for one found answered on read. */
  writtenAt?: string;
  /** When its article was first seen live. */
  liveAt?: string | null;
}

/**
 * A pick a run took, or one added to a live article's refresh (NEXT_UP_KEEP_UP_ENABLED), before
 * any article answers it: never shown, never told to Vizzy. Its article's page row moves it to Done
 * lately; one never written just ages out.
 */
export interface NextUpTaken {
  questionId: string;
  question: string;
  /** When it left the list. */
  at: string;
}

/** Done lately keeps this many, newest first, and so does the list of taken picks. */
export const NEXT_UP_DONE_KEPT = 10;

/** A live article a question is close to in meaning: better added to it than written again. */
export interface CloseTo {
  /** The article's plan; null for a page of the brand's site that YouGrow didn't write. */
  planId: string | null;
  workspaceId: string | null;
  title: string;
  url: string | null;
  liveAt: string | null;
  /** How close in meaning, from 0 to 1 (cosine of the two embedded). */
  sim: number;
}

/** Two live articles that answer one question. */
export interface RepeatPair {
  question: string;
  pages: Array<{ title: string; url: string | null; planId: string | null; workspaceId: string | null }>;
  sim: number;
}

/**
 * Why Next up passed over an entry of the content plan: an article being written already covers
 * it, a live article answers it (both by the repeat check), it already took a combine, it already
 * took the brand's share of refreshes, or an article the autopilot started in the last 30 days
 * holds one of its questions.
 */
export const PASSED_OVER_REASONS = ["being_written", "answered_live", "one_combine", "refresh_share", "recent_article"] as const;
export type PassedOverReason = (typeof PASSED_OVER_REASONS)[number];
export interface PassedOver {
  slotId: string;
  reason: PassedOverReason;
}

/** The brand's one Next up doc (`next_up`). */
export const nextUpDocId = (tenantId: string) => `nu_${tenantId}`;

export interface NextUpDoc {
  id: string;
  tenantId: string;
  picks: NextUpPick[];
  /** Topics competitors write about that the brand map lacks. */
  notOnMap: Array<{ topic: string; count: number; competitors: string[] }>;
  /** What picking couldn't see (no brand search, no competitors, no Google lookups). */
  missing: string[];
  candidates: number;
  at: string;
  by: "person" | "schedule";
  /** Stop repeats: questions left out because an article being written already covers them. */
  leftOut?: number;
  /** Stop repeats: questions this pick linked as answered by a live article, by meaning. */
  linkedByMeaning?: number;
  /** Stop repeats: live articles that answer the same question. */
  repeatsLive?: RepeatPair[];
  /** Stop repeats: a close pick can start a refresh review now (the brand has reviews left). */
  reviewsOpen?: boolean;
  /**
   * From plan to article (CONTENT_PLAN_ACTIONS_ENABLED; absent while off): the content plan's
   * entries Next up passed over on its way to the ones it took, in plan order, and why.
   */
  passedOver?: PassedOver[];
  /**
   * Next up keeps up (NEXT_UP_KEEP_UP_ENABLED; absent while off): picks whose question got an
   * article, newest first; picks taken with no article yet; when the picks' numbers were last
   * worked out again; when the emptied list is due new picks (null once picked again); and the day
   * (YYYY-MM-DD) the autopilot lane last refilled it, so it refills at most once a day.
   */
  done?: NextUpDone[];
  taken?: NextUpTaken[];
  checkedAt?: string;
  refillAt?: string | null;
  refilledOn?: string;
}

// ---- Runs (autopilot_runs) -------------------------------------------------------------------------

/** One thing found for a question, sorted into a tray. */
export interface TrayItem {
  text: string;
  /** paa: People also ask. also: people also search for. theirs: a question a competitor article answers. */
  kind: "paa" | "also" | "theirs";
  reason: string;
  /** For "Another subject": the subject it fits (a name on the map, or a new one). */
  subject: string | null;
  /** The brand's own closest page, when one is close. */
  you: string | null;
  /** The competitor that answers it, when one does. */
  them: string | null;
}

export interface Trays {
  use: TrayItem[];
  other: TrayItem[];
  drop: TrayItem[];
}

export type RunMode = "find" | "suggest" | "draft";
export type RunStep =
  | "pick"
  | "find"
  | "waiting"
  | "sort"
  | "sorted"
  | "create"
  | "seen"
  | "outline"
  | "write"
  | "check"
  | "nodes"
  | "done"
  | "failed"
  | "stopped";

export const FINISHED_STEPS: ReadonlySet<RunStep> = new Set(["sorted", "done", "failed", "stopped"]);

export interface AutopilotRun {
  id: string;
  tenantId: string;
  mode: RunMode;
  trigger: "person" | "schedule";
  step: RunStep;
  /** Until finished. Lets "the brand's active run" be one equality query. */
  active: boolean;
  question: { questionId: string; text: string; subjectId: string; subjectName: string } | null;
  signalId: string | null;
  /** Why Google wasn't asked or didn't answer, when it wasn't or didn't ("monthly_limit", "not_set_up"). */
  googleSkipped: string | null;
  trays: Trays | null;
  workspaceId: string | null;
  planId: string | null;
  /** A refresh run (BLOG_REFRESH_ENABLED): the live article whose review it started. Not a draft, so not counted against article_autopilot. */
  refreshOf?: string | null;
  /** The strategy and plan of the Next up pick it was started from (STRATEGY_RESULTS_ENABLED). */
  basedOn?: BasedOn;
  /** Nodes still to write after the hub (teaser, promo, posts). */
  nodesLeft: string[];
  /** The hub body as written, to tell whether a person has changed it since. */
  hubHash: string | null;
  /** Questions What we've seen asked the team for this article, still to be answered. */
  askedIds: string[];
  /** The team answered after the draft was changed by hand: the person presses Look again. */
  answersIn?: boolean;
  /** "2026-11": the month a draft counts against the cap. */
  month: string;
  /** Not advanced before this. */
  nextAt: string;
  leaseId: string | null;
  leaseUntil: string | null;
  attempts: number;
  error: string | null;
  by: string | null;
  createdAt: string;
  updatedAt: string;
}
