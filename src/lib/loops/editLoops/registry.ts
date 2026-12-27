import type { LoopKind } from "../registry";
import { ANGLE_LOOP } from "./angle";
import { ARTICLE_EDIT_LOOP } from "./article";
import { INTRO_EDIT_LOOP } from "./intro";
import type { EditLoop } from "./types";
import { WHATS_NEW_EDIT_LOOP } from "./whatsNew";
import { WHATS_NEW_PICKS_LOOP } from "./whatsNewPicks";
import { WORK_EDIT_LOOP } from "./work";

/**
 * Every edit loop's server side (Work task 55), in the order the learner runs them. Each loop's
 * facts are in ./facts.ts, which screens read; a test holds the two lists to the same loops.
 * Server only.
 */
export const EDIT_LOOPS: readonly EditLoop[] = [INTRO_EDIT_LOOP, ARTICLE_EDIT_LOOP as EditLoop, WHATS_NEW_EDIT_LOOP as EditLoop, WHATS_NEW_PICKS_LOOP as EditLoop, ANGLE_LOOP as EditLoop, WORK_EDIT_LOOP as EditLoop];

/** The edit loop a scope belongs to, or null. */
export function editLoopOfScope(scope: unknown): EditLoop | null {
  if (typeof scope !== "string") return null;
  return EDIT_LOOPS.find((l) => l.scopes.includes(scope)) ?? null;
}

/** The edit loop that learns from a kind's drafts, or null. */
export function editLoopOfKind(kind: LoopKind | string): EditLoop | null {
  return EDIT_LOOPS.find((l) => l.kind === kind) ?? null;
}

/** The edit loops whose switch is on. */
export const editLoopsOn = (): EditLoop[] => EDIT_LOOPS.filter((l) => l.isOn());
