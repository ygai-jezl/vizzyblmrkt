import type { LoopKind } from "../registry";
import { ANGLE_LOOP } from "./angle";
import { ARTICLE_EDIT_LOOP } from "./article";
import { INTRO_EDIT_LOOP } from "./intro";
import type { EditLoop } from "./types";
import { WHATS_NEW_EDIT_LOOP } from "./whatsNew";
import { WHATS_NEW_PICKS_LOOP } from "./whatsNewPicks";
import { WORK_EDIT_LOOP } from "./work";
import { WORK_DECISION_LOOP } from "./workDecision";

/**
 * Every edit loop's server side (Work task 55), in the order the learner runs them. Each loop's
 * facts are in ./facts.ts, which screens read; a test holds the two lists to the same loops.
 * Server only.
 */
export const EDIT_LOOPS: readonly EditLoop[] = [
  INTRO_EDIT_LOOP,
  ARTICLE_EDIT_LOOP as EditLoop,
  WHATS_NEW_EDIT_LOOP as EditLoop,
  WHATS_NEW_PICKS_LOOP as EditLoop,
  ANGLE_LOOP as EditLoop,
  WORK_EDIT_LOOP as EditLoop,
  WORK_DECISION_LOOP as EditLoop,
];

/** The edit loop a scope belongs to, or null. */
export function editLoopOfScope(scope: unknown): EditLoop | null {
  if (typeof scope !== "string") return null;
  return EDIT_LOOPS.find((l) => l.scopes.includes(scope)) ?? null;
}

/** The edit loops that learn from a kind's drafts, each in scopes of its own; none for any other kind. */
export function editLoopsOfKind(kind: LoopKind | string): EditLoop[] {
  return EDIT_LOOPS.filter((l) => l.kind === kind);
}

/** The edit loop a kind's draft learns in, by its scope: with a scope no loop of the kind learns in, or none given, the kind's first; null for a kind that has none. */
export function editLoopOfKind(kind: LoopKind | string, scope?: string): EditLoop | null {
  const loops = editLoopsOfKind(kind);
  return loops.find((l) => scope !== undefined && l.scopes.includes(scope)) ?? loops[0] ?? null;
}

/** The edit loops whose switch is on. */
export const editLoopsOn = (): EditLoop[] => EDIT_LOOPS.filter((l) => l.isOn());
