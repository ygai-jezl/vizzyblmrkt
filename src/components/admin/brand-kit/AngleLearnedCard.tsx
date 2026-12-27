"use client";

import { EditsLearnedCard } from "@/components/admin/learned/EditsLearnedCard";
import type { EditLearnedView } from "@/lib/loops/editLoops/view";
import { ANGLE_CARD_WORDS } from "@/lib/loops/editLoops/angleWords";

/**
 * What Vizzy learned from your angles (ANGLE_LEARNING_ENABLED, Work task 54), on Brand › Brand
 * voice, under the card for articles: the card every edit loop shows (EditsLearnedCard), in the
 * angle words. Its id is the anchor the loop's Go back cards link to (ANGLE_FACTS.href).
 */
export function AngleLearnedCard({ initial }: { initial: EditLearnedView }) {
  return <EditsLearnedCard initial={initial} words={ANGLE_CARD_WORDS} id="learned-angles" />;
}
