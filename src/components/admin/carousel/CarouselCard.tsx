"use client";

import { Layers } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import { carouselOf, type Carousel } from "@/lib/carousel/types";
import { EDITOR_WORDS as W } from "@/lib/carousel/words";

/** On a LinkedIn post: the way to its carousel, or to its first one. */
export function CarouselCard({ node, onOpen, disabled }: { node: { channel: string; carousel?: Carousel | null }; onOpen: () => void; disabled?: boolean }) {
  const slides = carouselOf(node)?.slides.length;
  return (
    <section className="mb-4 space-y-2 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <h4 className="text-xs font-medium text-neutral-600 dark:text-neutral-300">{W.card}</h4>
      <p className="text-xs text-neutral-500">{slides ? `${W.cardHas(slides)} ${W.cardPosting}` : W.cardHint}</p>
      <Button disabled={disabled} onClick={onOpen}>
        <Layers size={14} />
        {slides ? W.open : W.make}
      </Button>
    </section>
  );
}
