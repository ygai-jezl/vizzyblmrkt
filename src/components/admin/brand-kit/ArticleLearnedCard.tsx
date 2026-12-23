"use client";

import { EditsLearnedCard } from "@/components/admin/learned/EditsLearnedCard";
import type { EditLearnedView } from "@/lib/loops/editLoops/view";
import { ARTICLE_CARD_WORDS } from "@/lib/loops/editLoops/articleWords";

/**
 * What Vizzy learned from your articles (BLOG_EDITS_LEARNING_ENABLED, Work task 55), on Brand ›
 * Brand voice, under the voice: the card every edit loop shows (EditsLearnedCard), in the article
 * words. Its id is the anchor the loop's Go back cards link to (ARTICLE_FACTS.href).
 */
export function ArticleLearnedCard({ initial }: { initial: EditLearnedView }) {
  return <EditsLearnedCard initial={initial} words={ARTICLE_CARD_WORDS} id="learned-articles" />;
}
