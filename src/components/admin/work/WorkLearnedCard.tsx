"use client";

import { EditsLearnedCard } from "@/components/admin/learned/EditsLearnedCard";
import type { EditLearnedView } from "@/lib/loops/editLoops/view";
import { WORK_DECISION_CARD_WORDS } from "@/lib/loops/editLoops/workDecisionWords";
import { WORK_CARD_WORDS } from "@/lib/loops/editLoops/workWords";

/**
 * What Vizzy learned from your Work edits (WORK_DRAFT_LEARNING_ENABLED, Work task 55), at the foot
 * of Work's Tasks page: the card every edit loop shows (EditsLearnedCard), in Work words. Its id is
 * the anchor the loop's Go back cards link to (WORK_FACTS.href).
 */
export function WorkLearnedCard({ initial }: { initial: EditLearnedView }) {
  return <EditsLearnedCard initial={initial} words={WORK_CARD_WORDS} id="learned-work" />;
}

/**
 * What Vizzy learned from your decisions (WORK_DECISION_LEARNING_ENABLED, Work task 54), under it:
 * the same card for the decisions where the team overruled its pick, with controls of its own, at
 * WORK_DECISION_FACTS.href.
 */
export function WorkDecisionsLearnedCard({ initial }: { initial: EditLearnedView }) {
  return <EditsLearnedCard initial={initial} words={WORK_DECISION_CARD_WORDS} id="learned-decisions" />;
}
