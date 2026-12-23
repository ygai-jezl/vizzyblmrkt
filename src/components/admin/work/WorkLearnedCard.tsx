"use client";

import { EditsLearnedCard } from "@/components/admin/learned/EditsLearnedCard";
import type { EditLearnedView } from "@/lib/loops/editLoops/view";
import { WORK_CARD_WORDS } from "@/lib/loops/editLoops/workWords";

/**
 * What Vizzy learned from your Work edits (WORK_DRAFT_LEARNING_ENABLED, Work task 55), at the foot
 * of Work's Tasks page: the card every edit loop shows (EditsLearnedCard), in Work words. Its id is
 * the anchor the loop's Go back cards link to (WORK_FACTS.href).
 */
export function WorkLearnedCard({ initial }: { initial: EditLearnedView }) {
  return <EditsLearnedCard initial={initial} words={WORK_CARD_WORDS} id="learned-work" />;
}
