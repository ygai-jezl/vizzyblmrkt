"use client";

import { useEffect, useState } from "react";
import { editsLearnedApi, learnedRead } from "@/components/admin/brand-kit/learnedClient";
import { EditsLearnedCard } from "@/components/admin/learned/EditsLearnedCard";
import type { EditLearnedView } from "@/lib/loops/editLoops/view";
import { WHATS_NEW_CARD_WORDS } from "@/lib/loops/editLoops/whatsNewWords";

/**
 * What Vizzy learned from your What's new edits (WHATS_NEW_LEARNING_ENABLED, Work task 55), under
 * What's new on a product's Settings: the card every edit loop shows (EditsLearnedCard), in What's
 * new words. It reads itself, as the Settings tab is drawn in the browser: with the switch off the
 * route answers 404 and nothing shows. Learning is for the brand, so every product shows the same card.
 */
export function WhatsNewLearnedCard() {
  const [view, setView] = useState<EditLearnedView | null>(null);
  useEffect(() => {
    let live = true;
    void learnedRead<EditLearnedView>("", editsLearnedApi("whats_new")).then((r) => {
      if (live && r.ok && Array.isArray(r.data.channels)) setView(r.data);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!view) return null;
  return <EditsLearnedCard initial={view} words={WHATS_NEW_CARD_WORDS} id="learned-whats-new" />;
}
