import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { EditLoopFacts } from "./facts";

/**
 * The server side of an edit loop (Work task 55): how it reads the drafts a person changed, how it
 * cleans them before any model sees them, and how the one writer checks a learning's evidence.
 * The edits learner, the writer, the read and the weekly check all run each loop through this
 * shape, so a new place learns by adding its loop to ./registry.ts. Server only.
 */

/**
 * One changed draft as a loop reads it: the stored row's id, and when it was sent or kept. For a loop
 * that reads choices (`choice` in ./facts.ts), one time a person took something else than what was
 * offered. A loop's own pairs carry whatever its cleaning needs.
 */
export interface EditPair {
  id: string;
  at: string;
}

/** A pair as the model sees it, already cleaned: YouGrow's draft and what the team used, or what was offered and what the team chose. */
export interface ShownPair {
  draft: string;
  sent: string;
}

/** The pairs a learn may use, cleaned, with the one check for what comes back. */
export interface PreparedPairs<P extends EditPair> {
  /** The pairs still usable, in the order read (a pair of a person erased since is left out). */
  kept: P[];
  /** The kept pairs as the model sees them, in the same order. */
  shown: ShownPair[];
  /** Whether a learning still names someone in these pairs: the learner leaves it out. */
  namesSomeone(text: string): boolean;
}

/** What the one writer reads from a learning's evidence, or why it can't be evidence. */
export interface EditEvidence {
  /** The changed drafts it rests on. */
  changed: number;
  /** The newest of them. */
  newestAt: string | null;
  /** Whether a learning names someone in this evidence: the writer refuses it. */
  namesSomeone(text: string): boolean;
}

export interface EditLoop<P extends EditPair = EditPair> extends EditLoopFacts {
  /** Whether the loop's switch is on: off, it learns nothing, and its drafts are written as before. */
  isOn(): boolean;
  /** The drafts a person changed in one scope, newest first, read on the store's index. */
  readPairs(ctx: TenantContext, scope: string, db?: FirestoreLike): Promise<P[]>;
  /** Whether a pair changed enough to teach anything (it still counts as edited for the check either way). */
  changedEnough(pair: P): boolean;
  /** The pairs cleaned for the model: every person and fact taken out. */
  prepare(ctx: TenantContext, pairs: readonly P[], db?: FirestoreLike): Promise<PreparedPairs<P>>;
  /**
   * The writer's own read of the evidence: every id must be this brand's changed draft in the
   * scope. Never takes the learner's word for it. The ids are already unique and within
   * LOOP_RULES.editPairs.
   */
  readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }>;
  /** What the drafts are, as the learning prompt names them. */
  words(scope: string): string;
  /** When each of these drafts was used, for Undo: this brand's rows only, a missing one left out. */
  readAt(ctx: TenantContext, ids: readonly string[], db?: FirestoreLike): Promise<Array<{ id: string; at: string }>>;
}
