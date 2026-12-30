import type { Made } from "./loopStamp";
import type { OriginalBy } from "./aiOriginal";

/**
 * An AI draft kept beside the version the team finally used (AI_DRAFTS_KEPT_ENABLED, Work task 56):
 * a journey Generate or Vizzy drafted, a launch's emails, and in later steps an email layout, an
 * eBook chapter, a laid out workflow, research and a suggested angle. One record per drafted
 * thing, `ai_drafts/ad_<what>_<id>`, in the brand's region. The AI's version is kept as parts, with
 * the stamp its made count used; the first time the thing is final, the team's parts are paired
 * with it and what changed is measured. An angle's chain is read by the angle loop
 * (src/lib/loops/editLoops/angle.ts, Work task 54); nothing learns from the other kinds yet.
 * src/lib/aiDrafts/keep.ts writes it.
 */

/** The kinds that keep an AI draft. Each is a line in src/lib/loops/registry.ts. */
export const AI_DRAFT_KINDS = ["journeys", "canvas.lifecycle", "canvas.journey", "email_layout", "ebook", "architect", "blog_research", "autopilot_research", "content_angle"] as const;
export type AiDraftKind = (typeof AI_DRAFT_KINDS)[number];

/**
 * One part of a draft: an email's subject, preview or body, a wait, a condition. `key` names the
 * part across saves (its own id and field, such as `email:i_welcome:subject`), so a part kept in
 * another place reads as moved, not removed and added. `kind` says what the part is.
 */
export interface DraftPart {
  key: string;
  kind: string;
  text: string;
}

/** The AI's version: its parts, when, who started it, and the stamp its made count used. */
export interface AiDraftVersion {
  parts: DraftPart[];
  at: string;
  by: OriginalBy;
  userId: string | null;
  /** The stamp the made count used, or why it has none; null where the place counts no made. */
  made: Made | null;
  /**
   * The brand's skills a journey's emails followed (BRAND_SKILLS_WRITERS_ENABLED, Work task 86), each
   * with the emails it shaped, by the start of their parts' keys, so what the team changed can be
   * compared with a skill and without. Absent when none were.
   */
  skills?: Array<{ skillId: string; version: number; emails: string[] }>;
}

/** What made the thing final. */
export type DraftTrigger = "publish" | "turn_on" | "approve" | "confirm" | "schedule" | "found_live" | "create" | "suggest_another";

/** What happened to one part of the AI's version, or a part the team added. */
export type PartState = "kept" | "changed" | "moved" | "removed" | "added";

/**
 * What became of a source research offered, by its link: in the approved article (kept), in the
 * AI's article but taken out (cut), taken off the brief (removed), on the brief but never cited
 * (never_used), or a link a person added that research didn't offer (added). With no AI article
 * to read (AI originals off), cut and never used can't be told apart: not_in_article.
 */
export type SourceMark = "kept" | "cut" | "removed" | "never_used" | "added" | "not_in_article";

export interface PartChange {
  key: string;
  kind: string;
  state: PartState;
  /** Words changed in a part kept in place or moved with new words. */
  wordsChanged?: number;
  /** Research's own test of what became of a source (SourceMark). */
  mark?: SourceMark;
}

/** How the team's version differs from the AI's. */
export interface DraftMeasures {
  /** Parts in the AI's version. */
  parts: number;
  kept: number;
  changed: number;
  /** Parts kept in another place (their words may have changed too). */
  moved: number;
  removed: number;
  added: number;
  /** Words in the AI's version. */
  words: number;
  /** For each run of change in each part, the larger of the words taken out and put in; a removed or added part counts all its words. */
  wordsChanged: number;
  /** wordsChanged over words, from 0 to 1. */
  wordsChangedShare: number;
  /** Minutes from the AI's version to the final one, or null when its time can't be read. */
  minutesToFinal: number | null;
  /** Times the AI made it again before this pair. */
  regenerations: number;
  /** Nothing changed, moved, removed or added. */
  keptAsMade: boolean;
  /** Edits the eBook studio's chat made to it before it was final, where the place counts them. */
  chatEdits?: number;
  /** How many sources got each mark, for research. */
  marks?: Partial<Record<SourceMark, number>>;
}

/** One final moment: the AI's version, the team's, and how they differ. */
export interface AiDraftPair {
  original: AiDraftVersion;
  final: { parts: DraftPart[]; at: string; userId: string | null };
  trigger: DraftTrigger;
  changes: PartChange[];
  measures: DraftMeasures;
  /** Both versions' parts were left out to keep the record under its size; what changed and the measures stay. */
  partsLeftOut?: true;
  /** Turned down rather than used (an angle passed over with Suggest another): counted declined, not kept or edited. */
  declined?: true;
}

/**
 * What an angle was suggested for (PICKS_KEPT_ENABLED, Work task 54): its question and subject on the
 * brand map, by id, when it has them, and the record of the angle it replaced, so three angles and a
 * Create read as one chain.
 */
export interface AngleAsk {
  questionId: string | null;
  subjectId: string | null;
  /** The angle turned down with Suggest another just before this one, by its record's id. */
  after: string | null;
}

/** At most this many pairs are kept per record, newest first. */
export const DRAFT_PAIRS_KEPT = 3;

export interface AiDraftDoc {
  id: string;
  tenantId: string;
  kind: AiDraftKind;
  /** The product journey it drafted (lifecycle engine), when it drafted one. */
  journeyId?: string;
  /** The launch whose emails it drafted, so deleting the launch deletes the record. */
  campaignId?: string;
  /** The content plan it drafted for, with its workspace, so deleting the plan deletes the record. */
  workspaceId?: string;
  planId?: string;
  /** The plan's piece it drafted, such as an email whose layout it made. */
  nodeId?: string;
  /** The eBook chapter it wrote, on the plan's eBook. */
  chapterId?: string;
  /** Edits the studio's chat made to the AI's version since it was made (an eBook chapter). */
  chatEdits?: number;
  /** What an angle was suggested for, and the one it replaced (PICKS_KEPT_ENABLED). */
  angle?: AngleAsk;
  /** When Create ended an angle's chain (PICKS_KEPT_ENABLED), with the plan's id from then on: a wizard that was closed has neither. */
  pairedAt?: string;
  original: AiDraftVersion;
  /** Times the AI made it again since the last pair. */
  regenerations: number;
  pairs: AiDraftPair[];
  createdAt: string;
  updatedAt: string;
}

/** A product journey's record (lifecycle engine): Generate's, Vizzy's, or a launch's on the new engine. */
export const lifecycleDraftId = (journeyId: string): string => `ad_lj_${journeyId}`;
/** A launch's emails on the original journey engine, by its journey's id. */
export const launchDraftId = (journeyId: string): string => `ad_launch_${journeyId}`;
/** An email's layout on a content plan, by its plan and piece. */
export const layoutDraftId = (planId: string, nodeId: string): string => `ad_el_${planId}_${nodeId}`;
/** A chapter of a plan's eBook, by its plan and chapter. */
export const chapterDraftId = (planId: string, chapterId: string): string => `ad_ch_${planId}_${chapterId}`;
/** The pieces and links the AI laid out for a content plan, by the plan. */
export const workflowDraftId = (planId: string): string => `ad_wf_${planId}`;
/** The sources research found for a blog plan, by the plan: the latest run's. */
export const researchDraftId = (planId: string): string => `ad_rs_${planId}`;
