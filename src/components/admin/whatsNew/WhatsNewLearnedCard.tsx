"use client";

import { useEffect, useState } from "react";
import { editsLearnedApi, learnedRead } from "@/components/admin/brand-kit/learnedClient";
import { EditsLearnedCard } from "@/components/admin/learned/EditsLearnedCard";
import type { EditLoopKey } from "@/lib/loops/editLoops/facts";
import type { EditLearnedView } from "@/lib/loops/editLoops/view";
import { WHATS_NEW_PICKS_CARD_WORDS } from "@/lib/loops/editLoops/whatsNewPicksWords";
import { WHATS_NEW_CARD_WORDS } from "@/lib/loops/editLoops/whatsNewWords";
import type { EditCardWords } from "@/lib/loops/editLoops/words";

/**
 * What Vizzy learned about What's new, under What's new on a product's Settings: from the lines the
 * team changed (WHATS_NEW_LEARNING_ENABLED, Work task 55), then from the pull requests it ticked in
 * or out (WHATS_NEW_PICKS_LEARNING_ENABLED, Work task 54). Each is the card every edit loop shows
 * (EditsLearnedCard), in its own words. Each reads itself, as the Settings tab is drawn in the
 * browser: with its switches off the route answers 404 and nothing shows. Learning is for the brand,
 * so every product shows the same cards.
 */
export function WhatsNewLearnedCards() {
  return (
    <>
      <LoadedCard loop="whats_new" words={WHATS_NEW_CARD_WORDS} id="learned-whats-new" />
      <LoadedCard loop="whats_new_pulls" words={WHATS_NEW_PICKS_CARD_WORDS} id="learned-whats-new-ticks" />
    </>
  );
}

function LoadedCard({ loop, words, id }: { loop: EditLoopKey; words: EditCardWords; id: string }) {
  const [view, setView] = useState<EditLearnedView | null>(null);
  useEffect(() => {
    let live = true;
    void learnedRead<EditLearnedView>("", editsLearnedApi(loop)).then((r) => {
      if (live && r.ok && Array.isArray(r.data.channels)) setView(r.data);
    });
    return () => {
      live = false;
    };
  }, [loop]);
  if (!view) return null;
  return <EditsLearnedCard initial={view} words={words} id={id} />;
}
