"use client";

import { EditsLearnedCard } from "@/components/admin/learned/EditsLearnedCard";
import type { IntroLearnedView } from "@/lib/loops/introView";
import { INTRO_CARD_WORDS } from "@/lib/loops/introWords";

/**
 * What Vizzy learned from your intros (RAISE_INTRO_LEARNING_ENABLED, Work task 32 piece 2), on
 * Content › Raise kit, Decks tab, between Which looks land and Your FAQ: the card every edit loop
 * shows (EditsLearnedCard), in the intro words.
 */
export function IntroLearnedCard({ initial }: { initial: IntroLearnedView }) {
  return <EditsLearnedCard initial={initial} words={INTRO_CARD_WORDS} id="learned-intros" />;
}
